"""P2 Lock-in Intelligence REST APIs: Decisions, StudyPlanAdapter, Bundles, Starmo & Admin 3.0."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Max
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import NotAuthenticated, NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability, has_operational_capability
from apps.audit.models import AuditRecord
from apps.content.editions import EDITIONS, VIEWS
from apps.content.models import LearningObject
from apps.content.reader_page import resolve_reader_page
from apps.entitlements.services import entitlement_decision
from apps.knowledge.mapping_services import mapping_coverage_report
from apps.knowledge.models import ContentAnchor
from apps.study_plans.intelligence_adapter import (
    apply_plan_patch,
    propose_plan_patch,
    rollback_plan_patch,
    serialize_patch_proposal,
)
from apps.study_plans.v3_models import PlanPatchProposal
from apps.system_configuration.models import ConfigurationEntry

from .backfill import ALL_BACKFILL_SOURCES, run_historical_backfill
from .bundles import (
    admin_bundle_analytics,
    assemble_personal_bundle,
    complete_bundle_item,
    get_authorized_personal_bundle,
    validate_shared_bundle_zero_pii,
)
from .decision_engine import (
    admin_p2_decision_analytics,
    compute_adaptive_strategy_profile,
    respond_to_intervention,
    run_decision_engine_for_user,
)
from .flags import (
    FLAG_DEPENDENCIES,
    all_intelligence_flags_status,
    bump_shared_flag_epoch,
    clear_flag_cache,
    is_flag_enabled,
)
from .models import (
    BackfillJobCursor,
    DecisionPolicyVersion,
    DirtyConceptQueue,
    Intervention,
    PersonalBundle,
    SharedBundleCache,
    StrategyOutcomeRecord,
    default_decision_policy_config,
)
from .outbox import outbox_observability_snapshot
from .privacy import get_or_create_memory_profile
from .sheet_chat import respond_to_reader_page
from .starmo import (
    build_starmo_context_packet,
    execute_starmo_typed_action,
    record_proactive_nudge_surfaced,
    route_starmo_deterministic_message,
)


def _user(request: Request) -> User:
    user = request.user
    if not isinstance(user, User):
        raise NotAuthenticated()
    return user


def _has_premium(user: User) -> bool:
    return bool(entitlement_decision(user=user, entitlement_code="content.premium").allowed)


def _require_premium(user: User) -> None:
    if not _has_premium(user):
        raise PermissionDenied(
            "Full subscription (`content.premium`) is required for Lock-in Intelligence features."
        )


def _serialize_intervention(iv: Intervention) -> dict[str, Any]:
    raw_payload = dict(iv.payload or {})
    return {
        "id": str(iv.pk),
        "concept_id": str(iv.concept_id),
        "concept_key": iv.concept.canonical_key,
        "concept_title_en": iv.concept.title_en,
        "concept_title_ar": iv.concept.title_ar,
        "intervention_type": iv.intervention_type,
        "goal": iv.goal,
        "channel": iv.channel,
        "status": iv.status,
        "priority_score": iv.priority_score,
        "score_breakdown": iv.decision.score_breakdown if iv.decision_id else {},
        "title_en": iv.title_en,
        "title_ar": iv.title_ar,
        "body_en": iv.body_en,
        "body_ar": iv.body_ar,
        "payload": raw_payload,
        "baseline_score": iv.baseline_score,
        "post_score": iv.post_score,
        "effectiveness_delta": iv.effectiveness_delta,
        "unseen_verified_at": (
            iv.unseen_verified_at.isoformat() if iv.unseen_verified_at else None
        ),
        "verification_due_at": (
            iv.verification_due_at.isoformat() if iv.verification_due_at else None
        ),
        "cooldown_until": iv.cooldown_until.isoformat() if iv.cooldown_until else None,
        "snoozed_until": iv.snoozed_until.isoformat() if iv.snoozed_until else None,
        "responded_at": iv.responded_at.isoformat() if iv.responded_at else None,
        "verified_at": iv.verified_at.isoformat() if iv.verified_at else None,
        "created_at": iv.created_at.isoformat(),
    }


# ---------------------------------------------------------------------------
# Student WP-04 Recommendations & Adaptive Strategy APIs
# ---------------------------------------------------------------------------


class StudentRecommendationsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        profile = get_or_create_memory_profile(user)

        if (
            request.query_params.get("evaluate") in ("1", "true", "yes")
            and is_flag_enabled("smart_recovery_v1")
            and profile.personalization_enabled
        ):
            run_decision_engine_for_user(user=user, limit=25)

        if not profile.personalization_enabled:
            return Response(
                {
                    "enabled": is_flag_enabled("smart_recovery_v1"),
                    "personalization_enabled": False,
                    "has_active_subscription": True,
                    "subscription_tier": "full",
                    "items": [],
                }
            )

        status_filter = request.query_params.get("status", "").strip()
        raw_limit = request.query_params.get("limit", "30").strip()
        try:
            limit = max(1, min(int(raw_limit), 30))
        except ValueError:
            limit = 30

        qs = (
            Intervention.objects.select_related("concept", "decision")
            .filter(user=user, memory_epoch=int(user.memory_epoch))
            .order_by("-priority_score", "-created_at")
        )
        if status_filter:
            qs = qs.filter(status=status_filter)
        else:
            qs = qs.filter(
                status__in=(
                    Intervention.Status.PROPOSED,
                    Intervention.Status.ACCEPTED,
                    Intervention.Status.SNOOZED,
                    Intervention.Status.VERIFIED,
                )
            ).exclude(status=Intervention.Status.SNOOZED, snoozed_until__gt=timezone.now())

        scoped = False
        scope_fallback = False
        scoped_concept_ids: set[UUID] = set()
        sheet_raw = request.query_params.get("sheet_id", "").strip()
        subject_raw = request.query_params.get("subject_id", "").strip()
        if sheet_raw:
            try:
                sheet_uuid = UUID(sheet_raw)
                scoped = True
                lo = (
                    LearningObject.objects.filter(pk=sheet_uuid)
                    .only("published_version_id")
                    .first()
                )
                if lo is not None and lo.published_version_id is not None:
                    scoped_concept_ids.update(
                        ContentAnchor.objects.filter(
                            content_version_id=lo.published_version_id,
                            status=ContentAnchor.Status.ACTIVE,
                            review_status=ContentAnchor.ReviewStatus.APPROVED,
                        ).values_list("concept_id", flat=True)
                    )
            except ValueError:
                pass
        elif subject_raw:
            try:
                subject_uuid = UUID(subject_raw)
                scoped = True
                scoped_concept_ids.update(
                    ContentAnchor.objects.filter(
                        academic_node_id=subject_uuid,
                        status=ContentAnchor.Status.ACTIVE,
                        review_status=ContentAnchor.ReviewStatus.APPROVED,
                    ).values_list("concept_id", flat=True)
                )
            except ValueError:
                pass

        if scoped:
            scoped_rows = list(qs.filter(concept_id__in=scoped_concept_ids)[:limit])
            if scoped_rows:
                items = [_serialize_intervention(iv) for iv in scoped_rows]
            else:
                scope_fallback = True
                items = [_serialize_intervention(iv) for iv in qs[:limit]]
        else:
            items = [_serialize_intervention(iv) for iv in qs[:limit]]

        return Response(
            {
                "enabled": is_flag_enabled("smart_recovery_v1"),
                "personalization_enabled": True,
                "has_active_subscription": True,
                "subscription_tier": "full",
                "scoped": scoped,
                "scope_fallback": scope_fallback,
                "items": items,
            }
        )


def _parse_int_field(raw: Any, field: str, *, default: int | None = None) -> int | None:
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool):
        raise ValidationError({field: f"Invalid integer for {field}."})
    try:
        return int(raw)
    except (TypeError, ValueError) as exc:
        raise ValidationError({field: f"Invalid integer for {field}."}) from exc


def _parse_uuid_field(raw: Any, field: str) -> UUID | None:
    if raw is None or raw == "":
        return None
    try:
        return UUID(str(raw))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ValidationError({field: f"Invalid UUID for {field}."}) from exc


def _plan_patch_mutations_enabled() -> bool:
    from django.conf import settings

    return bool(getattr(settings, "INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED", False))


def _require_plan_patch_mutations_enabled() -> None:
    if not _plan_patch_mutations_enabled():
        raise PermissionDenied(
            "Study Plan patch mutations are disabled in recommendation-only mode."
        )


class StudentRecommendationRespondView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, intervention_id: UUID) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        action = str(body.get("action", "")).strip()
        snooze_hours = _parse_int_field(body.get("snooze_hours", 24), "snooze_hours", default=24)
        if snooze_hours is None:
            raise ValidationError({"snooze_hours": "An integer is required."})
        try:
            iv = respond_to_intervention(
                user=user,
                intervention_id=intervention_id,
                action=action,
                snooze_hours=snooze_hours,
            )
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        except LookupError as exc:
            raise NotFound(str(exc)) from exc
        except ValueError as exc:
            raise ValidationError({"action": str(exc)}) from exc

        return Response(_serialize_intervention(iv))


class StudentAdaptiveStrategyView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        return Response(compute_adaptive_strategy_profile(user=user))


class StudentAdaptiveStrategyResetView(APIView):
    """Privacy reset for Adaptive Strategy records (accessible post-expiry & flag-independently)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        deleted, _ = StrategyOutcomeRecord.objects.filter(user=user).delete()
        return Response(
            {
                "ok": True,
                "deleted_strategy_records": deleted,
                "profile": compute_adaptive_strategy_profile(user=user),
            }
        )


