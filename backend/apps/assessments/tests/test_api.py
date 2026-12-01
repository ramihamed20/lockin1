from uuid import uuid4

import pytest
from pytest_django.fixtures import DjangoAssertNumQueries
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.tests.helpers import create_admin, published_path
from apps.questions.tests.helpers import published_question

from ..models import QuizVersion
from .helpers import published_quiz

pytestmark = pytest.mark.django_db


def test_student_assessment_flow_never_leaks_answer_key_before_submission() -> None:
    admin = create_admin()
    student = create_user(with_trial=True)
    _, _, lesson = published_path(admin=admin)
    question = published_question(actor=admin, node=lesson)
    quiz = published_quiz(actor=admin, node=lesson, questions=(question,))
    client = APIClient()
    client.force_authenticate(student)

    listing = client.get(f"/api/v1/quizzes?node={lesson.id}")
    detail = client.get(f"/api/v1/quizzes/{quiz.id}")
    assert listing.status_code == detail.status_code == 200
    assert listing.json()["results"][0]["id"] == str(quiz.id)
    assert "question_links" not in detail.json()["version"]

    start_key = uuid4()
    started = client.post(
        f"/api/v1/quizzes/{quiz.id}/attempts",
        {"idempotency_key": str(start_key)},
        format="json",
    )
    assert started.status_code == 201
    attempt = started.json()["attempt"]
    question_payload = attempt["questions"][0]
    assert "correct_option_ids" not in question_payload
    assert "explanation" not in question_payload
    assert attempt["deadline_at"] is not None
    assert attempt["server_time"] is not None

    resumed = client.post(
        f"/api/v1/quizzes/{quiz.id}/attempts",
        {"idempotency_key": str(start_key)},
        format="json",
    )
    assert resumed.status_code == 200
    assert resumed.json()["resumed"] is True
    resume = client.put(
        f"/api/v1/attempts/{attempt['id']}/resume",
        {"question_position": 1, "client_revision": 1},
        format="json",
    )
    assert resume.status_code == 200
    assert resume.json()["resume_question_position"] == 1
    assert resume.json()["resume_client_revision"] == 1

    source_version = question.published_version
    assert source_version is not None
    correct_id = str(source_version.options.get(is_correct=True).id)
    answer = client.put(
        f"/api/v1/attempts/{attempt['id']}/questions/{question_payload['id']}/answer",
        {"selected_option_ids": [correct_id], "client_revision": 1},
        format="json",
    )
    assert answer.status_code == 200
    assert answer.json()["server_revision"] == 3

    activity = client.post(
        f"/api/v1/attempts/{attempt['id']}/activities",
        {
            "client_event_id": str(uuid4()),
            "activity_type": "workspace_entered",
            "metadata": {},
        },
        format="json",
    )
    assert activity.status_code == 201

    submitted = client.post(
        f"/api/v1/attempts/{attempt['id']}/submit",
        {"idempotency_key": str(uuid4())},
        format="json",
    )
    assert submitted.status_code == 200
    result = submitted.json()
    assert result["released"] is True
    assert result["percentage"] == "100.00"
    assert result["questions"][0]["correct_option_ids"] == [correct_id]
    assert result["questions"][0]["explanation"]
    assert client.get(f"/api/v1/assessment-results/{result['id']}").status_code == 200

    report = client.post(
        f"/api/v1/assessment-results/{result['id']}/reports",
        {
            "attempt_question_id": question_payload["id"],
            "category": "ambiguous",
            "details": "Please review this wording.",
        },
        format="json",
    )
    assert report.status_code == 201
    assert "evidence_snapshot" not in report.json()
    assert client.get("/api/v1/assessment-review").status_code == 200


