"""Study Plan 3.0 core domain services: config, availability, multi-plan, shared pool, revisions.

All write operations acquire the account-level `User.objects.select_for_update()` lock
in deterministic order and use idempotent `client_request_id` receipts where applicable.
All GET read helpers are strictly read-only (zero writes, zero locks).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import Exists, F, Min, OuterRef, Q, Sum
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError

from apps.accounts.models import User
from apps.assessments.models import QuizVersion
from apps.content.added_subjects import student_subjects
from apps.content.models import CatalogSubject, LearningObject
from apps.content.planning import published_planning_sheets
from apps.review.models import ReviewItem

from .exam_models import ExamPeriod
from .learning_snapshot import (
    exam_plan_default_scopes,
    exam_plan_target_date,
    student_exam_periods,
    student_exam_schedules,
)
from .models import StudyEvidence, StudyPlanItem, StudyPlanProfile
from .serializers import study_plan_item_payload
from .services import PlanChanged, plan_today, profile_for
from .v3_models import (
    AUTO_REPLAN_INTERVAL_HOURS,
    CohortRolloutRule,
    PlannerConfigVersion,
    PlanRevision,
    PlanScope,
    PlanScopeExclusion,
    PlanTaskLink,
    StudentLearningProfile,
    StudyPlan,
    TaskPoolItem,
    default_planner_config,
)

DAILY_WARNING_MINUTES = 480
DAILY_TECHNICAL_CAP_MINUTES = 960
MAX_SESSION_MINUTES = 120
MAX_TASK_DURATION_MINUTES = 480

_ACTIVE_PLAN_STATUSES = (
    StudyPlan.Status.ACTIVE,
    StudyPlan.Status.RESCUE_ACTIVE,
)
_OPEN_ITEM_STATUSES = (
    StudyPlanItem.Status.PLANNED,
    StudyPlanItem.Status.IN_PROGRESS,
    StudyPlanItem.Status.DEFERRED,
)


_ACTIVE_POOL_STATES = (
    TaskPoolItem.State.POOL_READY,
    TaskPoolItem.State.SCHEDULED,
    TaskPoolItem.State.IN_PROGRESS,
    TaskPoolItem.State.DEFERRED,
)
_POOL_TIER_PRIORITY: dict[str, int] = {
    TaskPoolItem.Tier.URGENT: 0,
    TaskPoolItem.Tier.REMEDIAL: 1,
    TaskPoolItem.Tier.REVIEW: 2,
    TaskPoolItem.Tier.CORE: 3,
    TaskPoolItem.Tier.OPTIONAL: 4,
}


_V3_CONFIG_CACHE_EPOCH = 0
_USER_V3_RULE_ATTR = "_lockin_v3_rollout_rule_cache"
_USER_V3_PUBLISHED_CFG_ATTR = "_lockin_v3_published_cfg_cache"


def bump_v3_config_cache_epoch(*_args: object, **_kwargs: object) -> None:
    """Invalidate request-scoped Study Plan V3 rollout/config caches."""
    global _V3_CONFIG_CACHE_EPOCH
    _V3_CONFIG_CACHE_EPOCH += 1


def _cached_rollout_rule_for_user(user: User) -> CohortRolloutRule | None:
    if user.cohort_id is None:
        return None
    cache_key = (_V3_CONFIG_CACHE_EPOCH, user.cohort_id)
    cached = user.__dict__.get(_USER_V3_RULE_ATTR)
    if cached is not None and cached[0] == cache_key:
        rule_val: CohortRolloutRule | None = cached[1]
        return rule_val
    rule = (
        CohortRolloutRule.objects.select_related("config_version")
        .filter(cohort_id=user.cohort_id)
        .first()
    )
    user.__dict__[_USER_V3_RULE_ATTR] = (cache_key, rule)
    return rule


def _cached_published_planner_version(user: User | None) -> PlannerConfigVersion | None:
    if user is not None:
        cached = user.__dict__.get(_USER_V3_PUBLISHED_CFG_ATTR)
        if cached is not None and cached[0] == _V3_CONFIG_CACHE_EPOCH:
            version_val: PlannerConfigVersion | None = cached[1]
            return version_val
    version = (
        PlannerConfigVersion.objects.filter(status=PlannerConfigVersion.Status.PUBLISHED)
        .order_by("-version_number")
        .first()
    )
    if user is not None:
        user.__dict__[_USER_V3_PUBLISHED_CFG_ATTR] = (_V3_CONFIG_CACHE_EPOCH, version)
    return version


def is_v3_enabled_for_user(user: User) -> tuple[bool, CohortRolloutRule | None]:
    """Return `(enabled, rollout_rule)` for Study Plan 3.0 universal/cohort gating.

    Supports all eligible `content.premium` subscribers across universities, programs,
    and academic years when `STUDY_PLAN_V3_ENABLED=True` or the published
    `PlannerConfigVersion` sets `universal_premium_rollout=True`. An explicit
    `CohortRolloutRule` still acts as a per-cohort override or circuit breaker.
    """
    if not getattr(user, "is_authenticated", False):
        return False, None
    rule = _cached_rollout_rule_for_user(user)
    if rule is not None:
        return rule.enabled and not rule.shadow_mode, rule
    pilot_users = [str(uid) for uid in getattr(settings, "STUDY_PLAN_V3_USER_IDS", [])]
    if pilot_users and str(user.pk) in pilot_users:
        return True, rule
    if getattr(settings, "STUDY_PLAN_V3_ENABLED", False) and (
        not pilot_users or str(user.pk) in pilot_users
    ):
        return True, rule
    if not pilot_users:
        published_version = _cached_published_planner_version(user)
        published_cfg = published_version.config if published_version is not None else None
        if isinstance(published_cfg, dict) and bool(
            published_cfg.get("universal_premium_rollout", False)
        ):
            return True, rule
    return False, rule


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged: dict[str, Any] = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def active_planner_config(
    user: User | None = None,
) -> tuple[dict[str, Any], PlannerConfigVersion | None]:
    """Resolve effective planner configuration (cohort pinned > latest published > defaults)."""
    version: PlannerConfigVersion | None = None
    if user is not None and user.cohort_id is not None:
        rule = _cached_rollout_rule_for_user(user)
        if rule is not None and rule.config_version is not None:
            version = rule.config_version
    if version is None:
        version = _cached_published_planner_version(user)
    defaults = default_planner_config()
    effective = _deep_merge(defaults, dict(version.config or {})) if version else defaults
    # Provider identity is deployment-controlled, not a historical cohort config override.
    effective["ai_provider"] = "local_with_google_public_guidance"
    effective["ai_model"] = "google_free_tier_router"
    # Cadence is a product policy, not a historical cohort-config override.
    effective["auto_replan_interval_hours"] = AUTO_REPLAN_INTERVAL_HOURS
    return effective, version


def validate_planner_config(config: dict[str, Any]) -> dict[str, Any]:
    """Validate planner engine configuration bounds before Draft/Publish."""
    merged = _deep_merge(default_planner_config(), config)
    errors: dict[str, str] = {}

    factors = merged.get("difficulty_factors", {})
    for level in ("easy", "medium", "advanced", "hard"):
        val = factors.get(level)
        if not isinstance(val, (int, float)) or not (0.5 <= float(val) <= 2.5):
            errors[f"difficulty_factors.{level}"] = "Must be between 0.5 and 2.5."

    warning_m = merged.get("daily_warning_minutes", 480)
    cap_m = merged.get("daily_technical_cap_minutes", 960)
    if not isinstance(warning_m, int) or not (60 <= warning_m <= 720):
        errors["daily_warning_minutes"] = "Must be an integer between 60 and 720."
    if not isinstance(cap_m, int) or not (480 <= cap_m <= 960):
        errors["daily_technical_cap_minutes"] = "Must be an integer between 480 and 960."
    if isinstance(warning_m, int) and isinstance(cap_m, int) and warning_m > cap_m:
        errors["daily_warning_minutes"] = "Warning threshold cannot exceed technical cap."

    max_pool = merged.get("max_active_task_pool_size", 80)
    if isinstance(max_pool, bool) or not isinstance(max_pool, int) or not (20 <= max_pool <= 200):
        errors["max_active_task_pool_size"] = "Must be an integer between 20 and 200."

    replan_hours = merged.get("auto_replan_interval_hours", AUTO_REPLAN_INTERVAL_HOURS)
    if (
        isinstance(replan_hours, bool)
        or not isinstance(replan_hours, int)
        or not (12 <= replan_hours <= 168)
    ):
        errors["auto_replan_interval_hours"] = "Must be an integer between 12 and 168."

    quota = merged.get("assistant_daily_quota", 5)
    if not isinstance(quota, int) or not (0 <= quota <= 50):
        errors["assistant_daily_quota"] = "Must be an integer between 0 and 50."

    pass_pct = merged.get("active_study_pass_pct", 80)
    if not isinstance(pass_pct, int) or not (50 <= pass_pct <= 100):
        errors["active_study_pass_pct"] = "Must be an integer between 50 and 100."  # noqa: S105

    r_enter = merged.get("rescue_enter_feasibility", 0.90)
    r_exit = merged.get("rescue_exit_feasibility", 1.00)
    if (
        not isinstance(r_enter, (int, float))
        or not isinstance(r_exit, (int, float))
        or not (0.50 <= float(r_enter) < float(r_exit) <= 1.50)
    ):
        errors["rescue_enter_feasibility"] = (
            "Rescue enter threshold must be strictly lower than exit threshold (0.50..1.50)."
        )

    review_share = merged.get("daily_review_share_pct", 20)
    if not isinstance(review_share, int) or not (5 <= review_share <= 50):
        errors["daily_review_share_pct"] = "Must be an integer between 5 and 50."

    post_exam_pct = merged.get("post_exam_capacity_pct", 40)
    if not isinstance(post_exam_pct, int) or not (0 <= post_exam_pct <= 100):
        errors["post_exam_capacity_pct"] = "Must be an integer between 0 and 100."

    mix = merged.get("question_mix_by_level", {})
    for band in ("weak", "average", "good", "excellent"):
        row = mix.get(band, {})
        if not isinstance(row, dict):
            errors[f"question_mix_by_level.{band}"] = "Must be a mapping of easy/medium/hard."
            continue
        total = sum(float(row.get(k, 0.0)) for k in ("easy", "medium", "hard"))
        if abs(total - 1.0) > 0.02:
            errors[f"question_mix_by_level.{band}"] = "Difficulty shares must sum to 1.0."

    if errors:
        raise ValidationError(errors)
    # Accept valid historical configs on republish, but normalize their cadence.
    merged["auto_replan_interval_hours"] = AUTO_REPLAN_INTERVAL_HOURS
    return merged


def availability_payload(profile: StudyPlanProfile) -> dict[str, Any]:
    max_configured = max(
        [profile.daily_minutes]
        + [int(v) for v in (profile.weekly_minutes or {}).values()]
        + [int(v) for v in (profile.date_minutes or {}).values()]
    )
    return {
        "mode": profile.mode,
        "daily_minutes": profile.daily_minutes,
        "session_minutes": profile.session_minutes,
        "weekdays": profile.weekdays,
        "weekly_minutes": profile.weekly_minutes,
        "date_minutes": profile.date_minutes,
        "timezone": profile.timezone,
        "study_rhythm": profile.study_rhythm,
        "gradual_growth": profile.gradual_growth,
        "post_exam_study_enabled": profile.post_exam_study_enabled,
        "post_exam_capacity_pct": profile.post_exam_capacity_pct,
        "daily_review_share_pct": profile.daily_review_share_pct,
        "auto_replan_hour_local": profile.auto_replan_hour_local,
        "high_hours_acknowledged_at": profile.high_hours_acknowledged_at,
        "warning_over_8h": max_configured > DAILY_WARNING_MINUTES,
        "daily_warning_minutes": DAILY_WARNING_MINUTES,
        "daily_technical_cap_minutes": DAILY_TECHNICAL_CAP_MINUTES,
        "revision": 0 if profile._state.adding else profile.revision,
        "configured": not profile._state.adding,
    }


@transaction.atomic
def save_availability(user: User, data: dict[str, Any], *, replan: bool = True) -> dict[str, Any]:
    """Update student availability up to 960 min/day with mandatory confirmation above 480."""
    User.objects.select_for_update().get(pk=user.pk)
    profile = StudyPlanProfile.objects.filter(user=user).first()
    current_rev = 0 if profile is None else profile.revision
    expected_rev = data.get("expected_revision")
    if expected_rev is not None and expected_rev != current_rev:
        raise PlanChanged()

    daily_minutes = int(
        data.get("daily_minutes", profile.daily_minutes if profile is not None else 60)
    )
    weekly_minutes: dict[str, int] = dict(
        data.get("weekly_minutes", profile.weekly_minutes if profile is not None else {})
    )
    date_minutes: dict[str, int] = dict(
        data.get("date_minutes", profile.date_minutes if profile is not None else {})
    )

    all_values = (
        [daily_minutes]
        + [int(v) for v in weekly_minutes.values()]
        + [int(v) for v in date_minutes.values()]
    )
    max_minutes = max(all_values) if all_values else daily_minutes
    if max_minutes > DAILY_TECHNICAL_CAP_MINUTES:
        raise ValidationError(
            {
                "daily_minutes": (
                    f"Daily study time cannot exceed {DAILY_TECHNICAL_CAP_MINUTES} minutes."
                )
            }
        )

    over_8h = max_minutes > DAILY_WARNING_MINUTES
    ack = bool(data.get("acknowledge_over_8h", False))
    if over_8h and not ack:
        raise ValidationError(
            {
                "acknowledge_over_8h": (
                    "Daily availability above 8 hours (480 minutes) requires explicit confirmation."
                )
            },
            code="over_8h_confirmation_required",
        )

    if profile is None:
        profile = StudyPlanProfile(user=user, revision=0)

    profile.daily_minutes = daily_minutes
    if "mode" in data:
        profile.mode = data["mode"]
    if "session_minutes" in data:
        profile.session_minutes = int(data["session_minutes"])
    if "weekdays" in data:
        profile.weekdays = sorted(set(int(d) for d in data["weekdays"]))
    if "weekly_minutes" in data:
        profile.weekly_minutes = {str(k): int(v) for k, v in weekly_minutes.items()}
    if "date_minutes" in data:
        profile.date_minutes = {str(k): int(v) for k, v in date_minutes.items()}
    if "timezone" in data:
        profile.timezone = data["timezone"]
    if "study_rhythm" in data:
        profile.study_rhythm = data["study_rhythm"]
    if "gradual_growth" in data:
        profile.gradual_growth = bool(data["gradual_growth"])
    if "post_exam_study_enabled" in data:
        profile.post_exam_study_enabled = bool(data["post_exam_study_enabled"])
    if "post_exam_capacity_pct" in data:
        profile.post_exam_capacity_pct = int(data["post_exam_capacity_pct"])
    if "daily_review_share_pct" in data:
        profile.daily_review_share_pct = int(data["daily_review_share_pct"])
    if "auto_replan_hour_local" in data:
        profile.auto_replan_hour_local = data["auto_replan_hour_local"]
    if over_8h and ack:
        profile.high_hours_acknowledged_at = timezone.now()
    elif not over_8h:
        profile.high_hours_acknowledged_at = None

    profile.revision = current_rev + 1
    profile.save()
    if replan and StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES).exists():
        from .runner_v3 import replan_user_v3

        replan_user_v3(user, trigger=PlanRevision.Trigger.SETTINGS_CHANGE)
    return availability_payload(profile)


def merge_page_intervals(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Merge overlapping or directly adjacent 1-indexed inclusive page intervals."""
    cleaned = sorted((min(s, e), max(s, e)) for s, e in intervals if s >= 1 and e >= s)
    if not cleaned:
        return []
    merged: list[tuple[int, int]] = [cleaned[0]]
    for start, end in cleaned[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end + 1:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def uncovered_page_intervals(
    page_start: int,
    page_end: int,
    covered: list[tuple[int, int]],
) -> list[tuple[int, int]]:
    """Return remaining sub-intervals of `[page_start, page_end]` not in `covered`."""
    if page_start < 1 or page_end < page_start:
        return []
    merged = merge_page_intervals(covered)
    gaps: list[tuple[int, int]] = []
    cursor = page_start
    for cov_start, cov_end in merged:
        if cov_end < cursor:
            continue
        if cov_start > page_end:
            break
        if cov_start > cursor:
            gaps.append((cursor, min(page_end, cov_start - 1)))
        cursor = max(cursor, cov_end + 1)
        if cursor > page_end:
            break
    if cursor <= page_end:
        gaps.append((cursor, page_end))
    return gaps


def effective_deadline_for_pool_item(pool_item: TaskPoolItem) -> date | None:
    """Return earliest deadline across all active, unsuppressed linked plans."""
    agg = pool_item.plan_links.filter(
        suppressed_for_plan=False,
        plan__status__in=_ACTIVE_PLAN_STATUSES,
    ).aggregate(earliest=Min("plan_deadline"))
    earliest = agg.get("earliest")
    return earliest if isinstance(earliest, date) else None


def upsert_pool_item(
    user: User,
    *,
    plan: StudyPlan,
    plan_deadline: date,
    canonical_key: str,
    activity: str,
    title: str,
    tier: str = TaskPoolItem.Tier.CORE,
    catalog_subject: CatalogSubject | None = None,
    sheet: LearningObject | None = None,
    content_version: Any = None,
    source_file: Any = None,
    catalog_document: Any = None,
    quiz_version: QuizVersion | None = None,
    review_item: ReviewItem | None = None,
    edition: str = "university",
    page_start: int | None = None,
    page_end: int | None = None,
    question_ids: list[str] | None = None,
    question_version_ids: dict[str, str] | None = None,
    question_source: str = "",
    bank_revision: int | None = None,
    difficulty: str = "medium",
    is_past_years: bool = False,
    estimated_minutes: int = 25,
    priority_reasons: list[str] | None = None,
    is_required: bool = True,
    auto_assigned: bool = True,
) -> tuple[TaskPoolItem, PlanTaskLink, bool]:
    """Create or link a canonical TaskPoolItem without duplicating work across plans.

    If an item with `(user, canonical_key)` is already `DISMISSED`, it stays dismissed
    (tombstone is never silently resurrected).
    """
    est = max(1, min(MAX_TASK_DURATION_MINUTES, int(estimated_minutes)))
    existing = (
        TaskPoolItem.objects.filter(user=user, canonical_key=canonical_key)
        .exclude(state=TaskPoolItem.State.ARCHIVED)
        .first()
    )
    created = False
    if existing is None:
        existing = TaskPoolItem.objects.create(
            user=user,
            canonical_key=canonical_key,
            tier=tier,
            activity=activity,
            title=title[:180],
            catalog_subject=catalog_subject,
            sheet=sheet,
            content_version=content_version,
            source_file=source_file,
            catalog_document=catalog_document,
            quiz_version=quiz_version,
            review_item=review_item,
            edition=edition,
            page_start=page_start,
            page_end=page_end,
            question_ids=list(question_ids or []),
            question_version_ids=dict(question_version_ids or {}),
            question_source=question_source,
            bank_revision=bank_revision,
            difficulty=difficulty,
            is_past_years=is_past_years,
            estimated_minutes=est,
            remaining_minutes=est,
            priority_reasons=list(priority_reasons or []),
            auto_assigned=auto_assigned,
        )
        created = True
    else:
        # Preserve DISMISSED/COMPLETED states; only refresh non-destructive metadata.
        updates: list[str] = []
        if tier == TaskPoolItem.Tier.URGENT and existing.tier != TaskPoolItem.Tier.URGENT:
            existing.tier = TaskPoolItem.Tier.URGENT
            updates.append("tier")
        if is_past_years and not existing.is_past_years:
            existing.is_past_years = True
            updates.append("is_past_years")
        if updates:
            existing.revision += 1
            updates.extend(["revision", "updated_at"])
            existing.save(update_fields=updates)

    link, link_created = PlanTaskLink.objects.get_or_create(
        plan=plan,
        pool_item=existing,
        defaults={
            "plan_deadline": plan_deadline,
            "is_required": is_required,
        },
    )
    if not link_created and link.plan_deadline != plan_deadline:
        link.plan_deadline = plan_deadline
        link.save(update_fields=["plan_deadline"])
    return existing, link, created


@transaction.atomic
def attach_reading_range_to_plan(
    user: User,
    *,
    plan: StudyPlan,
    plan_deadline: date,
    catalog_subject: CatalogSubject,
    sheet: LearningObject,
    content_version: Any,
    edition: str,
    page_start: int,
    page_end: int,
    minutes_per_page: float = 4.5,
    difficulty: str = "medium",
    tier: str = TaskPoolItem.Tier.CORE,
    source_file: Any = None,
    catalog_document: Any = None,
    chunk_pages: int | None = None,
) -> list[TaskPoolItem]:
    """Attach reading interval `[page_start, page_end]` to `plan` with overlap deduplication.

    - Any existing active/completed reading `TaskPoolItem` overlapping `[page_start, page_end]`
      for the same PDF edition, version and file is linked without duplication.
    - Explicit `StudyEvidence` carries forward for the same sheet, edition and file.
    - Only genuinely uncovered gaps create new `TaskPoolItem` rows.
    """
    User.objects.select_for_update().get(pk=user.pk)
    existing_items = list(
        TaskPoolItem.objects.filter(
            user=user,
            sheet=sheet,
            edition=edition,
            activity=TaskPoolItem.Activity.READING,
            content_version=content_version,
            source_file=source_file,
            page_start__isnull=False,
            page_end__isnull=False,
        ).exclude(state=TaskPoolItem.State.ARCHIVED)
    )
    covered: list[tuple[int, int]] = []
    linked_items: list[TaskPoolItem] = []

    for item in existing_items:
        if item.page_start is None or item.page_end is None:
            continue
        if item.page_end >= page_start and item.page_start <= page_end:
            covered.append((item.page_start, item.page_end))
            link, link_created = PlanTaskLink.objects.get_or_create(
                plan=plan,
                pool_item=item,
                defaults={"plan_deadline": plan_deadline, "is_required": True},
            )
            if not link_created and link.plan_deadline != plan_deadline:
                link.plan_deadline = plan_deadline
                link.save(update_fields=["plan_deadline"])
            linked_items.append(item)

    if content_version is not None and source_file is not None:
        evidence_rows = StudyEvidence.objects.filter(
            user=user,
            content_version__learning_object=sheet,
            source_file=source_file,
            edition=edition,
            activity=StudyPlanItem.Activity.READING,
            page_start__isnull=False,
            page_end__isnull=False,
        ).values_list("page_start", "page_end")
        for ev_s, ev_e in evidence_rows:
            if ev_s is not None and ev_e is not None:
                covered.append((int(ev_s), int(ev_e)))

    gaps = uncovered_page_intervals(page_start, page_end, covered)
    if chunk_pages is not None:
        gaps = [
            (first, min(last, first + chunk_pages - 1))
            for start, last in gaps
            for first in range(start, last + 1, chunk_pages)
        ]
    sheet_title = _sheet_title(sheet, content_version)
    for gap_start, gap_end in gaps:
        pages = gap_end - gap_start + 1
        est = max(5, min(MAX_TASK_DURATION_MINUTES, round(pages * minutes_per_page)))
        prefix = "curriculum:reading" if chunk_pages is not None else "reading"
        key = (
            f"{prefix}:{sheet.pk}:{edition}:{getattr(content_version, 'pk', None)}:"
            f"{getattr(source_file, 'pk', None)}:p{gap_start}-{gap_end}"
        )
        item, _, _ = upsert_pool_item(
            user,
            plan=plan,
            plan_deadline=plan_deadline,
            canonical_key=key,
            activity=TaskPoolItem.Activity.READING,
            title=f"{sheet_title} (pp. {gap_start}-{gap_end})",
            tier=tier,
            catalog_subject=catalog_subject,
            sheet=sheet,
            content_version=content_version,
            source_file=source_file,
            catalog_document=catalog_document,
            edition=edition,
            page_start=gap_start,
            page_end=gap_end,
            difficulty=difficulty,
            estimated_minutes=est,
        )
        linked_items.append(item)
    return linked_items


def _sheet_title(sheet: LearningObject, content_version: Any = None) -> str:
    if content_version is not None:
        title = getattr(content_version, "title", None)
        if title:
            return str(title)
    if sheet.published_version is not None and sheet.published_version.title:
        return str(sheet.published_version.title)
    if sheet.current_version is not None and sheet.current_version.title:
        return str(sheet.current_version.title)
    return str(sheet.pk)


def _sheet_academic_path(sheet: LearningObject) -> str:
    version = sheet.published_version or sheet.current_version
    if version is not None and version.academic_node is not None:
        return str(version.academic_node.path)
    return ""


def _serialize_plan(plan: StudyPlan) -> dict[str, Any]:
    scopes = [
        {
            "id": str(scope.id),
            "catalog_subject_id": str(scope.catalog_subject_id),
            "subject_title": scope.catalog_subject.title,
            "material_slug": scope.catalog_subject.material_slug,
            "include_future_sheets": scope.include_future_sheets,
            "priority_order": scope.priority_order,
            "subject_deadline": scope.subject_deadline,
            "sheet_ids": [str(s.id) for s in scope.sheets.all()],
        }
        for scope in plan.scopes.all()
    ]
    exclusions = [
        {
            "id": str(ex.id),
            "sheet_id": str(ex.sheet_id),
            "sheet_title": _sheet_title(ex.sheet),
            "reason": ex.reason,
        }
        for ex in plan.exclusions.all()
    ]
    return {
        "id": str(plan.id),
        "title": plan.title,
        "mode": plan.mode,
        "goal_type": plan.goal_type,
        "exam_period_id": str(plan.exam_period_id) if plan.exam_period_id else None,
        "target_date": plan.target_date,
        "edition": plan.edition,
        "intensity": plan.intensity,
        "status": plan.status,
        "paused_until": plan.paused_until,
        "rescue_active": plan.rescue_active,
        "auto_replan_enabled": plan.auto_replan_enabled,
        "include_companion": plan.include_companion,
        "include_lockin_summary": plan.include_lockin_summary,
        "next_replan_at": plan.next_replan_at,
        "last_replan_at": plan.last_replan_at,
        "revision": plan.revision,
        "scopes": scopes,
        "exclusions": exclusions,
        "created_at": plan.created_at,
        "updated_at": plan.updated_at,
    }


def _apply_scopes_and_exclusions(
    user: User,
    plan: StudyPlan,
    scopes_data: list[dict[str, Any]] | None,
    exclusions_data: list[dict[str, Any]] | None,
) -> None:
    allowed_subjects = {
        subj.pk: subj for subj in student_subjects(user).select_related("source_node")
    }
    if scopes_data is not None:
        if not scopes_data and plan.goal_type == StudyPlan.GoalType.CUSTOM_DATE:
            raise ValidationError({"scopes": "Select at least one subject for a custom plan."})
        seen_subjects: set[UUID] = set()
        plan.scopes.all().delete()
        for idx, scope_entry in enumerate(scopes_data):
            subject_id = scope_entry["catalog_subject_id"]
            if subject_id not in allowed_subjects:
                raise ValidationError(
                    {"scopes": f"Subject {subject_id} is not available for your cohort."}
                )
            if subject_id in seen_subjects:
                continue
            seen_subjects.add(subject_id)
            subject = allowed_subjects[subject_id]
            scope = PlanScope.objects.create(
                plan=plan,
                catalog_subject=subject,
                include_future_sheets=bool(scope_entry.get("include_future_sheets", True)),
                priority_order=int(scope_entry.get("priority_order", idx)),
                subject_deadline=scope_entry.get("subject_deadline"),
            )
            sheet_ids = scope_entry.get("sheet_ids") or []
            if sheet_ids or not scope.include_future_sheets:
                valid_sheets = published_planning_sheets(user=user, subjects=[subject])[subject.pk]
                if sheet_ids:
                    chosen = set(sheet_ids)
                    valid_sheets = [sheet for sheet in valid_sheets if sheet.pk in chosen]
                    if len(valid_sheets) != len(chosen):
                        raise ValidationError(
                            {"scopes": "Selected sheets must be available for the subject."}
                        )
                scope.sheets.set(valid_sheets)

    if exclusions_data is not None:
        plan.exclusions.all().delete()
        if exclusions_data:
            allowed_paths = [
                subj.source_node.path
                for subj in allowed_subjects.values()
                if subj.source_node is not None
            ]
            sheet_ids = [entry["sheet_id"] for entry in exclusions_data]
            sheets_by_id = {
                s.pk: s
                for s in LearningObject.objects.select_related(
                    "published_version__academic_node",
                    "current_version__academic_node",
                ).filter(pk__in=sheet_ids)
            }
            for entry in exclusions_data:
                sid = entry["sheet_id"]
                sheet = sheets_by_id.get(sid)
                sheet_path = _sheet_academic_path(sheet) if sheet is not None else ""
                if sheet is None or not any(sheet_path.startswith(p) for p in allowed_paths):
                    raise ValidationError(
                        {"exclusions": f"Excluded sheet {sid} is not in your authorized subjects."}
                    )
                PlanScopeExclusion.objects.get_or_create(
                    plan=plan,
                    sheet=sheet,
                    defaults={
                        "reason": entry.get("reason", PlanScopeExclusion.Reason.STUDIED_EXTERNALLY)
                    },
                )


def _fetch_plan_for_serialization(plan_id: UUID, user: User) -> StudyPlan:
    plan = (
        StudyPlan.objects.filter(pk=plan_id, user=user)
        .prefetch_related(
            "scopes__catalog_subject",
            "scopes__sheets",
            "exclusions__sheet__published_version",
            "exclusions__sheet__current_version",
        )
        .first()
    )
    if plan is None:
        raise NotFound("Study plan not found.")
    return plan


@transaction.atomic
def create_study_plan(user: User, data: dict[str, Any]) -> dict[str, Any]:
    """Create a StudyPlan (exam-period or custom-date) idempotently under account lock."""
    User.objects.select_for_update().get(pk=user.pk)
    client_request_id = data.get("client_request_id")
    if client_request_id is not None:
        existing = StudyPlan.objects.filter(user=user, client_request_id=client_request_id).first()
        if existing is not None:
            return _plan_creation_payload(existing.id, user)

    if (
        getattr(settings, "STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP", True)
        and StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES).exists()
    ):
        raise ValidationError(
            {
                "detail": (
                    "Only one active study plan is supported during the initial launch. "
                    "Pause or delete your current active plan before creating a new one. / "
                    "يُسمح بخطة دراسية نشطة واحدة فقط في الإطلاق الأولي. "
                    "أوقف خطتك الحالية مؤقتًا أو احذفها قبل إنشاء خطة جديدة."
                )
            },
            code="single_active_plan_mvp",
        )

    if "availability" in data:
        save_availability(user, data["availability"], replan=False)
    profile = profile_for(user)
    today = plan_today(profile)
    goal_type = data.get("goal_type")
    exam_period: ExamPeriod | None = None
    target_date: date | None = data.get("target_date")
    if goal_type is None:
        if data.get("exam_period_id"):
            goal_type = StudyPlan.GoalType.EXAM_PERIOD
        elif target_date is not None:
            goal_type = StudyPlan.GoalType.CUSTOM_DATE
        else:
            exam_period = student_exam_periods(user=user).order_by("starts_on", "id").first()
            goal_type = (
                StudyPlan.GoalType.EXAM_PERIOD if exam_period else StudyPlan.GoalType.CONTINUOUS
            )

    if goal_type == StudyPlan.GoalType.EXAM_PERIOD:
        if exam_period is None:
            exam_period_id = data.get("exam_period_id")
            if exam_period_id is not None:
                exam_period = student_exam_periods(user=user).filter(pk=exam_period_id).first()
        if exam_period is None:
            raise ValidationError({"exam_period_id": "Exam period is not available for you."})
        target_date = exam_plan_target_date(
            exam_period, student_exam_schedules(user=user, period=exam_period)
        )
    elif goal_type == StudyPlan.GoalType.CONTINUOUS:
        target_date = today + timedelta(days=42)
    elif target_date is None:
        raise ValidationError({"target_date": "Target date is required for a custom plan."})

    if target_date < today:
        raise ValidationError({"target_date": "Target date must be today or later."})

    # The initial immediate schedule and each later replan establish a new 12h due time.
    next_replan = timezone.now() + timedelta(hours=AUTO_REPLAN_INTERVAL_HOURS)

    plan = StudyPlan.objects.create(
        user=user,
        title=data.get("title")
        or (
            exam_period.title
            if exam_period
            else "خطة الدراسة"
            if user.preferred_language == "ar"
            else "Study plan"
        ),
        goal_type=goal_type,
        exam_period=exam_period,
        target_date=target_date,
        edition=data.get("edition", "university"),
        status=StudyPlan.Status.ACTIVE,
        include_companion=bool(data.get("include_companion", False)),
        include_lockin_summary=bool(data.get("include_lockin_summary", False)),
        next_replan_at=next_replan,
        client_request_id=client_request_id,
    )

    scopes_data = data.get("scopes") or []
    if not scopes_data and exam_period is not None:
        scopes_data = exam_plan_default_scopes(user=user, period=exam_period)
        if not scopes_data:
            schedules = student_exam_schedules(user=user, period=exam_period)
            scopes_data = [
                {"catalog_subject_id": subject_id}
                for subject_id in dict.fromkeys(schedule.subject_id for schedule in schedules)
            ]
    scope_was_automatic = "scopes" not in data
    if not scopes_data and scope_was_automatic:
        scopes_data = [
            {"catalog_subject_id": subject_id}
            for subject_id in student_subjects(user)
            .filter(Q(cohort_id=user.cohort_id) | Q(student_additions__user=user))
            .values_list("pk", flat=True)
            .distinct()
        ]
    _apply_scopes_and_exclusions(user, plan, scopes_data, data.get("exclusions", []))
    StudentLearningProfile.objects.get_or_create(user=user)
    from .runner_v3 import replan_user_v3

    replan_user_v3(user)
    payload = _plan_creation_payload(plan.id, user)
    if payload["generation"]["status"] == "scheduled":
        # Notifications are optional side effects; a delivery failure cannot
        # roll back a successfully created plan.
        from apps.notifications.models import Notification
        from apps.notifications.services import create_notification

        transaction.on_commit(
            lambda: create_notification(
                recipient_id=user.id,
                category=Notification.Category.LEARNING,
                template_key="study.plan_ready",
                title="Study plan ready",
                body="Your tasks are scheduled. Open your plan to get started.",
                deduplication_key=f"study-plan-ready:{plan.id}",
                target_route="/study-plan",
            ),
            robust=True,
        )
    return payload


