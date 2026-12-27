from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Count, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability
from apps.audit.models import AuditRecord
from apps.audit.services import record_audit
from apps.content.models import CatalogSubject, LearningObject, LearningObjectVersion
from apps.entitlements.free_access import free_access_ends_at
from apps.entitlements.free_access_policy import (
    get_free_access_config,
    is_free_access_v1_enabled,
    resolve_free_past_exam_targets_for_subjects,
    resolve_free_sheet_ids_for_subjects,
)
from apps.entitlements.models import (
    FreeAccessEvent,
    FreePastExamRule,
    FreeSheetRule,
    SubjectFreeAccessPolicy,
)
from apps.questions.models import Question
from apps.subscriptions.models import Subscription


def _parse_optional_dt(value: Any, field: str) -> datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value if timezone.is_aware(value) else timezone.make_aware(value)
    if isinstance(value, str):
        parsed = parse_datetime(value)
        if parsed is None:
            raise ValidationError({field: ["Enter a valid ISO-8601 date/time."]})
        return parsed if timezone.is_aware(parsed) else timezone.make_aware(parsed)
    raise ValidationError({field: ["Enter a valid ISO-8601 date/time."]})


def _published_sheets_for_subject(subject: CatalogSubject) -> list[LearningObject]:
    if not subject.source_node_id or subject.source_node is None:
        return []
    path = subject.source_node.path
    return list(
        LearningObject.objects.filter(
            archived_at__isnull=True,
            published_version__isnull=False,
            published_version__content_type=LearningObjectVersion.ContentType.PDF,
        )
        .filter(
            Q(published_version__academic_node__path=path)
            | Q(published_version__academic_node__path__startswith=f"{path}/")
        )
        .select_related("published_version")
        .order_by("position", "published_version__title", "id")
    )


def _published_sheets_by_subject(
    subjects: list[CatalogSubject],
) -> dict[UUID, list[LearningObject]]:
    """Fetch published PDF sheets for all given subjects in one DB query."""
    path_to_subject_ids: dict[str, list[UUID]] = {}
    for subject in subjects:
        if subject.source_node_id and subject.source_node is not None:
            path_to_subject_ids.setdefault(subject.source_node.path, []).append(subject.id)
    result: dict[UUID, list[LearningObject]] = {subject.id: [] for subject in subjects}
    if not path_to_subject_ids:
        return result
    path_filter = Q()
    for path in path_to_subject_ids:
        path_filter |= Q(published_version__academic_node__path=path) | Q(
            published_version__academic_node__path__startswith=f"{path}/"
        )
    all_sheets = list(
        LearningObject.objects.filter(
            archived_at__isnull=True,
            published_version__isnull=False,
            published_version__content_type=LearningObjectVersion.ContentType.PDF,
        )
        .filter(path_filter)
        .select_related("published_version", "published_version__academic_node")
        .order_by("position", "published_version__title", "id")
    )
    for sheet in all_sheets:
        pv = sheet.published_version
        if pv is None or pv.academic_node is None:
            continue
        node_path = pv.academic_node.path
        for prefix, s_ids in path_to_subject_ids.items():
            if node_path == prefix or node_path.startswith(f"{prefix}/"):
                for sid in s_ids:
                    result[sid].append(sheet)
    return result


def _policy_snapshot(policy: SubjectFreeAccessPolicy | None) -> dict[str, Any]:
    if policy is None:
        return {
            "mode": SubjectFreeAccessPolicy.Mode.AUTOMATIC,
            "enabled": True,
            "past_years_enabled": True,
            "starts_at": None,
            "ends_at": None,
            "sheet_ids": [],
            "past_exam_rules": [],
        }
    return {
        "mode": policy.mode,
        "enabled": policy.enabled,
        "past_years_enabled": policy.past_years_enabled,
        "starts_at": policy.starts_at.isoformat() if policy.starts_at else None,
        "ends_at": policy.ends_at.isoformat() if policy.ends_at else None,
        "sheet_ids": [str(r.learning_object_id) for r in policy.sheet_rules.all()],
        "past_exam_rules": [
            {
                "id": str(r.id),
                "learning_object_id": str(r.learning_object_id) if r.learning_object_id else None,
                "quiz_id": str(r.quiz_id) if r.quiz_id else None,
                "exam_label": r.exam_label,
                "starts_at": r.starts_at.isoformat() if r.starts_at else None,
                "ends_at": r.ends_at.isoformat() if r.ends_at else None,
            }
            for r in policy.past_exam_rules.all()
        ],
    }


