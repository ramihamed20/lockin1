import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.content.tests.helpers import published_pdf
from apps.education.models import EducationNode
from apps.education.services import set_node_status
from apps.education.tests.helpers import create_admin, published_path
from apps.review.models import ReviewItem

from ..indexing import upsert_search_entry
from ..result_service import global_search
from ..selectors import search

pytestmark = pytest.mark.django_db


def test_search_unifies_subject_lesson_and_learning_objects_with_filters() -> None:
    admin = create_admin()
    _, subject, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)

    assert list(
        search(query="human", resource_kinds=("subject",)).values_list("resource_id", flat=True)
    ) == [subject.id]
    assert list(search(query="cranial nerves guide").values_list("resource_id", flat=True)) == [
        content.id
    ]
    assert list(
        search(query="nerves", content_types=("pdf",)).values_list("resource_id", flat=True)
    ) == [content.id]


def test_archived_parent_removes_descendants_and_content_from_search() -> None:
    admin = create_admin()
    _, subject, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)

    set_node_status(
        actor=admin,
        node_id=subject.id,
        expected_revision=subject.revision,
        status=EducationNode.Status.ARCHIVED,
    )

    assert not search(query="cranial").filter(resource_id__in=(lesson.id, content.id)).exists()


def test_search_api_returns_compact_student_results_and_requires_authentication() -> None:
    admin = create_admin()
    student = create_user(with_trial=True)
    _, subject, _ = published_path(admin=admin)
    anonymous = APIClient()
    client = APIClient()
    client.force_authenticate(student)

    assert anonymous.get("/api/v1/search?q=human").status_code == 403
    response = client.get("/api/v1/search?q=human&kinds=subject")

    assert response.status_code == 200
    assert response.json()["count"] == 1
    result = response.json()["results"][0]
    assert result == {
        "title": "Human Anatomy",
        "subtitle": "",
        "type": "subject",
        "destination": f"/materials/{subject.id}",
        "metadata": {},
        "is_free": False,
        "is_locked": False,
    }
    assert "resource_id" not in result


def test_global_search_ranks_exact_title_before_related_titles() -> None:
    student = create_user(with_trial=True)
    admin = create_admin()
    _, _, lesson = published_path(admin=admin)
    exact = published_pdf(actor=admin, node=lesson, title="Cell")
    starts_with = published_pdf(actor=admin, node=lesson, title="Cellular Biology Introduction")
    related = published_pdf(actor=admin, node=lesson, title="Histology overview")
    upsert_search_entry(
        resource_kind="learning_object",
        resource_id=related.id,
        title="Histology overview",
        summary="Cell structure and tissue review.",
        academic_path=lesson.path,
        language="en",
        content_type="pdf",
    )

    results = global_search(user=student, query="cell", limit=12)

    assert [result["title"] for result in results[:3]] == [
        exact.published_version.title,
        starts_with.published_version.title,
        related.published_version.title,
    ]


def test_search_includes_only_the_current_users_active_review_items() -> None:
    student = create_user(with_trial=True)
    client = APIClient()
    client.force_authenticate(student)
    attempt = {
        "idempotency_key": "5cb6f644-d146-42e7-b9e5-65ca2ea3ccbb",
        "question_key": "demo:oral-pathology:sheet-4:q18",
        "subject_key": "catalog:oral-pathology",
        "subject_label": "Oral Pathology",
        "source_type": "sheet",
        "source_id": "oral-pathology:sheet-4",
        "source_label": "Sheet 4",
        "source_question_index": 18,
        "prompt": "What is the most common site of oral cancer?",
        "explanation": "Review the original sheet explanation.",
        "options": [{"id": "x", "text": "Incorrect"}, {"id": "y", "text": "Correct"}],
        "selected_option_ids": ["x"],
        "correct_option_ids": ["y"],
    }
    assert client.post("/api/v1/question-attempts", attempt, format="json").status_code == 201

    active = client.get("/api/v1/search?q=oral+cancer")
    assert active.status_code == 200
    assert active.json()["results"] == [
        {
            "title": "What is the most common site of oral cancer?",
            "subtitle": "Oral Pathology",
            "type": "review",
            "destination": "/review/bank/catalog%3Aoral-pathology",
            "metadata": {},
            "is_free": False,
            "is_locked": False,
        }
    ]

    ReviewItem.objects.filter(user=student).update(state=ReviewItem.State.HIDDEN)
    assert client.get("/api/v1/search?q=oral+cancer").json()["results"] == []