def _plan_creation_payload(plan_id: UUID, user: User) -> dict[str, Any]:
    plan = _fetch_plan_for_serialization(plan_id, user)
    links = plan.task_links.filter(suppressed_for_plan=False)
    scheduled = StudyPlanItem.objects.filter(
        pool_item_id__in=links.values("pool_item_id"), status__in=_OPEN_ITEM_STATUSES
    ).count()
    pool_count = links.count()
    return {
        **_serialize_plan(plan),
        "generation": {
            "status": "scheduled"
            if scheduled
            else ("awaiting_capacity" if pool_count else "no_work"),
            "scheduled_count": scheduled,
            "pool_count": pool_count,
        },
    }


@transaction.atomic
def update_study_plan(user: User, plan_id: UUID, data: dict[str, Any]) -> dict[str, Any]:
    User.objects.select_for_update().get(pk=user.pk)
    plan = StudyPlan.objects.filter(pk=plan_id, user=user).first()
    if plan is None:
        raise NotFound("Study plan not found.")
    expected_rev = data.get("expected_revision")
    if expected_rev is not None and expected_rev != plan.revision:
        raise PlanChanged()

    today = plan_today(profile_for(user))
    for field in (
        "title",
        "edition",
        "include_companion",
        "include_lockin_summary",
    ):
        if field in data:
            val = data[field].strip() if isinstance(data[field], str) else data[field]
            setattr(plan, field, val)
    if "target_date" in data:
        if plan.goal_type != StudyPlan.GoalType.CUSTOM_DATE:
            raise ValidationError({"target_date": "This plan's target date is set automatically."})
        if data["target_date"] < today:
            raise ValidationError({"target_date": "Target date must be today or later."})
        plan.target_date = data["target_date"]
    if "status" in data and data["status"] in (
        StudyPlan.Status.ACTIVE,
        StudyPlan.Status.ARCHIVED,
        StudyPlan.Status.COMPLETED,
    ):
        new_status = data["status"]
        if (
            new_status in _ACTIVE_PLAN_STATUSES
            and plan.status not in _ACTIVE_PLAN_STATUSES
            and getattr(settings, "STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP", True)
            and StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES)
            .exclude(pk=plan.pk)
            .exists()
        ):
            raise ValidationError(
                {
                    "status": (
                        "Only one active study plan is supported during the initial launch. "
                        "Pause or delete your current active plan first."
                    )
                },
                code="single_active_plan_mvp",
            )
        plan.status = new_status
        if plan.status in (StudyPlan.Status.ARCHIVED, StudyPlan.Status.COMPLETED):
            plan.next_replan_at = None
            plan.paused_until = None
            plan.rescue_active = False
        elif plan.status in _ACTIVE_PLAN_STATUSES and plan.next_replan_at is None:
            plan.next_replan_at = timezone.now()

    plan.revision += 1
    plan.save()

    if "scopes" in data or "exclusions" in data:
        _apply_scopes_and_exclusions(user, plan, data.get("scopes"), data.get("exclusions"))

    schedule_fields = {
        "scopes",
        "exclusions",
        "include_companion",
        "include_lockin_summary",
        "edition",
        "target_date",
        "status",
    }
    if schedule_fields.intersection(data):
        if plan.status not in _ACTIVE_PLAN_STATUSES:
            _withdraw_future_plan_items(plan, today, status=StudyPlanItem.Status.SUPERSEDED)
            _release_unneeded_pool_capacity(user)
        from .runner_v3 import replan_user_v3

        replan_user_v3(user, trigger=PlanRevision.Trigger.SETTINGS_CHANGE)
    return _serialize_plan(_fetch_plan_for_serialization(plan.id, user))


