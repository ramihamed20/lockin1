"""P0-D Study Plan 3.0 reconciliation regression tests.

Verifies:
- 80-task active pool cap with `CURRICULUM_BACKLOG` overflow
- Automatic promotion from `CURRICULUM_BACKLOG` on task completion and dismissal
- 12-hour automatic rebalancing cadence (`AUTO_12H`) and config validation
- Universal full-subscription eligibility across universities/programs/cohorts (D19)
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.tests.helpers import create_user
from apps.education.models import AcademicProgram, StudentCohort
from apps.entitlements.services import sync_subscription_entitlements
from apps.product_catalog.models import Plan
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user

from ..models import StudyPlanItem
from ..runner_v3 import run_replan_tick
from ..v3_models import (
    CohortRolloutRule,
    PlannerConfigVersion,
    PlanRevision,
    PlanTaskLink,
    StudyPlan,
    TaskPoolItem,
    default_planner_config,
)
from ..v3_services import (
    active_planner_config,
    complete_manual_task,
    create_study_plan,
    dismiss_task,
    enforce_active_task_pool_cap,
    is_v3_enabled_for_user,
    validate_planner_config,
)
from . import test_foundation as fixtures
from .test_api import authenticated_client

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def test_p0d_config_defaults_and_validation():
    defaults = default_planner_config()
    assert defaults["max_active_task_pool_size"] == 80
    assert defaults["auto_replan_interval_hours"] == 12
    assert defaults["universal_premium_rollout"] is False

    merged = validate_planner_config(
        {"max_active_task_pool_size": 80, "auto_replan_interval_hours": 48}
    )
    assert merged["max_active_task_pool_size"] == 80
    assert merged["auto_replan_interval_hours"] == 12

    with pytest.raises(ValidationError):
        validate_planner_config({"max_active_task_pool_size": 10})
    with pytest.raises(ValidationError):
        validate_planner_config({"auto_replan_interval_hours": 6})


def test_p0d_80_task_active_pool_cap_and_automatic_backlog_promotion(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    today = timezone.localdate()

    plan = StudyPlan.objects.create(
        user=user,
        title="Large Curriculum Plan",
        target_date=today + timedelta(days=30),
        status=StudyPlan.Status.ACTIVE,
    )

    # Create 95 active pool items: 5 urgent, 85 core, 5 optional.
    created_items: list[TaskPoolItem] = []
    for idx in range(95):
        if idx < 5:
            tier = TaskPoolItem.Tier.URGENT
            deadline = today + timedelta(days=3)
        elif idx < 90:
            tier = TaskPoolItem.Tier.CORE
            deadline = today + timedelta(days=10 + (idx % 15))
        else:
            tier = TaskPoolItem.Tier.OPTIONAL
            deadline = today + timedelta(days=25)
        item = TaskPoolItem.objects.create(
            user=user,
            canonical_key=f"curriculum:p0d:item:{idx}",
            tier=tier,
            activity=TaskPoolItem.Activity.READING,
            title=f"Curriculum Item {idx}",
            catalog_subject=subject,
            estimated_minutes=20,
            remaining_minutes=20,
            state=TaskPoolItem.State.POOL_READY,
        )
        PlanTaskLink.objects.create(plan=plan, pool_item=item, plan_deadline=deadline)
        created_items.append(item)

    # Mark one optional item IN_PROGRESS and one locked_by_user — both must be protected.
    in_progress_item = created_items[93]
    in_progress_item.state = TaskPoolItem.State.IN_PROGRESS
    in_progress_item.save(update_fields=["state"])
    locked_item = created_items[94]
    locked_item.locked_by_user = True
    locked_item.save(update_fields=["locked_by_user"])

    summary = enforce_active_task_pool_cap(user, max_active=80)
    assert summary["active_count"] == 80
    assert summary["demoted_to_backlog"] == 15

    backlog_qs = TaskPoolItem.objects.filter(user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG)
    assert backlog_qs.count() == 15

    # Protected items and all 5 URGENT items stay active.
    in_progress_item.refresh_from_db()
    locked_item.refresh_from_db()
    assert in_progress_item.state == TaskPoolItem.State.IN_PROGRESS
    assert locked_item.state == TaskPoolItem.State.POOL_READY
    assert (
        TaskPoolItem.objects.filter(
            user=user, tier=TaskPoolItem.Tier.URGENT, state=TaskPoolItem.State.POOL_READY
        ).count()
        == 5
    )

    # Completing an active item automatically promotes 1 item from CURRICULUM_BACKLOG.
    active_candidate = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.POOL_READY, locked_by_user=False
    ).first()
    assert active_candidate is not None
    scheduled = StudyPlanItem.objects.create(
        user=user,
        pool_item=active_candidate,
        title=active_candidate.title,
        scheduled_date=today,
        duration_minutes=20,
        activity=StudyPlanItem.Activity.MANUAL,
        status=StudyPlanItem.Status.PLANNED,
    )
    complete_manual_task(user, scheduled.pk)
    assert (
        TaskPoolItem.objects.filter(user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG).count()
        == 14
    )

    # Dismissing another active item automatically promotes 1 more item from CURRICULUM_BACKLOG.
    dismiss_target = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.POOL_READY, locked_by_user=False
    ).first()
    assert dismiss_target is not None
    dismiss_task(user, dismiss_target.pk, reason="skip")
    assert (
        TaskPoolItem.objects.filter(user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG).count()
        == 13
    )


def test_p0d_12h_rebalancing_cadence(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    today = timezone.localdate()

    created = create_study_plan(
        user,
        {
            "title": "P0D 12h Cadence Plan",
            "target_date": today + timedelta(days=12),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan = StudyPlan.objects.get(pk=created["id"])
    assert plan.next_replan_at is not None
    # Initial next_replan_at is ~12h ahead (plus deterministic stagger).
    assert plan.next_replan_at > timezone.now() + timedelta(hours=11)

    plan.next_replan_at = timezone.now() - timedelta(minutes=2)
    plan.save(update_fields=["next_replan_at"])

    stats = run_replan_tick(batch_size=10, max_seconds=10.0)
    assert stats["processed_users"] >= 1
    assert stats["errors"] == 0
    plan.refresh_from_db()
    assert plan.next_replan_at is not None
    assert plan.next_replan_at > timezone.now() + timedelta(hours=11)
    assert PlanRevision.objects.filter(user=user, trigger=PlanRevision.Trigger.AUTO_12H).exists()


def test_p0d_universal_full_subscription_eligibility_across_universities(settings):
    # Create a student at a completely different university, program, and cohort
    # (not Tripoli Dentistry Year 2) with zero CohortRolloutRule entries.
    prog = AcademicProgram.objects.create(
        code="benghazi-medicine-p0d", name_en="Benghazi Medicine", name_ar="طب بنغازي"
    )
    cohort = StudentCohort.objects.create(
        program=prog, code="year-3-p0d", name_en="Year 3", name_ar="السنة الثالثة", position=3
    )
    student = create_user(email="p0d-universal@example.com", username="p0d_universal")
    student.cohort = cohort
    student.save(update_fields=["cohort"])
    sub, _ = create_trial_for_user(user=student, source_reference="p0d-universal")
    full_plan = Plan.objects.select_related("current_version").get(code="dentistry_full_year")
    now = timezone.now()
    sub.plan_version = full_plan.current_version
    sub.status = Subscription.Status.ACTIVE
    sub.current_period_started_at = now
    sub.current_period_ends_at = now + timedelta(days=30)
    sub.grace_ends_at = sub.current_period_ends_at
    sub.save()
    sync_subscription_entitlements(subscription_id=sub.id)

    client = authenticated_client(student)

    # Disabled by default when no global rollout or cohort rule is active.
    assert is_v3_enabled_for_user(student)[0] is False
    assert client.get("/api/v1/study-plan/v3/today").status_code == 403

    # Publishing universal_premium_rollout=True unlocks Study Plan 3.0 for ANY university/cohort
    # with an active content.premium subscription.
    cfg_ver = PlannerConfigVersion.objects.create(
        version_number=9901,
        status=PlannerConfigVersion.Status.PUBLISHED,
        config={**default_planner_config(), "universal_premium_rollout": True},
        published_at=now,
    )
    assert is_v3_enabled_for_user(student)[0] is True
    resp = client.get("/api/v1/study-plan/v3/today")
    assert resp.status_code == 200
    assert resp.json()["enabled"] is True

    # An explicit CohortRolloutRule with enabled=False still works as a per-cohort circuit breaker.
    CohortRolloutRule.objects.create(cohort=cohort, enabled=False, reason="circuit_breaker")
    assert is_v3_enabled_for_user(student)[0] is False
    assert client.get("/api/v1/study-plan/v3/today").status_code == 403

    # Existing entitlement restrictions remain enforced even when universal_premium_rollout=True:
    # 1) Non-premium (questions-only) subscriber is blocked (403)
    # 2) Unverified user without subscription/trial is blocked (403)
    # 3) Expired full subscription user is blocked (403)
    # 4) Canceled full subscription user is blocked (403)
    CohortRolloutRule.objects.filter(cohort=cohort).delete()
    q_user = create_user(email="p0d-qonly@example.com", username="p0d_qonly")
    q_user.cohort = cohort
    q_user.save(update_fields=["cohort"])
    q_sub, _ = create_trial_for_user(user=q_user, source_reference="p0d-qonly")
    q_plan = Plan.objects.select_related("current_version").get(code="tripoli_y2_questions_pre")
    q_sub.plan_version = q_plan.current_version
    q_sub.status = Subscription.Status.ACTIVE
    q_sub.current_period_started_at = now
    q_sub.current_period_ends_at = now + timedelta(days=30)
    q_sub.grace_ends_at = q_sub.current_period_ends_at
    q_sub.save()
    sync_subscription_entitlements(subscription_id=q_sub.id)
    assert authenticated_client(q_user).get("/api/v1/study-plan/v3/today").status_code == 403

    unverified_user = create_user(
        email="p0d-unverified@example.com", username="p0d_unverified", verified=False
    )
    unverified_user.cohort = cohort
    unverified_user.save(update_fields=["cohort"])
    assert (
        authenticated_client(unverified_user).get("/api/v1/study-plan/v3/today").status_code == 403
    )

    exp_user = create_user(email="p0d-expired@example.com", username="p0d_expired")
    exp_user.cohort = cohort
    exp_user.save(update_fields=["cohort"])
    exp_sub, _ = create_trial_for_user(user=exp_user, source_reference="p0d-expired")
    exp_sub.plan_version = full_plan.current_version
    exp_sub.status = Subscription.Status.EXPIRED
    exp_sub.current_period_started_at = now - timedelta(days=40)
    exp_sub.current_period_ends_at = now - timedelta(days=10)
    exp_sub.grace_ends_at = now - timedelta(days=5)
    exp_sub.save()
    sync_subscription_entitlements(subscription_id=exp_sub.id)
    assert authenticated_client(exp_user).get("/api/v1/study-plan/v3/today").status_code == 403

    canceled_user = create_user(email="p0d-canceled@example.com", username="p0d_canceled")
    canceled_user.cohort = cohort
    canceled_user.save(update_fields=["cohort"])
    can_sub, _ = create_trial_for_user(user=canceled_user, source_reference="p0d-canceled")
    can_sub.plan_version = full_plan.current_version
    can_sub.status = Subscription.Status.CANCELLED
    can_sub.current_period_started_at = now - timedelta(days=10)
    can_sub.current_period_ends_at = now - timedelta(days=1)
    can_sub.grace_ends_at = now - timedelta(days=1)
    can_sub.save()
    sync_subscription_entitlements(subscription_id=can_sub.id)
    assert authenticated_client(canceled_user).get("/api/v1/study-plan/v3/today").status_code == 403
    cfg_ver.delete()


def test_p0d_12h_rebalancing_preserves_locked_tasks_and_disabled_auto_replan(curriculum, settings):
    settings.STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP = False
    user = curriculum["user"]
    subject = curriculum["subject"]
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    today = timezone.localdate()

    # Plan 1: auto_replan_enabled=True, due for 12h rebalance.
    p1_data = create_study_plan(
        user,
        {
            "title": "Auto 12h Active Plan",
            "target_date": today + timedelta(days=14),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    # Plan 2: auto_replan_enabled=False (user opted out of auto rebalance).
    p2_data = create_study_plan(
        user,
        {
            "title": "Manual Opt-Out Plan",
            "target_date": today + timedelta(days=20),
            "auto_replan_enabled": False,
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan_auto = StudyPlan.objects.get(pk=p1_data["id"])
    plan_manual = StudyPlan.objects.get(pk=p2_data["id"])
    # Mark BOTH due AFTER creating p2 (creating p2 triggers an immediate initial plan).
    plan_auto.next_replan_at = timezone.now() - timedelta(minutes=5)
    plan_auto.save(update_fields=["next_replan_at"])
    original_manual_replan = timezone.now() - timedelta(hours=2)
    plan_manual.auto_replan_enabled = False
    plan_manual.next_replan_at = original_manual_replan
    plan_manual.save(update_fields=["auto_replan_enabled", "next_replan_at"])

    # User-locked & pinned task on today+2 must survive 12h rebalancing unchanged.
    locked_date = today + timedelta(days=2)
    locked_item = StudyPlanItem.objects.create(
        user=user,
        title="Student Locked Session",
        scheduled_date=locked_date,
        duration_minutes=30,
        activity=StudyPlanItem.Activity.MANUAL,
        status=StudyPlanItem.Status.PLANNED,
        auto_assigned=True,
        locked_by_user=True,
        pinned=True,
    )

    stats = run_replan_tick(batch_size=10, max_seconds=10.0)
    assert stats["processed_users"] >= 1
    assert stats["errors"] == 0

    locked_item.refresh_from_db()
    assert locked_item.status == StudyPlanItem.Status.PLANNED
    assert locked_item.scheduled_date == locked_date
    assert locked_item.locked_by_user is True

    plan_auto.refresh_from_db()
    plan_manual.refresh_from_db()
    assert plan_auto.next_replan_at is not None
    assert plan_auto.next_replan_at > timezone.now() + timedelta(hours=11)
    # Opt-out plan was not rebalanced by the 12h tick.
    assert plan_manual.next_replan_at == original_manual_replan


@pytest.mark.django_db(transaction=True)
def test_p0d_concurrent_80_task_pool_cap_and_backlog_promotion():
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from django.db import close_old_connections

    user = create_user(email="p0d-concurrent@example.com", username="p0d_concurrent")
    today = timezone.localdate()
    plan = StudyPlan.objects.create(
        user=user,
        title="Concurrent Pool Cap Plan",
        target_date=today + timedelta(days=30),
        status=StudyPlan.Status.ACTIVE,
    )

    # Seed 80 active items + 20 backlog items (= 100 total).
    active_ids = []
    for idx in range(100):
        state = TaskPoolItem.State.POOL_READY if idx < 80 else TaskPoolItem.State.CURRICULUM_BACKLOG
        item = TaskPoolItem.objects.create(
            user=user,
            canonical_key=f"curriculum:p0d:conc:{idx}",
            tier=TaskPoolItem.Tier.CORE,
            activity=TaskPoolItem.Activity.MANUAL,
            title=f"Concurrent Item {idx}",
            estimated_minutes=20,
            remaining_minutes=20,
            state=state,
        )
        PlanTaskLink.objects.create(
            plan=plan, pool_item=item, plan_deadline=today + timedelta(days=10 + (idx % 10))
        )
        if idx < 80:
            active_ids.append(item.pk)

    # Create 4 scheduled items for concurrent completion + 4 pool items for concurrent dismissal
    # + 2 concurrent enforce_active_task_pool_cap workers (10 concurrent threads!).
    sched_ids = []
    for idx in range(4):
        s_item = StudyPlanItem.objects.create(
            user=user,
            pool_item_id=active_ids[idx],
            title=f"Scheduled {idx}",
            scheduled_date=today,
            duration_minutes=20,
            activity=StudyPlanItem.Activity.MANUAL,
            status=StudyPlanItem.Status.PLANNED,
        )
        sched_ids.append(s_item.pk)
    dismiss_ids = active_ids[4:8]

    barrier = Barrier(10)
    errors: list[Exception] = []

    def _complete(item_id):
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            complete_manual_task(user, item_id)
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            close_old_connections()

    def _dismiss(pool_id):
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            dismiss_task(user, pool_id, reason="concurrent")
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            close_old_connections()

    def _enforce():
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            enforce_active_task_pool_cap(user, max_active=80)
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = [pool.submit(_complete, sid) for sid in sched_ids]
        futures += [pool.submit(_dismiss, pid) for pid in dismiss_ids]
        futures += [pool.submit(_enforce), pool.submit(_enforce)]
        for fut in futures:
            fut.result()

    assert errors == [], f"Concurrency errors: {errors}"
    active_count = TaskPoolItem.objects.filter(
        user=user,
        state__in=(
            TaskPoolItem.State.POOL_READY,
            TaskPoolItem.State.SCHEDULED,
            TaskPoolItem.State.IN_PROGRESS,
            TaskPoolItem.State.DEFERRED,
        ),
    ).count()
    backlog_count = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG
    ).count()
    completed_count = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.COMPLETED
    ).count()
    dismissed_count = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.DISMISSED
    ).count()

    # Exact invariant under concurrent load: 4 completed + 4 dismissed -> 8 promoted from
    # 20 backlog -> active pool stays strictly at 80 and backlog drops to exactly 12.
    assert completed_count == 4
    assert dismissed_count == 4
    assert active_count == 80
    assert backlog_count == 12


def test_p0d_historical_config_cannot_override_12h_policy(curriculum):
    user = curriculum["user"]
    old = PlannerConfigVersion.objects.create(
        version_number=100,
        status=PlannerConfigVersion.Status.PUBLISHED,
        config={"auto_replan_interval_hours": 48},
    )
    CohortRolloutRule.objects.update_or_create(
        cohort=user.cohort, defaults={"enabled": True, "config_version": old}
    )
    effective, version = active_planner_config(user)
    assert version == old
    assert effective["auto_replan_interval_hours"] == 12
    old.refresh_from_db()
    assert old.config["auto_replan_interval_hours"] == 48
