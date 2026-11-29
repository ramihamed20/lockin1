from datetime import timedelta
from uuid import uuid4

import pytest

from apps.content.models import CatalogDocument

from ..models import StudyPlanItem
from ..services import plan_today
from ..v3_models import PlanRevision, TaskPoolItem
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_pkg2_domain import _enable_v3_for_user
from .test_reading_preview import setup_plan

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db
BASE = "/api/v1/study-plan/v3"


def setup_catalog_plan(curriculum, *, pages=8):
    profile = setup_plan(curriculum, pages=pages)
    version = curriculum["sheet"].published_version
    CatalogDocument.objects.create(
        material_slug=curriculum["subject"].material_slug,
        sheet_slug="published-test-sheet",
        version=version,
        managed_file=version.assets.get(role="primary").managed_file,
    )
    return profile


@pytest.mark.parametrize("mode", ["beginning", "normal", "custom"])
def test_create_schedules_published_reading_and_retries_without_duplication(curriculum, mode):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum))
    client = authenticated_client(user)
    payload = {
        "title": "Published curriculum",
        "mode": mode,
        "goal_type": "custom_date",
        "target_date": (today + timedelta(days=12)).isoformat(),
        "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        "client_request_id": str(uuid4()),
    }
    legacy = StudyPlanItem.objects.create(
        user=user,
        title="Existing legacy schedule",
        scheduled_date=today,
        duration_minutes=5,
    )
    response = client.post(f"{BASE}/plans", payload, format="json")
    assert response.status_code == 201, response.json()
    result = response.json()
    assert result["generation"]["status"] == "scheduled", result
    assert client.get(f"{BASE}/today").status_code == 200

    calendar = client.get(f"{BASE}/calendar")
    assert calendar.status_code == 200
    tasks = [
        item
        for day in calendar.json()["days"]
        for item in day["items"]
        if item["activity"] == "reading"
    ]
    covered = [page for task in tasks for page in range(task["page_start"], task["page_end"] + 1)]
    assert all(item["start_url"] for item in tasks)
    assert sorted(covered) == list(range(1, 9))
    pool = client.get(f"{BASE}/pool")
    assert pool.status_code == 200
    assert pool.json()["total"] == result["generation"]["pool_count"]

    assert client.post(f"{BASE}/plans", payload, format="json").json()["id"] == result["id"]
    assert PlanRevision.objects.filter(user=user).count() == 1
    legacy.refresh_from_db()
    assert legacy.status == StudyPlanItem.Status.PLANNED


def test_create_reports_excluded_and_unavailable_editions_without_tasks(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum))
    client = authenticated_client(user)
    body = {
        "title": "No eligible sheets",
        "goal_type": "custom_date",
        "target_date": (today + timedelta(days=6)).isoformat(),
        "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
    }
    for options in (
        {"edition": "lockin"},
        {"exclusions": [{"sheet_id": str(curriculum["sheet"].pk)}]},
    ):
        response = client.post(f"{BASE}/plans", body | options, format="json")
        assert response.status_code == 201, response.json()
        assert response.json()["generation"] == {
            "status": "no_work",
            "scheduled_count": 0,
            "pool_count": 0,
        }
    assert not TaskPoolItem.objects.filter(user=user).exists()


def test_completing_one_reading_slice_keeps_remaining_pages_on_replan(curriculum):
    from ..v3_models import StudyPlan
    from ..v3_services import attach_reading_range_to_plan, create_study_plan

    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_plan(curriculum, pages=12))
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    created = create_study_plan(
        user,
        {
            "title": "Reading slices",
            "target_date": today + timedelta(days=7),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan = StudyPlan.objects.get(pk=created["id"])
    (pool,) = attach_reading_range_to_plan(
        user,
        plan=plan,
        plan_deadline=plan.target_date,
        catalog_subject=subject,
        sheet=sheet,
        content_version=version,
        source_file=version.assets.get(role="primary").managed_file,
        edition="university",
        page_start=1,
        page_end=12,
        minutes_per_page=5,
    )
    client = authenticated_client(user)
    assert client.post(f"{BASE}/replan", {}, format="json").status_code == 200
    slices = list(pool.scheduled_items.filter(status="planned").order_by("scheduled_date"))
    assert [(item.page_start, item.page_end) for item in slices] == [(1, 6), (7, 12)]

    receipt = {"mark_completed": True, "completed_page_end": 6, "client_request_id": str(uuid4())}
    path = f"{BASE}/tasks/{slices[0].pk}/progress"
    response = client.post(path, receipt, format="json")
    assert response.status_code == 200, response.json()
    assert client.post(path, receipt, format="json").json() == response.json()
    assert client.post(path, receipt | {"minutes": 1}, format="json").status_code == 409
    pool.refresh_from_db()
    assert pool.state == TaskPoolItem.State.IN_PROGRESS
    assert pool.remaining_minutes == 30

    assert client.post(f"{BASE}/replan", {}, format="json").status_code == 200
    (remaining,) = pool.scheduled_items.filter(status="planned")
    assert (remaining.page_start, remaining.page_end) == (7, 12)
    response = client.post(f"{BASE}/tasks/{remaining.pk}/complete-manual", {}, format="json")
    assert response.status_code == 200, response.json()
    pool.refresh_from_db()
    assert pool.state == TaskPoolItem.State.COMPLETED
    assert pool.remaining_minutes == 0
    assert pool.evidence_source == TaskPoolItem.EvidenceSource.SELF_REPORTED
