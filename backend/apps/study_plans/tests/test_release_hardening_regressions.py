"""PostgreSQL 18.4 regression tests for Study Plan V3 0.1.6 release hardening fixes."""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.content.models import LearningObjectAsset

from ..exam_models import ExamPeriod, ExamSchedule, ExamSyllabusScope
from ..integrations_v3 import mark_affected_plans_due, register_learning_subscribers
from ..mastery_v3 import (
    _preload_analytics_batch,
    compute_subject_mastery_snapshot,
    student_analytics_payload,
)
from ..models import StudyPlanItem
from ..runner_v3 import replan_user_v3, run_replan_tick
from ..services import plan_today, profile_for
from ..v3_models import (
    CohortRolloutRule,
    PlanScopeExclusion,
    PlanTaskLink,
    SheetDifficultyProfile,
    StudyPlan,
    TaskPoolItem,
)
from ..v3_services import (
    create_study_plan,
    dismiss_task,
    pause_study_plan,
    replace_task,
    resume_study_plan,
    update_study_plan,
    v3_calendar_payload,
    v3_today_payload,
)
from . import test_foundation as fixtures

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def _enable_v3(user) -> None:
    CohortRolloutRule.objects.update_or_create(
        cohort=user.cohort,
        defaults={"enabled": True, "shadow_mode": False, "ai_enabled": False},
    )


def _make_plan(user, subject, *, title: str = "Plan", days: int = 14) -> StudyPlan:
    today = plan_today(profile_for(user))
    data = create_study_plan(
        user,
        {
            "title": title,
            "goal_type": StudyPlan.GoalType.CUSTOM_DATE,
            "target_date": today + timedelta(days=days),
            "edition": "university",
            "scopes": [{"catalog_subject_id": subject.id, "include_future_sheets": True}],
        },
    )
    return StudyPlan.objects.get(pk=data["id"])