# ---------------------------------------------------------------------------
# Student WP-05B Deterministic PersonalBundle APIs
# ---------------------------------------------------------------------------


class StudentPersonalBundleListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        """List student's PersonalBundles (always accessible post-expiry for metadata/progress)."""
        user = _user(request)
        bundles = list(
            PersonalBundle.objects.select_related("concept")
            .filter(user=user, memory_epoch=int(user.memory_epoch))
            .order_by("-created_at")[:30]
        )
        return Response(
            {
                "enabled": is_flag_enabled("personal_bundle_deterministic"),
                "has_intelligence_entitlement": _has_premium(user),
                "items": [
                    {
                        "id": str(b.pk),
                        "concept_id": str(b.concept_id),
                        "concept_key": b.concept.canonical_key,
                        "concept_title_en": b.concept.title_en,
                        "concept_title_ar": b.concept.title_ar,
                        "tier": b.tier,
                        "status": b.status,
                        "invalidation_reason": b.invalidation_reason,
                        "title_en": b.title_en,
                        "title_ar": b.title_ar,
                        "estimated_minutes": b.estimated_minutes,
                        "effectiveness_delta": b.effectiveness_delta,
                        "created_at": b.created_at.isoformat(),
                    }
                    for b in bundles
                ],
            }
        )

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        concept_id_raw = body.get("concept_id")
        if not concept_id_raw:
            raise ValidationError({"concept_id": "concept_id is required."})
        try:
            cid = UUID(str(concept_id_raw))
            iv_id = UUID(str(body["intervention_id"])) if body.get("intervention_id") else None
        except ValueError as exc:
            raise ValidationError({"detail": "Invalid UUID supplied."}) from exc

        trigger = str(body.get("trigger", PersonalBundle.AssemblyTrigger.ON_DEMAND))
        if trigger not in PersonalBundle.AssemblyTrigger.values:
            trigger = PersonalBundle.AssemblyTrigger.ON_DEMAND

        try:
            bundle = assemble_personal_bundle(
                user=user,
                concept_id=cid,
                intervention_id=iv_id,
                trigger=trigger,
            )
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        except ValueError as exc:
            raise ValidationError({"detail": str(exc)}) from exc

        return Response(bundle, status=status.HTTP_201_CREATED)