def _subject_payload(
    subject: CatalogSubject,
    policy: SubjectFreeAccessPolicy | None,
    effective_free_ids: set[UUID],
    past_targets: dict[str, set[Any]],
    sheets: list[LearningObject],
    q_counts: dict[UUID, int],
    exam_counts: dict[UUID, int],
) -> dict[str, Any]:
    rule_by_sheet = (
        {r.learning_object_id: r for r in policy.sheet_rules.all()} if policy is not None else {}
    )
    sheet_rows = []
    free_titles = []
    for idx, sheet in enumerate(sheets, start=1):
        version = sheet.published_version
        title = version.title if version else "Sheet"
        is_eff_free = sheet.id in effective_free_ids
        if is_eff_free:
            free_titles.append(title)
        rule = rule_by_sheet.get(sheet.id)
        sheet_rows.append(
            {
                "id": str(sheet.id),
                "number": idx,
                "position": sheet.position,
                "title": title,
                "is_effective_free": is_eff_free,
                "is_selected_rule": rule is not None,
                "rule_starts_at": rule.starts_at.isoformat() if rule and rule.starts_at else None,
                "rule_ends_at": rule.ends_at.isoformat() if rule and rule.ends_at else None,
                "question_count": q_counts.get(sheet.id, 0),
                "exam_question_count": exam_counts.get(sheet.id, 0),
                "is_free_past_exam": sheet.id in past_targets.get("learning_object_ids", set()),
            }
        )
    return {
        "subject_id": str(subject.id),
        "subject_title": subject.title,
        "material_slug": subject.material_slug,
        "program_code": subject.cohort.program.code,
        "program_name": subject.cohort.program.name_en,
        "cohort_code": subject.cohort.code,
        "cohort_name": subject.cohort.name_en,
        "policy": _policy_snapshot(policy),
        "sheets": sheet_rows,
        "preview": {
            "free_sheet_count": len(free_titles),
            "locked_sheet_count": max(0, len(sheet_rows) - len(free_titles)),
            "free_sheet_titles": free_titles,
            "free_past_exam_count": (
                len(past_targets.get("learning_object_ids", set()))
                + len(past_targets.get("quiz_ids", set()))
                + len(past_targets.get("exam_labels", set()))
            ),
        },
    }


