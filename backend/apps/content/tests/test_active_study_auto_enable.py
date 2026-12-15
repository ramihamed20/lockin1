"""Auto-activation of Active Study on validated imports and preservation of manual disable."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import AcademicProgram, StudentCohort
from apps.education.tests.helpers import create_admin, published_path
from apps.files.services import create_managed_file
from apps.focus.tests.test_managed_active_study import _grant_focus
from apps.questions.admin_services import import_questions
from apps.questions.importing import SCHEMA_VERSION

from ..editions import LOCKIN, UNIVERSITY
from ..models import ActiveStudyQuestionContent, ActiveStudySettings
from .test_all_questions import _context, _document, _save
from .test_sheet_editions import _pdf, _questions, _sheet

pytestmark = pytest.mark.django_db


def _world(pages: int = 22) -> tuple[Any, Any, APIClient, APIClient, str]:
    admin = create_admin()
    student = create_user()
    institution, subject, _ = published_path(admin=admin)
    program = AcademicProgram.objects.create(code="auto-enable", name_en="AE", name_ar="AE")
    cohort = StudentCohort.objects.create(
        program=program, code="year-1", name_en="Y1", name_ar="Y1"
    )
    cohort.content_nodes.set([institution])
    student.cohort = cohort
    student.save(update_fields=["cohort"])
    _grant_focus(student)
    sheet = _sheet(admin=admin, subject=subject, pages=pages)
    admin_client = APIClient()
    admin_client.force_authenticate(admin)
    student_client = APIClient()
    student_client.force_authenticate(student)
    base = f"/api/v1/operations/admin/content/sheets/{sheet.id}"
    return admin, sheet, admin_client, student_client, base


def _student_editions(client: APIClient) -> dict[str, dict[str, Any]]:
    results = client.get("/api/v1/catalog/materials").json()["results"]
    sheet = next(item for group in results for item in group["sheets"])
    return {row["edition"]: row for row in sheet["editions"]}


def test_single_difficulty_import_auto_enables_unconfigured_sheet_for_students() -> None:
    _, sheet, admin_client, student_client, base = _world(pages=22)
    assert not ActiveStudySettings.objects.filter(sheet=sheet).exists()
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is False

    # 22 pages, 0 exclusions -> medium (5 pages/part) produces 4 parts.
    saved = admin_client.put(
        f"{base}/active-study/questions/medium",
        {"expected_revision": 0, "payload": _questions(parts=4)},
        format="json",
    )
    assert saved.status_code == 200, saved.json()
    assert saved.json()["content"]["status"] == "ready"

    settings = ActiveStudySettings.objects.get(sheet=sheet, edition=UNIVERSITY)
    assert settings.enabled is True
    assert settings.total_pdf_pages == 22
    assert (settings.excluded_start_pages, settings.excluded_end_pages) == (0, 0)

    # Eligible student immediately sees Active Study and can start a run.
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is True
    started = student_client.post(
        "/api/v1/focus/managed-active-study/start",
        {"sheet_id": str(sheet.id), "difficulty": "medium", "edition": UNIVERSITY},
        format="json",
    )
    assert started.status_code == 201, started.json()


def test_all_questions_import_auto_enables_with_default_and_custom_exclusions() -> None:
    # Case 1: default exclusions (boundaries_updated=False)
    admin, sheet, admin_client, student_client, base = _world(pages=22)
    lockin = create_managed_file(owner=admin, upload=_pdf(20, "lockin.pdf"), kind="pdf")
    revision = admin_client.get(base).json()["revision"]
    assert (
        admin_client.post(
            f"{base}/lockin-pdf",
            {"expected_revision": revision, "lockin_file_id": str(lockin.id)},
            format="json",
        ).status_code
        == 200
    )

    assert not ActiveStudySettings.objects.filter(sheet=sheet).exists()
    context = _context(admin_client, base)
    assert context["active_study_enabled"] is False
    assert context["settings_revision"] == 0

    saved = _save(admin_client, base, _document(context, normal=10), context, normal=10)
    assert saved.status_code == 200, saved.json()

    settings = ActiveStudySettings.objects.get(sheet=sheet, edition=UNIVERSITY)
    assert settings.enabled is True
    assert (settings.excluded_start_pages, settings.excluded_end_pages) == (0, 0)
    assert not ActiveStudySettings.objects.filter(sheet=sheet, edition=LOCKIN).exists()

    # Both University and Lock-in (inherited) are immediately visible to students.
    editions = _student_editions(student_client)
    assert editions[UNIVERSITY]["hasActiveStudy"] is True
    assert editions[LOCKIN]["hasActiveStudy"] is True


def test_all_questions_import_auto_enables_with_custom_exclusions() -> None:
    _, sheet2, admin_client2, student_client2, base2 = _world(pages=22)
    context2 = _context(admin_client2, base2, "?excluded_start_pages=1&excluded_end_pages=1")
    assert context2["exclusions_changed"] is True
    assert context2["settings_revision"] == 0
    saved2 = _save(
        admin_client2,
        base2,
        _document(context2, normal=10),
        context2,
        normal=10,
        excluded_start_pages=1,
        excluded_end_pages=1,
    )
    assert saved2.status_code == 200, saved2.json()
    settings2 = ActiveStudySettings.objects.get(sheet=sheet2, edition=UNIVERSITY)
    assert settings2.enabled is True
    assert (settings2.excluded_start_pages, settings2.excluded_end_pages) == (1, 1)
    assert _student_editions(student_client2)[UNIVERSITY]["hasActiveStudy"] is True


def test_invalid_import_does_not_enable_active_study() -> None:
    _, sheet, admin_client, student_client, base = _world(pages=22)
    bad = deepcopy(_questions(parts=4))
    bad["final_exam"]["questions"].pop()
    rejected = admin_client.put(
        f"{base}/active-study/questions/medium",
        {"expected_revision": 0, "payload": bad},
        format="json",
    )
    assert rejected.status_code == 400
    assert not ActiveStudySettings.objects.filter(sheet=sheet).exists()
    assert not ActiveStudyQuestionContent.objects.filter(sheet=sheet).exists()
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is False


def test_intentional_manual_disable_is_preserved_across_reimports() -> None:
    _, sheet, admin_client, student_client, base = _world(pages=22)

    # First import auto-enables Active Study.
    context = _context(admin_client, base)
    assert (
        _save(admin_client, base, _document(context, normal=5), context, normal=5).status_code
        == 200
    )
    settings = ActiveStudySettings.objects.get(sheet=sheet, edition=UNIVERSITY)
    assert settings.enabled is True
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is True

    # Admin manually disables Active Study.
    disabled = admin_client.patch(
        f"{base}/active-study",
        {"expected_revision": settings.revision, "enabled": False},
        format="json",
    )
    assert disabled.status_code == 200, disabled.json()
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is False
    assert (
        student_client.post(
            "/api/v1/focus/managed-active-study/start",
            {"sheet_id": str(sheet.id), "difficulty": "medium", "edition": UNIVERSITY},
            format="json",
        ).status_code
        == 400
    )

    # Re-importing a single difficulty must keep Active Study disabled.
    medium_rev = ActiveStudyQuestionContent.objects.get(sheet=sheet, difficulty="medium").revision
    reimported = admin_client.put(
        f"{base}/active-study/questions/medium",
        {"expected_revision": medium_rev, "payload": _questions(parts=4)},
        format="json",
    )
    assert reimported.status_code == 200, reimported.json()
    after_reimport = ActiveStudySettings.objects.get(sheet=sheet, edition=UNIVERSITY)
    assert after_reimport.enabled is False

    # Re-importing via All Questions (even with boundary changes) must keep it disabled.
    context_after = _context(admin_client, base, "?excluded_start_pages=1&excluded_end_pages=0")
    assert context_after["active_study_enabled"] is False
    saved_again = _save(
        admin_client,
        base,
        _document(context_after, normal=5, tag="v2"),
        context_after,
        normal=5,
        excluded_start_pages=1,
        excluded_end_pages=0,
    )
    assert saved_again.status_code == 200, saved_again.json()
    after_all = ActiveStudySettings.objects.get(sheet=sheet, edition=UNIVERSITY)
    assert after_all.enabled is False
    assert (after_all.excluded_start_pages, after_all.excluded_end_pages) == (1, 0)
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is False

    # Admin can explicitly re-enable anytime.
    reenabled = admin_client.patch(
        f"{base}/active-study",
        {"expected_revision": after_all.revision, "enabled": True},
        format="json",
    )
    assert reenabled.status_code == 200, reenabled.json()
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is True


def test_normal_and_past_years_questions_only_do_not_enable_active_study() -> None:
    admin, sheet, _, student_client, _ = _world(pages=22)
    payload = {
        "version": SCHEMA_VERSION,
        "questions": [
            {
                "type": "mcq",
                "question": "Normal question 1?",
                "choices": ["A1", "B1", "C1", "D1"],
                "correct_answer": "A1",
                "explanation": "Because A1.",
            }
        ],
    }
    import_questions(actor=admin, sheet=sheet, payload=payload, publish=True)
    import_questions(
        actor=admin,
        sheet=sheet,
        payload={
            "version": SCHEMA_VERSION,
            "questions": [
                {
                    "type": "mcq",
                    "question": "Past year exam question 1?",
                    "choices": ["A2", "B2", "C2", "D2"],
                    "correct_answer": "B2",
                    "explanation": "Because B2.",
                }
            ],
        },
        publish=True,
        metadata={"source": "exam"},
    )
    assert not ActiveStudySettings.objects.filter(sheet=sheet).exists()
    assert not ActiveStudyQuestionContent.objects.filter(sheet=sheet).exists()
    assert _student_editions(student_client)[UNIVERSITY]["hasActiveStudy"] is False
