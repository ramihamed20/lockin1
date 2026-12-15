"""P1 Lock-in Intelligence REST APIs: Student Memory/Privacy & Admin 3.0 Quality/Outbox."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db.models import Count, Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotAuthenticated, NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability
from apps.assessments.models import QuestionIssueReport
from apps.entitlements.services import entitlement_decision
from apps.knowledge.graph_services import (
    authorized_anchors_for_student,
    prerequisite_neighborhood,
    resolve_canonical_concept,
)
from apps.knowledge.models import CanonicalConcept

from .flags import all_intelligence_flags_status, serialize_beta_v1_config
from .memory_model import CALIBRATION_NOTICE_AR, CALIBRATION_NOTICE_EN
from .models import (
    BackfillJobCursor,
    ContentQualityFlag,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvidence,
    LearningOutboxEvent,
)
from .outbox import outbox_observability_snapshot, retry_dead_letter_event
from .privacy import (
    export_learning_memory,
    get_or_create_memory_profile,
    reset_learning_memory,
)
from .quality import (
    create_quality_flag,
    dismiss_quality_flag,
    quarantine_quality_flag,
    resolve_quality_flag,
)
from .suppression_ledger import verify_external_ledger


def _user(request: Request) -> User:
    user = request.user
    if not isinstance(user, User):
        raise NotAuthenticated()
    return user


def _has_active_subscription(user: User) -> bool:
    return bool(
        entitlement_decision(user=user, entitlement_code="questions.access").allowed
        or entitlement_decision(user=user, entitlement_code="content.premium").allowed
    )


def _serialize_profile(profile: LearnerMemoryProfile, user: User) -> dict[str, Any]:
    return {
        "personalization_enabled": profile.personalization_enabled,
        "starmo_mode": profile.starmo_mode,
        "active_reading_enabled": profile.active_reading_enabled,
        "ai_personal_content_opt_in": profile.ai_personal_content_opt_in,
        "memory_epoch": int(user.memory_epoch),
        "memory_reset_at": profile.memory_reset_at.isoformat() if profile.memory_reset_at else None,
        "consent_policy_version": profile.consent_policy_version,
        "consent_accepted_at": profile.consent_accepted_at.isoformat()
        if profile.consent_accepted_at
        else None,
        "updated_at": profile.updated_at.isoformat(),
    }


def _serialize_concept_state(st: LearnerConceptState) -> dict[str, Any]:
    return {
        "concept_id": str(st.concept_id),
        "canonical_key": st.concept.canonical_key,
        "title_en": st.concept.title_en,
        "title_ar": st.concept.title_ar,
        "domain": st.concept.domain,
        "academic_year": st.concept.academic_year,
        "status": st.status,
        "scores": {
            "understanding": st.understanding_score,
            "retention": st.retention_score,
            "application": st.application_score,
            "recall": st.recall_score,
        },
        "confidence": st.confidence,
        "evidence_count": st.evidence_count,
        "distinct_items": st.distinct_items,
        "distinct_sessions": st.distinct_sessions,
        "last_practiced_at": st.last_practiced_at.isoformat() if st.last_practiced_at else None,
        "last_assessed_at": st.last_assessed_at.isoformat() if st.last_assessed_at else None,
        "next_review_at": st.next_review_at.isoformat() if st.next_review_at else None,
        "model_version": st.model_version,
        "recomputed_at": st.recomputed_at.isoformat(),
    }


def _serialize_quality_flag(flag: ContentQualityFlag) -> dict[str, Any]:
    return {
        "id": str(flag.pk),
        "target_type": flag.target_type,
        "target_id": flag.target_id,
        "content_version_id": str(flag.content_version_id) if flag.content_version_id else None,
        "severity": flag.severity,
        "reason_code": flag.reason_code,
        "notes": flag.notes,
        "quarantined_from_personalization": flag.quarantined_from_personalization,
        "linked_issue_report_id": str(flag.linked_issue_report_id)
        if flag.linked_issue_report_id
        else None,
        "status": flag.status,
        "resolved_new_version_id": str(flag.resolved_new_version_id)
        if flag.resolved_new_version_id
        else None,
        "reviewed_at": flag.reviewed_at.isoformat() if flag.reviewed_at else None,
        "created_at": flag.created_at.isoformat(),
        "updated_at": flag.updated_at.isoformat(),
    }


# ---------------------------------------------------------------------------
# Student-facing Learning Memory & Privacy APIs
# ---------------------------------------------------------------------------


class IntelligenceStatusView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        profile = get_or_create_memory_profile(user)
        return Response(
            {
                "flags": all_intelligence_flags_status(),
                "model_config": serialize_beta_v1_config(),
                "has_active_subscription": _has_active_subscription(user),
                "has_intelligence_entitlement": bool(
                    entitlement_decision(user=user, entitlement_code="content.premium").allowed
                ),
                "memory_epoch": int(user.memory_epoch),
                "active_reading_enabled": profile.active_reading_enabled,
                "memory_reset_at": profile.memory_reset_at.isoformat()
                if profile.memory_reset_at
                else None,
                "calibration_notice": {
                    "en": CALIBRATION_NOTICE_EN,
                    "ar": CALIBRATION_NOTICE_AR,
                },
            }
        )


class StudentLearningMemoryView(APIView):
    """Student Learning Memory overview & paginated states (subscription- & flag-independent)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        profile = get_or_create_memory_profile(user)
        flags = all_intelligence_flags_status()
        has_sub = _has_active_subscription(user)

        try:
            page = max(1, int(request.query_params.get("page", 1)))
        except (TypeError, ValueError):
            page = 1
        try:
            page_size = max(1, min(int(request.query_params.get("page_size", 25)), 100))
        except (TypeError, ValueError):
            page_size = 25

        qs = (
            LearnerConceptState.objects.select_related("concept")
            .only(
                "id",
                "concept_id",
                "concept__canonical_key",
                "concept__title_en",
                "concept__title_ar",
                "concept__domain",
                "concept__academic_year",
                "status",
                "understanding_score",
                "retention_score",
                "application_score",
                "recall_score",
                "confidence",
                "evidence_count",
                "distinct_items",
                "distinct_sessions",
                "last_practiced_at",
                "last_assessed_at",
                "next_review_at",
                "model_version",
                "recomputed_at",
            )
            .filter(user=user, concept__status=CanonicalConcept.Status.PUBLISHED)
            .order_by("concept__domain", "concept__canonical_key")
        )
        domain = str(request.query_params.get("domain", "")).strip()
        if domain:
            qs = qs.filter(concept__domain__iexact=domain)
        status_filter = str(request.query_params.get("status", "")).strip()
        if status_filter:
            qs = qs.filter(status=status_filter)
        search = str(request.query_params.get("q", "")).strip()
        if search:
            qs = qs.filter(
                Q(concept__title_en__icontains=search)
                | Q(concept__title_ar__icontains=search)
                | Q(concept__canonical_key__icontains=search)
            )

        offset = (page - 1) * page_size
        # Collapsed single query for summary status counts + distinct domains.
        grouped = list(
            LearnerConceptState.objects.filter(
                user=user, concept__status=CanonicalConcept.Status.PUBLISHED
            )
            .values("status", "concept__domain")
            .annotate(c=Count("id"))
        )
        status_counts: dict[str, int] = {}
        domain_set: set[str] = set()
        for row in grouped:
            st_key = str(row["status"])
            status_counts[st_key] = status_counts.get(st_key, 0) + int(row["c"])
            if row["concept__domain"]:
                domain_set.add(str(row["concept__domain"]))
        total_tracked = sum(status_counts.values())
        domains = sorted(domain_set)

        has_filters = bool(domain or status_filter or search)
        total_filtered = qs.count() if has_filters else total_tracked
        states = list(qs[offset : offset + page_size]) if total_filtered > offset else []
        total_pages = max(1, (total_filtered + page_size - 1) // page_size)

        ev_agg = LearningEvidence.objects.filter(user=user).aggregate(
            valid=Count("id", filter=Q(is_valid=True)),
            invalid=Count("id", filter=Q(is_valid=False)),
        )
        valid_evidences = int(ev_agg["valid"] or 0)
        invalidated_evidences = int(ev_agg["invalid"] or 0)

        return Response(
            {
                "flags": flags,
                "model_config": serialize_beta_v1_config(),
                "has_active_subscription": has_sub,
                "has_intelligence_entitlement": bool(
                    entitlement_decision(user=user, entitlement_code="content.premium").allowed
                ),
                "post_expiry_readonly_notice": not has_sub,
                "calibration_notice": {
                    "en": CALIBRATION_NOTICE_EN,
                    "ar": CALIBRATION_NOTICE_AR,
                },
                "profile": _serialize_profile(profile, user),
                "pagination": {
                    "page": page,
                    "page_size": page_size,
                    "total": total_filtered,
                    "total_pages": total_pages,
                    "has_next": (offset + len(states)) < total_filtered,
                    "has_previous": page > 1,
                },
                "summary": {
                    "total_concepts_tracked": total_tracked,
                    "by_status": {
                        "unassessed": status_counts.get("unassessed", 0),
                        "insufficient_data": status_counts.get("insufficient_data", 0),
                        "needs_practice": status_counts.get("needs_practice", 0),
                        "improving": status_counts.get("improving", 0),
                        "good_evidence": status_counts.get("good_evidence", 0),
                        "needs_verification": status_counts.get("needs_verification", 0),
                    },
                    "valid_evidence_count": valid_evidences,
                    "invalidated_evidence_count": invalidated_evidences,
                    "domains": domains,
                },
                "concept_states": [_serialize_concept_state(st) for st in states],
            }
        )


class StudentMemoryProfileView(APIView):
    """Update student learning memory & privacy preferences (flag- and subscription-independent)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def patch(self, request: Request) -> Response:
        user = _user(request)
        profile = get_or_create_memory_profile(user)
        data = request.data if isinstance(request.data, dict) else {}
        for key in (
            "personalization_enabled",
            "active_reading_enabled",
            "ai_personal_content_opt_in",
        ):
            if key in data and not isinstance(data[key], bool):
                raise ValidationError({key: ["Expected a JSON boolean."]})
        was_enabled = bool(profile.personalization_enabled)

        update_fields: list[str] = ["updated_at"]
        if "personalization_enabled" in data:
            profile.personalization_enabled = bool(data["personalization_enabled"])
            update_fields.append("personalization_enabled")
        if "starmo_mode" in data:
            mode = str(data["starmo_mode"]).strip().lower()
            if mode not in LearnerMemoryProfile.StarmoMode.values:
                raise ValidationError({"starmo_mode": ["Invalid starmo_mode."]})
            profile.starmo_mode = mode
            update_fields.append("starmo_mode")
        if "active_reading_enabled" in data:
            profile.active_reading_enabled = bool(data["active_reading_enabled"])
            update_fields.append("active_reading_enabled")
        if "ai_personal_content_opt_in" in data:
            profile.ai_personal_content_opt_in = bool(data["ai_personal_content_opt_in"])
            update_fields.append("ai_personal_content_opt_in")
        if "consent_policy_version" in data:
            version = str(data["consent_policy_version"]).strip()[:64]
            profile.consent_policy_version = version
            profile.consent_accepted_at = timezone.now() if version else None
            update_fields.extend(["consent_policy_version", "consent_accepted_at"])

        profile.save(update_fields=list(dict.fromkeys(update_fields)))

        reconcile_summary: dict[str, int] | None = None
        if was_enabled and not profile.personalization_enabled:
            from apps.study_plans.intelligence_adapter import (
                reconcile_intelligence_plan_tasks_for_user,
            )

            from .models import DirtyConceptQueue, Intervention

            now = timezone.now()
            DirtyConceptQueue.objects.filter(user=user).delete()
            Intervention.objects.filter(
                user=user,
                status__in=(Intervention.Status.PROPOSED, Intervention.Status.SNOOZED),
            ).update(status=Intervention.Status.EXPIRED, updated_at=now)
            reconcile_summary = reconcile_intelligence_plan_tasks_for_user(
                user=user, reason="personalization_opt_out"
            )

        payload: dict[str, Any] = {"profile": _serialize_profile(profile, user)}
        if reconcile_summary is not None:
            payload["plan_reconciliation"] = reconcile_summary
        return Response(payload)


class StudentMemoryExportView(APIView):
    """Export personal learning memory JSON (ALWAYS available regardless of subscription/flags)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        return Response(export_learning_memory(user=_user(request)))


class StudentMemoryResetView(APIView):
    """Reset student learning memory atomically (independent of subscription/flags)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        reason = str(data.get("reason") or "student_requested_reset").strip()[:120]
        result = reset_learning_memory(user=_user(request), reason=reason)
        return Response(result, status=status.HTTP_200_OK)


class StudentConceptDetailView(APIView):
    """Concept detail + student state + bounded prerequisites + entitlement-filtered anchors."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, concept_id: UUID) -> Response:
        user = _user(request)
        try:
            concept = resolve_canonical_concept(concept_id)
        except CanonicalConcept.DoesNotExist as exc:
            raise NotFound("Concept not found.") from exc
        if concept.status != CanonicalConcept.Status.PUBLISHED:
            raise NotFound("Concept is not published.")

        state = (
            LearnerConceptState.objects.select_related("concept")
            .filter(user=user, concept=concept)
            .first()
        )
        recent_evidence = [
            {
                "id": str(ev.pk),
                "dimension": ev.dimension,
                "evidence_kind": ev.evidence_kind,
                "outcome": ev.outcome,
                "weight": ev.weight,
                "difficulty": ev.difficulty,
                "item_type": ev.item_type,
                "is_valid": ev.is_valid,
                "invalidated_reason": ev.invalidated_reason,
                "occurred_at": ev.occurred_at.isoformat(),
            }
            for ev in LearningEvidence.objects.filter(user=user, concept=concept).order_by(
                "-occurred_at"
            )[:30]
        ]

        # Enforce cohort isolation & subscription entitlements strictly on anchors!
        anchors = authorized_anchors_for_student(user=user, concept_id=concept.pk)
        prereqs = prerequisite_neighborhood(concept_id=concept.pk, max_depth=2)

        return Response(
            {
                "concept": {
                    "id": str(concept.pk),
                    "canonical_key": concept.canonical_key,
                    "title_en": concept.title_en,
                    "title_ar": concept.title_ar,
                    "domain": concept.domain,
                    "academic_year": concept.academic_year,
                    "description_en": concept.description_en,
                    "description_ar": concept.description_ar,
                },
                "state": _serialize_concept_state(state)
                if state is not None
                else {
                    "concept_id": str(concept.pk),
                    "canonical_key": concept.canonical_key,
                    "title_en": concept.title_en,
                    "title_ar": concept.title_ar,
                    "domain": concept.domain,
                    "academic_year": concept.academic_year,
                    "status": LearnerConceptState.Status.UNASSESSED,
                    "scores": {
                        "understanding": None,
                        "retention": None,
                        "application": None,
                        "recall": None,
                    },
                    "confidence": 0.0,
                    "evidence_count": 0,
                    "distinct_items": 0,
                    "distinct_sessions": 0,
                    "last_practiced_at": None,
                    "last_assessed_at": None,
                    "next_review_at": None,
                    "model_version": "beta_v1",
                    "recomputed_at": None,
                },
                "prerequisites": prereqs,
                "authorized_anchors": [
                    {
                        "id": str(a.pk),
                        "target_type": a.target_type,
                        "target_id": a.target_id,
                        "content_version_id": str(a.content_version_id)
                        if a.content_version_id
                        else None,
                        "page_start": a.page_start,
                        "page_end": a.page_end,
                        "relevance_weight": a.relevance_weight,
                    }
                    for a in anchors
                ],
                "has_active_subscription": _has_active_subscription(user),
                "recent_evidence": recent_evidence,
            }
        )


# ---------------------------------------------------------------------------
# Admin 3.0 Intelligence: Content Quality Quarantine & Outbox Observability
# ---------------------------------------------------------------------------


class AdminIntelligenceOverviewView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        outbox = outbox_observability_snapshot()
        counts = outbox.get("counts", {})
        dead_letters = [
            {
                "id": str(row.pk),
                "event_id": str(row.event_id),
                "event_type": row.event.event_type,
                "source_system": row.event.source_system,
                "source_record_id": row.event.source_record_id,
                "attempts": row.attempts,
                "max_attempts": row.max_attempts,
                "last_error": row.last_error[:300],
                "created_at": row.created_at.isoformat(),
            }
            for row in LearningOutboxEvent.objects.select_related("event")
            .filter(status=LearningOutboxEvent.Status.DEAD_LETTER)
            .order_by("-created_at")[:50]
        ]
        flag_counts = {
            row["status"]: row["c"]
            for row in ContentQualityFlag.objects.values("status").annotate(c=Count("id"))
        }
        cursors = [
            {
                "source_name": c.source_name,
                "status": c.status,
                "total_scanned": c.total_scanned,
                "total_emitted": c.total_emitted,
                "total_duplicates": c.total_duplicates,
                "total_skipped_suppressed": c.total_skipped_suppressed,
                "total_skipped_unversioned": c.total_skipped_unversioned,
                "last_cursor_ts": c.last_cursor_ts.isoformat() if c.last_cursor_ts else None,
                "updated_at": c.updated_at.isoformat(),
            }
            for c in BackfillJobCursor.objects.all().order_by("source_name")
        ]
        return Response(
            {
                "flags": all_intelligence_flags_status(),
                "model_config": serialize_beta_v1_config(),
                "suppression_ledger": verify_external_ledger(),
                "outbox": {
                    **counts,
                    "oldest_pending_age_seconds": outbox.get("oldest_pending_lag_seconds", 0.0),
                },
                "dead_letters": dead_letters,
                "quality_summary": {
                    "open": flag_counts.get("open", 0),
                    "quarantined": flag_counts.get("quarantined", 0),
                    "fixed": flag_counts.get("fixed", 0),
                    "dismissed": flag_counts.get("dismissed", 0),
                },
                "backfill_cursors": cursors,
            }
        )


class AdminOutboxRetryView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, outbox_id: UUID) -> Response:
        try:
            entry = retry_dead_letter_event(outbox_id=outbox_id)
        except LearningOutboxEvent.DoesNotExist as exc:
            raise NotFound("Dead-letter outbox event not found.") from exc
        return Response(
            {
                "id": str(entry.pk),
                "status": entry.status,
                "attempts": entry.attempts,
                "next_attempt_at": entry.next_attempt_at.isoformat(),
            }
        )