class StudentPersonalBundleDetailView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, bundle_id: UUID) -> Response:
        user = _user(request)
        try:
            return Response(get_authorized_personal_bundle(user=user, bundle_id=bundle_id))
        except LookupError as exc:
            raise NotFound(str(exc)) from exc


class StudentPersonalBundleItemCompleteView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, bundle_id: UUID, item_id: UUID) -> Response:
        user = _user(request)
        try:
            return Response(complete_bundle_item(user=user, bundle_id=bundle_id, item_id=item_id))
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        except LookupError as exc:
            raise NotFound(str(exc)) from exc


# ---------------------------------------------------------------------------
# Student WP-05 StudyPlanAdapter Patch APIs
# ---------------------------------------------------------------------------


class StudentPlanPatchListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        rows = PlanPatchProposal.objects.filter(user=user).order_by("-created_at")[:20]
        return Response(
            {
                "has_intelligence_entitlement": _has_premium(user),
                "plan_patch_mutations_enabled": _plan_patch_mutations_enabled(),
                "items": [serialize_patch_proposal(p) for p in rows],
            }
        )

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        _require_plan_patch_mutations_enabled()
        if not is_flag_enabled("smart_recovery_v1"):
            raise PermissionDenied("smart_recovery_v1 feature flag is disabled.")
        body = request.data if isinstance(request.data, dict) else {}
        patch_type = str(body.get("patch_type", PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK))
        if patch_type not in PlanPatchProposal.PatchType.values:
            raise ValidationError({"patch_type": "Invalid patch_type."})
        title = str(body.get("title", "Smart recovery task")).strip() or "Smart recovery task"
        est_m = _parse_int_field(body.get("estimated_minutes", 15), "estimated_minutes", default=15)
        if est_m is None:
            raise ValidationError({"estimated_minutes": "An integer is required."})
        proposal = propose_plan_patch(
            user=user,
            patch_type=patch_type,
            title=title,
            estimated_minutes=est_m,
            plan_id=_parse_uuid_field(body.get("plan_id"), "plan_id"),
            source_intervention_id=_parse_uuid_field(
                body.get("source_intervention_id"), "source_intervention_id"
            ),
            sheet_id=_parse_uuid_field(body.get("sheet_id"), "sheet_id"),
            catalog_subject_id=_parse_uuid_field(
                body.get("catalog_subject_id"), "catalog_subject_id"
            ),
            canonical_key=str(body.get("canonical_key", "")).strip() or None,
            client_request_id=_parse_uuid_field(body.get("client_request_id"), "client_request_id"),
        )
        return Response(proposal, status=status.HTTP_201_CREATED)