class AdminFreeAccessSubjectsView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.SUBSCRIPTIONS_VIEW

    def get(self, request: Request) -> Response:
        q = (request.query_params.get("q") or "").strip().lower()
        program = (request.query_params.get("program") or "").strip()
        cohort = (request.query_params.get("cohort") or "").strip()
        status_filter = (request.query_params.get("status") or "").strip()

        qs = CatalogSubject.objects.filter(is_active=True).select_related(
            "cohort__program", "source_node"
        )
        if program:
            qs = qs.filter(cohort__program__code=program)
        if cohort:
            qs = qs.filter(cohort__code=cohort)
        subjects = list(
            qs.order_by("cohort__program__position", "cohort__position", "position", "title")
        )
        subject_ids = [s.id for s in subjects]
        policies = {
            p.subject_id: p
            for p in SubjectFreeAccessPolicy.objects.filter(
                subject_id__in=subject_ids
            ).prefetch_related("sheet_rules", "past_exam_rules")
        }
        free_map = resolve_free_sheet_ids_for_subjects(subjects)
        past_map = resolve_free_past_exam_targets_for_subjects(subjects)

        # Precompute sheet lists and question counts in bulk.
        sheets_by_subject = _published_sheets_by_subject(subjects)
        all_sheet_ids: list[UUID] = [
            lo.id for s_sheets in sheets_by_subject.values() for lo in s_sheets
        ]

        q_counts: dict[UUID, int] = {}
        exam_counts: dict[UUID, int] = {}
        if all_sheet_ids:
            for row in (
                Question.objects.filter(
                    retired_at__isnull=True,
                    published_version__isnull=False,
                    published_version__source_learning_object_id__in=all_sheet_ids,
                )
                .values(
                    "published_version__source_learning_object_id", "published_version__source_kind"
                )
                .annotate(total=Count("id"))
            ):
                lo_id = row["published_version__source_learning_object_id"]
                total = int(row["total"])
                q_counts[lo_id] = q_counts.get(lo_id, 0) + total
                if row["published_version__source_kind"] == "exam":
                    exam_counts[lo_id] = exam_counts.get(lo_id, 0) + total

        results = []
        for subject in subjects:
            policy = policies.get(subject.id)
            mode = policy.mode if policy else SubjectFreeAccessPolicy.Mode.AUTOMATIC
            enabled = policy.enabled if policy else True
            if status_filter == "enabled" and not enabled:
                continue
            if status_filter == "disabled" and enabled:
                continue
            if status_filter in {"automatic", "manual", "multiple"} and mode != status_filter:
                continue
            payload = _subject_payload(
                subject,
                policy,
                free_map.get(subject.id, set()),
                past_map.get(subject.id, {}),
                sheets_by_subject.get(subject.id, []),
                q_counts,
                exam_counts,
            )
            if q:
                haystack = " ".join(
                    [
                        payload["subject_title"],
                        payload["program_name"],
                        payload["cohort_name"],
                        *(s["title"] for s in payload["sheets"]),
                    ]
                ).lower()
                if q not in haystack:
                    continue
            results.append(payload)

        programs = sorted({(s.cohort.program.code, s.cohort.program.name_en) for s in subjects})
        cohorts = sorted({(s.cohort.code, s.cohort.name_en) for s in subjects})
        return Response(
            {
                "feature_enabled": is_free_access_v1_enabled(),
                "count": len(results),
                "filters": {
                    "programs": [{"code": c, "name": n} for c, n in programs],
                    "cohorts": [{"code": c, "name": n} for c, n in cohorts],
                },
                "results": results,
            }
        )