def _withdraw_future_plan_items(plan: StudyPlan, today: date, *, status: str) -> None:
    """Withdraw the exclusive automatic schedule while preserving fixed and shared work."""
    other_active_plans = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pool_item_id"),
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    ).exclude(plan=plan)
    now = timezone.now()
    StudyPlanItem.objects.filter(
        user_id=plan.user_id,
        scheduled_date__gte=today,
        pool_item__plan_links__plan=plan,
        auto_assigned=True,
        pinned=False,
        locked_by_user=False,
        status__in=(
            StudyPlanItem.Status.PLANNED,
            StudyPlanItem.Status.DEFERRED,
            StudyPlanItem.Status.PAUSED,
        ),
    ).filter(~Exists(other_active_plans)).exclude(status=status).update(
        status=status,
        status_changed_at=now,
        updated_at=now,
        revision=F("revision") + 1,
    )


@transaction.atomic
def pause_study_plan(
    user: User, plan_id: UUID, *, paused_until: date | None = None
) -> dict[str, Any]:
    User.objects.select_for_update().get(pk=user.pk)
    plan = StudyPlan.objects.filter(pk=plan_id, user=user).first()
    if plan is None:
        raise NotFound("Study plan not found.")
    if plan.status in (StudyPlan.Status.ARCHIVED, StudyPlan.Status.COMPLETED):
        raise ValidationError({"status": "Completed or archived plans cannot be paused."})
    today = plan_today(profile_for(user))
    if paused_until is not None and paused_until < today:
        raise ValidationError({"paused_until": "Pause end date must be today or later."})
    plan.status = StudyPlan.Status.PAUSED
    plan.paused_until = paused_until
    plan.revision += 1
    plan.save(update_fields=["status", "paused_until", "revision", "updated_at"])
    _withdraw_future_plan_items(plan, today, status=StudyPlanItem.Status.PAUSED)
    return _serialize_plan(_fetch_plan_for_serialization(plan.id, user))


