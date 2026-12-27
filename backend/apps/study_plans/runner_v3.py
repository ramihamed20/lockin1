"""Study Plan 3.0 replan runner, staggered 12h tick, and early-finish pull (SP16)."""

from __future__ import annotations

import time
import uuid
from collections import defaultdict
from dataclasses import replace
from datetime import date, timedelta
from math import ceil
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Exists, F, Min, OuterRef, Q, QuerySet, Sum
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision
from apps.intelligence.study_plan_policy import choose_study_plan_policy

from .curriculum_v3 import refresh_curriculum
from .integrations_v3 import reconcile_open_plan_evidence
from .learning_snapshot import (
    exam_plan_target_date,
    student_exam_periods,
    student_exam_schedules_for_periods,
)
from .mastery_v3 import recent_planning_mastery
from .models import StudyPlanItem, StudyPlanProfile
from .scheduler_v3 import (
    V3FixedWork,
    V3WorkUnit,
    build_horizon_capacities,
    build_schedule_v3,
)
from .services import plan_today, profile_for
from .tracking_v3 import covered_reading_ranges_for_pool
from .v3_models import (
    AUTO_REPLAN_INTERVAL_HOURS,
    PlanRevision,
    PlanTaskLink,
    StudentLearningProfile,
    StudyPlan,
    TaskPoolItem,
)
from .v3_services import (
    active_planner_config,
    commit_plan_revision,
    is_v3_enabled_for_user,
    uncovered_page_intervals,
)

_ACTIVE_PLAN_STATUSES = (StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)
_OPEN_POOL_STATES = (
    TaskPoolItem.State.POOL_READY,
    TaskPoolItem.State.SCHEDULED,
    TaskPoolItem.State.IN_PROGRESS,
    TaskPoolItem.State.DEFERRED,
)


_AUTO_REPLAN_TRIGGERS = (
    PlanRevision.Trigger.AUTO_12H,
    PlanRevision.Trigger.AUTO_48H,
    PlanRevision.Trigger.AUTO_24H,
)


