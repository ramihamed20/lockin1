from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.content.models import CatalogSubject
from apps.content.tests.helpers import published_pdf
from apps.education.models import AcademicProgram, StudentCohort
from apps.education.tests.helpers import create_admin, published_path
from apps.entitlements.models import FreeAccessEvent, SubjectFreeAccessPolicy

pytestmark = pytest.mark.django_db


def _grant_capabilities(user, *codes: str) -> None:
    for code in codes:
        cap, _ = OperationalCapability.objects.get_or_create(
            code=code,
            defaults={"name": code, "description": code},
        )
        OperationalCapabilityAssignment.objects.get_or_create(
            user=user,
            capability=cap,
            defaults={"granted_by": user, "reason": "Free access admin test"},
        )


def _setup_subject(admin):
    program, _ = AcademicProgram.objects.get_or_create(
        code="dent-free-test",
        defaults={"name_en": "Dentistry Free Test", "name_ar": "طب الأسنان"},
    )
    cohort, _ = StudentCohort.objects.get_or_create(
        program=program,
        code="y1-free-test",
        defaults={"name_en": "Year 1 Free Test", "name_ar": "السنة الأولى"},
    )
    _, _, lesson = published_path(admin=admin)
    sheet1 = published_pdf(actor=admin, node=lesson, title="Sheet One")
    sheet2 = published_pdf(actor=admin, node=lesson, title="Sheet Two")
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        material_slug=f"bio-free-{uuid4().hex[:8]}",
        title="Biochemistry Free",
        source_node=lesson,
        is_active=True,
    )
    return program, cohort, subject, sheet1, sheet2


def test_free_access_admin_permissions_and_subject_filters() -> None:
    admin = create_admin()
    student = create_user(email="free-student@example.test")
    program, cohort, subject, sheet1, sheet2 = _setup_subject(admin)

    client = APIClient()
    client.force_authenticate(user=student)
    assert client.get("/api/v1/operations/admin/free-access/subjects").status_code == 403
    assert client.get("/api/v1/operations/admin/free-access/config").status_code == 403
    assert client.get("/api/v1/operations/admin/free-access/analytics").status_code == 403
    assert client.get("/api/v1/operations/admin/free-access/audit").status_code == 403

    viewer = create_user(email="free-viewer@example.test")
    _grant_capabilities(viewer, Capability.SUBSCRIPTIONS_VIEW)
    client.force_authenticate(user=viewer)

    res = client.get(
        "/api/v1/operations/admin/free-access/subjects",
        {"program": program.code, "cohort": cohort.code, "q": "biochemistry"},
    )
    assert res.status_code == 200
    assert res.data["count"] == 1
    row = res.data["results"][0]
    assert row["subject_id"] == str(subject.id)
    assert len(row["sheets"]) == 2

    assert (
        client.get(
            "/api/v1/operations/admin/free-access/subjects",
            {"program": program.code, "status": "disabled"},
        ).data["count"]
        == 0
    )
    assert (
        client.get(
            "/api/v1/operations/admin/free-access/subjects",
            {"program": program.code, "status": "manual"},
        ).data["count"]
        == 0
    )
    assert (
        client.get(
            "/api/v1/operations/admin/free-access/subjects",
            {"program": program.code, "q": "nonexistent-xyz"},
        ).data["count"]
        == 0
    )

    # Viewer cannot mutate subject policy or config.
    assert (
        client.put(
            f"/api/v1/operations/admin/free-access/subjects/{subject.id}",
            {"mode": "automatic", "enabled": True},
            format="json",
        ).status_code
        == 403
    )
    assert (
        client.put(
            "/api/v1/operations/admin/free-access/config",
            {"written_ai_enabled": False},
            format="json",
        ).status_code
        == 403
    )