@transaction.atomic
def resume_study_plan(user: User, plan_id: UUID) -> dict[str, Any]:
    User.objects.select_for_update().get(pk=user.pk)
    plan = StudyPlan.objects.filter(pk=plan_id, user=user).first()
    if plan is None:
        raise NotFound("Study plan not found.")
    if plan.status != StudyPlan.Status.PAUSED:
        raise ValidationError({"status": "Only paused plans can be resumed."})
    if (
        getattr(settings, "STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP", True)
        and StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES)
        .exclude(pk=plan.pk)
        .exists()
    ):
        raise ValidationError(
            {
                "detail": (
                    "Only one active study plan is supported during the initial launch. "
                    "Pause or delete your current active plan before resuming this one."
                )
            },
            code="single_active_plan_mvp",
        )
    plan.status = StudyPlan.Status.RESCUE_ACTIVE if plan.rescue_active else StudyPlan.Status.ACTIVE
    plan.paused_until = None
    if plan.next_replan_at is None:
        plan.next_replan_at = timezone.now()
    plan.revision += 1
    plan.save(update_fields=["status", "paused_until", "next_replan_at", "revision", "updated_at"])
    now = timezone.now()
    StudyPlanItem.objects.filter(
        user=user,
        pool_item__plan_links__plan=plan,
        status=StudyPlanItem.Status.PAUSED,
    ).update(
        status=StudyPlanItem.Status.SUPERSEDED,
        status_changed_at=now,
        updated_at=now,
        revision=F("revision") + 1,
    )
    from .runner_v3 import replan_user_v3

    replan_user_v3(user, trigger=PlanRevision.Trigger.SETTINGS_CHANGE)
    return _serialize_plan(_fetch_plan_for_serialization(plan.id, user))


def _serialize_pool_item(
    item: TaskPoolItem, *, effective_deadline: date | None = None
) -> dict[str, Any]:
    return {
        "id": str(item.id),
        "canonical_key": item.canonical_key,
        "tier": item.tier,
        "activity": item.activity,
        "title": item.title,
        "catalog_subject_id": str(item.catalog_subject_id) if item.catalog_subject_id else None,
        "sheet_id": str(item.sheet_id) if item.sheet_id else None,
        "content_version_id": str(item.content_version_id) if item.content_version_id else None,
        "edition": item.edition,
        "page_start": item.page_start,
        "page_end": item.page_end,
        "completed_page_end": item.completed_page_end,
        "question_count": len(item.question_ids),
        "question_source": item.question_source,
        "difficulty": item.difficulty,
        "is_past_years": item.is_past_years,
        "estimated_minutes": item.estimated_minutes,
        "remaining_minutes": item.remaining_minutes,
        "completed_minutes": item.completed_minutes,
        "state": item.state,
        "evidence_source": item.evidence_source,
        "attempt_count": item.attempt_count,
        "consecutive_failures": item.consecutive_failures,
        "weak_pages": item.weak_pages,
        "priority_reasons": item.priority_reasons,
        "dismissed_at": item.dismissed_at,
        "dismiss_reason": item.dismiss_reason,
        "deferred_until": item.deferred_until,
        "locked_by_user": item.locked_by_user,
        "effective_deadline": effective_deadline,
        "revision": item.revision,
    }


def _resolve_pool_and_item(
    user: User, target_id: UUID
) -> tuple[TaskPoolItem | None, StudyPlanItem | None]:
    item = (
        StudyPlanItem.objects.select_related("pool_item", "catalog_subject", "planner_run")
        .filter(pk=target_id, user=user)
        .first()
    )
    if item is not None:
        return item.pool_item, item
    pool_item = TaskPoolItem.objects.filter(pk=target_id, user=user).first()
    if pool_item is not None:
        return pool_item, None
    raise NotFound("Task not found.")


@transaction.atomic
def dismiss_task(
    user: User,
    target_id: UUID,
    *,
    plan_id: UUID | None = None,
    reason: str = "",
) -> dict[str, Any]:
    """Dismiss a task as a tombstone (never resurrected automatically).

    When `plan_id` is supplied and the shared `TaskPoolItem` is still actively required by
    another plan, only suppresses the link for `plan_id` while keeping the pool item alive.
    """
    User.objects.select_for_update().get(pk=user.pk)
    pool_item, item = _resolve_pool_and_item(user, target_id)
    now = timezone.now()

    if plan_id is not None:
        if (
            pool_item is None
            or not PlanTaskLink.objects.filter(
                plan_id=plan_id, plan__user=user, pool_item=pool_item
            ).exists()
        ):
            raise NotFound("Task is not linked to this plan.")
        PlanTaskLink.objects.filter(plan_id=plan_id, plan__user=user, pool_item=pool_item).update(
            suppressed_for_plan=True
        )
        other_active = PlanTaskLink.objects.filter(
            pool_item=pool_item,
            suppressed_for_plan=False,
            plan__status__in=_ACTIVE_PLAN_STATUSES,
        ).exists()
        if other_active:
            return {
                "dismissed": False,
                "suppressed_for_plan": str(plan_id),
                "pool_item": _serialize_pool_item(
                    pool_item, effective_deadline=effective_deadline_for_pool_item(pool_item)
                ),
            }

    if pool_item is not None:
        pool_item.state = TaskPoolItem.State.DISMISSED
        pool_item.dismissed_at = now
        pool_item.dismiss_reason = reason[:120]
        pool_item.revision += 1
        pool_item.save(
            update_fields=["state", "dismissed_at", "dismiss_reason", "revision", "updated_at"]
        )
        StudyPlanItem.objects.filter(
            user=user,
            pool_item=pool_item,
            status__in=_OPEN_ITEM_STATUSES,
        ).update(status=StudyPlanItem.Status.DISMISSED, status_changed_at=now, updated_at=now)
        promote_curriculum_backlog(user)
        queue_progress_replan(user)
        return {
            "dismissed": True,
            "pool_item": _serialize_pool_item(pool_item),
        }

    if item is None:
        raise NotFound("Task not found.")
    item.status = StudyPlanItem.Status.DISMISSED
    item.status_changed_at = now
    item.revision += 1
    item.save(update_fields=["status", "status_changed_at", "revision", "updated_at"])
    queue_progress_replan(user)
    return {"dismissed": True, "item": study_plan_item_payload(item)}