@transaction.atomic
def replan_user_v3(
    user: User,
    *,
    trigger: str = PlanRevision.Trigger.MANUAL_APPLY,
    client_request_id: UUID | None = None,
) -> dict[str, Any]:
    """Run Study Plan 3.0 scheduler across all active plans for `user` and commit a PlanRevision."""
    user = User.objects.select_for_update().get(pk=user.pk)
    if trigger in _AUTO_REPLAN_TRIGGERS and (
        not is_v3_enabled_for_user(user)[0]
        or not entitlement_decision(user=user, entitlement_code="content.premium").allowed
    ):
        return {"replanned": False, "reason": "not_eligible"}
    if client_request_id is not None:
        previous = PlanRevision.objects.filter(
            user=user, client_request_id=client_request_id
        ).first()
        if previous is not None:
            return {
                "replanned": True,
                "revision_id": str(previous.pk),
                "trigger": previous.trigger,
                "assigned_count": len(previous.future_snapshot),
                "reason_codes": previous.reason_codes,
            }
    cfg, cfg_version = active_planner_config(user)
    learning = StudentLearningProfile.objects.filter(user=user).first()
    profile = profile_for(user)
    today = plan_today(profile)
    now = timezone.now()

    active_plans = list(
        StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES).order_by(
            "target_date", "id"
        )
    )
    if not active_plans:
        return {"replanned": False, "reason": "no_active_plans"}
    # The administrator's current exam dates are authoritative, not the
    # snapshot captured when the plan was created.
    periods = list(
        student_exam_periods(user=user).filter(
            pk__in=[p.exam_period_id for p in active_plans if p.exam_period_id]
        )
    )
    periods_by_id = {period.pk: period for period in periods}
    from .learning_snapshot import student_exam_schedules

    for plan in active_plans:
        period = periods_by_id.get(plan.exam_period_id) if plan.exam_period_id is not None else None
        if period is not None:
            target = exam_plan_target_date(period, student_exam_schedules(user=user, period=period))
        elif (
            plan.goal_type == StudyPlan.GoalType.CONTINUOUS
            and plan.target_date < today + timedelta(days=28)
        ):
            target = today + timedelta(days=42)
        else:
            continue
        if target != plan.target_date:
            StudyPlan.objects.filter(pk=plan.pk).update(
                target_date=target, next_replan_at=now, revision=F("revision") + 1, updated_at=now
            )
            plan.target_date = target
            plan.next_replan_at = now

    # Close expired non-continuous plans cleanly instead of trapping them in permanent rescue mode.
    still_active: list[StudyPlan] = []
    for plan in active_plans:
        if plan.goal_type != StudyPlan.GoalType.CONTINUOUS and plan.target_date < today:
            StudyPlan.objects.filter(pk=plan.pk).update(
                status=StudyPlan.Status.COMPLETED,
                rescue_active=False,
                next_replan_at=None,
                paused_until=None,
                revision=F("revision") + 1,
                updated_at=now,
            )
            from .v3_services import _release_unneeded_pool_capacity, _withdraw_future_plan_items

            _withdraw_future_plan_items(plan, today, status=StudyPlanItem.Status.SUPERSEDED)
            _release_unneeded_pool_capacity(user)
        else:
            still_active.append(plan)
    active_plans = still_active
    if not active_plans:
        return {"replanned": False, "reason": "all_plans_expired"}

    active_plans.sort(key=lambda plan: (plan.target_date, str(plan.pk)))
    plans_to_replan = active_plans
    protected_pool_ids: set[UUID] = set()
    if trigger in _AUTO_REPLAN_TRIGGERS:
        # Eligibility and due dates are rechecked after the account lock is acquired.
        plans_to_replan = [
            plan
            for plan in active_plans
            if plan.auto_replan_enabled
            and plan.next_replan_at is not None
            and plan.next_replan_at <= now
        ]
        if not plans_to_replan:
            return {"replanned": False, "reason": "not_due"}
        selected_ids = {plan.pk for plan in plans_to_replan}
        unchanged_plan_ids = [plan.pk for plan in active_plans if plan.pk not in selected_ids]
        protected_pool_ids = set(
            PlanTaskLink.objects.filter(
                plan_id__in=unchanged_plan_ids,
                suppressed_for_plan=False,
            ).values_list("pool_item_id", flat=True)
        )

    reconcile_open_plan_evidence(user)
    refresh_curriculum(user, plans_to_replan, config=cfg, learning=learning)

    horizon_end = max(max(p.target_date for p in active_plans), today + timedelta(days=14))
    horizon_end = min(horizon_end, today + timedelta(days=365))

    # Exam schedule dates for exam-period plans.
    exam_days: dict[date, tuple[list[str], bool]] = {}
    if any(plan.goal_type == StudyPlan.GoalType.CONTINUOUS for plan in active_plans):
        periods = list(student_exam_periods(user=user))
    if periods:
        schedules = [
            schedule
            for schedule in student_exam_schedules_for_periods(user=user, periods=periods)
            if today <= schedule.scheduled_on <= horizon_end
        ]
        by_day: dict[date, list[str]] = defaultdict(list)
        has_end_by_day: dict[date, bool] = {}
        for sched in schedules:
            by_day[sched.scheduled_on].append(str(sched.subject_id))
            has_end_by_day[sched.scheduled_on] = (
                has_end_by_day.get(sched.scheduled_on, True) and sched.ends_at is not None
            )
        for d_key, subjs in by_day.items():
            exam_days[d_key] = (subjs, has_end_by_day[d_key])

    capacities = build_horizon_capacities(
        start=today,
        end=horizon_end,
        daily_minutes=profile.daily_minutes,
        weekdays=list(profile.weekdays),
        weekly_minutes=dict(profile.weekly_minutes or {}),
        date_minutes=dict(profile.date_minutes or {}),
        exam_days=exam_days,
    )
    unavailable_days = {day.day for day in capacities if day.minutes == 0}

    # Fixed/locked/completed work inside the horizon occupies daily capacity first.
    locked_items = list(
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date__gte=today,
            scheduled_date__lte=horizon_end,
        )
        .filter(
            Q(status=StudyPlanItem.Status.COMPLETED)
            | Q(
                status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
                locked_by_user=True,
            )
            | Q(
                status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
                pinned=True,
            )
            | Q(
                status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
                auto_assigned=False,
            )
            | Q(status=StudyPlanItem.Status.PLANNED, plan_revision=None, pool_item=None)
            | Q(
                status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
                pool_item_id__in=protected_pool_ids,
            )
        )
        .exclude(
            scheduled_date__in=unavailable_days,
            status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
            auto_assigned=True,
            pool_item__isnull=False,
        )
        .only(
            "id",
            "scheduled_date",
            "duration_minutes",
            "catalog_subject_id",
            "pool_item_id",
            "status",
            "activity",
            "content_version_id",
            "source_file_id",
            "edition",
            "page_start",
        )
    )
    fixed_work = tuple(
        V3FixedWork(
            key=f"fixed:{it.pk}",
            day=it.scheduled_date,
            minutes=it.duration_minutes,
            subject=str(it.catalog_subject_id or ""),
        )
        for it in locked_items
    )
    locked_pool_ids = {
        item.pool_item_id
        for item in locked_items
        if item.pool_item_id is not None and item.status != StudyPlanItem.Status.COMPLETED
    }

    # Shared TaskPoolItems linked to active plans (never resurrecting DISMISSED/COMPLETED!).
    pool_qs = (
        TaskPoolItem.objects.filter(
            user=user,
            state__in=_OPEN_POOL_STATES,
            plan_links__plan__in=plans_to_replan,
            plan_links__suppressed_for_plan=False,
        )
        .exclude(pk__in=locked_pool_ids | protected_pool_ids)
        .annotate(
            effective_deadline=Min(
                "plan_links__plan_deadline",
                filter=Q(
                    plan_links__plan__in=plans_to_replan,
                    plan_links__suppressed_for_plan=False,
                ),
            )
        )
        .distinct()
    )

    pool_by_key: dict[str, TaskPoolItem] = {}
    reading_spans: dict[str, tuple[int, int]] = {}
    prior_reading: dict[tuple[UUID | None, UUID | None, str], str] = {}
    units: list[V3WorkUnit] = []
    reading_keys_by_version: dict[UUID, list[str]] = defaultdict(list)
    practice_units: list[V3WorkUnit] = []
    written_units: list[V3WorkUnit] = []
    exam_units: list[V3WorkUnit] = []
    checkpoint_units: list[V3WorkUnit] = []
    checkpoint_keys_by_version: dict[UUID, list[str]] = defaultdict(list)
    local_zone = ZoneInfo(profile.timezone)
    for item in pool_qs.select_related("review_item").order_by(
        "content_version_id", "source_file_id", "edition", "page_start", "id"
    ):
        deadline: date = getattr(item, "effective_deadline", None) or horizon_end
        earliest = max(today, item.deferred_until) if item.deferred_until else today
        if item.review_item and item.review_item.next_review_at:
            due = timezone.localdate(item.review_item.next_review_at, local_zone)
            earliest = max(earliest, due)
            if earliest > deadline:
                continue
        common: dict[str, Any] = {
            "earliest": earliest,
            "deadline": deadline,
            "activity": item.activity,
            "tier": item.tier,
            "subject": str(item.catalog_subject_id or ""),
            "is_past_years": item.is_past_years,
            "pool_item_id": str(item.pk),
        }
        if item.activity != TaskPoolItem.Activity.READING or not (
            item.page_start and item.page_end
        ):
            key = str(item.pk)
            pool_by_key[key] = item
            unit = V3WorkUnit(
                key=key,
                minutes=max(1, item.remaining_minutes),
                atomic=True if item.question_ids else None,
                **common,
            )
            if item.activity == TaskPoolItem.Activity.COMPREHENSIVE_EXAM:
                exam_units.append(unit)
            elif item.activity == TaskPoolItem.Activity.WRITTEN:
                written_units.append(unit)
            elif item.activity == TaskPoolItem.Activity.QUESTIONS and item.content_version_id:
                practice_units.append(unit)
            elif item.activity == TaskPoolItem.Activity.ACTIVE_STUDY and item.content_version_id:
                checkpoint_units.append(unit)
                checkpoint_keys_by_version[item.content_version_id].append(key)
            else:
                units.append(unit)
            continue

        pages = item.page_end - item.page_start + 1
        page_minutes = max(5, ceil(item.estimated_minutes / pages))
        reported = (
            covered_reading_ranges_for_pool(user, item)
            if item.state == TaskPoolItem.State.IN_PROGRESS or item.content_version_id is not None
            else []
        )
        anchor = item.content_version_id, item.source_file_id, item.edition
        for first, last in uncovered_page_intervals(item.page_start, item.page_end, reported):
            key = f"{item.pk}:{first}"
            pool_by_key[key] = item
            reading_spans[key] = first, page_minutes
            previous_reading = prior_reading.get(anchor)
            units.append(
                V3WorkUnit(
                    key=key,
                    minutes=(last - first + 1) * page_minutes,
                    minutes_per_page=page_minutes,
                    requires=(previous_reading,) if previous_reading else (),
                    **common,
                )
            )
            prior_reading[anchor] = key
            if item.content_version_id:
                reading_keys_by_version[item.content_version_id].append(key)
    fixed_reading: dict[tuple[UUID | None, UUID | None, str], list[StudyPlanItem]] = defaultdict(
        list
    )
    fixed_practice: dict[UUID, date] = {}
    fixed_subject: dict[str, date] = {}
    for fixed_item in locked_items:
        if fixed_item.status == StudyPlanItem.Status.COMPLETED:
            continue
        if fixed_item.activity == StudyPlanItem.Activity.READING:
            fixed_reading[
                fixed_item.content_version_id, fixed_item.source_file_id, fixed_item.edition
            ].append(fixed_item)
        if fixed_item.content_version_id and fixed_item.activity in (
            StudyPlanItem.Activity.READING,
            StudyPlanItem.Activity.ACTIVE_STUDY,
        ):
            fixed_practice[fixed_item.content_version_id] = max(
                fixed_practice.get(fixed_item.content_version_id, today), fixed_item.scheduled_date
            )
        if fixed_item.activity in (
            StudyPlanItem.Activity.READING,
            StudyPlanItem.Activity.ACTIVE_STUDY,
            StudyPlanItem.Activity.QUESTIONS,
            StudyPlanItem.Activity.WRITTEN,
        ):
            subject_key = str(fixed_item.catalog_subject_id or "")
            fixed_subject[subject_key] = max(
                fixed_subject.get(subject_key, today), fixed_item.scheduled_date
            )
    for unit in checkpoint_units:
        target_pool = pool_by_key[unit.key]
        version_id = target_pool.content_version_id
        reading_keys = reading_keys_by_version.get(version_id, []) if version_id else []
        required_keys = [
            key
            for key in reading_keys
            if pool_by_key[key].source_file_id == target_pool.source_file_id
            and pool_by_key[key].edition == target_pool.edition
            and (pool_by_key[key].page_start or 0) <= (target_pool.page_end or 0)
        ]
        fixed_before = fixed_reading[version_id, target_pool.source_file_id, target_pool.edition]
        earliest = max(
            [
                unit.earliest,
                *(
                    reading.scheduled_date
                    for reading in fixed_before
                    if (reading.page_start or 0) <= (target_pool.page_end or 0)
                ),
            ]
        )
        units.append(replace(unit, earliest=earliest, requires=tuple(required_keys)))
    for unit in practice_units:
        version_id = pool_by_key[unit.key].content_version_id
        prerequisites = (
            reading_keys_by_version[version_id] + checkpoint_keys_by_version[version_id]
            if version_id
            else []
        )
        earliest = (
            max(unit.earliest, fixed_practice.get(version_id, today))
            if version_id
            else unit.earliest
        )
        units.append(replace(unit, earliest=earliest, requires=tuple(prerequisites)))

    required_by_subject: dict[str, list[str]] = defaultdict(list)
    for unit in units:
        if unit.subject and unit.activity in {"reading", "active_study", "questions"}:
            required_by_subject[unit.subject].append(unit.key)
    for unit in written_units:
        units.append(
            replace(
                unit,
                earliest=max(unit.earliest, fixed_subject.get(unit.subject, today)),
                requires=tuple(required_by_subject[unit.subject]),
            )
        )
        required_by_subject[unit.subject].append(unit.key)
    for unit in exam_units:
        units.append(
            replace(
                unit,
                earliest=max(unit.earliest, fixed_subject.get(unit.subject, today)),
                requires=tuple(required_by_subject[unit.subject]),
            )
        )

    # Check 4-day silent absence for Welcome-Back Rebalance.
    days_absent = 0
    if learning is not None and learning.last_activity_at is not None:
        days_absent = max(0, (now - learning.last_activity_at).days)
    has_missed = StudyPlanItem.objects.filter(
        user=user,
        scheduled_date__lt=today,
        status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
    ).exists()

    sheet_subjects = {
        sheet_id: str(subject_id)
        for sheet_id, subject_id in PlanTaskLink.objects.filter(
            plan__in=plans_to_replan,
            suppressed_for_plan=False,
            pool_item__sheet__isnull=False,
            pool_item__catalog_subject__isnull=False,
        )
        .values_list("pool_item__sheet_id", "pool_item__catalog_subject_id")
        .distinct()
    }
    occupied: dict[date, int] = defaultdict(int)
    for fixed in fixed_work:
        occupied[fixed.day] += fixed.minutes
    planned_capacity = {
        day.day: max(
            0,
            (
                round(day.minutes * profile.post_exam_capacity_pct / 100)
                if day.exam_has_ends_at and profile.post_exam_study_enabled
                else 0
                if day.exam_subjects
                else day.minutes
            )
            - occupied[day.day],
        )
        for day in capacities
    }
    policy = choose_study_plan_policy(
        work=units,
        capacity=planned_capacity,
        mastery=recent_planning_mastery(user, sheet_subjects, now=now),
        observed=bool(learning and (learning.sample_counts or learning.last_activity_at)),
        reading_speed=learning.u_reading if learning and learning.u_confidence >= 0.4 else 1.0,
    )
    units = [
        replace(unit, priority=unit.priority + policy.priorities.get(unit.subject, 0))
        for unit in units
    ]
    capacities = tuple(
        replace(
            day,
            minutes=max(min(60, day.minutes), day.minutes * policy.capacity_pct // 100),
        )
        if not day.exam_subjects
        else day
        for day in capacities
    )
    was_rescue = any(p.rescue_active for p in plans_to_replan)

    result = build_schedule_v3(
        tuple(units),
        capacities,
        fixed_work,
        was_rescue_active=was_rescue,
        rescue_enter=float(cfg.get("rescue_enter_feasibility", 0.90)),
        rescue_exit=float(cfg.get("rescue_exit_feasibility", 1.00)),
        post_exam_study_enabled=profile.post_exam_study_enabled,
        post_exam_capacity_pct=profile.post_exam_capacity_pct,
        daily_review_share_pct=policy.review_share_pct,
        max_slice_minutes=policy.session_minutes,
        days_since_last_activity=days_absent,
        has_missed_tasks=has_missed,
        silent_absence_days=int(cfg.get("silent_absence_days", 4)),
        welcome_back_day1_pct=int(cfg.get("welcome_back_day1_pct", 85)),
    )

    effective_trigger = (
        PlanRevision.Trigger.WELCOME_BACK if result.welcome_back_triggered else trigger
    )
    specs: list[dict[str, Any]] = []
    for assign in result.assignments:
        pool_obj = pool_by_key.get(assign.key)
        if pool_obj is None:
            continue
        projection: dict[str, Any] = {}
        if assign.key in reading_spans:
            first, page_minutes = reading_spans[assign.key]
            next_page = first + assign.minutes // page_minutes
            projection = {"page_start": first, "page_end": next_page - 1}
            reading_spans[assign.key] = next_page, page_minutes
        specs.append(
            {
                **projection,
                "pool_item": pool_obj,
                "scheduled_date": assign.day,
                "duration_minutes": assign.minutes,
                "slice_index": assign.slice_index,
                "plan_mode": policy.mode,
                "auto_assigned": True,
            }
        )

    required_unplaced = [unit for unit in result.unscheduled if unit.tier != "optional"]
    schedule_health = {
        "unscheduled_required_count": len(required_unplaced),
        "unscheduled_required_minutes": sum(unit.remaining_minutes for unit in required_unplaced),
        "scheduled_required_minutes": sum(
            assignment.minutes for assignment in result.assignments if assignment.tier != "optional"
        ),
        "deferred_optional_count": sum(unit.tier == "optional" for unit in result.unscheduled),
    }
    revision = commit_plan_revision(
        user,
        trigger=effective_trigger,
        scheduled_specs=specs,
        reason_codes=list(result.reason_codes),
        config_version=cfg_version,
        client_request_id=client_request_id,
        preserve_pool_ids=protected_pool_ids,
        unavailable_days=unavailable_days,
        schedule_health=schedule_health,
    )

    # Advance the automatic due time from this successful calculation.
    next_due = now + timedelta(hours=AUTO_REPLAN_INTERVAL_HOURS)
    new_status = StudyPlan.Status.RESCUE_ACTIVE if result.rescue_active else StudyPlan.Status.ACTIVE
    StudyPlan.objects.filter(pk__in=[p.pk for p in plans_to_replan]).update(
        rescue_active=result.rescue_active,
        status=new_status,
        mode=policy.mode,
        intensity=policy.intensity,
        last_replan_at=now,
        next_replan_at=next_due,
        updated_at=now,
    )

    return {
        "replanned": True,
        "revision_id": str(revision.id),
        "trigger": effective_trigger,
        "assigned_count": len(result.assignments),
        "unscheduled_count": len(result.unscheduled),
        "schedule_health": schedule_health,
        "feasibility_ratio": result.feasibility_ratio,
        "rescue_active": result.rescue_active,
        "welcome_back_triggered": result.welcome_back_triggered,
        "warnings": list(result.warnings),
        "reason_codes": list(result.reason_codes),
    }


def _exams_on_day(user: User, plans: QuerySet[StudyPlan], day: date) -> list[Any]:
    periods = list(student_exam_periods(user=user).filter(pk__in=plans.values("exam_period_id")))
    return [
        exam
        for exam in student_exam_schedules_for_periods(user=user, periods=periods)
        if exam.scheduled_on == day
    ]


def available_study_minutes(
    profile: StudyPlanProfile, *, day: date, plans: QuerySet[StudyPlan]
) -> int:
    """Maximum capacity for a manual move on an ordinary or examination day."""
    capacity = build_horizon_capacities(
        start=day,
        end=day,
        daily_minutes=profile.daily_minutes,
        weekdays=profile.weekdays,
        weekly_minutes=profile.weekly_minutes,
        date_minutes=profile.date_minutes,
    )[0].minutes
    exams = _exams_on_day(profile.user, plans, day)
    if exams:
        if not profile.post_exam_study_enabled or any(exam.ends_at is None for exam in exams):
            return 0
        capacity = capacity * profile.post_exam_capacity_pct // 100
    return capacity


@transaction.atomic
def pull_next_available_task(user: User) -> dict[str, Any]:
    """Lightweight immediate pull of one upcoming task into today when student finishes early."""
    User.objects.select_for_update().get(pk=user.pk)
    profile = profile_for(user)
    today = plan_today(profile)
    active = StudyPlan.objects.filter(
        user=user, status__in=_ACTIVE_PLAN_STATUSES, target_date__gte=today
    )
    if not active.exists():
        return {"pulled": False, "item_id": None}
    if _exams_on_day(user, active, today):
        return {"pulled": False, "item_id": None, "reason": "exam_day"}

    capacity = available_study_minutes(profile, day=today, plans=active)
    occupied = (
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date=today,
            status__in=(
                StudyPlanItem.Status.PLANNED,
                StudyPlanItem.Status.IN_PROGRESS,
                StudyPlanItem.Status.COMPLETED,
            ),
        ).aggregate(total=Sum("duration_minutes"))["total"]
        or 0
    )
    room = capacity - occupied
    if room <= 0:
        return {"pulled": False, "item_id": None, "reason": "no_daily_capacity"}

    eligible_link = PlanTaskLink.objects.filter(
        plan__in=active,
        pool_item_id=OuterRef("pool_item_id"),
        plan_deadline__gte=today,
        suppressed_for_plan=False,
    )
    activity = StudyPlanItem.Activity
    pending = StudyPlanItem.objects.filter(
        user=user,
        status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
    ).filter(
        Q(pool_item__isnull=True)
        | (Q(pool_item__state__in=_OPEN_POOL_STATES) & Exists(eligible_link))
    )
    reading = pending.filter(
        activity=activity.READING,
        content_version_id=OuterRef("content_version_id"),
        source_file_id=OuterRef("source_file_id"),
        edition=OuterRef("edition"),
    )
    sheet_work = pending.filter(
        activity__in=(activity.READING, activity.ACTIVE_STUDY),
        content_version_id=OuterRef("content_version_id"),
    )
    subject_work = pending.filter(
        activity__in=(
            activity.READING,
            activity.ACTIVE_STUDY,
            activity.QUESTIONS,
            activity.WRITTEN,
        ),
        catalog_subject_id=OuterRef("catalog_subject_id"),
    )
    candidates = (
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date__gt=today,
            status=StudyPlanItem.Status.PLANNED,
            activity__in=(
                activity.READING,
                activity.REVIEW,
                activity.COMPANION,
                activity.ACTIVE_STUDY,
                activity.QUESTIONS,
                activity.WRITTEN,
                activity.COMPREHENSIVE_EXAM,
            ),
            pool_item__state__in=_OPEN_POOL_STATES,
            duration_minutes__lte=room,
            auto_assigned=True,
            locked_by_user=False,
            pinned=False,
        )
        .filter(Exists(eligible_link))
        .filter(Q(pool_item__deferred_until__isnull=True) | Q(pool_item__deferred_until__lte=today))
    )
    upcoming = (
        candidates.exclude(
            Q(activity=activity.READING)
            & Exists(reading.filter(page_start__lt=OuterRef("page_start")))
        )
        .exclude(
            Q(activity=activity.ACTIVE_STUDY)
            & Exists(reading.filter(page_start__lte=OuterRef("page_end")))
        )
        .exclude(Q(activity=activity.QUESTIONS) & Exists(sheet_work))
        .exclude(
            Q(activity=activity.WRITTEN) & Exists(subject_work.exclude(activity=activity.WRITTEN))
        )
        .exclude(Q(activity=activity.COMPREHENSIVE_EXAM) & Exists(subject_work))
        .order_by("scheduled_date", "created_at", "id")
        .first()
    )
    if upcoming is None:
        if candidates.exists():
            return {"pulled": False, "item_id": None, "reason": "prerequisite_pending"}
        return {"pulled": False, "item_id": None}
    upcoming.scheduled_date = today
    upcoming.revision += 1
    upcoming.save(update_fields=["scheduled_date", "revision", "updated_at"])
    return {"pulled": True, "item_id": str(upcoming.id), "scheduled_date": today}