def test_pause_resume_lifecycle_guards_and_calendar_hides_paused(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    _enable_v3(user)
    today = plan_today(profile_for(user))
    plan_a = _make_plan(user, subject, title="Plan A")

    # Reject past paused_until.
    with pytest.raises(ValidationError):
        pause_study_plan(user, plan_a.pk, paused_until=today - timedelta(days=1))

    # Reject resuming an already active plan.
    with pytest.raises(ValidationError):
        resume_study_plan(user, plan_a.pk)

    # Pause with valid future date -> PAUSED items must be hidden from calendar.
    pause_study_plan(user, plan_a.pk, paused_until=today + timedelta(days=2))
    plan_a.refresh_from_db()
    assert plan_a.status == StudyPlan.Status.PAUSED
    cal = v3_calendar_payload(user, today, today + timedelta(days=14))
    cal_statuses = {item["status"] for day in cal["days"] for item in day["items"]}
    assert StudyPlanItem.Status.PAUSED not in cal_statuses

    # Create Plan B while Plan A is paused -> resuming Plan A must be blocked.
    plan_b = _make_plan(user, subject, title="Plan B")
    with pytest.raises(ValidationError) as exc:
        resume_study_plan(user, plan_a.pk)
    assert "single_active_plan_mvp" in str(exc.value.get_codes())

    # Re-activating Plan A via update_study_plan must also be blocked while Plan B is active.
    with pytest.raises(ValidationError) as exc_upd:
        update_study_plan(user, plan_a.pk, {"status": StudyPlan.Status.ACTIVE})
    assert "single_active_plan_mvp" in str(exc_upd.value.get_codes())

    # Archive Plan B -> completed/archived plans cannot be paused.
    update_study_plan(user, plan_b.pk, {"status": StudyPlan.Status.ARCHIVED})
    with pytest.raises(ValidationError):
        pause_study_plan(user, plan_b.pk, paused_until=today + timedelta(days=1))

    # Now Plan A can resume cleanly.
    resumed = resume_study_plan(user, plan_a.pk)
    assert resumed["status"] in (StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)
    plan_a.refresh_from_db()
    assert plan_a.paused_until is None
    assert plan_a.next_replan_at is not None


def test_run_replan_tick_auto_resumes_paused_plan_and_respects_single_active_guard(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    _enable_v3(user)
    today = plan_today(profile_for(user))
    plan_a = _make_plan(user, subject, title="Auto Resume A")

    pause_study_plan(user, plan_a.pk, paused_until=today)
    plan_b = _make_plan(user, subject, title="Blocking Plan B")

    # While Plan B is active, tick leaves Plan A paused without reporting an error.
    tick_blocked = run_replan_tick(batch_size=10, max_seconds=10.0)
    plan_a.refresh_from_db()
    assert plan_a.status == StudyPlan.Status.PAUSED
    assert tick_blocked["errors"] == 0

    # Once Plan B is archived, tick auto-resumes Plan A cleanly.
    update_study_plan(user, plan_b.pk, {"status": StudyPlan.Status.ARCHIVED})
    tick_ok = run_replan_tick(batch_size=10, max_seconds=10.0)
    plan_a.refresh_from_db()
    assert plan_a.status in (StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)
    assert plan_a.paused_until is None
    assert tick_ok["errors"] == 0
    assert tick_ok["processed_users"] >= 1


def test_expired_plan_auto_completes_and_today_rescue_counts_active_only(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    _enable_v3(user)
    today = plan_today(profile_for(user))
    plan = _make_plan(user, subject, title="Expiring Plan", days=2)

    # Simulate expiry past target_date.
    StudyPlan.objects.filter(pk=plan.pk).update(
        target_date=today - timedelta(days=1),
        rescue_active=True,
    )
    result = replan_user_v3(user)
    assert result == {"replanned": False, "reason": "all_plans_expired"}

    plan.refresh_from_db()
    assert plan.status == StudyPlan.Status.COMPLETED
    assert plan.rescue_active is False
    assert plan.next_replan_at is None

    # Today payload rescue_active must be False when no active plan is in rescue.
    StudyPlan.objects.filter(pk=plan.pk).update(rescue_active=True)
    today_data = v3_today_payload(user)
    assert today_data["summary"]["rescue_active"] is False


def test_dismiss_task_dismisses_overdue_open_items(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    _enable_v3(user)
    today = plan_today(profile_for(user))
    plan = _make_plan(user, subject, title="Overdue Dismiss Plan")

    pool = TaskPoolItem.objects.create(
        user=user,
        canonical_key=f"manual:overdue:{uuid4().hex}",
        activity=TaskPoolItem.Activity.MANUAL,
        title="Overdue Manual Task",
        catalog_subject=subject,
        estimated_minutes=20,
        remaining_minutes=20,
        state=TaskPoolItem.State.SCHEDULED,
    )
    PlanTaskLink.objects.create(
        plan=plan,
        pool_item=pool,
        plan_deadline=today + timedelta(days=7),
        suppressed_for_plan=False,
    )
    item = StudyPlanItem.objects.create(
        user=user,
        pool_item=pool,
        catalog_subject=subject,
        activity=TaskPoolItem.Activity.MANUAL,
        title="Overdue Manual Task",
        scheduled_date=today - timedelta(days=2),
        duration_minutes=20,
        status=StudyPlanItem.Status.PLANNED,
    )

    dismiss_task(user, item.pk, reason="already_mastered")
    item.refresh_from_db()
    assert item.status == StudyPlanItem.Status.DISMISSED


@pytest.mark.parametrize("day_budget,replacement_minutes", [(0, 15), (60, 360)])
def test_replace_task_rejects_suppressed_or_over_capacity_candidates(
    curriculum, day_budget, replacement_minutes
):
    user = curriculum["user"]
    subject = curriculum["subject"]
    _enable_v3(user)
    today = plan_today(profile_for(user))
    plan = _make_plan(user, subject, title="Replace Guard Plan")
    # Explicit date capacity keeps the test independent of the CI weekday.
    profile = profile_for(user)
    profile.date_minutes = {**profile.date_minutes, str(today): day_budget}
    profile.save()

    orig_pool = TaskPoolItem.objects.create(
        user=user,
        canonical_key=f"manual:orig:{uuid4().hex}",
        activity=TaskPoolItem.Activity.MANUAL,
        title="Original Task",
        catalog_subject=subject,
        estimated_minutes=20,
        remaining_minutes=20,
        state=TaskPoolItem.State.SCHEDULED,
    )
    PlanTaskLink.objects.create(
        plan=plan,
        pool_item=orig_pool,
        plan_deadline=today + timedelta(days=7),
        suppressed_for_plan=False,
    )
    item = StudyPlanItem.objects.create(
        user=user,
        pool_item=orig_pool,
        catalog_subject=subject,
        activity=TaskPoolItem.Activity.MANUAL,
        title="Original Task",
        scheduled_date=today,
        duration_minutes=20,
        status=StudyPlanItem.Status.PLANNED,
    )

    # Create a pool item NOT linked to an active plan -> must not be allowed as replacement.
    orphan_pool = TaskPoolItem.objects.create(
        user=user,
        canonical_key=f"manual:orphan:{uuid4().hex}",
        activity=TaskPoolItem.Activity.MANUAL,
        title="Orphan Pool Task",
        catalog_subject=subject,
        estimated_minutes=15,
        remaining_minutes=15,
        state=TaskPoolItem.State.POOL_READY,
    )
    with pytest.raises(ValidationError):
        replace_task(user, item.pk, replacement_pool_item_id=orphan_pool.pk)

    # Link it to the active plan, but mark it suppressed -> still rejected.
    link = PlanTaskLink.objects.create(
        plan=plan,
        pool_item=orphan_pool,
        plan_deadline=today + timedelta(days=7),
        suppressed_for_plan=True,
    )
    with pytest.raises(ValidationError):
        replace_task(user, item.pk, replacement_pool_item_id=orphan_pool.pk)

    # Unsuppress, but make it exceed day capacity -> rejected by available_minutes guard.
    link.suppressed_for_plan = False
    link.save(update_fields=["suppressed_for_plan"])
    orphan_pool.estimated_minutes = replacement_minutes
    orphan_pool.remaining_minutes = replacement_minutes
    orphan_pool.save(update_fields=["estimated_minutes", "remaining_minutes"])
    with pytest.raises(ValidationError, match="exceeds available study minutes"):
        replace_task(user, item.pk, replacement_pool_item_id=orphan_pool.pk)
    item.refresh_from_db()
    orphan_pool.refresh_from_db()
    assert item.status == StudyPlanItem.Status.PLANNED
    assert orphan_pool.state == TaskPoolItem.State.POOL_READY


def test_admin_exam_and_content_signals_mark_affected_plans_due(curriculum):
    register_learning_subscribers()
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    _enable_v3(user)
    today = plan_today(profile_for(user))

    period = ExamPeriod.objects.create(
        institution=curriculum["period"].institution,
        cohort=user.cohort,
        title="Hardening Midterm",
        kind=ExamPeriod.Kind.MIDTERM,
        status=ExamPeriod.Status.CONFIRMED,
        starts_on=today + timedelta(days=10),
        ends_on=today + timedelta(days=20),
    )
    sched = ExamSchedule.objects.create(
        period=period,
        subject=subject,
        scheduled_on=today + timedelta(days=15),
        status="confirmed",
    )
    ExamSyllabusScope.objects.create(
        period=period,
        subject=subject,
        include_future_sheets=True,
    )

    plan_data = create_study_plan(
        user,
        {
            "title": "Exam Signal Plan",
            "goal_type": StudyPlan.GoalType.EXAM_PERIOD,
            "exam_period_id": period.pk,
            "edition": "university",
            "scopes": [{"catalog_subject_id": subject.id, "include_future_sheets": True}],
        },
    )
    plan = StudyPlan.objects.get(pk=plan_data["id"])
    future_ts = timezone.now() + timedelta(hours=10)

    # 1) ExamPeriod & ExamSchedule save signals pull next_replan_at <= now.
    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
    period.ends_on = today + timedelta(days=25)
    period.save()
    plan.refresh_from_db()
    assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()

    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
    sched.scheduled_on = today + timedelta(days=25)
    sched.save()
    plan.refresh_from_db()
    assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()

    # Replan must update plan.target_date to the extended schedule date.
    replan_user_v3(user)
    plan.refresh_from_db()
    assert plan.target_date == today + timedelta(days=25)

    # 2) Published LearningObject save signal marks plan due via pk__in (safe with distinct()).
    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
    sheet.save()
    plan.refresh_from_db()
    assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()

    # 3) SheetDifficultyProfile save signal marks plan due.
    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
    SheetDifficultyProfile.objects.update_or_create(
        sheet=sheet,
        defaults={"level": SheetDifficultyProfile.Level.HARD},
    )
    plan.refresh_from_db()
    assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()

    # 4) Direct mark_affected_plans_due(subject_id=...) also works cleanly on PostgreSQL.
    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
    updated = mark_affected_plans_due(subject_id=subject.pk)
    assert updated >= 1
    plan.refresh_from_db()
    assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()

    # 5) LearningObjectAsset save signal marks plan due when attached to published sheet version.
    asset = LearningObjectAsset.objects.filter(version=sheet.published_version).first()
    if asset is not None:
        StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=future_ts)
        asset.save()
        plan.refresh_from_db()
        assert plan.next_replan_at is not None and plan.next_replan_at <= timezone.now()


def test_mastery_batched_preloaded_matches_direct_and_ignores_archived_exclusions(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    _enable_v3(user)
    plan = _make_plan(user, subject, title="Analytics Plan")

    # Archive the plan with an exclusion and rescue flag -> must NOT leak into analytics.
    PlanScopeExclusion.objects.get_or_create(
        plan=plan,
        sheet=sheet,
        defaults={"reason": PlanScopeExclusion.Reason.STUDIED_EXTERNALLY},
    )
    StudyPlan.objects.filter(pk=plan.pk).update(
        status=StudyPlan.Status.ARCHIVED,
        rescue_active=True,
    )

    now = timezone.now()
    direct = compute_subject_mastery_snapshot(user=user, subject=subject, sheets=[sheet], now=now)
    preloaded = _preload_analytics_batch(
        user=user, subjects=[subject], sheets_by_subj={subject.pk: [sheet]}, ref_now=now
    )
    batched = compute_subject_mastery_snapshot(
        user=user, subject=subject, sheets=[sheet], now=now, preloaded=preloaded
    )
    assert batched == direct

    payload = student_analytics_payload(user)
    assert "subjects" in payload