@transaction.atomic
def restore_task(user: User, pool_item_id: UUID) -> dict[str, Any]:
    """Explicit student restoration of a dismissed/deferred pool item back to pool_ready."""
    User.objects.select_for_update().get(pk=user.pk)
    pool_item = TaskPoolItem.objects.filter(pk=pool_item_id, user=user).first()
    if pool_item is None:
        raise NotFound("Pool task not found.")
    if pool_item.state == TaskPoolItem.State.COMPLETED:
        return {"restored": False, "pool_item": _serialize_pool_item(pool_item)}

    pool_item.state = TaskPoolItem.State.POOL_READY
    pool_item.dismissed_at = None
    pool_item.dismiss_reason = ""
    pool_item.deferred_until = None
    pool_item.revision += 1
    pool_item.save(
        update_fields=[
            "state",
            "dismissed_at",
            "dismiss_reason",
            "deferred_until",
            "revision",
            "updated_at",
        ]
    )
    PlanTaskLink.objects.filter(pool_item=pool_item, suppressed_for_plan=True).update(
        suppressed_for_plan=False
    )
    queue_progress_replan(user)
    return {
        "restored": True,
        "pool_item": _serialize_pool_item(
            pool_item, effective_deadline=effective_deadline_for_pool_item(pool_item)
        ),
    }


@transaction.atomic
def defer_task(user: User, target_id: UUID, *, until_date: date) -> dict[str, Any]:
    User.objects.select_for_update().get(pk=user.pk)
    pool_item, item = _resolve_pool_and_item(user, target_id)
    if item is not None and item.status not in _OPEN_ITEM_STATUSES:
        raise ValidationError({"detail": "Only unfinished tasks can be deferred."})
    if pool_item is not None and pool_item.state not in _ACTIVE_POOL_STATES:
        raise ValidationError({"detail": "Only active tasks can be deferred."})
    today = plan_today(profile_for(user))
    if until_date < today:
        raise ValidationError({"until_date": "Defer date must be today or later."})

    now = timezone.now()
    if pool_item is not None:
        pool_item.state = TaskPoolItem.State.DEFERRED
        pool_item.deferred_until = until_date
        pool_item.revision += 1
        pool_item.save(update_fields=["state", "deferred_until", "revision", "updated_at"])
    if item is not None and item.status in _OPEN_ITEM_STATUSES:
        item.scheduled_date = until_date
        item.status = StudyPlanItem.Status.DEFERRED
        item.status_changed_at = now
        item.revision += 1
        item.save(
            update_fields=[
                "scheduled_date",
                "status",
                "status_changed_at",
                "revision",
                "updated_at",
            ]
        )
    queue_progress_replan(user)
    return {
        "deferred_until": until_date,
        "item": study_plan_item_payload(item) if item is not None else None,
        "pool_item": _serialize_pool_item(pool_item) if pool_item is not None else None,
    }


@transaction.atomic
def replace_task(
    user: User,
    item_id: UUID,
    *,
    replacement_pool_item_id: UUID | None = None,
) -> dict[str, Any]:
    """Swap a scheduled uncompleted task with another ready TaskPoolItem."""
    User.objects.select_for_update().get(pk=user.pk)
    item = (
        StudyPlanItem.objects.select_related("pool_item", "catalog_subject", "planner_run")
        .filter(pk=item_id, user=user)
        .first()
    )
    if item is None:
        raise NotFound("Scheduled task not found.")
    if item.status == StudyPlanItem.Status.COMPLETED:
        raise ValidationError({"task": "Completed tasks cannot be replaced."})

    active_links = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pk"),
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    )
    qs = TaskPoolItem.objects.filter(
        user=user,
        state=TaskPoolItem.State.POOL_READY,
    ).filter(Exists(active_links))
    if item.pool_item_id is not None:
        qs = qs.exclude(pk=item.pool_item_id)
    if replacement_pool_item_id is not None:
        candidate = qs.filter(pk=replacement_pool_item_id).first()
    else:
        candidate = qs.order_by("created_at", "id").first()
    if candidate is None:
        raise ValidationError({"replacement_pool_item_id": "No eligible replacement task in pool."})

    from .availability import available_minutes

    new_duration = max(5, min(MAX_TASK_DURATION_MINUTES, candidate.remaining_minutes))
    profile = profile_for(user)
    day_budget = available_minutes(profile, item.scheduled_date)
    # Zero capacity is a rest/unavailable day, not an unlimited budget.
    occupied_other = (
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date=item.scheduled_date,
            status__in=_OPEN_ITEM_STATUSES,
        )
        .exclude(pk=item.pk)
        .aggregate(total=Sum("duration_minutes"))["total"]
        or 0
    )
    if occupied_other + new_duration > day_budget:
        raise ValidationError(
            {
                "replacement_pool_item_id": (
                    "Replacement task exceeds available study minutes for this day."
                )
            }
        )

    now = timezone.now()
    old_pool = item.pool_item
    if old_pool is not None and old_pool.state == TaskPoolItem.State.SCHEDULED:
        old_pool.state = TaskPoolItem.State.POOL_READY
        old_pool.revision += 1
        old_pool.save(update_fields=["state", "revision", "updated_at"])

    item.status = StudyPlanItem.Status.SUPERSEDED
    item.status_changed_at = now
    item.revision += 1
    item.save(update_fields=["status", "status_changed_at", "revision", "updated_at"])

    new_item = StudyPlanItem.objects.create(
        user=user,
        pool_item=candidate,
        plan_revision=item.plan_revision,
        planning_key=f"v3:{candidate.pk}:{item.scheduled_date.isoformat()}:{uuid.uuid4().hex[:8]}",
        catalog_subject=candidate.catalog_subject,
        content_version=candidate.content_version,
        catalog_document=candidate.catalog_document,
        source_file=candidate.source_file,
        review_item=candidate.review_item,
        title=candidate.title,
        subject=candidate.catalog_subject.title if candidate.catalog_subject else "",
        activity=candidate.activity,
        edition=candidate.edition,
        page_start=candidate.page_start,
        page_end=candidate.page_end,
        question_ids=candidate.question_ids,
        question_source=candidate.question_source,
        difficulty=candidate.difficulty[:8],
        scheduled_date=item.scheduled_date,
        duration_minutes=max(5, min(MAX_TASK_DURATION_MINUTES, candidate.remaining_minutes)),
        status=StudyPlanItem.Status.PLANNED,
        plan_mode=item.plan_mode,
        auto_assigned=False,
        locked_by_user=True,
        pinned=True,
    )
    candidate.state = TaskPoolItem.State.SCHEDULED
    candidate.revision += 1
    candidate.save(update_fields=["state", "revision", "updated_at"])
    return {
        "replaced_item_id": str(item.id),
        "new_item": study_plan_item_payload(new_item),
    }


def declared_reading_ranges(pool_item_id: UUID) -> list[tuple[int, int]]:
    """Read the union of task ranges declared complete, including partial reports."""
    ranges: list[tuple[int, int]] = []
    rows = (
        StudyPlanItem.objects.filter(
            pool_item_id=pool_item_id,
            page_start__isnull=False,
            page_end__isnull=False,
        )
        .filter(Q(status=StudyPlanItem.Status.COMPLETED) | Q(completed_page_end__isnull=False))
        .values_list("page_start", "page_end", "completed_page_end", "status")
    )
    for first, last, reported, status in rows:
        covered_end = last if status == StudyPlanItem.Status.COMPLETED else reported
        if first is not None and last is not None and covered_end is not None:
            ranges.append((first, min(covered_end, last)))
    return merge_page_intervals(ranges)


def _update_declared_pool_progress(
    item: StudyPlanItem, pool: TaskPoolItem, *, minutes: int
) -> None:
    if pool.state in (
        TaskPoolItem.State.COMPLETED,
        TaskPoolItem.State.DISMISSED,
        TaskPoolItem.State.ARCHIVED,
    ):
        return
    complete = item.status == StudyPlanItem.Status.COMPLETED
    if pool.activity == TaskPoolItem.Activity.READING and pool.page_start and pool.page_end:
        gaps = uncovered_page_intervals(
            pool.page_start, pool.page_end, declared_reading_ranges(pool.pk)
        )
        total_pages = pool.page_end - pool.page_start + 1
        remaining_pages = sum(end - start + 1 for start, end in gaps)
        pool.remaining_minutes = round(pool.estimated_minutes * remaining_pages / total_pages)
        prefix_end = gaps[0][0] - 1 if gaps else pool.page_end
        pool.completed_page_end = prefix_end if prefix_end >= pool.page_start else None
        complete = remaining_pages == 0
        pool.completed_minutes = pool.estimated_minutes - pool.remaining_minutes
    elif pool.question_ids:
        completed = {
            question_id
            for batch in pool.scheduled_items.filter(
                status=StudyPlanItem.Status.COMPLETED
            ).values_list("question_ids", flat=True)
            for question_id in batch
        }
        expected = set(pool.question_ids)
        pending = expected - completed
        complete = not pending
        pool.remaining_minutes = round(pool.estimated_minutes * len(pending) / len(expected))
        pool.completed_minutes = pool.estimated_minutes - pool.remaining_minutes
    else:
        pool.completed_minutes = min(pool.estimated_minutes, pool.completed_minutes + minutes)
        pool.remaining_minutes = pool.estimated_minutes - pool.completed_minutes
    pool.state = TaskPoolItem.State.COMPLETED if complete else TaskPoolItem.State.IN_PROGRESS
    pool.evidence_source = TaskPoolItem.EvidenceSource.SELF_REPORTED
    pool.remaining_minutes = 0 if complete else max(1, pool.remaining_minutes)
    if complete:
        pool.completed_minutes = pool.estimated_minutes
    pool.revision += 1
    pool.save(
        update_fields=[
            "state",
            "completed_page_end",
            "evidence_source",
            "remaining_minutes",
            "completed_minutes",
            "revision",
            "updated_at",
        ]
    )
    if complete:
        promote_curriculum_backlog(pool.user)