def run_replan_tick(*, batch_size: int = 25, max_seconds: float = 20.0) -> dict[str, Any]:
    """Bounded staggered 12h auto-replan tick using skip_locked (safe in operations-scheduler)."""
    started = time.monotonic()
    now = timezone.now()
    processed = 0
    errors = 0

    # Auto-resume paused plans whose paused_until date has arrived in the user's local timezone.
    from rest_framework.exceptions import ValidationError as DRFValidationError

    today_utc = timezone.localdate()
    due_resumes = list(
        StudyPlan.objects.filter(
            status=StudyPlan.Status.PAUSED,
            paused_until__isnull=False,
            paused_until__lte=today_utc + timedelta(days=1),
        )
        .select_related("user")
        .order_by("paused_until", "id")[:batch_size]
    )
    for paused_plan in due_resumes:
        if time.monotonic() - started >= max_seconds:
            break
        try:
            user_today = plan_today(profile_for(paused_plan.user))
            if paused_plan.paused_until is not None and paused_plan.paused_until <= user_today:
                from .v3_services import resume_study_plan

                resume_study_plan(paused_plan.user, paused_plan.pk)
                processed += 1
        except DRFValidationError:
            # Expected single-active-plan conflict: leave paused cleanly.
            continue
        except Exception:  # noqa: BLE001
            errors += 1

    # Claim distinct users with due active plans in a bounded batch.
    with transaction.atomic():
        due_plans = list(
            StudyPlan.objects.select_for_update(skip_locked=True)
            .filter(
                status__in=_ACTIVE_PLAN_STATUSES,
                auto_replan_enabled=True,
                next_replan_at__lte=now,
            )
            .order_by("next_replan_at", "id")[:batch_size]
        )
        user_ids: list[UUID] = []
        seen: set[UUID] = set()
        for p in due_plans:
            if p.user_id not in seen:
                seen.add(p.user_id)
                user_ids.append(p.user_id)

    users_by_id = User.objects.in_bulk(user_ids)
    for uid in user_ids:
        if time.monotonic() - started >= max_seconds:
            break
        try:
            user = users_by_id.get(uid)
            if user is None:
                continue
            result = replan_user_v3(user, trigger=PlanRevision.Trigger.AUTO_12H)
            if result["replanned"]:
                processed += 1
        except Exception:  # noqa: BLE001
            errors += 1

    elapsed_ms = round((time.monotonic() - started) * 1000)
    return {
        "processed_users": processed,
        "errors": errors,
        "elapsed_ms": elapsed_ms,
        "batch_size": batch_size,
        "run_id": uuid.uuid4().hex[:10],
    }
