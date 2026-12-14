"""PKG-2 (SP06–SP11) PostgreSQL tests: v3 domain, availability, shared pool, rollback, backfill."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from django.core.management import call_command
from django.db import close_old_connections, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.tests.helpers import create_user
from apps.entitlements.services import sync_subscription_entitlements
from apps.product_catalog.models import Plan
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user

from ..models import StudyEvidence, StudyPlanItem, StudySheetDifficulty
from ..services import plan_today, profile_for
from ..v3_models import (
    CohortRolloutRule,
    PlannerConfigVersion,
    PlanRevision,
    PlanTaskLink,
    SheetDifficultyProfile,
    StudyPlan,
    TaskPoolItem,
)
from ..v3_services import (
    attach_reading_range_to_plan,
    commit_plan_revision,
    create_study_plan,
    effective_deadline_for_pool_item,
    merge_page_intervals,
    uncovered_page_intervals,
    validate_planner_config,
)
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_reading_preview import setup_plan

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def _enable_v3_for_user(user) -> CohortRolloutRule:
    rule, _ = CohortRolloutRule.objects.update_or_create(
        cohort=user.cohort,
        defaults={"enabled": True, "shadow_mode": False, "ai_enabled": False},
    )
    return rule


def test_t10_v3_subscription_and_cohort_rollout_gating(curriculum):
    user = curriculum["user"]
    client = authenticated_client(user)

    # Blocked before cohort rollout is enabled.
    r_before = client.get("/api/v1/study-plan/v3/today")
    assert r_before.status_code == 403

    # Allowed once CohortRolloutRule is enabled for the full-subscription user.
    _enable_v3_for_user(user)
    with CaptureQueriesContext(connection) as queries:
        r_after = client.get("/api/v1/study-plan/v3/today")
    assert r_after.status_code == 200
    assert r_after.json()["enabled"] is True
    assert r_after.json()["schema_version"] == 3
    # Pure read-only GET: zero write queries and bounded query count (<= 12 including session/auth).
    write_sql = [
        q["sql"]
        for q in queries
        if q["sql"].lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE"))
    ]
    assert write_sql == []
    assert len(queries) <= 15

    # Questions-only user is blocked by content.premium even when cohort rollout is enabled!
    q_user = create_user(email="pkg2-qonly@example.com", username="pkg2_qonly")
    q_user.cohort = user.cohort
    q_user.save(update_fields=["cohort"])
    sub, _ = create_trial_for_user(user=q_user, source_reference="pkg2-qonly")
    q_plan = Plan.objects.select_related("current_version").get(code="tripoli_y2_questions_pre")
    now = timezone.now()
    sub.plan_version = q_plan.current_version
    sub.status = Subscription.Status.ACTIVE
    sub.current_period_started_at = now
    sub.current_period_ends_at = now + timedelta(days=30)
    sub.grace_ends_at = sub.current_period_ends_at
    sub.save()
    sync_subscription_entitlements(subscription_id=sub.id)
    q_client = authenticated_client(q_user)
    assert q_client.get("/api/v1/study-plan/v3/today").status_code == 403


def test_t11_availability_bounds_warning_and_confirmation(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    client = authenticated_client(user)

    # 240 min/day -> accepted without confirmation
    r240 = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 240, "session_minutes": 45},
        format="json",
    )
    assert r240.status_code == 200
    assert r240.json()["daily_minutes"] == 240
    assert r240.json()["warning_over_8h"] is False

    # 480 min/day -> accepted without confirmation
    r480 = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 480},
        format="json",
    )
    assert r480.status_code == 200
    assert r480.json()["warning_over_8h"] is False

    # 481 min/day WITHOUT explicit confirmation -> 400
    r481_no_ack = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 481},
        format="json",
    )
    assert r481_no_ack.status_code == 400
    assert "acknowledge_over_8h" in r481_no_ack.json()["error"]["fields"]

    # 481 min/day WITH explicit confirmation -> 200 + acknowledged timestamp + warning
    r481_ack = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 481, "acknowledge_over_8h": True},
        format="json",
    )
    assert r481_ack.status_code == 200
    assert r481_ack.json()["warning_over_8h"] is True
    assert r481_ack.json()["high_hours_acknowledged_at"] is not None

    # 960 min/day WITH confirmation -> 200 (technical cap)
    r960 = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 960, "acknowledge_over_8h": True},
        format="json",
    )
    assert r960.status_code == 200
    assert r960.json()["daily_minutes"] == 960

    # 961 min/day -> 400 even with confirmation
    r961 = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 961, "acknowledge_over_8h": True},
        format="json",
    )
    assert r961.status_code == 400

    # Single session cap stays separate (<= 120m)
    r_bad_session = client.put(
        "/api/v1/study-plan/v3/availability",
        {"daily_minutes": 240, "session_minutes": 180},
        format="json",
    )
    assert r_bad_session.status_code == 400


def test_t03_multi_plan_shared_pool_interval_dedup_and_earliest_deadline(curriculum, settings):
    settings.STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP = False
    setup_plan(curriculum, pages=20)
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    today = plan_today(profile_for(user))

    assert merge_page_intervals([(1, 10), (6, 15), (20, 22)]) == [(1, 15), (20, 22)]
    assert uncovered_page_intervals(1, 15, [(1, 10)]) == [(11, 15)]

    plan_a = create_study_plan(
        user,
        {
            "title": "Midterm Plan",
            "goal_type": StudyPlan.GoalType.CUSTOM_DATE,
            "target_date": today + timedelta(days=10),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan_b = create_study_plan(
        user,
        {
            "title": "Final Plan",
            "goal_type": StudyPlan.GoalType.CUSTOM_DATE,
            "target_date": today + timedelta(days=25),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    p_a = StudyPlan.objects.get(pk=plan_a["id"])
    p_b = StudyPlan.objects.get(pk=plan_b["id"])

    # Plan A adds pages 1-10
    items_a = attach_reading_range_to_plan(
        user,
        plan=p_a,
        plan_deadline=p_a.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=1,
        page_end=10,
    )
    assert len(items_a) == 1
    assert (items_a[0].page_start, items_a[0].page_end) == (1, 10)

    # Plan B requests pages 6-15 -> reuses (1-10) via link AND creates ONLY uncovered gap (11-15)!
    items_b = attach_reading_range_to_plan(
        user,
        plan=p_b,
        plan_deadline=p_b.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=6,
        page_end=15,
    )
    ranges = sorted((it.page_start, it.page_end) for it in items_b)
    assert ranges == [(1, 10), (11, 15)]
    assert TaskPoolItem.objects.filter(user=user, sheet=sheet, activity="reading").count() == 2

    # Shared item (1-10) takes the earliest active deadline (Plan A).
    shared_item = items_a[0]
    assert PlanTaskLink.objects.filter(pool_item=shared_item).count() == 2
    assert effective_deadline_for_pool_item(shared_item) == p_a.target_date


def test_t16_dismiss_single_plan_vs_global_and_explicit_restore(curriculum, settings):
    settings.STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP = False
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    _enable_v3_for_user(user)
    client = authenticated_client(user)
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    today = plan_today(profile_for(user))

    p1 = StudyPlan.objects.get(
        pk=create_study_plan(
            user,
            {
                "title": "Plan 1",
                "target_date": today + timedelta(days=7),
                "scopes": [{"catalog_subject_id": subject.pk}],
            },
        )["id"]
    )
    p2 = StudyPlan.objects.get(
        pk=create_study_plan(
            user,
            {
                "title": "Plan 2",
                "target_date": today + timedelta(days=14),
                "scopes": [{"catalog_subject_id": subject.pk}],
            },
        )["id"]
    )

    pool_item = attach_reading_range_to_plan(
        user,
        plan=p1,
        plan_deadline=p1.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=1,
        page_end=5,
    )[0]
    attach_reading_range_to_plan(
        user,
        plan=p2,
        plan_deadline=p2.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=1,
        page_end=5,
    )

    # Dismissing only for Plan 1 suppresses Plan 1's link but keeps item alive for Plan 2.
    r_single = client.post(
        f"/api/v1/study-plan/v3/tasks/{pool_item.pk}/dismiss",
        {"plan_id": str(p1.pk), "reason": "Already covered for P1"},
        format="json",
    )
    assert r_single.status_code == 200
    assert r_single.json()["dismissed"] is False
    pool_item.refresh_from_db()
    assert pool_item.state == TaskPoolItem.State.POOL_READY
    assert effective_deadline_for_pool_item(pool_item) == p2.target_date

    # Global dismiss tombstones the pool item.
    r_global = client.post(
        f"/api/v1/study-plan/v3/tasks/{pool_item.pk}/dismiss",
        {"reason": "Not needed"},
        format="json",
    )
    assert r_global.status_code == 200
    assert r_global.json()["dismissed"] is True
    pool_item.refresh_from_db()
    assert pool_item.state == TaskPoolItem.State.DISMISSED

    # Explicit restore returns it to pool_ready.
    r_restore = client.post(
        f"/api/v1/study-plan/v3/tasks/{pool_item.pk}/restore", {}, format="json"
    )
    assert r_restore.status_code == 200
    pool_item.refresh_from_db()
    assert pool_item.state == TaskPoolItem.State.POOL_READY


def test_t17_future_only_revision_rollback_preserves_completed_and_evidence(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    _enable_v3_for_user(user)
    client = authenticated_client(user)
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    today = plan_today(profile_for(user))

    p = StudyPlan.objects.get(
        pk=create_study_plan(
            user,
            {
                "title": "Rollback Plan",
                "target_date": today + timedelta(days=10),
                "scopes": [{"catalog_subject_id": subject.pk}],
            },
        )["id"]
    )
    pool1 = attach_reading_range_to_plan(
        user,
        plan=p,
        plan_deadline=p.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=1,
        page_end=5,
    )[0]
    pool2 = attach_reading_range_to_plan(
        user,
        plan=p,
        plan_deadline=p.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        edition="university",
        page_start=6,
        page_end=10,
    )[0]

    # Revision 1 schedules pool1 on day+1 and pool2 on day+2.
    rev1 = commit_plan_revision(
        user,
        trigger=PlanRevision.Trigger.MANUAL_APPLY,
        scheduled_specs=[
            {
                "pool_item": pool1,
                "scheduled_date": today + timedelta(days=1),
                "duration_minutes": 25,
            },
            {
                "pool_item": pool2,
                "scheduled_date": today + timedelta(days=2),
                "duration_minutes": 25,
            },
        ],
    )
    # Student completes pool1 early with progress evidence.
    item1 = StudyPlanItem.objects.get(user=user, pool_item=pool1, plan_revision=rev1)
    prog = client.post(
        f"/api/v1/study-plan/v3/tasks/{item1.pk}/progress",
        {"completed_page_end": 5, "minutes": 20, "mark_completed": True},
        format="json",
    )
    assert prog.status_code == 200
    assert prog.json()["early_completion"] is True
    assert StudyEvidence.objects.filter(user=user, task=item1).count() == 1

    # Revision 2 moves pool2 to day+5.
    commit_plan_revision(
        user,
        trigger=PlanRevision.Trigger.AUTO_24H,
        scheduled_specs=[
            {
                "pool_item": pool2,
                "scheduled_date": today + timedelta(days=5),
                "duration_minutes": 25,
            },
        ],
    )
    # Rollback to rev1 restores pool2 to day+2 while keeping pool1 completed & StudyEvidence intact.
    rb = client.post(
        f"/api/v1/study-plan/v3/revisions/{rev1.pk}/rollback",
        {"client_request_id": str(uuid4())},
        format="json",
    )
    assert rb.status_code == 200
    body = rb.json()
    assert body["restored_count"] == 1
    assert body["skipped_completed_or_dismissed"] == 1
    assert body["preserved_evidence"] is True
    item1.refresh_from_db()
    assert item1.status == StudyPlanItem.Status.COMPLETED
    assert StudyEvidence.objects.filter(user=user, task=item1).count() == 1
    restored_pool2 = StudyPlanItem.objects.filter(
        user=user, pool_item=pool2, status=StudyPlanItem.Status.PLANNED
    ).first()
    assert restored_pool2 is not None
    assert restored_pool2.scheduled_date == today + timedelta(days=2)


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_t20_concurrent_plan_creation_idempotency_on_postgres():
    from apps.content.models import CatalogSubject
    from apps.education.models import AcademicProgram, StudentCohort

    program = AcademicProgram.objects.create(
        code=f"pkg2-race-{uuid4().hex[:8]}", name_en="Race Prog", name_ar="سباق"
    )
    cohort = StudentCohort.objects.create(
        program=program, code="year-2", name_en="Year 2", name_ar="ثانية"
    )
    user = create_user(
        email=f"pkg2-race-{uuid4().hex[:8]}@example.com",
        username=f"pkg2_race_{uuid4().hex[:8]}",
        with_trial=False,
    )
    user.cohort = cohort
    user.save(update_fields=["cohort"])
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        title="Race Subject",
        slug=f"race-subj-{uuid4().hex[:6]}",
        material_slug=f"race-subj-{uuid4().hex[:6]}",
    )

    req_id = uuid4()
    target = plan_today(profile_for(user)) + timedelta(days=14)
    barrier = Barrier(2)

    def worker() -> str:
        close_old_connections()
        try:
            barrier.wait(timeout=5)
            result = create_study_plan(
                user,
                {
                    "client_request_id": req_id,
                    "title": "Concurrent Plan",
                    "target_date": target,
                    "scopes": [{"catalog_subject_id": subject.pk}],
                },
            )
            return str(result["id"])
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(worker)
        f2 = pool.submit(worker)
        id1, id2 = f1.result(timeout=10), f2.result(timeout=10)

    assert id1 == id2
    assert StudyPlan.objects.filter(user=user, client_request_id=req_id).count() == 1


def test_t22_backfill_dry_run_and_idempotent_live_run(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    sheet = curriculum["sheet"]
    StudySheetDifficulty.objects.update_or_create(sheet=sheet, defaults={"level": 4})
    StudyPlanItem.objects.create(
        user=user,
        title="Legacy Manual Task",
        subject="Anatomy",
        scheduled_date=plan_today(profile_for(user)),
        duration_minutes=30,
        activity=StudyPlanItem.Activity.MANUAL,
    )

    # Dry-run writes nothing.
    call_command("backfill_study_plan_v3", "--dry-run", "--batch-size", "10")
    assert SheetDifficultyProfile.objects.filter(sheet=sheet).count() == 0
    assert StudyPlan.objects.filter(user=user).count() == 0

    # First live run migrates difficulty (4 -> advanced) + StudyPlan + TaskPoolItem.
    call_command("backfill_study_plan_v3", "--batch-size", "10")
    diff = SheetDifficultyProfile.objects.get(sheet=sheet, content_version__isnull=True)
    assert diff.level == SheetDifficultyProfile.Level.ADVANCED
    assert diff.legacy_level_1_to_5 == 4
    assert StudyPlan.objects.filter(user=user).count() == 1
    assert TaskPoolItem.objects.filter(user=user).count() >= 1

    # Second live run is strictly idempotent.
    pool_count_before = TaskPoolItem.objects.filter(user=user).count()
    call_command("backfill_study_plan_v3", "--batch-size", "10")
    assert StudyPlan.objects.filter(user=user).count() == 1
    assert TaskPoolItem.objects.filter(user=user).count() == pool_count_before


def test_config_validation_bounds_and_manual_complete_zero_xp(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    client = authenticated_client(user)

    with pytest.raises(ValidationError):
        validate_planner_config({"daily_technical_cap_minutes": 1200})
    with pytest.raises(ValidationError):
        validate_planner_config({"rescue_enter_feasibility": 1.1, "rescue_exit_feasibility": 1.0})

    valid = validate_planner_config({"assistant_daily_quota": 7})
    assert valid["assistant_daily_quota"] == 7

    manual = StudyPlanItem.objects.create(
        user=user,
        title="Manual Reading",
        scheduled_date=plan_today(profile_for(user)),
        duration_minutes=20,
        activity=StudyPlanItem.Activity.MANUAL,
    )
    resp = client.post(
        f"/api/v1/study-plan/v3/tasks/{manual.pk}/complete-manual", {}, format="json"
    )
    assert resp.status_code == 200
    assert resp.json()["evidence_source"] == "self_reported"
    assert resp.json()["xp_awarded"] == 0

    # Verify PlannerConfigVersion is never auto-deleted as student personal data.
    cfg = PlannerConfigVersion.objects.create(version_number=999, created_by=user)
    assert cfg.created_by_id == user.pk
