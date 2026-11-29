"""PKG-6 backend tests: Admin 3.0 Study Plan RBAC, AuditRecords, k-anonymity, and v3 reminders."""

from datetime import timedelta

import pytest

from apps.accounts.tests.helpers import create_user
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.audit.models import AuditRecord

from ..models import StudyPlanItem
from ..reminders import daily_plan_briefing
from ..services import plan_today, profile_for
from ..v3_models import CohortRolloutRule, PlannerConfigVersion
from ..v3_services import create_study_plan
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_reading_preview import setup_plan

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def test_admin_study_plan_rbac_audit_config_rollout_and_kill_switch(curriculum):
    setup_plan(curriculum, pages=10)
    student = curriculum["user"]
    admin = curriculum["admin"]
    sheet = curriculum["sheet"]

    # 1. Regular student is blocked from every Admin 3.0 Study Plan endpoint (403).
    s_client = authenticated_client(student)
    assert s_client.get("/api/v1/operations/admin/study-plan/overview").status_code == 403
    assert s_client.get("/api/v1/operations/admin/study-plan/rollouts").status_code == 403

    # 2. Operator with ONLY study_plan.view can read overview, but is blocked from rollout write!
    viewer = create_user(email="sp-viewer@example.com", username="sp_viewer")
    view_cap = OperationalCapability.objects.get(code=Capability.STUDY_PLAN_VIEW)
    OperationalCapabilityAssignment.objects.create(user=viewer, capability=view_cap)
    v_client = authenticated_client(viewer)
    assert v_client.get("/api/v1/operations/admin/study-plan/overview").status_code == 200
    assert (
        v_client.put(
            "/api/v1/operations/admin/study-plan/rollouts",
            {"cohort_id": str(student.cohort_id), "enabled": True},
            format="json",
        ).status_code
        == 403
    )

    # 3. Full admin can create draft -> publish -> rollback config, update sheet difficulty,
    #    toggle cohort rollout, and toggle global AI kill switch — each with immutable AuditRecord!
    a_client = authenticated_client(admin)

    # Difficulty override
    diff_resp = a_client.post(
        "/api/v1/operations/admin/study-plan/difficulties",
        {
            "items": [{"sheet_id": str(sheet.pk), "level": "hard", "rationale": "Dense anatomy"}],
            "reason": "Curated pilot difficulty",
        },
        format="json",
    )
    assert diff_resp.status_code == 200
    assert AuditRecord.objects.filter(
        domain="study_plan", action="study_plan.sheet_difficulty.updated"
    ).exists()

    # Draft -> Publish -> Rollback config
    draft_resp = a_client.post(
        "/api/v1/operations/admin/study-plan/configs",
        {"config": {"assistant_daily_quota": 6}, "notes": "Pilot quota bump"},
        format="json",
    )
    assert draft_resp.status_code == 201
    cfg_id = draft_resp.json()["id"]

    pub_resp = a_client.post(
        f"/api/v1/operations/admin/study-plan/configs/{cfg_id}/publish",
        {"reason": "Go live for pilot"},
        format="json",
    )
    assert pub_resp.status_code == 200
    assert pub_resp.json()["status"] == PlannerConfigVersion.Status.PUBLISHED

    rb_resp = a_client.post(
        f"/api/v1/operations/admin/study-plan/configs/{cfg_id}/rollback",
        {"reason": "Revert quota"},
        format="json",
    )
    assert rb_resp.status_code == 200
    assert rb_resp.json()["status"] == PlannerConfigVersion.Status.ROLLED_BACK

    # Rollout toggle for Dentistry Year 2
    roll_resp = a_client.put(
        "/api/v1/operations/admin/study-plan/rollouts",
        {
            "cohort_id": str(student.cohort_id),
            "enabled": True,
            "shadow_mode": False,
            "ai_enabled": True,
            "assistant_enabled": True,
            "reason": "Enable Tripoli Y2 pilot",
        },
        format="json",
    )
    assert roll_resp.status_code == 200
    assert roll_resp.json()["enabled"] is True

    # Global AI kill switch + telemetry
    ks_resp = a_client.post(
        "/api/v1/operations/admin/study-plan/ai-telemetry",
        {"ai_monthly_budget_approved": False, "reason": "Emergency AI pause"},
        format="json",
    )
    assert ks_resp.status_code == 200
    assert ks_resp.json()["ai_monthly_budget_approved"] is False

    # Overview enforces k-anonymity (N < 20 hides rescue_rate_pct) and Operations view works.
    ov = a_client.get("/api/v1/operations/admin/study-plan/overview")
    assert ov.status_code == 200
    for c in ov.json()["cohorts"]:
        if c["students"] < 20:
            assert c["k_anonymity_met"] is False
            assert c["rescue_rate_pct"] is None

    ops = a_client.get("/api/v1/operations/admin/study-plan/operations")
    assert ops.status_code == 200
    assert "due_replans_backlog" in ops.json()