class AdminFreeAccessSubjectDetailView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.SUBSCRIPTIONS_MANAGE

    def put(self, request: Request, subject_id: UUID) -> Response:
        actor = request.user
        if not isinstance(actor, User):
            raise ValidationError("Authenticated administrator required.")
        subject = get_object_or_404(
            CatalogSubject.objects.select_related("cohort__program", "source_node"),
            pk=subject_id,
        )
        data = request.data if isinstance(request.data, dict) else {}
        mode = str(data.get("mode") or SubjectFreeAccessPolicy.Mode.AUTOMATIC)
        if mode not in SubjectFreeAccessPolicy.Mode.values:
            raise ValidationError({"mode": ["Choose automatic, manual, or multiple."]})
        enabled = bool(data.get("enabled", True))
        past_years_enabled = bool(data.get("past_years_enabled", True))
        starts_at = _parse_optional_dt(data.get("starts_at"), "starts_at")
        ends_at = _parse_optional_dt(data.get("ends_at"), "ends_at")
        if starts_at and ends_at and ends_at <= starts_at:
            raise ValidationError({"ends_at": ["End time must be after start time."]})
        reason = str(data.get("reason") or "").strip()[:240]
        confirm = bool(data.get("confirm", False))

        raw_sheet_ids = data.get("sheet_ids") or []
        if not isinstance(raw_sheet_ids, list):
            raise ValidationError({"sheet_ids": ["Provide a list of sheet IDs."]})
        valid_sheets = {s.id: s for s in _published_sheets_for_subject(subject)}
        selected_ids: list[UUID] = []
        for raw_id in raw_sheet_ids:
            try:
                parsed_id = UUID(str(raw_id))
            except ValueError as error:
                raise ValidationError({"sheet_ids": ["Invalid sheet UUID."]}) from error
            if parsed_id not in valid_sheets:
                raise ValidationError(
                    {"sheet_ids": ["Selected sheet must be a published sheet in this subject."]}
                )
            if parsed_id not in selected_ids:
                selected_ids.append(parsed_id)
        if mode == SubjectFreeAccessPolicy.Mode.MANUAL and len(selected_ids) > 1:
            selected_ids = selected_ids[:1]

        before_free_ids = resolve_free_sheet_ids_for_subjects([subject]).get(subject.id, set())

        # Compute prospective after_free_ids for warning before mutating.
        if not enabled:
            prospective_free: set[UUID] = set()
        elif mode == SubjectFreeAccessPolicy.Mode.AUTOMATIC:
            ordered = list(valid_sheets.keys())
            prospective_free = {ordered[0]} if ordered else set()
        else:
            prospective_free = set(selected_ids)

        lost_ids = before_free_ids - prospective_free
        if lost_ids and not confirm:
            return Response(
                {
                    "requires_confirmation": True,
                    "warning": "This change removes free access from previously free sheet(s).",
                    "lost_free_sheets": [
                        {
                            "id": str(sid),
                            "title": (
                                pv.title
                                if sid in valid_sheets
                                and (pv := valid_sheets[sid].published_version) is not None
                                else str(sid)
                            ),
                        }
                        for sid in lost_ids
                    ],
                },
                status=status.HTTP_200_OK,
            )

        with transaction.atomic():
            policy = (
                SubjectFreeAccessPolicy.objects.filter(subject=subject)
                .prefetch_related("sheet_rules", "past_exam_rules")
                .first()
            )
            previous_state = _policy_snapshot(policy)
            if policy is None:
                policy = SubjectFreeAccessPolicy.objects.create(
                    subject=subject,
                    mode=mode,
                    enabled=enabled,
                    past_years_enabled=past_years_enabled,
                    starts_at=starts_at,
                    ends_at=ends_at,
                    updated_by=actor,
                )
            else:
                policy.mode = mode
                policy.enabled = enabled
                policy.past_years_enabled = past_years_enabled
                policy.starts_at = starts_at
                policy.ends_at = ends_at
                policy.updated_by = actor
                policy.save()

            policy.sheet_rules.all().delete()
            for sid in selected_ids:
                FreeSheetRule.objects.create(
                    policy=policy,
                    learning_object_id=sid,
                    created_by=actor,
                )

            if "past_exam_rules" in data and isinstance(data["past_exam_rules"], list):
                from apps.assessments.models import Quiz

                subject_path = subject.source_node.path if subject.source_node else ""
                policy.past_exam_rules.all().delete()
                for entry in data["past_exam_rules"]:
                    if not isinstance(entry, dict):
                        continue
                    lo_raw = entry.get("learning_object_id") or None
                    quiz_raw = entry.get("quiz_id") or None
                    label = str(entry.get("exam_label") or "").strip()[:120]
                    if not lo_raw and not quiz_raw and not label:
                        continue
                    lo_uuid = None
                    quiz_uuid = None
                    if lo_raw:
                        try:
                            lo_uuid = UUID(str(lo_raw))
                        except ValueError as error:
                            raise ValidationError(
                                {"past_exam_rules": ["Invalid past-exam sheet UUID."]}
                            ) from error
                        if lo_uuid not in valid_sheets:
                            raise ValidationError(
                                {
                                    "past_exam_rules": [
                                        "Past-exam sheet must belong to this subject."
                                    ]
                                }
                            )
                    if quiz_raw:
                        try:
                            quiz_uuid = UUID(str(quiz_raw))
                        except ValueError as error:
                            raise ValidationError(
                                {"past_exam_rules": ["Invalid past-exam quiz UUID."]}
                            ) from error
                        quiz_obj = (
                            Quiz.objects.select_related("published_version__academic_node")
                            .filter(pk=quiz_uuid, published_version__isnull=False)
                            .first()
                        )
                        quiz_path = (
                            quiz_obj.published_version.academic_node.path
                            if quiz_obj and quiz_obj.published_version
                            else ""
                        )
                        if not quiz_obj or (
                            subject_path
                            and quiz_path != subject_path
                            and not quiz_path.startswith(f"{subject_path}/")
                        ):
                            raise ValidationError(
                                {"past_exam_rules": ["Past-exam quiz must belong to this subject."]}
                            )
                    FreePastExamRule.objects.create(
                        policy=policy,
                        learning_object_id=lo_uuid,
                        quiz_id=quiz_uuid,
                        exam_label=label,
                        starts_at=_parse_optional_dt(entry.get("starts_at"), "past_exam.starts_at"),
                        ends_at=_parse_optional_dt(entry.get("ends_at"), "past_exam.ends_at"),
                        created_by=actor,
                    )

            policy = SubjectFreeAccessPolicy.objects.prefetch_related(
                "sheet_rules", "past_exam_rules"
            ).get(pk=policy.pk)
            new_state = _policy_snapshot(policy)
            record_audit(
                actor=actor,
                action="administration.free_access.policy_updated",
                domain="free_access",
                target_type="catalog_subject",
                target_id=str(subject.id),
                reason=reason or "Updated subject free access policy",
                source="admin",
                previous_state=previous_state,
                new_state=new_state,
                metadata={"subject_title": subject.title, "lost_free_count": len(lost_ids)},
            )

        free_ids = resolve_free_sheet_ids_for_subjects([subject]).get(subject.id, set())
        past_targets = resolve_free_past_exam_targets_for_subjects([subject]).get(subject.id, {})
        return Response(
            _subject_payload(
                subject,
                policy,
                free_ids,
                past_targets,
                list(valid_sheets.values()),
                {},
                {},
            )
        )