@transaction.atomic
def complete_manual_task(user: User, item_id: UUID) -> dict[str, Any]:
    """Mark a task completed as self-reported without awarding XP or claiming mastery."""
    User.objects.select_for_update().get(pk=user.pk)
    item = (
        StudyPlanItem.objects.select_related("pool_item", "catalog_subject", "planner_run")
        .filter(pk=item_id, user=user)
        .first()
    )
    if item is None:
        raise NotFound("Task not found.")
    if item.status == StudyPlanItem.Status.COMPLETED:
        return {
            "item": study_plan_item_payload(item),
            "evidence_source": item.evidence_source,
            "xp_awarded": 0,
        }
    if item.status not in _OPEN_ITEM_STATUSES:
        raise PlanChanged()
    now = timezone.now()
    item.status = StudyPlanItem.Status.COMPLETED
    item.completed_at = now
    item.status_changed_at = now
    item.evidence_source = "self_reported"
    item.revision += 1
    item.save(
        update_fields=[
            "status",
            "completed_at",
            "status_changed_at",
            "evidence_source",
            "revision",
            "updated_at",
        ]
    )
    if item.pool_item is not None:
        _update_declared_pool_progress(item, item.pool_item, minutes=0)
        queue_progress_replan(user)
    StudentLearningProfile.objects.update_or_create(user=user, defaults={"last_activity_at": now})
    from apps.intelligence.events import emit_learning_event
    from apps.intelligence.models import LearningEvent

    emit_learning_event(
        user=user,
        event_type=LearningEvent.EventType.PLAN_TASK_COMPLETED,
        source_system="study_plans",
        source_record_id=str(item.pk),
        idempotency_key=f"study_plans:manual_complete:{item.pk}",
        content_version_id=item.content_version_id,
        occurred_at=now,
        payload={
            "target_type": "study_plan_item",
            "target_id": str(item.pk),
            "evidence_source": "self_reported",
        },
    )
    return {
        "item": study_plan_item_payload(item),
        "evidence_source": "self_reported",
        "xp_awarded": 0,
    }


@transaction.atomic
def record_v3_progress(
    user: User,
    item_id: UUID,
    *,
    completed_page_end: int | None = None,
    minutes: int = 0,
    mark_completed: bool = False,
    client_request_id: UUID | None = None,
) -> dict[str, Any]:
    """Record partial or early completion progress on a scheduled v3 StudyPlanItem."""
    User.objects.select_for_update().get(pk=user.pk)
    item = (
        StudyPlanItem.objects.select_related("pool_item", "catalog_subject", "planner_run")
        .filter(pk=item_id, user=user)
        .first()
    )
    if item is None:
        raise NotFound("Task not found.")

    req_id = client_request_id or uuid.uuid4()
    digest = hashlib.sha256(
        json.dumps([str(item.pk), completed_page_end, minutes, mark_completed]).encode()
    ).hexdigest()
    existing_ev = StudyEvidence.objects.filter(user=user, client_request_id=req_id).first()
    if existing_ev is not None:
        if (
            existing_ev.task_id != item.pk
            or "pool_item" not in existing_ev.result
            or existing_ev.request_digest not in (digest, req_id.hex)
        ):
            raise PlanChanged()
        return dict(existing_ev.result)

    if item.status not in _OPEN_ITEM_STATUSES:
        raise PlanChanged()

    if completed_page_end is not None and (item.page_start is None or item.page_end is None):
        raise ValidationError({"completed_page_end": "A valid task page range is required."})

    if (
        completed_page_end is not None
        and item.page_start is not None
        and item.page_end is not None
        and (completed_page_end < item.page_start or completed_page_end > item.page_end)
    ):
        raise ValidationError(
            {
                "completed_page_end": (
                    f"Page must be within task range {item.page_start}-{item.page_end}."
                )
            }
        )

    now = timezone.now()
    today = plan_today(profile_for(user))
    is_finished = bool(mark_completed)
    if completed_page_end is not None:
        item.completed_page_end = max(item.completed_page_end or 0, completed_page_end)
        if item.page_end is not None and item.completed_page_end >= item.page_end:
            is_finished = True

    if is_finished:
        item.status = StudyPlanItem.Status.COMPLETED
        item.completed_at = now
        item.status_changed_at = now
    else:
        item.status = StudyPlanItem.Status.IN_PROGRESS
        item.status_changed_at = now

    # This endpoint accepts student declarations, not authoritative activity outcomes.
    item.evidence_source = "self_reported"
    item.revision += 1
    item.save()

    pool = item.pool_item
    if pool is not None:
        _update_declared_pool_progress(item, pool, minutes=minutes)

    has_page_target = bool(
        completed_page_end
        and item.source_file_id
        and item.content_version_id
        and item.activity == StudyPlanItem.Activity.READING
    )
    ev_page_start = item.page_start if has_page_target else None
    ev_page_end = completed_page_end if has_page_target else None
    payload = {
        "item": study_plan_item_payload(item),
        "completed": is_finished,
        "early_completion": bool(is_finished and item.scheduled_date > today),
        "pool_item": _serialize_pool_item(pool) if pool is not None else None,
    }
    json_payload: dict[str, Any] = dict(json.loads(json.dumps(payload, default=str)))
    StudyEvidence.objects.create(
        user=user,
        task=item,
        content_version=item.content_version,
        source_file=item.source_file,
        edition=item.edition,
        activity=item.activity[:16],
        page_start=ev_page_start,
        page_end=ev_page_end,
        minutes=min(480, max(0, int(minutes))),
        reserved_minutes=min(480, max(0, int(minutes))),
        client_request_id=req_id,
        request_digest=digest,
        result=json_payload,
        occurred_on=today,
    )
    StudentLearningProfile.objects.update_or_create(user=user, defaults={"last_activity_at": now})
    if is_finished:
        from apps.intelligence.events import emit_learning_event
        from apps.intelligence.models import LearningEvent

        emit_learning_event(
            user=user,
            event_type=LearningEvent.EventType.PLAN_TASK_COMPLETED,
            source_system="study_plans",
            source_record_id=str(item.pk),
            idempotency_key=f"study_plans:task_complete:{item.pk}",
            content_version_id=item.content_version_id,
            occurred_at=now,
            payload={
                "target_type": "study_plan_item",
                "target_id": str(item.pk),
                "evidence_source": "self_reported",
            },
        )
    if pool is not None:
        queue_progress_replan(user)
    return json_payload


def queue_progress_replan(user: User) -> None:
    """Coalesce progress changes for the existing operations scheduler."""
    due = timezone.now() + timedelta(minutes=5)
    StudyPlan.objects.filter(
        user=user, status__in=_ACTIVE_PLAN_STATUSES, auto_replan_enabled=True
    ).filter(Q(next_replan_at__isnull=True) | Q(next_replan_at__gt=due)).update(next_replan_at=due)


def _snapshot_item(item: StudyPlanItem) -> dict[str, Any]:
    return {
        "item_id": str(item.id),
        "pool_item_id": str(item.pool_item_id) if item.pool_item_id else None,
        "title": item.title,
        "subject": item.subject,
        "catalog_subject_id": str(item.catalog_subject_id) if item.catalog_subject_id else None,
        "content_version_id": str(item.content_version_id) if item.content_version_id else None,
        "catalog_document_id": str(item.catalog_document_id) if item.catalog_document_id else None,
        "source_file_id": str(item.source_file_id) if item.source_file_id else None,
        "review_item_id": str(item.review_item_id) if item.review_item_id else None,
        "activity": item.activity,
        "edition": item.edition,
        "page_start": item.page_start,
        "page_end": item.page_end,
        "question_ids": item.question_ids,
        "question_source": item.question_source,
        "difficulty": item.difficulty,
        "priority_reasons": item.priority_reasons,
        "scheduled_date": item.scheduled_date.isoformat(),
        "duration_minutes": item.duration_minutes,
        "plan_mode": item.plan_mode,
        "pinned": item.pinned,
        "locked_by_user": item.locked_by_user,
        "auto_assigned": item.auto_assigned,
        "slice_index": item.slice_index,
    }


@transaction.atomic
def commit_plan_revision(
    user: User,
    *,
    trigger: str,
    scheduled_specs: list[dict[str, Any]],
    reason_codes: list[str] | None = None,
    config_version: PlannerConfigVersion | None = None,
    client_request_id: UUID | None = None,
    algorithm_version: str = "v3.0",
    preserve_pool_ids: set[UUID] | None = None,
    unavailable_days: set[date] | None = None,
    schedule_health: dict[str, Any] | None = None,
) -> PlanRevision:
    """Atomically commit a new future schedule while preserving completed/past/locked work."""
    User.objects.select_for_update().get(pk=user.pk)
    if client_request_id is not None:
        existing = PlanRevision.objects.filter(
            user=user, client_request_id=client_request_id
        ).first()
        if existing is not None:
            return existing

    today = plan_today(profile_for(user))
    now = timezone.now()

    future_open = list(
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date__gte=today,
            status__in=_OPEN_ITEM_STATUSES,
            auto_assigned=True,
        )
        .filter(
            Q(locked_by_user=False, pinned=False)
            | Q(scheduled_date__in=unavailable_days or (), pool_item__isnull=False)
        )
        .filter(Q(plan_revision__isnull=False) | Q(pool_item__isnull=False))
        .exclude(pool_item_id__in=preserve_pool_ids or ())
        .order_by("scheduled_date", "created_at", "id")
    )
    previous_snapshot = [_snapshot_item(item) for item in future_open]

    revision = PlanRevision.objects.create(
        user=user,
        trigger=trigger,
        reason_codes=list(reason_codes or []),
        diff_summary={
            "superseded_count": len(future_open),
            "created_count": len(scheduled_specs),
            "previous_snapshot": previous_snapshot,
            **({"schedule_health": schedule_health} if schedule_health is not None else {}),
        },
        future_snapshot=[],
        config_version=config_version,
        algorithm_version=algorithm_version,
        client_request_id=client_request_id,
    )

    if future_open:
        StudyPlanItem.objects.filter(pk__in=[item.pk for item in future_open]).update(
            status=StudyPlanItem.Status.SUPERSEDED,
            status_changed_at=now,
            updated_at=now,
        )

    created_items: list[StudyPlanItem] = []
    scheduled_pool_ids: list[UUID] = []
    for idx, spec in enumerate(scheduled_specs):
        sched_date = spec["scheduled_date"]
        if isinstance(sched_date, str):
            sched_date = date.fromisoformat(sched_date)
        pool_item: TaskPoolItem | None = spec.get("pool_item")
        pool_item_id = pool_item.pk if pool_item is not None else spec.get("pool_item_id")
        if pool_item is not None and pool_item.state in (
            TaskPoolItem.State.COMPLETED,
            TaskPoolItem.State.DISMISSED,
            TaskPoolItem.State.ARCHIVED,
        ):
            continue

        activity = spec.get(
            "activity", pool_item.activity if pool_item else StudyPlanItem.Activity.MANUAL
        )
        duration = max(
            1 if activity == StudyPlanItem.Activity.REVIEW else 5,
            min(MAX_TASK_DURATION_MINUTES, int(spec["duration_minutes"])),
        )
        item = StudyPlanItem.objects.create(
            user=user,
            pool_item_id=pool_item_id,
            plan_revision=revision,
            planning_key=f"v3:{revision.pk.hex[:10]}:{idx}:{uuid.uuid4().hex[:6]}",
            catalog_subject_id=spec.get(
                "catalog_subject_id", pool_item.catalog_subject_id if pool_item else None
            ),
            content_version_id=spec.get(
                "content_version_id", pool_item.content_version_id if pool_item else None
            ),
            catalog_document_id=spec.get(
                "catalog_document_id", pool_item.catalog_document_id if pool_item else None
            ),
            source_file_id=spec.get(
                "source_file_id", pool_item.source_file_id if pool_item else None
            ),
            review_item_id=spec.get(
                "review_item_id", pool_item.review_item_id if pool_item else None
            ),
            title=(spec.get("title") or (pool_item.title if pool_item else "Study task"))[:180],
            subject=spec.get("subject", ""),
            activity=activity,
            edition=spec.get("edition", pool_item.edition if pool_item else "university"),
            page_start=spec.get("page_start", pool_item.page_start if pool_item else None),
            page_end=spec.get("page_end", pool_item.page_end if pool_item else None),
            question_ids=list(
                spec.get("question_ids", pool_item.question_ids if pool_item else [])
            ),
            question_source=spec.get(
                "question_source", pool_item.question_source if pool_item else ""
            ),
            difficulty=str(spec.get("difficulty", pool_item.difficulty if pool_item else "medium"))[
                :8
            ],
            priority_reasons=list(
                spec.get("priority_reasons", pool_item.priority_reasons if pool_item else [])
            ),
            scheduled_date=sched_date,
            duration_minutes=duration,
            status=StudyPlanItem.Status.PLANNED,
            plan_mode=spec.get("plan_mode", "normal"),
            auto_assigned=bool(spec.get("auto_assigned", True)),
            locked_by_user=bool(spec.get("locked_by_user", False)),
            pinned=bool(spec.get("pinned", False)),
            slice_index=int(spec.get("slice_index", 0)),
            bank_revision=spec.get("bank_revision", pool_item.bank_revision if pool_item else None),
        )
        created_items.append(item)
        if pool_item_id is not None:
            scheduled_pool_ids.append(pool_item_id)

    if scheduled_pool_ids:
        TaskPoolItem.objects.filter(
            pk__in=scheduled_pool_ids,
            state__in=(TaskPoolItem.State.POOL_READY, TaskPoolItem.State.DEFERRED),
        ).update(state=TaskPoolItem.State.SCHEDULED, updated_at=now)

    revision.future_snapshot = [_snapshot_item(item) for item in created_items]
    revision.diff_summary = {
        **revision.diff_summary,
        "created_count": len(created_items),
    }
    revision.save(update_fields=["future_snapshot", "diff_summary"])
    return revision