class AdminQualityFlagListCreateView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        self.required_capability = (
            Capability.CONTENT_VIEW if request.method == "GET" else Capability.CONTENT_MANAGE
        )
        super().initial(request, *args, **kwargs)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        qs = ContentQualityFlag.objects.all().order_by("-created_at")
        status_filter = str(request.query_params.get("status", "")).strip()
        if status_filter:
            qs = qs.filter(status=status_filter)
        severity = str(request.query_params.get("severity", "")).strip()
        if severity:
            qs = qs.filter(severity=severity)
        reason_code = str(request.query_params.get("reason_code", "")).strip()
        if reason_code:
            qs = qs.filter(reason_code=reason_code)
        items = list(qs[:150])
        return Response({"items": [_serialize_quality_flag(item) for item in items]})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        raw_cv = data.get("content_version_id")
        cv_uuid = UUID(str(raw_cv)) if raw_cv else None
        raw_ir = data.get("linked_issue_report_id")
        linked_report = (
            QuestionIssueReport.objects.filter(pk=UUID(str(raw_ir))).first() if raw_ir else None
        )
        flag = create_quality_flag(
            actor=_user(request),
            target_type=str(
                data.get("target_type", ContentQualityFlag.TargetType.QUESTION_VERSION)
            ),
            target_id=str(data.get("target_id", "")),
            severity=str(data.get("severity", ContentQualityFlag.Severity.HIGH)),
            reason_code=str(
                data.get("reason_code", ContentQualityFlag.ReasonCode.FAULTY_ANSWER_KEY)
            ),
            notes=str(data.get("notes", "")),
            content_version_id=cv_uuid,
            linked_issue_report=linked_report,
        )
        return Response(_serialize_quality_flag(flag), status=status.HTTP_201_CREATED)