class AdminFreeAccessBulkView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.SUBSCRIPTIONS_MANAGE

    def post(self, request: Request) -> Response:
        actor = request.user
        if not isinstance(actor, User):
            raise ValidationError("Authenticated administrator required.")
        data = request.data if isinstance(request.data, dict) else {}
        action = str(data.get("action") or "").strip()
        if action not in {
            "enable",
            "disable",
            "set_automatic",
            "enable_past_years",
            "disable_past_years",
        }:
            raise ValidationError({"action": ["Unsupported bulk action."]})
        raw_ids = data.get("subject_ids") or []
        if not isinstance(raw_ids, list) or not raw_ids:
            raise ValidationError({"subject_ids": ["Select at least one subject."]})
        confirm = bool(data.get("confirm", False))
        if action in {"disable", "disable_past_years"} and not confirm:
            return Response(
                {
                    "requires_confirmation": True,
                    "warning": (
                        f"Bulk '{action}' will affect {len(raw_ids)} subject(s). "
                        "Confirm to proceed."
                    ),
                    "affected_count": len(raw_ids),
                }
            )
        reason = str(data.get("reason") or "").strip()[:240]
        subjects = list(CatalogSubject.objects.filter(id__in=raw_ids, is_active=True))
        updated_ids: list[str] = []
        with transaction.atomic():
            for subject in subjects:
                policy, _ = SubjectFreeAccessPolicy.objects.get_or_create(subject=subject)
                if action == "enable":
                    policy.enabled = True
                elif action == "disable":
                    policy.enabled = False
                elif action == "set_automatic":
                    policy.mode = SubjectFreeAccessPolicy.Mode.AUTOMATIC
                    policy.enabled = True
                elif action == "enable_past_years":
                    policy.past_years_enabled = True
                elif action == "disable_past_years":
                    policy.past_years_enabled = False
                policy.updated_by = actor
                policy.save()
                updated_ids.append(str(subject.id))
            record_audit(
                actor=actor,
                action=f"administration.free_access.bulk_{action}",
                domain="free_access",
                target_type="catalog_subject_batch",
                target_id=f"batch:{len(updated_ids)}",
                reason=reason or f"Bulk free access action: {action}",
                source="admin",
                new_state={"action": action, "subject_ids": updated_ids},
            )
        return Response({"updated_count": len(updated_ids), "subject_ids": updated_ids})