class StudentPlanPatchApplyView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, proposal_id: UUID) -> Response:
        user = _user(request)
        _require_premium(user)
        _require_plan_patch_mutations_enabled()
        body = request.data if isinstance(request.data, dict) else {}
        token = str(body.get("confirm_token", "")).strip()
        exp_rev = _parse_int_field(body.get("expected_revision"), "expected_revision", default=None)
        result = apply_plan_patch(
            user=user,
            proposal_id=proposal_id,
            confirm_token=token,
            expected_revision=exp_rev,
        )
        return Response(result)


class StudentPlanPatchRollbackView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, proposal_id: UUID) -> Response:
        user = _user(request)
        _require_premium(user)
        _require_plan_patch_mutations_enabled()
        return Response(rollback_plan_patch(user=user, proposal_id=proposal_id))


# ---------------------------------------------------------------------------
# Student WP-06 Unified Starmo & Starsea APIs ($0 AI in P2)
# ---------------------------------------------------------------------------


class StudentStarmoContextView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        activity = str(request.query_params.get("active_activity", "idle")).strip().lower()
        doc_raw = request.query_params.get("document_id", "").strip()
        doc_id: UUID | None = None
        if doc_raw:
            try:
                doc_id = UUID(doc_raw)
            except ValueError:
                doc_id = None
        try:
            return Response(
                build_starmo_context_packet(
                    user=user,
                    active_activity=activity,
                    document_id=doc_id,
                )
            )
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc


