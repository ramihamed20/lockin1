"""PKG-1 (SP02–SP05) PostgreSQL regression tests for safety, entitlements, queries, and sync."""

from datetime import timedelta
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalRole
from apps.education.models import StudentCohort
from apps.entitlements.services import sync_subscription_entitlements
from apps.focus.models import FocusSession
from apps.focus.services import (
    FocusDocumentReference,
    FocusSessionStateError,
    start_workspace_session,
)
from apps.offline.sync import replay_batch
from apps.product_catalog.models import Plan
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user

from ..models import StudyEvidence, StudyPlanItem
from ..services import plan_today
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_apply_preview import apply
from .test_question_preview import make_question
from .test_reading_preview import preview, setup_plan

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def test_sp02_patch_rejects_superseded_and_delete_tombstones_planned_task(curriculum):
    setup_plan(curriculum, pages=10)
    value = preview(curriculum).json()
    assert apply(curriculum, value).status_code == 200
    task = StudyPlanItem.objects.filter(activity="reading").order_by("page_start").first()
    assert task is not None
    client = authenticated_client(curriculum["user"])

    # Client cannot patch internal superseded status (F26).
    bad_patch = client.patch(
        f"/api/v1/study-plan/items/{task.pk}",
        {"status": "superseded", "expected_revision": task.revision},
        format="json",
    )
    assert bad_patch.status_code == 400

    # Deleting a planner-managed item creates a dismissed tombstone (T16/F24).
    deleted = client.delete(f"/api/v1/study-plan/items/{task.pk}?revision={task.revision}")
    assert deleted.status_code == 204
    task.refresh_from_db()
    assert task.status == StudyPlanItem.Status.DISMISSED
    assert task.planning_key is not None

    # Subsequent preview and replan must NOT silently resurrect dismissed pages,
    # and must reserve 0 fixed minutes for dismissed tasks.
    next_preview = preview(curriculum, replan=True).json()
    regenerated_pages = {
        page
        for row in next_preview["assignments"]
        for page in range(row["page_start"], row["page_end"] + 1)
    }
    assert set(range(task.page_start or 1, (task.page_end or 0) + 1)).isdisjoint(regenerated_pages)


def test_sp02_overlapping_freeform_evidence_does_not_double_count_reserved_minutes(curriculum):
    setup_plan(curriculum, pages=10)
    version = curriculum["sheet"].published_version
    file_id = str(version.assets.get(role="primary").managed_file_id)
    client = authenticated_client(curriculum["user"])
    path = f"/api/v1/study-plan/v2/exams/{curriculum['period'].pk}/reading-progress"

    r1 = client.post(
        path,
        {
            "version_id": str(version.pk),
            "file_id": file_id,
            "edition": "university",
            "page_start": 1,
            "page_end": 5,
            "minutes": 25,
            "client_request_id": str(uuid4()),
        },
        format="json",
    )
    assert r1.status_code == 200
    # Re-reporting exact same pages with a new request_id must reserve 0 extra minutes.
    r2 = client.post(
        path,
        {
            "version_id": str(version.pk),
            "file_id": file_id,
            "edition": "university",
            "page_start": 1,
            "page_end": 5,
            "minutes": 25,
            "client_request_id": str(uuid4()),
        },
        format="json",
    )
    assert r2.status_code == 200
    reserved_values = list(
        StudyEvidence.objects.filter(user=curriculum["user"])
        .order_by("created_at")
        .values_list("reserved_minutes", flat=True)
    )
    assert reserved_values == [25, 0]