class AdminFreeAccessConfigView(APIView):
    permission_classes = [HasOperationalCapability]

    def get_permissions(self) -> list[Any]:
        self.required_capability = (
            Capability.SUBSCRIPTIONS_VIEW
            if self.request.method == "GET"
            else Capability.SUBSCRIPTIONS_MANAGE
        )
        return list(super().get_permissions())

    def get(self, request: Request) -> Response:
        config = get_free_access_config()
        return Response(
            {
                "feature_enabled": is_free_access_v1_enabled(),
                "written_ai_enabled": config.written_ai_enabled,
                "written_ai_per_user_daily_limit": config.written_ai_per_user_daily_limit,
                "written_ai_global_daily_limit": config.written_ai_global_daily_limit,
                "written_ai_cost_millicents_per_call": config.written_ai_cost_millicents_per_call,
                "updated_at": config.updated_at.isoformat(),
            }
        )

    def put(self, request: Request) -> Response:
        actor = request.user
        if not isinstance(actor, User):
            raise ValidationError("Authenticated administrator required.")
        data = request.data if isinstance(request.data, dict) else {}
        config = get_free_access_config()
        previous = {
            "written_ai_enabled": config.written_ai_enabled,
            "written_ai_per_user_daily_limit": config.written_ai_per_user_daily_limit,
            "written_ai_global_daily_limit": config.written_ai_global_daily_limit,
            "written_ai_cost_millicents_per_call": config.written_ai_cost_millicents_per_call,
        }
        if "written_ai_enabled" in data:
            config.written_ai_enabled = bool(data["written_ai_enabled"])
        for field in (
            "written_ai_per_user_daily_limit",
            "written_ai_global_daily_limit",
            "written_ai_cost_millicents_per_call",
        ):
            if field in data:
                val = int(data[field])
                if val < 0:
                    raise ValidationError({field: ["Must be zero or greater."]})
                setattr(config, field, val)
        config.updated_by = actor
        config.save()
        new_state = {
            "written_ai_enabled": config.written_ai_enabled,
            "written_ai_per_user_daily_limit": config.written_ai_per_user_daily_limit,
            "written_ai_global_daily_limit": config.written_ai_global_daily_limit,
            "written_ai_cost_millicents_per_call": config.written_ai_cost_millicents_per_call,
        }
        record_audit(
            actor=actor,
            action="administration.free_access.config_updated",
            domain="free_access",
            target_type="free_access_config",
            target_id="1",
            reason=str(data.get("reason") or "Updated Free Access written AI limits")[:240],
            source="admin",
            previous_state=previous,
            new_state=new_state,
        )
        return Response({"feature_enabled": is_free_access_v1_enabled(), **new_state})