class StudentStarmoActionView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        action = str(body.get("action", "")).strip()
        args = body.get("args") if isinstance(body.get("args"), dict) else {}
        try:
            return Response(execute_starmo_typed_action(user=user, action=action, args=args))
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        except LookupError as exc:
            raise NotFound(str(exc)) from exc
        except ValueError as exc:
            raise ValidationError({"detail": str(exc)}) from exc


class ReaderChatInput(serializers.Serializer[Any]):
    message = serializers.CharField(max_length=1600)
    document_id = serializers.UUIDField()
    version_id = serializers.UUIDField()
    file_id = serializers.UUIDField()
    edition = serializers.ChoiceField(choices=EDITIONS)
    view = serializers.ChoiceField(choices=VIEWS)
    page = serializers.IntegerField(min_value=1)
    companion = serializers.ChoiceField(choices=("starmo", "starsea"), default="starmo")
    language = serializers.ChoiceField(choices=("en", "ar"), default="en")
    thread_token = serializers.CharField(max_length=18_000, required=False, allow_blank=True)


class StudentStarmoMessageView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        if body.get("surface") == "sheet_chat" or "document_id" in body:
            serializer = ReaderChatInput(data=body)
            serializer.is_valid(raise_exception=True)
            data = serializer.validated_data
            source = resolve_reader_page(
                user=user,
                document_id=data["document_id"],
                version_id=data["version_id"],
                file_id=data["file_id"],
                edition=data["edition"],
                view=data["view"],
                page=data["page"],
            )
            message = data["message"]
            language = "ar" if any("\u0600" <= char <= "\u06ff" for char in message) else "en"
            if not any(char.isalpha() for char in message):
                language = data["language"]
            return Response(
                respond_to_reader_page(
                    user=user,
                    source=source,
                    message=message,
                    language=language,
                    companion=data["companion"],
                    thread_token=data.get("thread_token", ""),
                ),
                headers={"Cache-Control": "private, no-store"},
            )
        try:
            return Response(
                route_starmo_deterministic_message(
                    user=user,
                    message=str(body.get("message", "")),
                    companion=str(body.get("companion", "starmo")),
                )
            )
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        except ValueError as exc:
            raise ValidationError({"message": str(exc)}) from exc


class StudentStarmoNudgeSurfaceView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        iv_raw = body.get("intervention_id")
        iv_id: UUID | None = None
        if iv_raw:
            try:
                iv_id = UUID(str(iv_raw))
            except ValueError as exc:
                raise ValidationError({"intervention_id": "Invalid UUID."}) from exc
        surface = str(body.get("surface", "study_companion")).strip()[:32]
        activity = str(body.get("active_activity", "idle")).strip().lower()
        try:
            return Response(
                record_proactive_nudge_surfaced(
                    user=user,
                    intervention_id=iv_id,
                    surface=surface,
                    active_activity=activity,
                )
            )
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc


# ---------------------------------------------------------------------------
# Admin 3.0 Decision Engine, Policy Versioning, Bundles & 7-Flag DAG APIs
# ---------------------------------------------------------------------------


def _serialize_policy(pol: DecisionPolicyVersion) -> dict[str, Any]:
    return {
        "id": str(pol.pk),
        "version_number": pol.version_number,
        "status": pol.status,
        "config": pol.config,
        "notes": pol.notes,
        "published_at": pol.published_at.isoformat() if pol.published_at else None,
        "created_at": pol.created_at.isoformat(),
        "updated_at": pol.updated_at.isoformat(),
    }


