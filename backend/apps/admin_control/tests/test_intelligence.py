from __future__ import annotations

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.content.models import (
    CatalogSubject,
    LearningObject,
    LearningObjectAsset,
    LearningObjectVersion,
    SheetPageTranslation,
    StudyAssistanceIdea,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.files.models import ManagedFile
from apps.questions.models import Question, QuestionVersion


@pytest.mark.django_db
def test_learning_intelligence_denies_unauthorized_users() -> None:
    student = create_user(email="student-intel@example.test")
    client = APIClient()
    client.force_authenticate(user=student)
    response = client.get("/api/v1/operations/admin/intelligence/readiness")
    assert response.status_code == 403


@pytest.mark.django_db
def test_learning_intelligence_computes_real_readiness_and_quality_flags() -> None:
    admin = create_user(email="admin-intel@example.test", is_superuser=True, is_staff=True)
    program = AcademicProgram.objects.create(
        code="test-intel-prog", name_en="Test Intel Program", name_ar="برنامج اختبار"
    )
    cohort = StudentCohort.objects.create(
        program=program, code="test-intel-y2", name_en="Second Year", name_ar="سنة ثانية"
    )
    subj_node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        title="Conservative Intel",
        slug="conservative-intel",
        path="/root/conservative-intel/",
        depth=1,
        status=EducationNode.Status.PUBLISHED,
    )
    cs = CatalogSubject.objects.create(
        cohort=cohort,
        source_node=subj_node,
        title="Conservative Intel",
        slug="conservative-intel",
        material_slug="conservative-intel",
        is_active=True,
    )
    mf = ManagedFile.objects.create(
        owner=admin,
        kind=ManagedFile.Kind.PDF,
        original_name="operative.pdf",
        content_type="application/pdf",
        size_bytes=2048,
        checksum_sha256="a" * 64,
        validation_status=ManagedFile.ValidationStatus.READY,
        pdf_page_count=10,
    )
    sheet = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=1,
        academic_node=subj_node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title="Operative Intro",
        page_count=10,
        created_by=admin,
    )
    sheet.current_version = ver
    sheet.published_version = ver
    sheet.save(update_fields=["current_version", "published_version"])
    LearningObjectAsset.objects.create(version=ver, managed_file=mf, role="primary", position=0)

    # Translate 5 of 10 pages -> 50%
    for p in range(1, 6):
        SheetPageTranslation.objects.create(
            managed_file=mf,
            checksum=mf.checksum_sha256,
            page=p,
            source_text=f"Page {p}",
            translated_text=f"صفحة {p}",
        )

    # Companion card on 2 pages -> 20%
    for p in (1, 2):
        StudyAssistanceIdea.objects.create(
            source_version=ver,
            edition="university",
            view="study",
            page=p,
            kind=StudyAssistanceIdea.Kind.UNDERSTAND,
            teaser="Key idea",
            question="What is caries?",
            explanation="Demineralization of tooth structure.",
            is_published=True,
        )

    # Two questions with duplicate prompt + one missing explanation + missing source_page
    for idx in range(2):
        q = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
        qv = QuestionVersion.objects.create(
            question=q,
            version_number=1,
            academic_node=subj_node,
            source_learning_object=sheet,
            question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
            prompt="What is dental caries?",
            explanation="" if idx == 0 else "Bacterial acid demineralization.",
            difficulty=QuestionVersion.Difficulty.EASY if idx == 0 else QuestionVersion.Difficulty.HARD,
            source_page=None if idx == 0 else 2,
            created_by=admin,
        )
        q.current_version = qv
        q.published_version = qv
        q.save(update_fields=["current_version", "published_version"])

    client = APIClient()
    client.force_authenticate(user=admin)
    response = client.get(
        "/api/v1/operations/admin/intelligence/readiness",
        {"subject_id": str(cs.id)},
    )
    assert response.status_code == 200
    assert response["Cache-Control"] == "private, no-store"
    body = response.json()

    assert body["summary"]["published_sheets"] == 1
    assert body["summary"]["total_published_pages"] == 10
    assert body["summary"]["translation_coverage_pct"] == 50
    assert body["summary"]["companion_coverage_pct"] == 20

    assert body["question_quality"]["total_published"] == 2
    assert body["question_quality"]["difficulty"] == {"easy": 1, "medium": 0, "hard": 1}
    assert body["question_quality"]["missing_explanation"] == 1
    assert body["question_quality"]["unlinked_source_page"] == 1
    assert body["question_quality"]["duplicate_prompts"] == 1
    assert len(body["sheets"]) == 1
    assert body["sheets"][0]["sheet_id"] == str(sheet.id)
    assert body["sheets"][0]["translation_pct"] == 50
    assert body["sheets"][0]["companion_pct"] == 20
    assert len(body["recommendations"]) >= 1