class AdminFreeAccessAnalyticsView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.ANALYTICS_VIEW

    def get(self, request: Request) -> Response:
        now = timezone.now()
        days = min(365, max(1, int(request.query_params.get("days", 30))))
        since = now - timedelta(days=days)

        active_students = list(
            User.objects.filter(is_active=True, status=User.Status.ACTIVE)
            .select_related("cohort__program")
            .only("id", "cohort_id", "cohort__program__code")
        )
        live_subs = {
            sub.account.primary_user_id: sub.status
            for sub in Subscription.objects.filter(
                status__in=(
                    Subscription.Status.TRIALING,
                    Subscription.Status.ACTIVE,
                    Subscription.Status.GRACE,
                )
            ).select_related("account")
        }
        tier_counts = {"free": 0, "free_access_window": 0, "trialing": 0, "paid": 0}
        for student in active_students:
            if free_access_ends_at(student, now) is not None:
                tier_counts["free_access_window"] += 1
            elif student.id in live_subs:
                sub_status = live_subs[student.id]
                if sub_status == Subscription.Status.TRIALING:
                    tier_counts["trialing"] += 1
                else:
                    tier_counts["paid"] += 1
            else:
                tier_counts["free"] += 1

        subjects = list(CatalogSubject.objects.filter(is_active=True).select_related("source_node"))
        free_map = resolve_free_sheet_ids_for_subjects(subjects, at=now)
        free_sheets_count = sum(len(ids) for ids in free_map.values())

        window_events = FreeAccessEvent.objects.filter(created_at__gte=since)
        free_only_events = window_events.filter(access_tier=FreeAccessEvent.AccessTier.FREE)

        active_free_users_count = free_only_events.values("user_id").distinct().count()
        study_sessions_count = free_only_events.filter(
            event_type=FreeAccessEvent.EventType.STUDY_SESSION
        ).count()
        questions_answered_count = free_only_events.filter(
            event_type=FreeAccessEvent.EventType.QUESTION_ANSWERED
        ).count()
        locked_attempts_count = free_only_events.filter(
            event_type=FreeAccessEvent.EventType.LOCKED_ATTEMPT
        ).count()
        paywall_opens_count = free_only_events.filter(
            event_type=FreeAccessEvent.EventType.PAYWALL_OPENED
        ).count()

        conversions = list(
            window_events.filter(event_type=FreeAccessEvent.EventType.CONVERTED_TO_PAID)
        )
        converted_user_ids = {ev.user_id for ev in conversions}
        converted_count = len(converted_user_ids)
        denom = max(active_free_users_count, converted_count)
        conversion_rate = round((converted_count / denom) * 100, 2) if denom > 0 else 0.0

        durations_hours: list[float] = []
        for ev in conversions:
            first_raw = (ev.metadata or {}).get("first_free_at")
            if isinstance(first_raw, str):
                first_dt = parse_datetime(first_raw)
                if first_dt is not None:
                    delta = (ev.created_at - first_dt).total_seconds() / 3600.0
                    if delta >= 0:
                        durations_hours.append(delta)
        avg_hours_to_conversion = (
            round(sum(durations_hours) / len(durations_hours), 2) if durations_hours else None
        )

        written_ai_agg = free_only_events.filter(
            event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED
        ).aggregate(calls=Count("id"), cost_millicents=Sum("cost_millicents"))
        written_ai_calls = int(written_ai_agg["calls"] or 0)
        written_ai_cost_millicents = int(written_ai_agg["cost_millicents"] or 0)

        top_subjects = list(
            free_only_events.filter(subject__isnull=False)
            .values("subject_id", "subject__title")
            .annotate(events=Count("id"), unique_users=Count("user_id", distinct=True))
            .order_by("-events")[:10]
        )

        return Response(
            {
                "window_days": days,
                "feature_enabled": is_free_access_v1_enabled(),
                "free_users_count": tier_counts["free"],
                "active_free_users_count": active_free_users_count,
                "free_sheets_count": free_sheets_count,
                "free_study_sessions_count": study_sessions_count,
                "free_questions_answered_count": questions_answered_count,
                "locked_attempts_count": locked_attempts_count,
                "paywall_opens_count": paywall_opens_count,
                "converted_users_count": converted_count,
                "conversion_rate_percent": conversion_rate,
                "avg_hours_to_conversion": avg_hours_to_conversion,
                "written_ai_graded_count": written_ai_calls,
                "written_ai_cost_usd": round(written_ai_cost_millicents / 100_000, 4),
                "tier_breakdown": tier_counts,
                "top_free_subjects": [
                    {
                        "subject_id": str(row["subject_id"]),
                        "subject_title": row["subject__title"],
                        "events": row["events"],
                        "unique_users": row["unique_users"],
                    }
                    for row in top_subjects
                ],
            }
        )


class AdminFreeAccessAuditView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.SUBSCRIPTIONS_VIEW

    def get(self, request: Request) -> Response:
        logs = (
            AuditRecord.objects.filter(domain="free_access")
            .select_related("actor")
            .order_by("-occurred_at")[:50]
        )
        return Response(
            {
                "results": [
                    {
                        "id": str(log.id),
                        "action": log.action,
                        "actor_email": log.actor.email if log.actor else None,
                        "target_type": log.target_type,
                        "target_id": log.target_id,
                        "reason": log.reason,
                        "previous_state": log.previous_state,
                        "new_state": log.new_state,
                        "metadata": log.metadata,
                        "created_at": log.occurred_at.isoformat(),
                    }
                    for log in logs
                ]
            }
        )