def _serialize_shared_bundle(sc: SharedBundleCache) -> dict[str, Any]:
    return {
        "id": str(sc.pk),
        "concept_id": str(sc.concept_id),
        "concept_key": sc.concept.canonical_key,
        "cache_key": sc.cache_key,
        "title_en": sc.title_en,
        "title_ar": sc.title_ar,
        "summary_en": sc.summary_en,
        "summary_ar": sc.summary_ar,
        "item_count": len(sc.item_blueprint or []),
        "manifest_checksum": sc.manifest_checksum,
        "status": sc.status,
        "hit_count": sc.hit_count,
        "approved_at": sc.approved_at.isoformat() if sc.approved_at else None,
        "updated_at": sc.updated_at.isoformat(),
    }


class AdminP2AnalyticsView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        """Zero-PII P2 operational analytics (zero P5 collective/instructor analytics)."""
        now = timezone.now()
        dirty_processing = DirtyConceptQueue.objects.filter(locked_until__gt=now).count()
        dirty_pending = DirtyConceptQueue.objects.exclude(locked_until__gt=now).count()
        oldest_dirty = (
            DirtyConceptQueue.objects.exclude(locked_until__gt=now)
            .order_by("dirty_since")
            .values_list("dirty_since", flat=True)
            .first()
        )
        oldest_dirty_lag = (
            round(max(0.0, (now - oldest_dirty).total_seconds()), 2) if oldest_dirty else 0.0
        )
        backfill_cursors = [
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
                "decision_engine": admin_p2_decision_analytics(),
                "decision_queue": {
                    "pending": dirty_pending,
                    "processing": dirty_processing,
                    "oldest_pending_lag_seconds": oldest_dirty_lag,
                },
                "personal_bundles": admin_bundle_analytics(),
                "outbox": outbox_observability_snapshot(),
                "mapping_coverage": mapping_coverage_report(unmapped_limit=10),
                "backfill_cursors": backfill_cursors,
                "supported_backfill_sources": list(ALL_BACKFILL_SOURCES),
                "ai_spend_microdollars": 0,
            }
        )


class AdminIntelligenceBackfillDryRunView(APIView):
    """Read-only backfill dry-run estimator for Admin 3.0 (never mutates student data)."""

    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        body = request.data if isinstance(request.data, dict) else {}
        raw_sources = body.get("sources")
        selected: list[str] | None = None
        if isinstance(raw_sources, list) and raw_sources:
            selected = [str(s).strip() for s in raw_sources if str(s).strip()]
            unknown = [s for s in selected if s not in ALL_BACKFILL_SOURCES]
            if unknown:
                raise ValidationError(
                    {"sources": f"Unsupported backfill source(s): {', '.join(unknown)}"}
                )
        raw_batch = body.get("batch_size", 100)
        try:
            batch_size = max(1, min(int(raw_batch), 200))
        except (TypeError, ValueError):
            batch_size = 100
        result = run_historical_backfill(
            sources=selected,
            batch_size=batch_size,
            max_batches=1,
            dry_run=True,
            bypass_flag_check=True,
        )
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.backfill.dry_run",
            target_type="intelligence_backfill",
            target_id=",".join(selected or list(ALL_BACKFILL_SOURCES))[:120],
            metadata={"dry_run": True, "batch_size": batch_size, "totals": result.get("totals")},
        )
        return Response(result)