def test_sp03_questions_only_blocked_on_study_plan_and_expired_blocked_on_biweekly():
    user = create_user(email="sp03-qonly@example.com", username="sp03_qonly")
    cohort = StudentCohort.objects.get(program__code="dentistry-tripoli", code="year-2")
    user.cohort = cohort
    user.save(update_fields=["cohort", "updated_at"])

    sub, _ = create_trial_for_user(user=user, source_reference="sp03-test")
    q_plan = Plan.objects.select_related("current_version").get(code="tripoli_y2_questions_pre")
    sub.plan_version = q_plan.current_version
    sub.status = Subscription.Status.ACTIVE
    sub.current_period_started_at = timezone.now()
    sub.current_period_ends_at = timezone.now() + timedelta(days=30)
    sub.grace_ends_at = sub.current_period_ends_at
    sub.save()
    sync_subscription_entitlements(subscription_id=sub.id)

    client = APIClient()
    client.force_authenticate(user)
    today = timezone.localdate().isoformat()
    assert client.get(f"/api/v1/study-plan?from={today}&to={today}").status_code == 403
    assert client.get("/api/v1/study-plan/v2/exams").status_code == 403
    # Questions-only still keeps authorized biweekly review access.
    assert client.get("/api/v1/biweekly/review").status_code == 200

    # Expired user is blocked on both study_plans and biweekly (closes F30 bypass).
    now = timezone.now()
    sub.status = Subscription.Status.EXPIRED
    sub.trial_started_at = None
    sub.trial_ends_at = None
    sub.current_period_started_at = now - timedelta(days=32)
    sub.current_period_ends_at = now - timedelta(days=1)
    sub.grace_ends_at = sub.current_period_ends_at
    sub.ended_at = sub.current_period_ends_at
    sub.save()
    sync_subscription_entitlements(subscription_id=sub.id)
    assert client.get("/api/v1/biweekly/review").status_code == 403
    assert client.get("/api/v1/biweekly/analysis").status_code == 403


def test_sp03_admin_study_plan_capabilities_seeded():
    codes = set(
        OperationalCapability.objects.filter(
            code__in=(
                Capability.STUDY_PLAN_VIEW,
                Capability.STUDY_PLAN_MANAGE,
                Capability.STUDY_PLAN_ROLLOUT,
            )
        ).values_list("code", flat=True)
    )
    assert codes == {
        Capability.STUDY_PLAN_VIEW,
        Capability.STUDY_PLAN_MANAGE,
        Capability.STUDY_PLAN_ROLLOUT,
    }
    admin_role = OperationalRole.objects.get(code="platform_administrator")
    assert (
        set(admin_role.capabilities.filter(code__in=codes).values_list("code", flat=True)) == codes
    )


def test_sp04_study_plan_get_no_n_plus_one_for_question_tasks(curriculum):
    profile = setup_plan(curriculum)
    for i in range(1, 26):
        make_question(curriculum, index=i)
    value = preview(curriculum, include_questions=True).json()
    assert apply(curriculum, value, include_questions=True).status_code == 200
    today = plan_today(profile)
    end = today + timedelta(days=10)
    client = authenticated_client(curriculum["user"])
    with CaptureQueriesContext(connection) as queries:
        response = client.get(f"/api/v1/study-plan?from={today}&to={end}")
    assert response.status_code == 200
    # Previously 3 question tasks triggered +6 extra queries; select_related keeps it flat.
    assert len(queries) <= 22


def test_sp05_workspace_session_rejects_overlapping_active_lockin_session():
    user = create_user(email="sp05-focus@example.com", with_trial=True)
    now = timezone.now()
    FocusSession.objects.create(
        user=user,
        lock_in_live=True,
        experience_version=2,
        status=FocusSession.Status.ACTIVE,
        started_at=now,
        last_activity_at=now,
        planned_duration_seconds=1800,
        deadline_at=now + timedelta(minutes=30),
    )
    doc = FocusDocumentReference(
        document_id=uuid4(),
        document_version_id=uuid4(),
        file_id=uuid4(),
        title="Test Sheet",
        language="en",
        view_url="/files/test.pdf",
        size_bytes=1024,
        checksum_sha256="a" * 64,
        page_count=10,
    )
    with pytest.raises(FocusSessionStateError):
        start_workspace_session(user=user, document=doc, client_instance_id=uuid4())


def test_sp05_offline_sync_replays_study_plan_reading_progress_idempotently(curriculum):
    setup_plan(curriculum, pages=10)
    version = curriculum["sheet"].published_version
    file_id = str(version.assets.get(role="primary").managed_file_id)
    op_id = str(uuid4())
    req_id = str(uuid4())
    op = {
        "operation_id": op_id,
        "operation_type": "study_plan_reading_progress",
        "payload": {
            "period_id": str(curriculum["period"].pk),
            "version_id": str(version.pk),
            "file_id": file_id,
            "edition": "university",
            "page_start": 1,
            "page_end": 4,
            "minutes": 16,
            "client_request_id": req_id,
        },
    }
    first = replay_batch(user=curriculum["user"], operations=[op])
    assert len(first["accepted"]) == 1 and first["rejected"] == []
    second = replay_batch(user=curriculum["user"], operations=[op])
    assert second["accepted"] == first["accepted"]
    assert StudyEvidence.objects.filter(user=curriculum["user"]).count() == 1