@transaction.atomic
def rollback_plan_revision(
    user: User,
    revision_id: UUID,
    *,
    client_request_id: UUID | None = None,
) -> dict[str, Any]:
    """Restore ONLY future uncompleted tasks from a prior PlanRevision; never erase evidence."""
    User.objects.select_for_update().get(pk=user.pk)
    if client_request_id is not None:
        existing = PlanRevision.objects.filter(
            user=user, client_request_id=client_request_id
        ).first()
        if existing is not None:
            return {
                "revision_id": str(existing.id),
                "rolled_back_from": str(existing.rolled_back_from_id),
                "restored_count": len(existing.future_snapshot),
                "preserved_completed": True,
                "preserved_evidence": True,
            }

    target = PlanRevision.objects.filter(pk=revision_id, user=user).first()
    if target is None:
        raise NotFound("Plan revision not found.")

    today = plan_today(profile_for(user))
    snapshot = list(target.future_snapshot or [])
    pool_ids = [UUID(entry["pool_item_id"]) for entry in snapshot if entry.get("pool_item_id")]
    pool_by_id = {p.pk: p for p in TaskPoolItem.objects.filter(user=user, pk__in=pool_ids)}

    linked_pool_ids = set(
        PlanTaskLink.objects.filter(pool_item_id__in=pool_ids, plan__user=user).values_list(
            "pool_item_id", flat=True
        )
    )
    active_pool_ids = set(
        PlanTaskLink.objects.filter(
            pool_item_id__in=pool_ids,
            plan__user=user,
            plan__status__in=_ACTIVE_PLAN_STATUSES,
            suppressed_for_plan=False,
        ).values_list("pool_item_id", flat=True)
    )
    restorable_specs: list[dict[str, Any]] = []
    skipped_completed = 0
    for entry in snapshot:
        sched_date = date.fromisoformat(entry["scheduled_date"])
        if sched_date < today:
            continue
        pid = UUID(entry["pool_item_id"]) if entry.get("pool_item_id") else None
        if pid is not None:
            pool_item = pool_by_id.get(pid)
            if (
                pool_item is None
                or pool_item.state
                in (
                    TaskPoolItem.State.COMPLETED,
                    TaskPoolItem.State.DISMISSED,
                    TaskPoolItem.State.ARCHIVED,
                )
                or (pid in linked_pool_ids and pid not in active_pool_ids)
            ):
                skipped_completed += 1
                continue
        restorable_specs.append(
            {
                **entry,
                "scheduled_date": sched_date,
                "pool_item": pool_by_id.get(pid) if pid is not None else None,
            }
        )

    rollback_rev = commit_plan_revision(
        user,
        trigger=PlanRevision.Trigger.ROLLBACK,
        scheduled_specs=restorable_specs,
        reason_codes=["rollback_future_only"],
        config_version=target.config_version,
        client_request_id=client_request_id,
    )
    rollback_rev.rolled_back_from = target
    rollback_rev.save(update_fields=["rolled_back_from"])
    return {
        "revision_id": str(rollback_rev.id),
        "rolled_back_from": str(target.id),
        "restored_count": len(rollback_rev.future_snapshot),
        "skipped_completed_or_dismissed": skipped_completed,
        "preserved_completed": True,
        "preserved_evidence": True,
    }


@transaction.atomic
def update_v3_task(
    user: User,
    item_id: UUID,
    *,
    expected_revision: int | None = None,
    pinned: bool | None = None,
    scheduled_date: date | None = None,
    duration_minutes: int | None = None,
) -> dict[str, Any]:
    """Pin/unpin, reschedule, or resize a v3 StudyPlanItem while enforcing optimistic revision."""
    User.objects.select_for_update().get(pk=user.pk)
    item = (
        StudyPlanItem.objects.select_related(
            "pool_item",
            "catalog_subject",
            "planner_run",
            "content_version__learning_object",
            "catalog_document",
            "review_item",
        )
        .filter(pk=item_id, user=user)
        .first()
    )
    if item is None:
        raise NotFound("Task not found.")
    if expected_revision is not None and expected_revision != item.revision:
        raise PlanChanged()
    if item.status in (
        StudyPlanItem.Status.COMPLETED,
        StudyPlanItem.Status.SUPERSEDED,
        StudyPlanItem.Status.DISMISSED,
    ):
        raise ValidationError({"task": "Only open tasks can be pinned or rescheduled."})

    profile = profile_for(user)
    today = plan_today(profile)
    if scheduled_date is not None or duration_minutes is not None or pinned is True:
        from .runner_v3 import available_study_minutes

        day = scheduled_date or item.scheduled_date
        entered_m = duration_minutes if duration_minutes is not None else item.duration_minutes
        active_plans = StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES)
        capacity = available_study_minutes(profile, day=day, plans=active_plans)
        occupied = (
            StudyPlanItem.objects.filter(
                user=user,
                scheduled_date=day,
                status__in=(
                    StudyPlanItem.Status.COMPLETED,
                    StudyPlanItem.Status.IN_PROGRESS,
                    StudyPlanItem.Status.PLANNED,
                ),
            )
            .exclude(pk=item.pk)
            .aggregate(total=Sum("duration_minutes"))["total"]
            or 0
        )
        deadline = effective_deadline_for_pool_item(item.pool_item) if item.pool_item else None
        if deadline is not None and day > deadline:
            raise ValidationError({"scheduled_date": "Choose a date before the task deadline."})
        if occupied + entered_m > capacity:
            raise ValidationError(
                {"scheduled_date": "The task exceeds available study time on that date."},
                code="daily_capacity_exceeded",
            )
    if scheduled_date is not None:
        if scheduled_date < today:
            raise ValidationError({"scheduled_date": "Scheduled date must be today or later."})
        item.scheduled_date = scheduled_date
        item.locked_by_user = True
        item.pinned = True if pinned is None else bool(pinned)
        if item.status == StudyPlanItem.Status.DEFERRED:
            item.status = StudyPlanItem.Status.PLANNED
    if pinned is not None:
        item.pinned = bool(pinned)
        item.locked_by_user = bool(pinned) or not item.auto_assigned
    if duration_minutes is not None:
        item.duration_minutes = max(5, min(MAX_TASK_DURATION_MINUTES, int(duration_minutes)))

    item.revision += 1
    item.save(
        update_fields=[
            "scheduled_date",
            "pinned",
            "locked_by_user",
            "duration_minutes",
            "status",
            "revision",
            "updated_at",
        ]
    )
    if item.pool_item is not None and pinned is not None:
        pool = item.pool_item
        pool.locked_by_user = bool(pinned)
        pool.revision += 1
        pool.save(update_fields=["locked_by_user", "revision", "updated_at"])
    return {"item": study_plan_item_payload(item)}


def assistant_quota_status(
    user: User,
    *,
    profile: StudyPlanProfile | None = None,
    rule: CohortRolloutRule | None = None,
) -> dict[str, Any]:
    """Read-only assistant daily quota snapshot (1 query)."""
    from .v3_models import AssistantActionLog

    prof = profile or profile_for(user)
    local_day = timezone.localdate(timezone=ZoneInfo(prof.timezone))
    cfg, _ = active_planner_config(user)
    daily_limit = max(0, int(cfg.get("assistant_daily_quota", 5)))
    used_today = AssistantActionLog.objects.filter(
        user=user, local_day=local_day, quota_charged=True
    ).count()
    return {
        "used": used_today,
        "limit": daily_limit,
        "remaining": max(0, daily_limit - used_today),
        "local_day": local_day.isoformat(),
        "assistant_enabled": bool(rule.assistant_enabled) if rule is not None else True,
    }


