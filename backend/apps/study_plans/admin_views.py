"""Admin 3.0 Study Plan Control Center API endpoints (`/api/v1/operations/admin/study-plan/*`).

All routes enforce operational capabilities (`study_plan.view`, `study_plan.manage`,
`study_plan.rollout`), protect student PII via k-anonymity (`N >= 20`), and write an
immutable `AuditRecord(domain="study_plan")` on every mutation.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Avg, Count, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import (
    HasOperationalCapability,
    has_operational_capability,
)
from apps.audit.services import record_audit
from apps.content.models import LearningObject
from apps.education.models import StudentCohort
from apps.operations_integrations.models import ScheduledJobState

from .v3_models import (
    AnalysisRun,
    AssistantActionLog,
    CohortRolloutRule,
    PlannerConfigVersion,
    PlanRevision,
    SheetDifficultyProfile,
    StudyPlan,
    StudyPlanAIBudget,
    default_planner_config,
)
from .v3_services import active_planner_config, validate_planner_config
from .views import _user

K_ANONYMITY_MIN = 20


def _require_cap(user: User, cap: str) -> None:
    if not has_operational_capability(user, cap):
        raise PermissionDenied("The required Study Plan operational permission is not assigned.")


class AdminStudyPlanBaseView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.STUDY_PLAN_VIEW


class AdminStudyPlanOverviewView(AdminStudyPlanBaseView):
    """Aggregated Study Plan 3.0 cohort health (zero PII, k-anonymity >= 20)."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        today = timezone.localdate()
        active_plans = StudyPlan.objects.filter(
            status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)
        )
        total_active = active_plans.count()
        total_rescue = active_plans.filter(rescue_active=True).count()
        active_users = active_plans.values("user_id").distinct().count()

        cohort_stats_raw = (
            active_plans.values(
                "user__cohort_id",
                "user__cohort__code",
                "user__cohort__name_en",
                "user__cohort__program__code",
            )
            .annotate(
                students=Count("user_id", distinct=True),
                rescue_plans=Count("id", filter=Q(rescue_active=True)),
            )
            .order_by("user__cohort__program__code", "user__cohort__code")
        )
        cohorts_summary = [
            {
                "cohort_id": str(row["user__cohort_id"]) if row["user__cohort_id"] else None,
                "program_code": row["user__cohort__program__code"],
                "cohort_code": row["user__cohort__code"],
                "cohort_name": row["user__cohort__name_en"],
                "students": int(row["students"]),
                "k_anonymity_met": int(row["students"]) >= K_ANONYMITY_MIN,
                "rescue_rate_pct": (
                    round((int(row["rescue_plans"]) / max(1, int(row["students"]))) * 100.0, 1)
                    if int(row["students"]) >= K_ANONYMITY_MIN
                    else None
                ),
            }
            for row in cohort_stats_raw
        ]

        budget = StudyPlanAIBudget.objects.filter(day=today).first()
        cfg, active_ver = active_planner_config()
        rollouts = CohortRolloutRule.objects.filter(enabled=True).count()

        return Response(
            {
                "active_students": active_users,
                "active_plans": total_active,
                "rescue_plans": total_rescue,
                "enabled_cohorts": rollouts,
                "active_config_version": active_ver.version_number if active_ver else 0,
                "ai_budget_approved": bool(cfg.get("ai_monthly_budget_approved", False)),
                "ai_today": {
                    "analysis_calls": budget.analysis_calls if budget else 0,
                    "assistant_calls": budget.assistant_calls if budget else 0,
                    "total_tokens": budget.total_tokens if budget else 0,
                },
                "cohorts": cohorts_summary,
            }
        )