def test_sp34_v3_daily_briefing_projection(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    subject = curriculum["subject"]
    today = plan_today(profile_for(user))

    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    create_study_plan(
        user,
        {
            "title": "Briefing Plan",
            "target_date": today + timedelta(days=5),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    StudyPlanItem.objects.create(
        user=user,
        title="Morning Reading",
        scheduled_date=today,
        duration_minutes=30,
        activity=StudyPlanItem.Activity.MANUAL,
        status=StudyPlanItem.Status.PLANNED,
    )
    briefing = daily_plan_briefing(user=user, today=today)
    assert briefing is not None
    assert briefing["plan_version"] == 3
    assert briefing["count"] == 1
    assert briefing["minutes"] == 30
    assert briefing["upcoming_exam_days"] == 5


def test_v3_task_pin_reschedule_assistant_status_deep_links_and_query_budget(
    curriculum, django_assert_max_num_queries
):
    setup_plan(curriculum, pages=12)
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    today = plan_today(profile_for(user))

    CohortRolloutRule.objects.update_or_create(
        cohort=user.cohort,
        defaults={"enabled": True, "assistant_enabled": True},
    )
    create_study_plan(
        user,
        {
            "title": "Deep Link Plan",
            "target_date": today + timedelta(days=10),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    q_item = StudyPlanItem.objects.create(
        user=user,
        title="Past Years Batch",
        subject=subject.title,
        catalog_subject=subject,
        content_version=sheet.published_version,
        scheduled_date=today,
        duration_minutes=25,
        activity=StudyPlanItem.Activity.QUESTIONS,
        question_source="exam",
        question_ids=["00000000-0000-0000-0000-000000000001"],
        status=StudyPlanItem.Status.PLANNED,
    )
    w_item = StudyPlanItem.objects.create(
        user=user,
        title="Written Practice",
        subject=subject.title,
        catalog_subject=subject,
        scheduled_date=today,
        duration_minutes=20,
        activity=StudyPlanItem.Activity.WRITTEN,
        status=StudyPlanItem.Status.PLANNED,
    )

    client = authenticated_client(user)

    # 1. GET /today executes within query budget (including auth/session/entitlements).
    with django_assert_max_num_queries(16):
        today_resp = client.get("/api/v1/study-plan/v3/today")
    assert today_resp.status_code == 200
    tasks_by_id = {str(t["id"]): t for t in today_resp.json()["today_tasks"]}
    assert f"?plan_task={q_item.pk}" in (tasks_by_id[str(q_item.pk)]["start_url"] or "")
    assert "/questions/categories/practice/subjects/" in (
        tasks_by_id[str(w_item.pk)]["start_url"] or ""
    )

    # 2. PATCH /v3/tasks/<id> pins & reschedules with optimistic revision, rejects client status.
    bad_status = client.patch(
        f"/api/v1/study-plan/v3/tasks/{q_item.pk}",
        {"status": "superseded"},
        format="json",
    )
    assert bad_status.status_code == 400

    pin_resp = client.patch(
        f"/api/v1/study-plan/v3/tasks/{q_item.pk}",
        {
            "expected_revision": q_item.revision,
            "pinned": True,
            "scheduled_date": (today + timedelta(days=1)).isoformat(),
        },
        format="json",
    )
    assert pin_resp.status_code == 200
    assert pin_resp.json()["item"]["pinned"] is True
    assert pin_resp.json()["item"]["locked_by_user"] is True

    stale_resp = client.patch(
        f"/api/v1/study-plan/v3/tasks/{q_item.pk}",
        {"expected_revision": q_item.revision, "pinned": False},
        format="json",
    )
    assert stale_resp.status_code == 409

    # 3. GET /v3/assistant/status returns daily quota without consuming a message.
    ast_resp = client.get("/api/v1/study-plan/v3/assistant/status")
    assert ast_resp.status_code == 200
    ast_data = ast_resp.json()
    assert ast_data["limit"] == 5
    assert ast_data["used"] == 0
    assert ast_data["remaining"] == 5