def v3_today_payload(user: User) -> dict[str, Any]:
    """Pure read-only Today view payload (zero writes, zero locks, bounded queries)."""
    enabled, rule = is_v3_enabled_for_user(user)
    profile = profile_for(user)
    today = plan_today(profile)
    plans = list(
        StudyPlan.objects.filter(user=user)
        .exclude(status=StudyPlan.Status.ARCHIVED)
        .prefetch_related(
            "scopes__catalog_subject",
            "scopes__sheets",
            "exclusions__sheet__published_version",
            "exclusions__sheet__current_version",
        )
    )
    today_items = list(
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date=today,
        )
        .exclude(
            status__in=(
                StudyPlanItem.Status.SUPERSEDED,
                StudyPlanItem.Status.DISMISSED,
                StudyPlanItem.Status.PAUSED,
            )
        )
        .select_related(
            "catalog_subject",
            "planner_run",
            "content_version__learning_object",
            "catalog_document",
            "review_item",
            "pool_item__quiz_version__quiz",
        )
        .prefetch_related("content_version__assets__managed_file")
        .order_by("created_at", "id")
    )
    due_reviews = ReviewItem.objects.filter(
        user=user, state=ReviewItem.State.ACTIVE, next_review_at__lte=timezone.now()
    ).count()
    latest_rev = (
        PlanRevision.objects.filter(user=user)
        .only("id", "trigger", "reason_codes", "diff_summary", "created_at")
        .first()
    )
    planned_minutes = sum(i.duration_minutes for i in today_items)
    completed_minutes = sum(
        i.duration_minutes for i in today_items if i.status == StudyPlanItem.Status.COMPLETED
    )
    from .tracking_v3 import today_tracking_summary

    tracking = today_tracking_summary(user, today)
    avail = availability_payload(profile)
    return {
        "enabled": enabled,
        "schema_version": 3,
        "today": today,
        "rollout": {
            "enabled": enabled,
            "shadow_mode": bool(rule.shadow_mode) if rule else False,
            "ai_enabled": bool(rule.ai_enabled) if rule else False,
            "assistant_enabled": bool(rule.assistant_enabled) if rule else False,
        },
        "availability": avail,
        "plans": [_serialize_plan(p) for p in plans],
        "today_tasks": [study_plan_item_payload(item) for item in today_items],
        "additional_study": tracking["additional_items"],
        "due_reviews_count": due_reviews,
        "summary": {
            "planned_minutes": planned_minutes,
            "completed_minutes": completed_minutes,
            "actual_study_minutes": tracking["actual_study_minutes"],
            "actual_study_seconds": tracking["actual_study_seconds"],
            "additional_study_minutes": tracking["additional_study_minutes"],
            "additional_pages_count": tracking["additional_pages_count"],
            "additional_activities_count": tracking["additional_activities_count"],
            "total_tasks": len(today_items),
            "completed_tasks": sum(
                1 for i in today_items if i.status == StudyPlanItem.Status.COMPLETED
            ),
            "rescue_active": any(
                p.rescue_active and p.status in _ACTIVE_PLAN_STATUSES for p in plans
            ),
            "schedule_health": (
                latest_rev.diff_summary.get("schedule_health")
                if latest_rev is not None and any(p.status in _ACTIVE_PLAN_STATUSES for p in plans)
                else None
            ),
        },
        "latest_revision": (
            {
                "id": str(latest_rev.id),
                "trigger": latest_rev.trigger,
                "reason_codes": latest_rev.reason_codes,
                "created_at": latest_rev.created_at,
            }
            if latest_rev is not None
            else None
        ),
    }


def v3_calendar_payload(user: User, start: date, end: date) -> dict[str, Any]:
    """Pure read-only calendar schedule window (<=42 days)."""
    items = list(
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date__gte=start,
            scheduled_date__lte=end,
        )
        .exclude(
            status__in=(
                StudyPlanItem.Status.SUPERSEDED,
                StudyPlanItem.Status.DISMISSED,
                StudyPlanItem.Status.PAUSED,
            )
        )
        .select_related(
            "catalog_subject",
            "planner_run",
            "content_version__learning_object",
            "catalog_document",
            "review_item",
            "pool_item__quiz_version__quiz",
        )
        .prefetch_related("content_version__assets__managed_file")
        .order_by("scheduled_date", "created_at", "id")
    )
    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        by_day[item.scheduled_date.isoformat()].append(study_plan_item_payload(item))
    return {
        "from": start,
        "to": end,
        "days": [
            {"date": day_key, "items": day_items} for day_key, day_items in sorted(by_day.items())
        ],
        "total_items": len(items),
    }


def v3_pool_payload(
    user: User,
    *,
    tier: str | None = None,
    state: str | None = None,
    plan_id: UUID | None = None,
    subject_id: UUID | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Pure read-only paginated shared Task Pool view."""
    linked = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pk"),
        plan__user=user,
        plan__status__in=(*_ACTIVE_PLAN_STATUSES, StudyPlan.Status.PAUSED),
        suppressed_for_plan=False,
    )
    fixed = StudyPlanItem.objects.filter(
        user=user,
        pool_item_id=OuterRef("pk"),
        status__in=_OPEN_ITEM_STATUSES,
    ).filter(Q(pinned=True) | Q(locked_by_user=True) | Q(auto_assigned=False))
    qs = (
        TaskPoolItem.objects.filter(user=user)
        .exclude(state=TaskPoolItem.State.ARCHIVED)
        .filter(
            ~(Q(canonical_key__startswith="curriculum:") | Q(canonical_key__startswith="remedial:"))
            | Q(state__in=(TaskPoolItem.State.COMPLETED, TaskPoolItem.State.DISMISSED))
            | Exists(linked)
            | Exists(fixed)
        )
    )
    if tier:
        qs = qs.filter(tier=tier)
    if state:
        qs = qs.filter(state=state)
    if subject_id is not None:
        qs = qs.filter(catalog_subject_id=subject_id)
    if plan_id is not None:
        qs = qs.filter(
            plan_links__plan_id=plan_id,
            plan_links__plan__user=user,
            plan_links__plan__status__in=(*_ACTIVE_PLAN_STATUSES, StudyPlan.Status.PAUSED),
            plan_links__suppressed_for_plan=False,
        )

    qs = qs.annotate(
        effective_deadline=Min(
            "plan_links__plan_deadline",
            filter=Q(
                plan_links__suppressed_for_plan=False,
                plan_links__plan__status__in=_ACTIVE_PLAN_STATUSES,
            ),
        )
    ).order_by("effective_deadline", "created_at", "id")

    total = qs.count()
    bounded_limit = max(1, min(100, int(limit)))
    bounded_offset = max(0, int(offset))
    rows = list(qs[bounded_offset : bounded_offset + bounded_limit])
    return {
        "total": total,
        "limit": bounded_limit,
        "offset": bounded_offset,
        "results": [
            _serialize_pool_item(row, effective_deadline=getattr(row, "effective_deadline", None))
            for row in rows
        ],
    }


def _release_unneeded_pool_capacity(user: User) -> int:
    """Release inactive generated work without deleting evidence or canonical keys."""
    active_links = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pk"),
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    )
    fixed = StudyPlanItem.objects.filter(
        user=user,
        pool_item_id=OuterRef("pk"),
        status__in=_OPEN_ITEM_STATUSES,
    ).filter(Q(pinned=True) | Q(locked_by_user=True) | Q(auto_assigned=False))
    now = timezone.now()
    return (
        TaskPoolItem.objects.filter(
            user=user,
            auto_assigned=True,
            locked_by_user=False,
            state__in=(
                TaskPoolItem.State.POOL_READY,
                TaskPoolItem.State.SCHEDULED,
                TaskPoolItem.State.DEFERRED,
            ),
        )
        .filter(
            Q(canonical_key__startswith="curriculum:") | Q(canonical_key__startswith="remedial:")
        )
        .filter(~Exists(active_links), ~Exists(fixed))
        .update(
            state=TaskPoolItem.State.CURRICULUM_BACKLOG, revision=F("revision") + 1, updated_at=now
        )
    )


def _pool_priority_key(item: TaskPoolItem) -> tuple[int, int, datetime, str]:
    deadline = getattr(item, "effective_deadline", None)
    deadline_ord = deadline.toordinal() if isinstance(deadline, date) else date.max.toordinal()
    return (
        _POOL_TIER_PRIORITY.get(item.tier, 3),
        deadline_ord,
        item.created_at,
        str(item.pk),
    )


@transaction.atomic
def promote_curriculum_backlog(
    user: User,
    *,
    max_active: int | None = None,
) -> list[TaskPoolItem]:
    """Promote highest-priority CURRICULUM_BACKLOG items to POOL_READY up to the active pool cap."""
    User.objects.select_for_update().get(pk=user.pk)
    if max_active is None:
        cfg, _ = active_planner_config(user)
        max_active = max(1, int(cfg.get("max_active_task_pool_size", 80)))
    active_count = TaskPoolItem.objects.filter(
        user=user,
        state__in=_ACTIVE_POOL_STATES,
    ).count()
    slots = max(0, max_active - active_count)
    if slots <= 0:
        return []
    backlog = list(
        TaskPoolItem.objects.filter(
            user=user,
            state=TaskPoolItem.State.CURRICULUM_BACKLOG,
            plan_links__plan__status__in=_ACTIVE_PLAN_STATUSES,
            plan_links__suppressed_for_plan=False,
        )
        .annotate(
            effective_deadline=Min(
                "plan_links__plan_deadline",
                filter=Q(
                    plan_links__plan__status__in=_ACTIVE_PLAN_STATUSES,
                    plan_links__suppressed_for_plan=False,
                ),
            )
        )
        .distinct()
    )
    if not backlog:
        return []
    backlog.sort(key=_pool_priority_key)
    promoted: list[TaskPoolItem] = list(backlog[:slots])
    now = timezone.now()
    TaskPoolItem.objects.filter(pk__in=[item.pk for item in promoted]).update(
        state=TaskPoolItem.State.POOL_READY,
        revision=F("revision") + 1,
        updated_at=now,
    )
    for item in promoted:
        item.state = TaskPoolItem.State.POOL_READY
    return promoted


@transaction.atomic
def enforce_active_task_pool_cap(
    user: User,
    *,
    max_active: int | None = None,
) -> dict[str, int]:
    """Enforce the approved maximum active task pool size (default 80) with backlog overflow.

    - Never demotes `IN_PROGRESS` or user-locked (`locked_by_user=True`) items.
    - Demotes lowest-priority active items (`OPTIONAL`/`CORE`, farthest deadline first)
      into `CURRICULUM_BACKLOG` and supersedes their future unpinned scheduled slices.
    - When active count is below cap, promotes highest-priority `CURRICULUM_BACKLOG` items.
    """
    User.objects.select_for_update().get(pk=user.pk)
    if max_active is None:
        cfg, _ = active_planner_config(user)
        max_active = max(1, int(cfg.get("max_active_task_pool_size", 80)))

    _release_unneeded_pool_capacity(user)
    active_items = list(
        TaskPoolItem.objects.filter(
            user=user,
            state__in=_ACTIVE_POOL_STATES,
        )
        .annotate(
            effective_deadline=Min(
                "plan_links__plan_deadline",
                filter=Q(
                    plan_links__plan__status__in=_ACTIVE_PLAN_STATUSES,
                    plan_links__suppressed_for_plan=False,
                ),
            )
        )
        .distinct()
    )
    demoted_count = 0
    if len(active_items) > max_active:
        excess = len(active_items) - max_active
        demotable = [
            item
            for item in active_items
            if item.state != TaskPoolItem.State.IN_PROGRESS and not item.locked_by_user
        ]
        # Highest priority comes first; reverse to demote lowest priority first.
        demotable.sort(key=_pool_priority_key, reverse=True)
        to_demote = demotable[:excess]
        if to_demote:
            demote_ids = [item.pk for item in to_demote]
            now = timezone.now()
            today = plan_today(profile_for(user))
            TaskPoolItem.objects.filter(pk__in=demote_ids).update(
                state=TaskPoolItem.State.CURRICULUM_BACKLOG,
                revision=F("revision") + 1,
                updated_at=now,
            )
            StudyPlanItem.objects.filter(
                user=user,
                pool_item_id__in=demote_ids,
                scheduled_date__gte=today,
                status__in=_OPEN_ITEM_STATUSES,
                auto_assigned=True,
                pinned=False,
                locked_by_user=False,
            ).update(
                status=StudyPlanItem.Status.SUPERSEDED,
                status_changed_at=now,
                revision=F("revision") + 1,
                updated_at=now,
            )
            demoted_count = len(demote_ids)

    promoted = promote_curriculum_backlog(user, max_active=max_active)
    final_active = TaskPoolItem.objects.filter(user=user, state__in=_ACTIVE_POOL_STATES).count()
    return {
        "max_active": max_active,
        "active_count": final_active,
        "demoted_to_backlog": demoted_count,
        "promoted_from_backlog": len(promoted),
    }


def local_day_for_user(user: User, now: datetime | None = None) -> date:
    profile = profile_for(user)
    tz = ZoneInfo(profile.timezone)
    return timezone.localdate(value=now, timezone=tz)