class AdminStudyPlanDifficultiesView(AdminStudyPlanBaseView):
    """List and manage 4-level SheetDifficultyProfile entries."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        rows = list(
            SheetDifficultyProfile.objects.select_related("sheet__published_version").order_by(
                "-updated_at"
            )[:100]
        )
        return Response(
            {
                "results": [
                    {
                        "id": str(r.id),
                        "sheet_id": str(r.sheet_id),
                        "sheet_title": (
                            r.sheet.published_version.title
                            if r.sheet.published_version is not None
                            else str(r.sheet_id)
                        ),
                        "level": r.level,
                        "source": r.source,
                        "confidence": r.confidence,
                        "rationale": r.rationale,
                        "legacy_level_1_to_5": r.legacy_level_1_to_5,
                        "approved_at": r.approved_at,
                        "updated_at": r.updated_at,
                    }
                    for r in rows
                ]
            }
        )

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        entries = request.data.get("items")
        if not isinstance(entries, list) or not entries:
            raise ValidationError({"items": "Provide a non-empty list of sheet difficulties."})
        valid_levels = {c.value for c in SheetDifficultyProfile.Level}
        reason = str(request.data.get("reason") or "Admin sheet difficulty update").strip()

        updated: list[dict[str, Any]] = []
        with transaction.atomic():
            for raw in entries[:100]:
                sheet_id = UUID(str(raw["sheet_id"]))
                level = str(raw["level"])
                if level not in valid_levels:
                    raise ValidationError({"level": f"Invalid difficulty level: {level}"})
                sheet = get_object_or_404(LearningObject, pk=sheet_id)
                prev = SheetDifficultyProfile.objects.filter(
                    sheet=sheet, content_version__isnull=True
                ).first()
                prev_state = {"level": prev.level} if prev else {}
                obj, _ = SheetDifficultyProfile.objects.update_or_create(
                    sheet=sheet,
                    content_version=None,
                    defaults={
                        "level": level,
                        "source": SheetDifficultyProfile.Source.ADMIN_OVERRIDE,
                        "confidence": 1.0,
                        "rationale": str(raw.get("rationale") or "")[:500],
                        "approved_by": actor,
                        "approved_at": timezone.now(),
                    },
                )
                record_audit(
                    actor=actor,
                    action="study_plan.sheet_difficulty.updated",
                    domain="study_plan",
                    target_type="sheet_difficulty",
                    target_id=str(sheet.pk),
                    reason=reason,
                    source="admin_study_plan",
                    previous_state=prev_state,
                    new_state={"level": obj.level, "source": obj.source},
                )
                updated.append({"sheet_id": str(sheet.pk), "level": obj.level})
        return Response({"updated": updated, "count": len(updated)})


class AdminStudyPlanConfigsView(AdminStudyPlanBaseView):
    """List and create Draft PlannerConfigVersion entries (validated before save)."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        versions = list(PlannerConfigVersion.objects.order_by("-version_number")[:25])
        return Response(
            {
                "defaults": default_planner_config(),
                "results": [
                    {
                        "id": str(v.id),
                        "version_number": v.version_number,
                        "status": v.status,
                        "config": v.config,
                        "notes": v.notes,
                        "published_at": v.published_at,
                        "created_at": v.created_at,
                    }
                    for v in versions
                ],
            }
        )

    @extend_schema(responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        raw_config = request.data.get("config")
        if not isinstance(raw_config, dict):
            raise ValidationError({"config": "Config object is required."})
        validated = validate_planner_config(raw_config)
        notes = str(request.data.get("notes") or "").strip()[:500]
        with transaction.atomic():
            max_ver = PlannerConfigVersion.objects.aggregate(m=Max("version_number")).get("m") or 0
            draft = PlannerConfigVersion.objects.create(
                version_number=int(max_ver) + 1,
                status=PlannerConfigVersion.Status.DRAFT,
                config=validated,
                notes=notes,
                created_by=actor,
            )
            record_audit(
                actor=actor,
                action="study_plan.config.draft_created",
                domain="study_plan",
                target_type="planner_config",
                target_id=str(draft.id),
                reason=notes or f"Created config draft v{draft.version_number}",
                source="admin_study_plan",
                new_state={"version_number": draft.version_number, "status": draft.status},
            )
        return Response(
            {
                "id": str(draft.id),
                "version_number": draft.version_number,
                "status": draft.status,
                "config": draft.config,
            },
            status=status.HTTP_201_CREATED,
        )


class AdminStudyPlanConfigActionView(AdminStudyPlanBaseView):
    """Publish or Rollback a PlannerConfigVersion with immutable audit trail."""

    @extend_schema(
        operation_id="operations_admin_study_plan_configs_action",
        responses={200: OpenApiTypes.OBJECT},
    )
    def post(self, request: Request, config_id: UUID, action_name: str) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        if action_name not in ("publish", "rollback"):
            raise ValidationError({"action": "Action must be publish or rollback."})
        target = get_object_or_404(PlannerConfigVersion, pk=config_id)
        reason = str(request.data.get("reason") or f"Config {action_name}").strip()

        with transaction.atomic():
            validated = validate_planner_config(dict(target.config or {}))
            prev_status = target.status
            now = timezone.now()
            if action_name == "publish":
                target.config = validated
                target.status = PlannerConfigVersion.Status.PUBLISHED
                target.published_by = actor
                target.published_at = now
                target.save(
                    update_fields=[
                        "config",
                        "status",
                        "published_by",
                        "published_at",
                        "updated_at",
                    ]
                )
            else:
                target.status = PlannerConfigVersion.Status.ROLLED_BACK
                target.save(update_fields=["status", "updated_at"])

            record_audit(
                actor=actor,
                action=f"study_plan.config.{action_name}",
                domain="study_plan",
                target_type="planner_config",
                target_id=str(target.id),
                reason=reason,
                source="admin_study_plan",
                previous_state={"status": prev_status, "version_number": target.version_number},
                new_state={"status": target.status, "version_number": target.version_number},
            )
        return Response(
            {
                "id": str(target.id),
                "version_number": target.version_number,
                "status": target.status,
                "published_at": target.published_at,
            }
        )


class AdminStudyPlanRolloutsView(AdminStudyPlanBaseView):
    """Manage per-cohort Study Plan 3.0 rollout, shadow mode, and independent AI switches."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        cohorts = list(
            StudentCohort.objects.filter(is_active=True)
            .select_related("program")
            .order_by("program__position", "position")
        )
        rules_by_cohort = {
            r.cohort_id: r for r in CohortRolloutRule.objects.select_related("config_version").all()
        }
        results = []
        for cohort in cohorts:
            rule = rules_by_cohort.get(cohort.pk)
            results.append(
                {
                    "cohort_id": str(cohort.pk),
                    "program_code": cohort.program.code,
                    "cohort_code": cohort.code,
                    "cohort_name_en": cohort.name_en,
                    "cohort_name_ar": cohort.name_ar,
                    "enabled": bool(rule.enabled) if rule else False,
                    "shadow_mode": bool(rule.shadow_mode) if rule else False,
                    "ai_enabled": bool(rule.ai_enabled) if rule else False,
                    "assistant_enabled": bool(rule.assistant_enabled) if rule else False,
                    "config_version_id": (
                        str(rule.config_version_id) if rule and rule.config_version_id else None
                    ),
                    "reason": rule.reason if rule else "",
                    "updated_at": rule.updated_at if rule else None,
                }
            )
        return Response({"results": results})

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def put(self, request: Request) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_ROLLOUT)
        cohort_id = request.data.get("cohort_id")
        if not cohort_id:
            raise ValidationError({"cohort_id": "Cohort ID is required."})
        cohort = get_object_or_404(StudentCohort, pk=UUID(str(cohort_id)))
        reason = str(request.data.get("reason") or "Cohort rollout update").strip()

        cfg_ver: PlannerConfigVersion | None = None
        if request.data.get("config_version_id"):
            cfg_ver = get_object_or_404(
                PlannerConfigVersion, pk=UUID(str(request.data["config_version_id"]))
            )

        with transaction.atomic():
            prev = CohortRolloutRule.objects.filter(cohort=cohort).first()
            prev_state = (
                {
                    "enabled": prev.enabled,
                    "shadow_mode": prev.shadow_mode,
                    "ai_enabled": prev.ai_enabled,
                    "assistant_enabled": prev.assistant_enabled,
                }
                if prev
                else {}
            )
            rule, _ = CohortRolloutRule.objects.update_or_create(
                cohort=cohort,
                defaults={
                    "enabled": bool(request.data.get("enabled", False)),
                    "shadow_mode": bool(request.data.get("shadow_mode", False)),
                    "ai_enabled": bool(request.data.get("ai_enabled", False)),
                    "assistant_enabled": bool(request.data.get("assistant_enabled", False)),
                    "config_version": cfg_ver,
                    "reason": reason[:300],
                    "updated_by": actor,
                },
            )
            record_audit(
                actor=actor,
                action="study_plan.rollout.updated",
                domain="study_plan",
                target_type="cohort_rollout",
                target_id=str(cohort.pk),
                reason=reason,
                source="admin_study_plan",
                previous_state=prev_state,
                new_state={
                    "enabled": rule.enabled,
                    "shadow_mode": rule.shadow_mode,
                    "ai_enabled": rule.ai_enabled,
                    "assistant_enabled": rule.assistant_enabled,
                },
            )
        return Response(
            {
                "cohort_id": str(cohort.pk),
                "enabled": rule.enabled,
                "shadow_mode": rule.shadow_mode,
                "ai_enabled": rule.ai_enabled,
                "assistant_enabled": rule.assistant_enabled,
                "reason": rule.reason,
            }
        )


class AdminStudyPlanAITelemetryView(AdminStudyPlanBaseView):
    """AI cost, latency, fallback rate, and independent global AI kill switch."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        since = timezone.now() - timedelta(days=7)
        budgets = list(StudyPlanAIBudget.objects.order_by("-day")[:14])
        runs = AnalysisRun.objects.filter(created_at__gte=since)
        total_runs = runs.count()
        fallback_runs = runs.filter(fallback_used=True).count()
        avg_latency = runs.aggregate(avg=Avg("latency_ms")).get("avg") or 0
        assistant_7d = AssistantActionLog.objects.filter(created_at__gte=since).count()
        cfg, _ = active_planner_config()
        return Response(
            {
                "ai_monthly_budget_approved": bool(cfg.get("ai_monthly_budget_approved", False)),
                "assistant_daily_quota": int(cfg.get("assistant_daily_quota", 5)),
                "analysis_runs_7d": total_runs,
                "fallback_rate_pct": (
                    round((fallback_runs / total_runs) * 100.0, 1) if total_runs else 0.0
                ),
                "avg_latency_ms": round(float(avg_latency), 1),
                "assistant_actions_7d": assistant_7d,
                "daily_budgets": [
                    {
                        "day": b.day.isoformat(),
                        "analysis_calls": b.analysis_calls,
                        "assistant_calls": b.assistant_calls,
                        "total_tokens": b.total_tokens,
                    }
                    for b in budgets
                ],
            }
        )

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        """One-click global AI kill switch or quota override (publishes a new config version)."""
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_ROLLOUT)
        reason = str(request.data.get("reason") or "AI kill switch / quota update").strip()
        cfg, _ = active_planner_config()
        next_cfg = dict(cfg)
        if "ai_monthly_budget_approved" in request.data:
            next_cfg["ai_monthly_budget_approved"] = bool(
                request.data["ai_monthly_budget_approved"]
            )
        if "assistant_daily_quota" in request.data:
            next_cfg["assistant_daily_quota"] = int(request.data["assistant_daily_quota"])
        validated = validate_planner_config(next_cfg)

        with transaction.atomic():
            max_ver = PlannerConfigVersion.objects.aggregate(m=Max("version_number")).get("m") or 0
            now = timezone.now()
            ver = PlannerConfigVersion.objects.create(
                version_number=int(max_ver) + 1,
                status=PlannerConfigVersion.Status.PUBLISHED,
                config=validated,
                notes=reason[:500],
                created_by=actor,
                published_by=actor,
                published_at=now,
            )
            record_audit(
                actor=actor,
                action="study_plan.ai_kill_switch.updated",
                domain="study_plan",
                target_type="planner_config",
                target_id=str(ver.id),
                reason=reason,
                source="admin_study_plan",
                new_state={
                    "ai_monthly_budget_approved": validated["ai_monthly_budget_approved"],
                    "assistant_daily_quota": validated["assistant_daily_quota"],
                    "version_number": ver.version_number,
                },
            )
        return Response(
            {
                "version_number": ver.version_number,
                "ai_monthly_budget_approved": validated["ai_monthly_budget_approved"],
                "assistant_daily_quota": validated["assistant_daily_quota"],
            }
        )


class AdminStudyPlanOperationsView(AdminStudyPlanBaseView):
    """Scheduler job health, due replan lag, and recent PlanRevision volume."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        now = timezone.now()
        jobs = list(
            ScheduledJobState.objects.filter(
                code__in=("study_plan_replan_tick", "study_plan_ai_tick")
            ).order_by("code")
        )
        due_replans = StudyPlan.objects.filter(
            status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
            auto_replan_enabled=True,
            next_replan_at__lte=now,
        ).count()
        revisions_24h = PlanRevision.objects.filter(
            created_at__gte=now - timedelta(hours=24)
        ).count()
        return Response(
            {
                "due_replans_backlog": due_replans,
                "revisions_24h": revisions_24h,
                "jobs": [
                    {
                        "code": j.code,
                        "status": j.status,
                        "last_started_at": j.last_started_at,
                        "last_succeeded_at": j.last_succeeded_at,
                        "last_failed_at": j.last_failed_at,
                        "last_duration_ms": j.last_duration_ms,
                        "last_error_code": j.last_error_code,
                    }
                    for j in jobs
                ],
            }
        )
