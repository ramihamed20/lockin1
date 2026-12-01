"""P0-D Study Plan 3.0 reconciliation regression tests.

Verifies:
- 80-task active pool cap with `CURRICULUM_BACKLOG` overflow
- Automatic promotion from `CURRICULUM_BACKLOG` on task completion and dismissal
- 48-hour automatic rebalancing cadence (`AUTO_48H`) and config validation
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
    assert defaults["auto_replan_interval_hours"] == 48
    assert defaults["universal_premium_rollout"] is False

    merged = validate_planner_config(
        {"max_active_task_pool_size": 80, "auto_replan_interval_hours": 48}
    )
    assert merged["max_active_task_pool_size"] == 80
    assert merged["auto_replan_interval_hours"] == 48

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

    backlog_qs = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG
    )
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
        TaskPoolItem.objects.filter(
            user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG
        ).count()
        == 14
    )

    # Dismissing another active item automatically promotes 1 more item from CURRICULUM_BACKLOG.
    dismiss_target = TaskPoolItem.objects.filter(
        user=user, state=TaskPoolItem.State.POOL_READY, locked_by_user=False
    ).first()
    assert dismiss_target is not None
    dismiss_task(user, dismiss_target.pk, reason="skip")
    assert (
        TaskPoolItem.objects.filter(
            user=user, state=TaskPoolItem.State.CURRICULUM_BACKLOG
        ).count()
        == 13
    )


def test_p0d_48h_rebalancing_cadence(curriculum):
    user = curriculum["user"]
    subject = curriculum["subject"]
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    today = timezone.localdate()

    created = create_study_plan(
        user,
        {
            "title": "P0D 48h Cadence Plan",
            "target_date": today + timedelta(days=12),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan = StudyPlan.objects.get(pk=created["id"])
    assert plan.next_replan_at is not None
    # Initial next_replan_at is ~48h ahead (plus deterministic stagger).
    assert plan.next_replan_at > timezone.now() + timedelta(hours=47)

    plan.next_replan_at = timezone.now() - timedelta(minutes=2)
    plan.save(update_fields=["next_replan_at"])

    stats = run_replan_tick(batch_size=10, max_seconds=10.0)
    assert stats["processed_users"] >= 1
    assert stats["errors"] == 0
    plan.refresh_from_db()
    assert plan.next_replan_at is not None
    assert plan.next_replan_at > timezone.now() + timedelta(hours=47)
    assert PlanRevision.objects.filter(user=user, trigger=PlanRevision.Trigger.AUTO_48H).exists()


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
    cfg_ver.delete()