def test_sec01a_search_enforces_cohort_isolation_and_added_subjects(settings) -> None:
    from apps.content.models import AddedCatalogSubject, CatalogSubject
    from apps.education.models import AcademicProgram, EducationNode, StudentCohort
    from apps.education.services import create_node, set_node_status

    settings.COHORT_CONTENT_ENFORCEMENT = True
    admin = create_admin()
    program = AcademicProgram.objects.create(
        code="dentistry-sec01a",
        name_en="Dentistry",
        name_ar="طب الأسنان",
        is_active=True,
    )
    year1 = StudentCohort.objects.create(
        program=program,
        code="year-1",
        name_en="First Year",
        name_ar="السنة الأولى",
        is_active=True,
    )
    year2 = StudentCohort.objects.create(
        program=program,
        code="year-2",
        name_en="Second Year",
        name_ar="السنة الثانية",
        is_active=True,
    )
    inactive_cohort = StudentCohort.objects.create(
        program=program,
        code="third-year-off",
        name_en="Inactive",
        name_ar="غير نشط",
        is_active=False,
    )

    inst = create_node(
        actor=admin,
        kind=EducationNode.Kind.INSTITUTION,
        title="UOT",
        slug="uot-sec01a",
        parent=None,
    )
    y1_subject = create_node(
        actor=admin,
        kind=EducationNode.Kind.SUBJECT,
        title="Y1 Anatomy",
        slug="y1-anatomy",
        parent=inst,
    )
    y1_lesson = create_node(
        actor=admin,
        kind=EducationNode.Kind.LESSON,
        title="Y1 Skull",
        slug="y1-skull",
        parent=y1_subject,
    )
    y2_subject = create_node(
        actor=admin,
        kind=EducationNode.Kind.SUBJECT,
        title="Y2 Pathology",
        slug="y2-pathology",
        parent=inst,
    )
    y2_lesson = create_node(
        actor=admin,
        kind=EducationNode.Kind.LESSON,
        title="Y2 Inflammation",
        slug="y2-inflammation",
        parent=y2_subject,
    )
    for node in (inst, y1_subject, y1_lesson, y2_subject, y2_lesson):
        set_node_status(
            actor=admin,
            node_id=node.id,
            status=EducationNode.Status.PUBLISHED,
            expected_revision=node.revision,
        )

    year1.content_nodes.add(y1_subject)
    year2.content_nodes.add(y2_subject)
    published_pdf(actor=admin, node=y1_lesson, title="Secret Y1 Cranial Nerves")
    published_pdf(actor=admin, node=y2_lesson, title="Allowed Y2 Oral Ulcers")

    student_y2 = create_user(email="sec01a-y2@example.com", cohort=year2, with_trial=True)
    student_none = create_user(email="sec01a-none@example.com", cohort=None, with_trial=True)
    student_off = create_user(
        email="sec01a-off@example.com", cohort=inactive_cohort, with_trial=True
    )

    client = APIClient()
    client.force_authenticate(student_y2)
    # Cross-cohort query blocked even when attacker passes explicit academic_path
    denied = client.get(f"/api/v1/search?q=Cranial&academic_path={y1_subject.path}")
    assert denied.status_code == 200
    assert denied.json()["count"] == 0
    assert denied.json()["results"] == []

    # Own cohort query succeeds
    allowed = client.get("/api/v1/search?q=Ulcers")
    assert allowed.status_code == 200
    assert allowed.json()["count"] == 1
    assert allowed.json()["results"][0]["title"] == "Allowed Y2 Oral Ulcers"

    # Missing or inactive cohort fails closed
    for isolated in (student_none, student_off):
        client.force_authenticate(isolated)
        res = client.get("/api/v1/search?q=Ulcers")
        assert res.status_code == 200
        assert res.json()["count"] == 0

    # Explicitly added first-year subject unlocks that specific subject
    cat_y1 = CatalogSubject.objects.create(
        slug="y1-anatomy-sec01a",
        material_slug="y1-anatomy-sec01a",
        title="Y1 Anatomy",
        cohort=year1,
        source_node=y1_subject,
        is_active=True,
    )
    AddedCatalogSubject.objects.create(user=student_y2, subject=cat_y1)
    client.force_authenticate(student_y2)
    unlocked = client.get("/api/v1/search?q=Cranial")
    assert unlocked.status_code == 200
    assert unlocked.json()["count"] == 1

    # Administrator retains cross-cohort visibility
    client.force_authenticate(admin)
    assert client.get("/api/v1/search?q=Cranial").json()["count"] == 1
    assert client.get("/api/v1/search?q=Ulcers").json()["count"] == 1
