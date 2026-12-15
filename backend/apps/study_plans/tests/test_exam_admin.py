"""Admin exam calendar uses the student planner's authoritative rows."""

from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone

from apps.accounts.tests.helpers import create_user
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.audit.models import AuditRecord
from apps.education.models import StudentCohort

from ..exam_models import ExamPeriod, ExamSchedule, ExamSyllabusScope
from . import test_foundation as fixtures
from .test_api import authenticated_client

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db
BASE = "/api/v1/operations/admin/study-plan/exam-periods"
STUDENT = "/api/v1/study-plan/v2/exams"


def _period_payload(curriculum):
    period = curriculum["period"]
    return {
        "title": "Confirmed exam calendar",
        "institution_id": str(period.institution_id),
        "cohort_id": str(period.cohort_id),
        "kind": "midterm",
        "starts_on": str(timezone.localdate() + timedelta(days=10)),
        "ends_on": str(timezone.localdate() + timedelta(days=30)),
        "status": "draft",
        "reason": "Approved exam calendar",
    }


def _subject_payload(curriculum):
    return {
        "exam_type": "theory",
        "scheduled_on": str(timezone.localdate() + timedelta(days=15)),
        "starts_at": "09:00",
        "ends_at": "11:00",
        "timezone": "Africa/Tripoli",
        "status": "confirmed",
        "include_future_sheets": False,
        "sheet_ids": [str(curriculum["sheet"].pk)],
        "reason": "Approved subject syllabus",
    }


def test_exam_admin_permissions_and_student_projection(curriculum):
    admin = authenticated_client(curriculum["admin"])
    student = authenticated_client(curriculum["user"])
    assert student.get(BASE).status_code == 403
    assert student.post(BASE, _period_payload(curriculum), format="json").status_code == 403

    viewer = create_user(email="exam-viewer@example.com", username="exam_viewer")
    cap = OperationalCapability.objects.get(code=Capability.STUDY_PLAN_VIEW)
    OperationalCapabilityAssignment.objects.create(user=viewer, capability=cap)
    view_client = authenticated_client(viewer)
    assert view_client.get(BASE).status_code == 200
    assert view_client.post(BASE, _period_payload(curriculum), format="json").status_code == 403

    assert admin.get(BASE).json()["placements"]
    response = admin.post(BASE, _period_payload(curriculum), format="json")
    assert response.status_code == 201, response.json()
    period_id = response.json()["id"]
    path = f"{BASE}/{period_id}"
    subject_id = curriculum["subject"].pk
    subject_path = f"{path}/subjects/{subject_id}"
    assert admin.get(path).json()["subjects"][0]["id"] == str(subject_id)
    assert admin.get(subject_path).json()["sheets"][0]["id"] == str(curriculum["sheet"].pk)
    assert (
        view_client.put(subject_path, _subject_payload(curriculum), format="json").status_code
        == 403
    )

    saved = admin.put(subject_path, _subject_payload(curriculum), format="json")
    assert saved.status_code == 200, saved.json()
    assert saved.json()["sheet_ids"] == [str(curriculum["sheet"].pk)]
    assert not any(row["id"] == period_id for row in student.get(STUDENT).json()["results"])

    publish = _period_payload(curriculum)
    publish.pop("institution_id")
    publish.pop("cohort_id")
    publish["status"] = "confirmed"
    assert view_client.put(path, publish, format="json").status_code == 403
    assert admin.put(path, publish, format="json").status_code == 200
    exam = next(row for row in student.get(STUDENT).json()["results"] if row["id"] == period_id)
    assert exam["schedules"][0]["scheduled_on"] == _subject_payload(curriculum)["scheduled_on"]
    assert exam["schedules"][0]["starts_at"] == "09:00:00"

    updated = {**_subject_payload(curriculum), "scheduled_on": publish["ends_on"]}
    assert admin.put(subject_path, updated, format="json").status_code == 200
    assert ExamSchedule.objects.filter(period_id=period_id, subject_id=subject_id).count() == 1
    assert ExamSyllabusScope.objects.filter(period_id=period_id, subject_id=subject_id).count() == 1
    assert AuditRecord.objects.filter(
        domain="study_plan", action="study_plan.exam_period.created"
    ).exists()
    assert AuditRecord.objects.filter(
        domain="study_plan", action="study_plan.exam_period.updated"
    ).exists()
    assert (
        AuditRecord.objects.filter(
            domain="study_plan", action="study_plan.exam_subject.updated"
        ).count()
        == 2
    )


def test_exam_admin_rejects_invalid_placement_dates_times_and_sheet_ids(curriculum):
    admin = authenticated_client(curriculum["admin"])
    data = _period_payload(curriculum)
    cohort = StudentCohort.objects.create(
        program=curriculum["user"].cohort.program,
        code="unrelated",
        name_en="Unrelated",
        name_ar="أخرى",
    )
    assert (
        admin.post(BASE, {**data, "cohort_id": str(cohort.pk)}, format="json").status_code == 400
    )
    assert admin.post(BASE, {**data, "ends_on": "2000-01-01"}, format="json").status_code == 400
    created = admin.post(BASE, data, format="json")
    assert created.status_code == 201
    period_id = created.json()["id"]
    subject_path = f"{BASE}/{period_id}/subjects/{curriculum['subject'].pk}"
    payload = _subject_payload(curriculum)
    for invalid in (
        {"scheduled_on": "2000-01-01"},
        {"ends_at": "08:00"},
        {"ends_at": None},
        {"timezone": "Invalid/Zone"},
        {"sheet_ids": [str(uuid4())]},
        {"sheet_ids": []},
        {"reason": ""},
    ):
        response = admin.put(subject_path, {**payload, **invalid}, format="json")
        assert response.status_code == 400, response.json()
    assert admin.get(f"{BASE}/{period_id}/subjects/{uuid4()}").status_code == 404
    assert not ExamSchedule.objects.filter(period_id=period_id).exists()
    assert not ExamSyllabusScope.objects.filter(period_id=period_id).exists()
    assert ExamPeriod.objects.get(pk=period_id).status == "draft"