class AdminDecisionPolicyListCreateView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        policies = DecisionPolicyVersion.objects.all().order_by("-version_number")[:30]
        return Response(
            {
                "defaults": default_decision_policy_config(),
                "items": [_serialize_policy(p) for p in policies],
            }
        )

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        if not has_operational_capability(actor, Capability.CONTENT_MANAGE):
            raise PermissionDenied("The required operational permission is not assigned.")
        body = request.data if isinstance(request.data, dict) else {}
        cfg_patch_raw = body.get("config")
        cfg_patch: dict[str, Any] = dict(cfg_patch_raw) if isinstance(cfg_patch_raw, dict) else {}
        notes = str(body.get("notes", "")).strip()
        merged: dict[str, Any] = {**default_decision_policy_config(), **cfg_patch}

        with transaction.atomic():
            max_ver = DecisionPolicyVersion.objects.aggregate(m=Max("version_number"))["m"] or 0
            pol = DecisionPolicyVersion.objects.create(
                version_number=int(max_ver) + 1,
                status=DecisionPolicyVersion.Status.DRAFT,
                config=merged,
                notes=notes,
                created_by=actor,
            )
            AuditRecord.objects.create(
                actor=actor,
                action="intelligence.decision_policy.created",
                target_type="decision_policy_version",
                target_id=str(pol.pk),
                metadata={"version_number": pol.version_number},
            )
        return Response(_serialize_policy(pol), status=status.HTTP_201_CREATED)


class AdminDecisionPolicyPublishView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, policy_id: UUID) -> Response:
        actor = _user(request)
        now = timezone.now()
        with transaction.atomic():
            pol = DecisionPolicyVersion.objects.select_for_update().filter(pk=policy_id).first()
            if pol is None:
                raise NotFound("Decision policy version not found.")
            DecisionPolicyVersion.objects.filter(
                status=DecisionPolicyVersion.Status.PUBLISHED
            ).exclude(pk=pol.pk).update(status=DecisionPolicyVersion.Status.ROLLED_BACK)
            pol.status = DecisionPolicyVersion.Status.PUBLISHED
            pol.published_by = actor
            pol.published_at = now
            pol.save(update_fields=["status", "published_by", "published_at", "updated_at"])
            AuditRecord.objects.create(
                actor=actor,
                action="intelligence.decision_policy.published",
                target_type="decision_policy_version",
                target_id=str(pol.pk),
                metadata={"version_number": pol.version_number},
            )
        return Response(_serialize_policy(pol))


class AdminSharedBundleListCreateView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        rows = SharedBundleCache.objects.select_related("concept").order_by("-updated_at")[:50]
        return Response({"items": [_serialize_shared_bundle(sc) for sc in rows]})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        if not has_operational_capability(actor, Capability.CONTENT_MANAGE):
            raise PermissionDenied("The required operational permission is not assigned.")
        body = request.data if isinstance(request.data, dict) else {}
        concept_id_raw = body.get("concept_id")
        cache_key = str(body.get("cache_key", "")).strip()
        if not concept_id_raw or not cache_key:
            raise ValidationError({"detail": "concept_id and cache_key are required."})
        blueprint = (
            body.get("item_blueprint") if isinstance(body.get("item_blueprint"), list) else []
        )
        manifest = (
            body.get("source_manifest") if isinstance(body.get("source_manifest"), list) else []
        )
        title_en = str(body.get("title_en", cache_key))[:200]
        title_ar = str(body.get("title_ar", cache_key))[:200]
        summary_en = str(body.get("summary_en", ""))
        summary_ar = str(body.get("summary_ar", ""))
        try:
            validate_shared_bundle_zero_pii(
                {
                    "title_en": title_en,
                    "title_ar": title_ar,
                    "summary_en": summary_en,
                    "summary_ar": summary_ar,
                    "item_blueprint": blueprint,
                    "source_manifest": manifest,
                }
            )
        except ValueError as exc:
            raise ValidationError({"pii_violation": str(exc)}) from exc

        sc = SharedBundleCache.objects.create(
            concept_id=UUID(str(concept_id_raw)),
            cache_key=cache_key[:128],
            title_en=title_en,
            title_ar=title_ar,
            summary_en=summary_en,
            summary_ar=summary_ar,
            item_blueprint=blueprint,
            source_manifest=manifest,
            status=SharedBundleCache.Status.DRAFT,
            created_by=actor,
        )
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.shared_bundle.created",
            target_type="shared_bundle_cache",
            target_id=str(sc.pk),
            metadata={"cache_key": sc.cache_key},
        )
        sc = SharedBundleCache.objects.select_related("concept").get(pk=sc.pk)
        return Response(_serialize_shared_bundle(sc), status=status.HTTP_201_CREATED)


