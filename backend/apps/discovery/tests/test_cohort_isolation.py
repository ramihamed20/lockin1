from uuid import uuid4

import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.assessments.tests.helpers import published_quiz
from apps.content.added_subjects import add_subject
from apps.content.models import CatalogSubject
from apps.content.tests.helpers import published_pdf
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.education.services import create_node, set_node_status
from apps.education.tests.helpers import create_admin, published_path
from apps.questions.tests.helpers import published_question

pytestmark = pytest.mark.django_db


def _two_cohort_fixture():
    admin = create_admin(email=f"cohort-iso-admin-{uuid4().hex[:8]}@example.com")
    program = AcademicProgram.objects.create(
        code=f"dentistry-iso-{uuid4().hex[:6]}",
        name_en="Dentistry",
        name_ar="Dentistry",
    )
    year_1 = StudentCohort.objects.create(
        program=program, code="year-1", name_en="Year 1", name_ar="Year 1", position=1
    )
    year_2 = StudentCohort.objects.create(
        program=program, code="year-2", name_en="Year 2", name_ar="Year 2", position=2
    )
    institution, subj_1, lesson_1 = published_path(admin=admin)
    subj_2 = create_node(
        actor=admin,
        kind=EducationNode.Kind.SUBJECT,
        title="Oral Pathology",
        parent=institution,
        slug="oral-pathology-iso",
    )
    set_node_status(
        actor=admin,
        node_id=subj_2.id,
        expected_revision=subj_2.revision,
        status=EducationNode.Status.PUBLISHED,
    )
    lesson_2 = create_node(
        actor=admin,
        kind=EducationNode.Kind.LESSON,
        title="Inflammation Basics",
        parent=subj_2,
        slug="inflammation-basics-iso",
    )
    set_node_status(
        actor=admin,
        node_id=lesson_2.id,
        expected_revision=lesson_2.revision,
        status=EducationNode.Status.PUBLISHED,
    )
    year_1.content_nodes.add(subj_1)
    year_2.content_nodes.add(subj_2)

    cat_1 = CatalogSubject.objects.create(
        cohort=year_1,
        source_node=subj_1,
        title="Year1 Anatomy",
        slug="year1-anatomy",
        material_slug=f"{program.code}-year-1-anatomy",
        position=1,
    )
    CatalogSubject.objects.create(
        cohort=year_2,
        source_node=subj_2,
        title="Year2 Pathology",
        slug="year2-pathology",
        material_slug=f"{program.code}-year-2-pathology",
        position=1,
    )

    obj_1 = published_pdf(actor=admin, node=lesson_1, title="CohortAlpha Cranial Sheet")
    obj_2 = published_pdf(actor=admin, node=lesson_2, title="CohortBeta Pathology Sheet")

    q_1 = published_question(actor=admin, node=lesson_1, prompt="CohortAlpha nerve prompt")
    q_2 = published_question(actor=admin, node=lesson_2, prompt="CohortBeta tissue prompt")

    quiz_1 = published_quiz(actor=admin, node=lesson_1, questions=(q_1,), title="CohortAlpha Quiz")
    quiz_2 = published_quiz(actor=admin, node=lesson_2, questions=(q_2,), title="CohortBeta Quiz")
    return {
        "admin": admin,
        "year_1": year_1,
        "year_2": year_2,
        "cat_1": cat_1,
        "obj_1": obj_1,
        "obj_2": obj_2,
        "quiz_1": quiz_1,
        "quiz_2": quiz_2,
    }


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_discovery_assessments_and_progress_enforce_cohort_and_preserve_added_subjects() -> None:
    fx = _two_cohort_fixture()
    student_y2 = create_user(
        email=f"y2-{uuid4().hex[:8]}@example.com",
        with_trial=True,
        cohort=fx["year_2"],
    )
    client = APIClient()
    client.force_authenticate(student_y2)

    # 1. Discovery search cannot see Year 1 content/quizzes before adding the subject.
    search_y1 = client.get("/api/v1/search?q=CohortAlpha")
    assert search_y1.status_code == 200
    assert search_y1.json()["results"] == []

    search_y2 = client.get("/api/v1/search?q=CohortBeta")
    assert search_y2.status_code == 200
    assert len(search_y2.json()["results"]) >= 1

    # 2. Assessments list, detail, and attempt-start cannot reach Year 1 quiz.
    quiz_list = client.get("/api/v1/quizzes")
    assert quiz_list.status_code == 200
    returned_ids = {row["id"] for row in quiz_list.json()["results"]}
    assert str(fx["quiz_2"].id) in returned_ids
    assert str(fx["quiz_1"].id) not in returned_ids

    assert client.get(f"/api/v1/quizzes/{fx['quiz_1'].id}").status_code == 404
    start_denied = client.post(
        f"/api/v1/quizzes/{fx['quiz_1'].id}/attempts",
        {"idempotency_key": str(uuid4())},
        format="json",
    )
    assert start_denied.status_code in (400, 404)

    # 3. Learning dashboard recent_content excludes Year 1 content.
    dash = client.get("/api/v1/learning/dashboard")
    assert dash.status_code == 200
    recent_ids = {row["learning_object_id"] for row in dash.json()["recent_content"]}
    assert str(fx["obj_2"].id) in recent_ids
    assert str(fx["obj_1"].id) not in recent_ids

    # 4. Adding a First Year subject (AddedSubject / Learn from Others) grants
    #    legitimate access across search, quizzes, attempt start, and dashboard.
    add_subject(user=student_y2, material_slug=fx["cat_1"].material_slug)

    search_after = client.get("/api/v1/search?q=CohortAlpha")
    assert search_after.status_code == 200
    assert len(search_after.json()["results"]) >= 1

    assert client.get(f"/api/v1/quizzes/{fx['quiz_1'].id}").status_code == 200
    start_allowed = client.post(
        f"/api/v1/quizzes/{fx['quiz_1'].id}/attempts",
        {"idempotency_key": str(uuid4())},
        format="json",
    )
    assert start_allowed.status_code == 201

    dash_after = client.get("/api/v1/learning/dashboard")
    assert dash_after.status_code == 200
    recent_after = {row["learning_object_id"] for row in dash_after.json()["recent_content"]}
    assert str(fx["obj_1"].id) in recent_after

    # 5. Content/assessment administrators retain full cross-cohort visibility.
    admin_client = APIClient()
    admin_client.force_authenticate(fx["admin"])
    admin_search = admin_client.get("/api/v1/search?q=CohortAlpha")
    assert admin_search.status_code == 200
    assert len(admin_search.json()["results"]) >= 1
    assert admin_client.get(f"/api/v1/quizzes/{fx['quiz_1'].id}").status_code == 200