def test_answer_revision_conflict_returns_authoritative_server_answer() -> None:
    admin = create_admin()
    student = create_user(with_trial=True)
    _, _, lesson = published_path(admin=admin)
    question = published_question(actor=admin, node=lesson)
    quiz = published_quiz(actor=admin, node=lesson, questions=(question,))
    client = APIClient()
    client.force_authenticate(student)
    attempt = client.post(
        f"/api/v1/quizzes/{quiz.id}/attempts",
        {"idempotency_key": str(uuid4())},
        format="json",
    ).json()["attempt"]
    snapshot = attempt["questions"][0]
    first_id = snapshot["option_snapshot"][0]["id"]
    second_id = snapshot["option_snapshot"][1]["id"]
    url = f"/api/v1/attempts/{attempt['id']}/questions/{snapshot['id']}/answer"
    assert (
        client.put(
            url,
            {"selected_option_ids": [first_id], "client_revision": 1},
            format="json",
        ).status_code
        == 200
    )

    conflict = client.put(
        url,
        {"selected_option_ids": [second_id], "client_revision": 1},
        format="json",
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "answer_revision_conflict"
    assert conflict.json()["error"]["fields"]["current_answer"]["selected_option_ids"] == [first_id]


def test_management_quiz_workflow_and_student_authorization() -> None:
    admin = create_admin()
    student = create_user(with_trial=True)
    _, _, lesson = published_path(admin=admin)
    question = published_question(actor=admin, node=lesson)
    student_client = APIClient()
    student_client.force_authenticate(student)
    assert student_client.post("/api/v1/management/quizzes", {}, format="json").status_code == 403

    client = APIClient()
    client.force_authenticate(admin)
    payload = {
        "academic_node_id": str(lesson.id),
        "title": "Anatomy mastery",
        "instructions": "Choose one answer.",
        "mode": "mastery",
        "selection_mode": "fixed",
        "question_count": 1,
        "question_ids": [str(question.id)],
        "duration_seconds": 600,
        "maximum_attempts": 1,
        "randomize_questions": True,
        "randomize_options": True,
        "result_release": "immediate",
        "pass_percent": "80.00",
        "ranking_eligible": False,
        "achievement_eligible": True,
        "focus_required": True,
        "allowed_difficulties": [],
        "language": "en",
        "metadata": {},
    }
    created = client.post("/api/v1/management/quizzes", payload, format="json")
    assert created.status_code == 201
    quiz = created.json()
    assert quiz["current_version"]["question_links"][0]["question_id"] == str(question.id)
    assert client.get("/api/v1/management/quizzes").json()["count"] == 1
    assert client.get(f"/api/v1/management/quizzes/{quiz['id']}").status_code == 200

    revised = client.patch(
        f"/api/v1/management/quizzes/{quiz['id']}",
        {**payload, "title": "Anatomy mastery revised", "expected_revision": quiz["revision"]},
        format="json",
    ).json()
    reviewed = client.post(
        f"/api/v1/management/quizzes/{quiz['id']}/submit",
        {"expected_revision": revised["revision"]},
        format="json",
    ).json()
    rejected = client.post(
        f"/api/v1/management/quizzes/{quiz['id']}/reject",
        {"expected_revision": reviewed["revision"], "review_note": "Clarify timing."},
        format="json",
    ).json()
    final_draft = client.patch(
        f"/api/v1/management/quizzes/{quiz['id']}",
        {**payload, "expected_revision": rejected["revision"]},
        format="json",
    ).json()
    final_review = client.post(
        f"/api/v1/management/quizzes/{quiz['id']}/submit",
        {"expected_revision": final_draft["revision"]},
        format="json",
    ).json()
    published = client.post(
        f"/api/v1/management/quizzes/{quiz['id']}/publish",
        {"expected_revision": final_review["revision"]},
        format="json",
    )
    assert published.status_code == 200
    retired = client.post(
        f"/api/v1/management/quizzes/{quiz['id']}/retire",
        {"expected_revision": published.json()["revision"]},
        format="json",
    )
    assert retired.json()["workflow_status"] == "retired"


def test_public_quiz_list_query_count_is_bounded(
    django_assert_max_num_queries: DjangoAssertNumQueries,
) -> None:
    admin = create_admin()
    student = create_user(with_trial=True)
    _, _, lesson = published_path(admin=admin)
    question = published_question(actor=admin, node=lesson)
    for index in range(4):
        published_quiz(
            actor=admin,
            node=lesson,
            questions=(question,),
            mode=QuizVersion.Mode.PRACTICE,
            title=f"Practice {index}",
        )
    client = APIClient()
    client.force_authenticate(student)

    # Two bounded authorization queries are expected: administrator-role
    # membership and the centralized subscription entitlement decision.
    with django_assert_max_num_queries(5):
        response = client.get(f"/api/v1/quizzes?node={lesson.id}&page_size=25")

    assert response.status_code == 200
    assert response.json()["count"] == 4


def test_sec01b_public_quiz_list_detail_and_start_attempt_enforce_cohort_isolation(
    settings,
) -> None:
    from uuid import uuid4

    from apps.assessments.models import Attempt
    from apps.content.models import AddedCatalogSubject, CatalogSubject
    from apps.education.models import AcademicProgram, EducationNode, StudentCohort
    from apps.education.services import create_node, set_node_status

    settings.COHORT_CONTENT_ENFORCEMENT = True
    admin = create_admin()
    program = AcademicProgram.objects.create(
        code="dentistry-sec01b",
        name_en="Dentistry",
        name_ar="طب الأسنان",
        is_active=True,
    )
    cohort_a = StudentCohort.objects.create(
        program=program,
        code="year-1",
        name_en="First Year",
        name_ar="السنة الأولى",
        is_active=True,
    )
    cohort_b = StudentCohort.objects.create(
        program=program,
        code="year-2",
        name_en="Second Year",
        name_ar="السنة الثانية",
        is_active=True,
    )
    cohort_off = StudentCohort.objects.create(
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
        slug="uot-sec01b",
        parent=None,
    )
    subj_a = create_node(
        actor=admin, kind=EducationNode.Kind.SUBJECT, title="Sub A", slug="sub-a", parent=inst
    )
    lesson_a = create_node(
        actor=admin, kind=EducationNode.Kind.LESSON, title="Lesson A", slug="les-a", parent=subj_a
    )
    subj_b = create_node(
        actor=admin, kind=EducationNode.Kind.SUBJECT, title="Sub B", slug="sub-b", parent=inst
    )
    lesson_b = create_node(
        actor=admin, kind=EducationNode.Kind.LESSON, title="Lesson B", slug="les-b", parent=subj_b
    )
    for node in (inst, subj_a, lesson_a, subj_b, lesson_b):
        set_node_status(
            actor=admin,
            node_id=node.id,
            status=EducationNode.Status.PUBLISHED,
            expected_revision=node.revision,
        )
    cohort_a.content_nodes.add(subj_a)
    cohort_b.content_nodes.add(subj_b)

    q_a = published_question(actor=admin, node=lesson_a)
    q_b = published_question(actor=admin, node=lesson_b)
    quiz_a = published_quiz(
        actor=admin,
        node=lesson_a,
        questions=(q_a,),
        mode=QuizVersion.Mode.PRACTICE,
        title="Cohort A Quiz",
    )
    quiz_b = published_quiz(
        actor=admin,
        node=lesson_b,
        questions=(q_b,),
        mode=QuizVersion.Mode.PRACTICE,
        title="Cohort B Quiz",
    )

    student_b = create_user(email="sec01b-b@example.com", cohort=cohort_b, with_trial=True)
    student_none = create_user(email="sec01b-none@example.com", cohort=None, with_trial=True)
    student_off = create_user(email="sec01b-off@example.com", cohort=cohort_off, with_trial=True)

    client = APIClient()
    client.force_authenticate(student_b)
    listed = client.get("/api/v1/quizzes")
    assert listed.status_code == 200
    assert [row["id"] for row in listed.json()["results"]] == [str(quiz_b.id)]
    assert client.get(f"/api/v1/quizzes?node={lesson_a.id}").json()["count"] == 0
    assert client.get(f"/api/v1/quizzes/{quiz_a.id}").status_code == 403
    start_denied = client.post(
        f"/api/v1/quizzes/{quiz_a.id}/attempts",
        {"idempotency_key": str(uuid4())},
        format="json",
    )
    assert start_denied.status_code == 403
    assert Attempt.objects.filter(user=student_b, quiz=quiz_a).count() == 0

    # Own cohort quiz succeeds
    start_ok = client.post(
        f"/api/v1/quizzes/{quiz_b.id}/attempts",
        {"idempotency_key": str(uuid4())},
        format="json",
    )
    assert start_ok.status_code == 201

    # Missing or inactive cohort fails closed
    for isolated in (student_none, student_off):
        client.force_authenticate(isolated)
        assert client.get("/api/v1/quizzes").json()["count"] == 0
        assert client.get(f"/api/v1/quizzes/{quiz_b.id}").status_code == 403
        assert (
            client.post(
                f"/api/v1/quizzes/{quiz_b.id}/attempts",
                {"idempotency_key": str(uuid4())},
                format="json",
            ).status_code
            == 403
        )

    # Added first-year subject grants access to its quiz
    cat_a = CatalogSubject.objects.create(
        slug="sub-a-sec01b",
        material_slug="sub-a-sec01b",
        title="Sub A",
        cohort=cohort_a,
        source_node=subj_a,
        is_active=True,
    )
    AddedCatalogSubject.objects.create(user=student_b, subject=cat_a)
    client.force_authenticate(student_b)
    assert client.get(f"/api/v1/quizzes/{quiz_a.id}").status_code == 200

    # Admin retains cross-cohort visibility
    client.force_authenticate(admin)
    assert client.get(f"/api/v1/quizzes/{quiz_a.id}").status_code == 200
    assert client.get(f"/api/v1/quizzes/{quiz_b.id}").status_code == 200

