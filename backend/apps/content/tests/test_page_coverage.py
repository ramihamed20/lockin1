"""Regression tests for the read-only content readiness inventory."""

import pytest

from apps.content.models import (
    ActiveStudyQuestionContent,
    ActiveStudySettings,
    LearningObjectAsset,
    SheetPageTranslation,
)
from apps.content.page_coverage import page_inventory

from .test_catalog_workspace import client_for
from .test_study_assistance import context as context  # noqa: F401
from .test_study_assistance import idea

pytestmark = pytest.mark.django_db


def test_coverage_counts_only_matching_published_page_content(context):
    document, user, _, _ = context
    sheet = document.version.learning_object
    file = document.managed_file
    idea(document, page=1)
    idea(document, page=2)
    idea(document, page=2, is_published=False)
    idea(document, page=None)
    idea(document, page=999)
    idea(document, page=3, edition="lockin")
    idea(document, page=3, view="summary")
    SheetPageTranslation.objects.create(
        managed_file=file, checksum=file.checksum_sha256, page=2, translated_text="ترجمة"
    )
    SheetPageTranslation.objects.create(
        managed_file=file, checksum="0" * 64, page=3, translated_text="قديمة"
    )
    ActiveStudySettings.objects.create(
        sheet=sheet, total_pdf_pages=3, excluded_start_pages=1, source_version=document.version
    )
    url = f"/api/v1/operations/admin/content/sheets/{sheet.id}/page-coverage"
    denied = client_for(user).get(url)
    assert denied.status_code == 403
    response = client_for(sheet.owner).get(url)
    assert response.status_code == 200, response.content
    data = response.json()
    assert data["eligible_pages"] == 2
    assert data["coverage"]["companion"] == 1
    assert data["coverage"]["translation"] == 1
    assert data["general_companion_cards"] == 1
    assert data["out_of_range_companion_cards"] == 1
    assert data["companion_drafts"] == 1
    assert [row["published_companion"] for row in data["pages"]] == [1, 1, 0]
    assert [row["translated"] for row in data["pages"]] == [False, True, False]
    assert data["pages"][0]["eligible"] is False
    assert data["pages"][1]["active_study"]["easy"] is None
    filtered = client_for(sheet.owner).get(url, {"batch": 9, "gaps": "true"}).json()
    assert filtered["batch"] == 1
    assert filtered["matching_pages"] == 1
    assert [row["page"] for row in filtered["pages"]] == [3]
    assert filtered["coverage"] == data["coverage"]
    assert "private" in response["Cache-Control"]


def test_shared_question_bank_is_not_mapped_to_unverified_lockin_pages(context):
    document, _, _, _ = context
    sheet = document.version.learning_object
    LearningObjectAsset.objects.create(
        version=document.version, managed_file=document.managed_file, role="lockin_primary"
    )
    ActiveStudyQuestionContent.objects.create(
        sheet=sheet,
        difficulty="easy",
        payload={"pages": [{"page": 2, "questions": [{"question": "Example"}]}]},
        plan_signature={},
        source_version=document.version,
        checkpoint_question_count=1,
        final_exam_question_count=0,
        created_by=sheet.owner,
        updated_by=sheet.owner,
    )
    university = page_inventory(sheet, "university")
    lockin = page_inventory(sheet, "lockin")
    assert university["pages"][1]["active_study"]["easy"] == 1
    assert university["bank_status"]["easy"]["page_mapping"] == "matched_file"
    assert lockin["pages"][1]["active_study"]["easy"] is None
    assert lockin["bank_status"]["easy"]["page_mapping"] == "shared_university_bank"


def test_page_count_mismatch_does_not_report_false_coverage(context):
    document, _, _, _ = context
    file = document.managed_file
    file.pdf_page_count = 2
    file.save(update_fields=("pdf_page_count",))
    result = page_inventory(document.version.learning_object, "university")
    assert result["available"] is False
    assert result["reason"] == "page_count_conflict"
    assert result["pages"] == []