class AdminQualityFlagQuarantineView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, flag_id: UUID) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        try:
            result = quarantine_quality_flag(
                actor=_user(request),
                flag_id=flag_id,
                notes=str(data.get("notes", "")),
            )
        except ContentQualityFlag.DoesNotExist as exc:
            raise NotFound("Content quality flag not found.") from exc
        return Response(result)


class AdminQualityFlagResolveView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, flag_id: UUID) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        raw_new = data.get("resolved_new_version_id")
        new_uuid = UUID(str(raw_new)) if raw_new else None
        try:
            result = resolve_quality_flag(
                actor=_user(request),
                flag_id=flag_id,
                resolved_new_version_id=new_uuid,
                notes=str(data.get("notes", "")),
            )
        except ContentQualityFlag.DoesNotExist as exc:
            raise NotFound("Content quality flag not found.") from exc
        return Response(result)


class AdminQualityFlagDismissView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, flag_id: UUID) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        try:
            result = dismiss_quality_flag(
                actor=_user(request),
                flag_id=flag_id,
                notes=str(data.get("notes", "")),
            )
        except ContentQualityFlag.DoesNotExist as exc:
            raise NotFound("Content quality flag not found.") from exc
        return Response(result)


class AdminQuestionIssueReportsView(APIView):
    """Bridge view surfacing student QuestionIssueReports for 1-click quality flag creation."""

    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        reports = list(
            QuestionIssueReport.objects.select_related("attempt_question")
            .prefetch_related("quality_flags")
            .order_by("-created_at")[:100]
        )
        return Response(
            {
                "items": [
                    {
                        "id": str(r.pk),
                        "category": r.category,
                        "status": r.status,
                        "details": r.details[:400],
                        "attempt_question_id": str(r.attempt_question_id),
                        "question_version_id": str(r.attempt_question.question_version_id)
                        if r.attempt_question_id
                        else None,
                        "prompt_excerpt": (r.attempt_question.prompt or "")[:160]
                        if r.attempt_question_id
                        else "",
                        "linked_flags": [
                            {
                                "id": str(f.pk),
                                "status": f.status,
                                "quarantined_from_personalization": (
                                    f.quarantined_from_personalization
                                ),
                            }
                            for f in r.quality_flags.all()
                        ],
                        "created_at": r.created_at.isoformat(),
                    }
                    for r in reports
                ]
            }
        )