def test_free_access_subject_detail_validation_confirmation_and_audit() -> None:
    admin = create_admin()
    _, _, subject, sheet1, sheet2 = _setup_subject(admin)
    operator = create_user(email="free-manager@example.test")
    _grant_capabilities(
        operator,
        Capability.SUBSCRIPTIONS_VIEW,
        Capability.SUBSCRIPTIONS_MANAGE,
    )
    client = APIClient()
    client.force_authenticate(user=operator)
    url = f"/api/v1/operations/admin/free-access/subjects/{subject.id}"

    # Invalid mode / date / sheet_ids rejected.
    assert client.put(url, {"mode": "bogus"}, format="json").status_code == 400
    assert (
        client.put(
            url,
            {"mode": "automatic", "starts_at": "not-a-date"},
            format="json",
        ).status_code
        == 400
    )
    now = timezone.now()
    assert (
        client.put(
            url,
            {
                "mode": "automatic",
                "starts_at": now.isoformat(),
                "ends_at": (now - timedelta(hours=1)).isoformat(),
            },
            format="json",
        ).status_code
        == 400
    )
    assert (
        client.put(url, {"mode": "manual", "sheet_ids": "not-a-list"}, format="json").status_code
        == 400
    )
    assert (
        client.put(url, {"mode": "manual", "sheet_ids": ["bad-uuid"]}, format="json").status_code
        == 400
    )
    assert (
        client.put(url, {"mode": "manual", "sheet_ids": [str(uuid4())]}, format="json").status_code
        == 400
    )

    # Removing free access without confirm returns confirmation prompt.
    warn = client.put(
        url,
        {"mode": "manual", "enabled": False, "sheet_ids": []},
        format="json",
    )
    assert warn.status_code == 200
    assert warn.data["requires_confirmation"] is True
    assert len(warn.data["lost_free_sheets"]) >= 1

    # Confirming updates policy and records audit trail.
    saved = client.put(
        url,
        {
            "mode": "multiple",
            "enabled": True,
            "past_years_enabled": True,
            "sheet_ids": [str(sheet1.id), str(sheet2.id)],
            "past_exam_rules": [
                {"learning_object_id": str(sheet1.id), "exam_label": "Midterm 2025"}
            ],
            "confirm": True,
            "reason": "Open both sheets for review week",
        },
        format="json",
    )
    assert saved.status_code == 200
    assert saved.data["policy"]["mode"] == SubjectFreeAccessPolicy.Mode.MULTIPLE
    assert len(saved.data["policy"]["sheet_ids"]) == 2
    assert len(saved.data["policy"]["past_exam_rules"]) == 1

    # Invalid past_exam_rules UUIDs are rejected.
    assert (
        client.put(
            url,
            {
                "mode": "multiple",
                "enabled": True,
                "sheet_ids": [str(sheet1.id), str(sheet2.id)],
                "past_exam_rules": [{"learning_object_id": "bad-uuid"}],
                "confirm": True,
            },
            format="json",
        ).status_code
        == 400
    )

    audit = client.get("/api/v1/operations/admin/free-access/audit")
    assert audit.status_code == 200
    assert any(
        entry["action"] == "administration.free_access.policy_updated"
        and entry["target_id"] == str(subject.id)
        for entry in audit.data["results"]
    )


def test_free_access_bulk_config_and_analytics() -> None:
    admin = create_admin()
    _, _, subject, _, _ = _setup_subject(admin)
    operator = create_user(email="free-analytics@example.test")
    _grant_capabilities(
        operator,
        Capability.SUBSCRIPTIONS_VIEW,
        Capability.SUBSCRIPTIONS_MANAGE,
        Capability.ANALYTICS_VIEW,
    )
    client = APIClient()
    client.force_authenticate(user=operator)

    # Bulk validation + confirmation + execution.
    bulk_url = "/api/v1/operations/admin/free-access/bulk"
    assert client.post(bulk_url, {"action": "invalid"}, format="json").status_code == 400
    assert (
        client.post(bulk_url, {"action": "enable", "subject_ids": []}, format="json").status_code
        == 400
    )
    warn = client.post(
        bulk_url,
        {"action": "disable", "subject_ids": [str(subject.id)]},
        format="json",
    )
    assert warn.status_code == 200
    assert warn.data["requires_confirmation"] is True

    for action in ("disable", "enable", "set_automatic", "disable_past_years", "enable_past_years"):
        res = client.post(
            bulk_url,
            {"action": action, "subject_ids": [str(subject.id)], "confirm": True},
            format="json",
        )
        assert res.status_code == 200
        assert res.data["updated_count"] == 1

    # Config GET / PUT + negative validation.
    cfg_url = "/api/v1/operations/admin/free-access/config"
    assert client.get(cfg_url).status_code == 200
    assert (
        client.put(cfg_url, {"written_ai_per_user_daily_limit": -1}, format="json").status_code
        == 400
    )
    updated_cfg = client.put(
        cfg_url,
        {
            "written_ai_enabled": True,
            "written_ai_per_user_daily_limit": 5,
            "written_ai_global_daily_limit": 500,
            "written_ai_cost_millicents_per_call": 250,
            "reason": "Adjust limits",
        },
        format="json",
    )
    assert updated_cfg.status_code == 200
    assert updated_cfg.data["written_ai_per_user_daily_limit"] == 5

    # Analytics with real free-access events.
    student = create_user(email="free-event-student@example.test")
    now = timezone.now()
    FreeAccessEvent.objects.create(
        user=student,
        subject=subject,
        access_tier=FreeAccessEvent.AccessTier.FREE,
        event_type=FreeAccessEvent.EventType.STUDY_SESSION,
    )
    FreeAccessEvent.objects.create(
        user=student,
        subject=subject,
        access_tier=FreeAccessEvent.AccessTier.FREE,
        event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
        cost_millicents=250,
    )
    FreeAccessEvent.objects.create(
        user=student,
        subject=subject,
        access_tier=FreeAccessEvent.AccessTier.FREE,
        event_type=FreeAccessEvent.EventType.CONVERTED_TO_PAID,
        metadata={"first_free_at": (now - timedelta(hours=12)).isoformat()},
    )
    analytics = client.get("/api/v1/operations/admin/free-access/analytics", {"days": 30})
    assert analytics.status_code == 200
    assert analytics.data["free_study_sessions_count"] >= 1
    assert analytics.data["written_ai_graded_count"] >= 1
    assert analytics.data["converted_users_count"] >= 1
    assert analytics.data["avg_hours_to_conversion"] is not None