class AdminSharedBundleReviewView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, cache_id: UUID) -> Response:
        actor = _user(request)
        body = request.data if isinstance(request.data, dict) else {}
        decision = str(body.get("status", "approved")).strip().lower()
        if decision not in (
            SharedBundleCache.Status.APPROVED,
            SharedBundleCache.Status.INVALIDATED,
        ):
            raise ValidationError({"status": "Must be 'approved' or 'invalidated'."})
        sc = SharedBundleCache.objects.select_related("concept").filter(pk=cache_id).first()
        if sc is None:
            raise NotFound("Shared bundle cache entry not found.")
        sc.status = decision
        if decision == SharedBundleCache.Status.APPROVED:
            sc.approved_by = actor
            sc.approved_at = timezone.now()
        sc.save(update_fields=["status", "approved_by", "approved_at", "updated_at"])
        AuditRecord.objects.create(
            actor=actor,
            action=f"intelligence.shared_bundle.{decision}",
            target_type="shared_bundle_cache",
            target_id=str(sc.pk),
            metadata={"cache_key": sc.cache_key},
        )
        return Response(_serialize_shared_bundle(sc))


class AdminIntelligenceFlagToggleView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        body = request.data if isinstance(request.data, dict) else {}
        flag_name = str(body.get("flag", "")).strip()
        if flag_name not in FLAG_DEPENDENCIES:
            raise ValidationError({"flag": f"Unknown intelligence flag '{flag_name}'."})
        enabled = body.get("enabled")
        if not isinstance(enabled, bool):
            raise ValidationError({"enabled": "Expected a JSON boolean."})
        reason = str(body.get("reason", "admin_3_0_flag_toggle")).strip()[:200]
        key = flag_name
        ConfigurationEntry.objects.update_or_create(
            key=key,
            defaults={
                "value_type": ConfigurationEntry.ValueType.BOOLEAN,
                "value": enabled,
                "updated_by": actor,
            },
        )
        clear_flag_cache()
        bump_shared_flag_epoch()
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.flag.toggled",
            target_type="configuration_entry",
            target_id=key,
            metadata={"flag": flag_name, "enabled": enabled, "reason": reason},
        )
        return Response({"ok": True, "flag": flag_name, "flags": all_intelligence_flags_status()})


class AdminIntelligenceEmergencyDisableView(APIView):
    permission_classes = [IsAuthenticated, HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        """Emergency kill switch disabling P2 (or all) intelligence flags cross-process."""
        actor = _user(request)
        body = request.data if isinstance(request.data, dict) else {}
        scope = str(body.get("scope", "p2")).strip().lower()
        reason = str(body.get("reason", "emergency_disable")).strip()[:200]
        target_flags = (
            list(FLAG_DEPENDENCIES.keys())
            if scope == "all"
            else ["smart_recovery_v1", "personal_bundle_deterministic", "starmo_proactive"]
        )
        with transaction.atomic():
            for flag_name in target_flags:
                ConfigurationEntry.objects.update_or_create(
                    key=flag_name,
                    defaults={
                        "value_type": ConfigurationEntry.ValueType.BOOLEAN,
                        "value": False,
                        "updated_by": actor,
                    },
                )
            AuditRecord.objects.create(
                actor=actor,
                action="intelligence.flag.emergency_disabled",
                target_type="intelligence_flags",
                target_id=scope,
                metadata={"disabled_flags": target_flags, "reason": reason},
            )
        clear_flag_cache()
        bump_shared_flag_epoch()
        return Response(
            {
                "ok": True,
                "scope": scope,
                "disabled_flags": target_flags,
                "flags": all_intelligence_flags_status(),
            }
        )
