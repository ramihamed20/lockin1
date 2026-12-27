from datetime import timedelta
from uuid import uuid4

import pytest
from django.test import override_settings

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


@override_settings(STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=False)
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


def test_published_question_batch_is_issued_and_completed_by_real_answers(
    curriculum, django_capture_on_commit_callbacks
):
    from apps.questions.models import Question
    from apps.xp.models import XpTransaction

    from .test_pkg4_integrations import _create_questions

    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=2))
    _create_questions(curriculum, count_per_bucket=1)
    client = authenticated_client(user)
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Question batch",
            "goal_type": "custom_date",
            "target_date": (today + timedelta(days=6)).isoformat(),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    exam = StudyPlanItem.objects.get(user=user, activity="questions", question_source="exam")
    normal = StudyPlanItem.objects.get(user=user, activity="questions", question_source="ai-sheet")
    reading = StudyPlanItem.objects.get(user=user, activity="reading")
    assert reading.scheduled_date <= exam.scheduled_date <= normal.scheduled_date
    assert len(exam.question_ids) == 3
    assert set(exam.question_ids).isdisjoint(normal.question_ids)

    path = f"/api/v1/catalog/sheets/{curriculum['sheet'].pk}/questions"
    assert client.get(f"{path}?plan_task={uuid4()}").status_code == 404
    launched = client.get(f"{path}?plan_task={exam.pk}").json()
    assert [question["id"] for question in launched["results"]] == exam.question_ids
    for question_id in exam.question_ids:
        choice_id = (
            Question.objects.get(pk=question_id).published_version.options.get(is_correct=True).pk
        )
        answer_path = f"{path}/{question_id}/answer"
        payload = {"choice_ids": [str(choice_id)]}
        with django_capture_on_commit_callbacks(execute=True):
            assert client.post(answer_path, payload, format="json").status_code == 201
        exam.refresh_from_db()
        expected = "completed" if question_id == exam.question_ids[-1] else "in_progress"
        assert exam.status == expected
    assert exam.evidence_source == "objective"
    before = XpTransaction.objects.filter(user=user).count()
    assert client.post(answer_path, payload, format="json").status_code == 200
    assert XpTransaction.objects.filter(user=user).count() == before
    normal.refresh_from_db()
    assert normal.status == "planned"


def test_republished_question_requires_a_new_plan_batch(
    curriculum, django_capture_on_commit_callbacks
):
    from apps.questions.models import Question, QuestionOption, QuestionVersion

    from .test_pkg4_integrations import _create_questions

    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=2))
    _create_questions(curriculum, count_per_bucket=1)
    client = authenticated_client(user)
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Versioned batch",
            "goal_type": "custom_date",
            "target_date": (today + timedelta(days=6)).isoformat(),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    tasks = StudyPlanItem.objects.filter(user=user, activity="questions", question_source="exam")
    old = tasks.get(status="planned")
    path = f"/api/v1/catalog/sheets/{curriculum['sheet'].pk}/questions"
    assert client.get(f"{path}?plan_task={old.pk}").status_code == 200
    question = Question.objects.get(pk=old.question_ids[0])
    current = question.published_version
    replacement = QuestionVersion.objects.create(
        question=question,
        version_number=2,
        academic_node=current.academic_node,
        source_learning_object=current.source_learning_object,
        question_type=current.question_type,
        source_kind=current.source_kind,
        difficulty=current.difficulty,
        prompt="A revised question",
        created_by=curriculum["admin"],
    )
    QuestionOption.objects.create(version=replacement, text="A", position=1, is_correct=True)
    QuestionOption.objects.create(version=replacement, text="B", position=2, is_correct=False)
    question.published_version = replacement
    question.save(update_fields=["published_version"])

    assert client.get(f"{path}?plan_task={old.pk}").status_code == 404
    assert client.post(f"{BASE}/replan", {}, format="json").status_code == 200
    new = tasks.get(status="planned")
    assert new.pk != old.pk
    assert new.pool_item.question_version_ids[str(question.pk)] == str(replacement.pk)
    assert old.pool_item.question_version_ids[str(question.pk)] == str(current.pk)
    assert client.get(f"{path}?plan_task={new.pk}").status_code == 200
    assert str(old.pool_item_id) not in {
        row["id"] for row in client.get(f"{BASE}/pool").json()["results"]
    }

    for qid in new.question_ids:
        choice = Question.objects.get(pk=qid).published_version.options.get(is_correct=True)
        with django_capture_on_commit_callbacks(execute=True):
            response = client.post(
                f"{path}/{qid}/answer", {"choice_ids": [str(choice.pk)]}, format="json"
            )
        assert response.status_code == 201, response.json()
    new.refresh_from_db()
    assert new.status == "completed"
    assert new.evidence_source == "objective"
    assert not tasks.filter(pk=old.pk, status="completed").exists()


def test_active_study_checkpoint_completes_its_own_scheduled_range(
    curriculum, django_capture_on_commit_callbacks
):
    from apps.content.active_study import plan_payload
    from apps.content.models import ActiveStudyQuestionContent, ActiveStudySettings
    from apps.focus.managed_active_study import (
        complete_part_reading,
        questions,
        study_again,
        submit,
    )
    from apps.focus.tests.test_managed_active_study import _question
    from apps.focus.tests.test_page_active_study import custom_start, pass_test

    user, sheet, admin = (curriculum[key] for key in ("user", "sheet", "admin"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=22))
    sheet.active_study_page_bank_enabled = True
    sheet.save(update_fields=["active_study_page_bank_enabled"])
    ActiveStudySettings.objects.create(
        sheet=sheet, enabled=True, total_pdf_pages=22, excluded_start_pages=1
    )
    plan = plan_payload(total_pdf_pages=22, excluded_start_pages=1, excluded_end_pages=0)
    medium = next(item for item in plan["difficulties"] if item["difficulty"] == "medium")
    ActiveStudyQuestionContent.objects.create(
        sheet=sheet,
        difficulty="medium",
        source_version=sheet.published_version,
        plan_signature={
            "number_of_parts": medium["number_of_parts"],
            "page_ranges": medium["page_ranges"],
        },
        payload={
            "pages": [
                {"page": page, "questions": [_question(f"page-{page}-q-{q}") for q in range(15)]}
                for page in range(2, 23)
            ],
            "final_exam": {"questions": [_question(f"final-{q}") for q in range(50)]},
        },
        checkpoint_question_count=315,
        final_exam_question_count=50,
        created_by=admin,
        updated_by=admin,
    )
    client = authenticated_client(user)
    preview = client.post(
        f"{BASE}/plans/preview-feasibility",
        {
            "target_date": str(today + timedelta(days=13)),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert preview.status_code == 200, preview.json()
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Exact checkpoints",
            "goal_type": "custom_date",
            "target_date": (today + timedelta(days=13)).isoformat(),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    tasks = list(
        StudyPlanItem.objects.filter(user=user, activity="active_study").order_by("page_start")
    )
    assert (
        preview.json()["components"]["active_study"]
        == sum(task.duration_minutes for task in tasks)
        > 0
    )
    assert len(tasks) > 1
    task = tasks[0]
    assert task.bank_revision == 1
    run, _ = custom_start(user, sheet, page_start=task.page_start, page_end=task.page_end)
    complete_part_reading(user=user, run_id=run.pk)
    checks_after_failure = []
    for failure_number in range(1, 4):
        bank = questions(user=user, run_id=run.pk)
        with django_capture_on_commit_callbacks(execute=True):
            _, failed = submit(
                user=user,
                run_id=run.pk,
                attempt_id=bank["attempt_id"],
                answers=[
                    {"position": q["position"], "selected_answer": "A"} for q in bank["questions"]
                ],
            )
        assert failed["passed"] is False
        assert failed["xp_awarded"] == 0
        task.pool_item.refresh_from_db()
        assert task.pool_item.consecutive_failures == failure_number
        checks_after_failure.append(
            TaskPoolItem.objects.filter(
                user=user,
                canonical_key__startswith=f"remedial:checkpoint:{task.pool_item_id}:",
            ).count()
        )
        study_again(user=user, run_id=run.pk)
        complete_part_reading(user=user, run_id=run.pk)
    assert checks_after_failure[0] > 0
    assert checks_after_failure[-1] == checks_after_failure[-2]
    with django_capture_on_commit_callbacks(execute=True):
        _, result = pass_test(user, run)
    assert result["passed"] is True
    task.refresh_from_db()
    assert task.status == StudyPlanItem.Status.COMPLETED
    assert task.evidence_source == "objective"
    assert not StudyPlanItem.objects.filter(
        pk__in=[item.pk for item in tasks[1:]], status="completed"
    ).exists()


def test_pause_hides_exclusive_schedule_and_resume_replans_under_new_capacity(curriculum):
    user = curriculum["user"]
    today = plan_today(setup_catalog_plan(curriculum, pages=8))
    _enable_v3_for_user(user)
    client = authenticated_client(user)
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Rest and resume",
            "goal_type": "custom_date",
            "target_date": (today + timedelta(days=7)).isoformat(),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    plan_id = response.json()["id"]
    reading = StudyPlanItem.objects.filter(user=user, activity="reading", status="planned").first()
    assert reading is not None
    conflict = client.patch(
        f"{BASE}/tasks/{reading.pk}",
        {"expected_revision": reading.revision, "pinned": True, "duration_minutes": 60},
        format="json",
    )
    assert conflict.status_code == 400, conflict.json()
    assert client.post(f"{BASE}/plans/{plan_id}/pause", {}, format="json").status_code == 200
    assert client.get(f"{BASE}/today").json()["today_tasks"] == []
    assert StudyPlanItem.objects.filter(user=user, status="paused").exists()

    assert (
        client.put(
            f"{BASE}/availability",
            {"daily_minutes": 30, "date_minutes": {str(today): 0}},
            format="json",
        ).status_code
        == 200
    )
    assert client.post(f"{BASE}/plans/{plan_id}/resume", {}, format="json").status_code == 200
    assert not StudyPlanItem.objects.filter(user=user, status="paused").exists()
    scheduled = StudyPlanItem.objects.filter(user=user, activity="reading", status="planned")
    assert scheduled.exists()
    assert all(task.scheduled_date > today for task in scheduled)


@pytest.mark.parametrize("deliver_review_event", [True, False])
def test_exam_plan_issues_due_review_and_optional_companion(
    curriculum, django_capture_on_commit_callbacks, deliver_review_event
):
    from django.utils import timezone

    from apps.content.models import StudyAssistanceIdea
    from apps.review.models import ReviewItem

    from ..exam_models import ExamSchedule

    user = curriculum["user"]
    subject = curriculum["subject"]
    period = curriculum["period"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    period.starts_on = today + timedelta(days=2)
    period.save(update_fields=["starts_on"])
    exam_day = today + timedelta(days=6)
    ExamSchedule.objects.create(period=period, subject=subject, scheduled_on=exam_day)
    now = timezone.now()
    review_item = ReviewItem.objects.create(
        user=user,
        subject=subject.source_node,
        canonical_key="test-due-review",
        subject_key=f"node:{subject.source_node_id}",
        subject_label_snapshot=subject.title,
        source_type=ReviewItem.SourceType.SHEET,
        prompt_snapshot="Which option is correct?",
        options_snapshot=[{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
        correct_option_ids_snapshot=["b"],
        first_mistake_at=now,
        last_mistake_at=now,
        next_review_at=now,
    )
    StudyAssistanceIdea.objects.create(
        source_version=curriculum["sheet"].published_version,
        question="What did you read?",
        explanation="Published companion material",
        is_published=True,
    )
    client = authenticated_client(user)
    preview = client.post(
        f"{BASE}/plans/preview-feasibility",
        {
            "exam_period_id": str(period.pk),
            "include_companion": True,
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert preview.status_code == 200, preview.json()
    assert preview.json()["target_date"] == str(exam_day)
    assert preview.json()["components"]["review"] > 0
    assert preview.json()["components"]["companion_optional"] == 5
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Exam plan",
            "goal_type": "exam_period",
            "exam_period_id": str(period.pk),
            "include_companion": True,
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    assert response.json()["target_date"] == str(exam_day)
    assert not StudyPlanItem.objects.filter(user=user, scheduled_date__gte=exam_day).exists()
    companion = StudyPlanItem.objects.get(user=user, activity="companion")
    assert companion.pool_item.tier == TaskPoolItem.Tier.OPTIONAL
    scheduled_review = StudyPlanItem.objects.get(
        user=user, review_item=review_item, activity="review"
    )
    with django_capture_on_commit_callbacks(execute=deliver_review_event) as callbacks:
        answered = client.post(
            f"/api/v1/review-bank/items/{review_item.pk}/answer",
            {"idempotency_key": str(uuid4()), "selected_option_ids": ["b"]},
            format="json",
        )
    assert answered.status_code == 200, answered.json()
    if not deliver_review_event:
        scheduled_review.refresh_from_db()
        assert scheduled_review.status == StudyPlanItem.Status.PLANNED
        assert client.post(f"{BASE}/replan", {}, format="json").status_code == 200
        for callback in callbacks:
            callback()
    scheduled_review.refresh_from_db()
    assert scheduled_review.status == StudyPlanItem.Status.COMPLETED
    assert scheduled_review.evidence_source == "objective"
    assert scheduled_review.revision == 2


def test_written_task_launches_only_its_batch_and_awards_progress_after_final_grades(
    curriculum, django_capture_on_commit_callbacks
):
    from apps.questions.models import WrittenQuestion

    user, subject, admin = (curriculum[key] for key in ("user", "subject", "admin"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=2))
    published = [
        WrittenQuestion.objects.create(
            subject=subject,
            created_by=admin,
            kind=WrittenQuestion.Kind.COMPLETE,
            prompt=f"Complete sentence {index}",
            reference_answer="Collagen",
            rubric=[{"concept": "Collagen", "weight": 100, "phrases": ["collagen"]}],
            is_published=True,
        )
        for index in range(2)
    ]
    client = authenticated_client(user)
    preview = client.post(
        f"{BASE}/plans/preview-feasibility",
        {
            "target_date": str(today + timedelta(days=6)),
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert preview.status_code == 200, preview.json()
    assert preview.json()["components"]["written"] == 8
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Written plan",
            "goal_type": "custom_date",
            "target_date": str(today + timedelta(days=6)),
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    task = StudyPlanItem.objects.get(user=user, activity="written")
    assert set(task.question_ids) == {str(question.pk) for question in published}
    path = f"/api/v1/written-questions/subjects/{subject.pk}"
    assert client.get(f"{path}?plan_task={uuid4()}").status_code == 404
    issued = client.get(f"{path}?plan_task={task.pk}")
    assert issued.status_code == 200, issued.json()
    assert [row["id"] for row in issued.json()["results"]] == task.question_ids
    for index, question in enumerate(published):
        with django_capture_on_commit_callbacks(execute=True):
            graded = client.post(
                f"/api/v1/written-questions/{question.pk}/answer",
                {"responses": ["Collagen"], "allow_ai": False},
                format="json",
            )
        assert graded.status_code == 201, graded.json()
        task.refresh_from_db()
        assert task.status == ("planned" if index == 0 else "completed")
    assert task.evidence_source == "objective"


def test_comprehensive_task_uses_published_subject_mastery_assessment(
    curriculum, django_capture_on_commit_callbacks
):
    from apps.assessments.models import AttemptQuestion, QuizVersion
    from apps.assessments.tests.helpers import published_quiz

    from .test_pkg4_integrations import _create_questions

    user, subject, admin = (curriculum[key] for key in ("user", "subject", "admin"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=2))
    questions = tuple(_create_questions(curriculum, count_per_bucket=1)[:2])
    final_exam = published_quiz(
        actor=admin, node=subject.source_node, questions=questions, mode=QuizVersion.Mode.MASTERY
    )
    ordinary_quiz = published_quiz(actor=admin, node=subject.source_node, questions=questions)
    client = authenticated_client(user)
    preview = client.post(
        f"{BASE}/plans/preview-feasibility",
        {
            "target_date": str(today + timedelta(days=6)),
            "scopes": [
                {
                    "catalog_subject_id": str(subject.pk),
                    "subject_deadline": str(today - timedelta(days=1)),
                }
            ],
        },
        format="json",
    )
    assert preview.status_code == 200, preview.json()
    preview_payload = preview.json()
    assert preview_payload["available_minutes"] > preview_payload["estimated_required_minutes"]
    assert preview_payload["feasibility_ratio"] == 0
    assert preview_payload["rescue_recommended"] is True
    response = client.post(
        f"{BASE}/plans",
        {
            "title": "Comprehensive assessment",
            "goal_type": "custom_date",
            "target_date": str(today + timedelta(days=6)),
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    task = StudyPlanItem.objects.get(user=user, activity="comprehensive_exam")
    assert preview_payload["components"]["final_review"] == task.duration_minutes > 0
    assert task.pool_item.quiz_version_id == final_exam.published_version_id
    calendar = client.get(f"{BASE}/calendar").json()
    planned = next(
        item for day in calendar["days"] for item in day["items"] if item["id"] == str(task.pk)
    )
    assert planned["start_url"] == f"/questions/quizzes/{final_exam.pk}"

    for quiz in (ordinary_quiz, final_exam):
        started = client.post(
            f"/api/v1/quizzes/{quiz.pk}/attempts",
            {"idempotency_key": str(uuid4())},
            format="json",
        )
        assert started.status_code == 201, started.json()
        attempt_id = started.json()["attempt"]["id"]
        for question in AttemptQuestion.objects.filter(attempt_id=attempt_id):
            saved = client.put(
                f"/api/v1/attempts/{attempt_id}/questions/{question.pk}/answer",
                {"selected_option_ids": question.correct_option_ids, "client_revision": 1},
                format="json",
            )
            assert saved.status_code == 200, saved.json()
        with django_capture_on_commit_callbacks(execute=True):
            submitted = client.post(
                f"/api/v1/attempts/{attempt_id}/submit",
                {"idempotency_key": str(uuid4())},
                format="json",
            )
        assert submitted.status_code == 200, submitted.json()
        task.refresh_from_db()
        assert task.status == ("completed" if quiz == final_exam else "planned")
    assert task.evidence_source == "objective"


@override_settings(STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=False)
def test_automatic_replan_preserves_a_disabled_plans_scheduled_work(curriculum):
    from django.utils import timezone

    from apps.content.tests.helpers import published_pdf

    from ..runner_v3 import replan_user_v3
    from ..v3_models import StudyPlan

    user, subject = curriculum["user"], curriculum["subject"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=6))
    second_sheet = published_pdf(
        actor=curriculum["admin"], node=curriculum["lesson"], title="Second sheet"
    )
    version = second_sheet.published_version
    file = version.assets.get(role="primary").managed_file
    file.pdf_page_count = 6
    file.save(update_fields=["pdf_page_count"])
    CatalogDocument.objects.create(
        material_slug=subject.material_slug,
        sheet_slug="second-test-sheet",
        version=version,
        managed_file=file,
    )

    client = authenticated_client(user)
    plans = []
    for enabled, sheet in [(False, curriculum["sheet"]), (True, second_sheet)]:
        response = client.post(
            f"{BASE}/plans",
            {
                "title": "Plan for " + sheet.published_version.title,
                "goal_type": "custom_date",
                "target_date": str(today + timedelta(days=6)),
                "scopes": [
                    {
                        "catalog_subject_id": str(subject.pk),
                        "sheet_ids": [str(sheet.pk)],
                        "include_future_sheets": False,
                    }
                ],
            },
            format="json",
        )
        assert response.status_code == 201, response.json()
        plan = StudyPlan.objects.get(pk=response.json()["id"])
        if not enabled:
            StudyPlan.objects.filter(pk=plan.pk).update(auto_replan_enabled=False)
        plans.append(plan)

    disabled, due = plans
    due.next_replan_at = timezone.now() - timedelta(minutes=1)
    due.save(update_fields=["next_replan_at"])
    disabled.refresh_from_db()
    original_replan_time = disabled.next_replan_at
    disabled_version_id = curriculum["sheet"].published_version_id
    disabled_schedule = StudyPlanItem.objects.filter(
        user=user,
        content_version_id=disabled_version_id,
        status=StudyPlanItem.Status.PLANNED,
    ).order_by("pk")
    before = list(disabled_schedule.values_list("pk", "scheduled_date", "revision"))
    assert before
    old_due_schedule = set(
        StudyPlanItem.objects.filter(
            user=user,
            content_version=version,
            status=StudyPlanItem.Status.PLANNED,
        ).values_list("id", flat=True)
    )
    assert old_due_schedule

    result = replan_user_v3(user, trigger=PlanRevision.Trigger.AUTO_24H)
    assert result["replanned"] is True
    assert list(disabled_schedule.values_list("pk", "scheduled_date", "revision")) == before
    disabled.refresh_from_db()
    assert disabled.next_replan_at == original_replan_time
    assert not StudyPlanItem.objects.filter(pk__in=old_due_schedule, status="planned").exists()
    assert StudyPlanItem.objects.filter(
        user=user, content_version=version, status="planned"
    ).exists()


@override_settings(STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=False)
def test_archive_plan_releases_exclusive_pool_and_preserves_shared_work(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    client = authenticated_client(user)
    body = {
        "goal_type": "custom_date",
        "target_date": str(today + timedelta(days=10)),
        "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        "intensity": "relaxed",
    }
    first = client.post(f"{BASE}/plans", body | {"title": "First"}, format="json")
    second = client.post(f"{BASE}/plans", body | {"title": "Second"}, format="json")
    assert first.status_code == second.status_code == 201
    for response in (first, second):
        plan_id = response.json()["id"]
        archived = client.patch(f"{BASE}/plans/{plan_id}", {"status": "archived"}, format="json")
        assert archived.status_code == 200, archived.json()
        assert archived.json()["next_replan_at"] is None
        if response is first:
            assert StudyPlanItem.objects.filter(user=user, status="planned").exists()
    assert client.get(f"{BASE}/today").json()["plans"] == []
    assert not StudyPlanItem.objects.filter(user=user, status="planned").exists()
    assert client.get(f"{BASE}/pool").json()["total"] == 0
    assert not TaskPoolItem.objects.filter(
        user=user, state__in=("pool_ready", "scheduled", "deferred")
    ).exists()


def test_exam_target_follows_administrator_reschedule(curriculum):
    from ..exam_models import ExamSchedule
    from ..runner_v3 import replan_user_v3
    from ..v3_models import StudyPlan

    user, subject, period = (curriculum[k] for k in ("user", "subject", "period"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    period.starts_on = today + timedelta(days=2)
    period.save(update_fields=["starts_on"])
    schedule = ExamSchedule.objects.create(
        period=period, subject=subject, scheduled_on=today + timedelta(days=6)
    )
    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "title": "Exam target",
            "goal_type": "exam_period",
            "exam_period_id": str(period.pk),
            "target_date": str(today + timedelta(days=30)),
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    assert created.json()["target_date"] == str(schedule.scheduled_on)
    schedule.scheduled_on = today + timedelta(days=9)
    schedule.save(update_fields=["scheduled_on"])
    replan_user_v3(user)
    plan = StudyPlan.objects.get(pk=created.json()["id"])
    assert plan.target_date == schedule.scheduled_on
    assert not plan.task_links.filter(plan_deadline__gte=schedule.scheduled_on).exists()


def test_feasibility_preview_does_not_use_manual_mode(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    client = authenticated_client(user)
    body = {
        "target_date": str(today + timedelta(days=10)),
        "daily_minutes": 120,
        "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
    }
    normal = client.post(f"{BASE}/plans/preview-feasibility", body, format="json")
    beginner = client.post(
        f"{BASE}/plans/preview-feasibility", body | {"mode": "beginning"}, format="json"
    )
    assert normal.status_code == beginner.status_code == 200
    assert beginner.json()["available_minutes"] == normal.json()["available_minutes"]


def test_automatic_creation_reschedules_after_availability_and_progress(curriculum):
    from ..v3_models import StudyPlan

    user = curriculum["user"]
    _enable_v3_for_user(user)
    profile = setup_catalog_plan(curriculum, pages=8)
    today = plan_today(profile)
    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "mode": "custom",
            "intensity": "intensive",
            "auto_replan_enabled": False,
            "availability": {
                "expected_revision": profile.revision,
                "daily_minutes": 60,
                "weekdays": [day for day in range(7) if day != today.weekday()],
                "date_minutes": {str(today): 180, str(today + timedelta(days=1)): 0},
            },
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    plan = StudyPlan.objects.get(pk=created.json()["id"])
    assert plan.auto_replan_enabled and plan.mode != "custom" and plan.intensity != "intensive"
    assert plan.scopes.filter(catalog_subject=curriculum["subject"]).exists()
    tasks = StudyPlanItem.objects.filter(user=user, auto_assigned=True, status="planned")
    first = tasks.earliest("scheduled_date")
    assert first.scheduled_date > today + timedelta(days=1)
    first.pinned = True
    first.save(update_fields=["pinned"])

    changed = client.put(
        f"{BASE}/availability",
        {"daily_minutes": 60, "date_minutes": {str(first.scheduled_date): 0}},
        format="json",
    )
    assert changed.status_code == 200, changed.json()
    first.refresh_from_db()
    assert first.status == StudyPlanItem.Status.SUPERSEDED
    assert not tasks.filter(scheduled_date=first.scheduled_date).exists()
    replacement = tasks.earliest("scheduled_date")
    plan.refresh_from_db()
    original_due = plan.next_replan_at
    result = client.post(f"{BASE}/tasks/{replacement.id}/complete-manual", {}, format="json")
    assert result.status_code == 200, result.json()
    plan.refresh_from_db()
    assert plan.next_replan_at < original_due


def test_optional_summary_resolves_sheet_summary_and_emits_intelligence_event(curriculum):
    from apps.content.models import LearningObjectAsset
    from apps.content.tests.helpers import published_pdf
    from apps.intelligence.flags import clear_flag_cache
    from apps.intelligence.models import LearningEvent
    from apps.system_configuration.models import ConfigurationEntry

    from ..v3_models import StudentLearningProfile

    user, subject, sheet, admin = (
        curriculum["user"],
        curriculum["subject"],
        curriculum["sheet"],
        curriculum["admin"],
    )
    _enable_v3_for_user(user)
    ConfigurationEntry.objects.update_or_create(
        key="intelligence_core",
        defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": True},
    )
    clear_flag_cache()
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    summary_source = published_pdf(
        actor=admin, node=curriculum["lesson"], title="Sheet summary source"
    )
    summary_file = summary_source.published_version.assets.get(role="primary").managed_file
    summary_file.pdf_page_count = 3
    summary_file.save(update_fields=["pdf_page_count"])
    LearningObjectAsset.objects.create(
        version=sheet.published_version,
        managed_file=summary_file,
        role=LearningObjectAsset.Role.SUMMARY,
    )

    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "title": "With summary",
            "goal_type": "custom_date",
            "target_date": str(today + timedelta(days=7)),
            "include_lockin_summary": True,
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    summary_task = StudyPlanItem.objects.get(
        user=user,
        activity=StudyPlanItem.Activity.MANUAL,
        pool_item__canonical_key__startswith="curriculum:lockin-summary:",
    )
    calendar = client.get(f"{BASE}/calendar").json()
    serialized = next(
        item
        for day in calendar["days"]
        for item in day["items"]
        if item["id"] == str(summary_task.pk)
    )
    assert serialized["start_url"].endswith("/summary")

    progress = client.post(
        f"{BASE}/tasks/{summary_task.pk}/progress",
        {"minutes": 6, "mark_completed": True},
        format="json",
    )
    assert progress.status_code == 200, progress.json()
    assert progress.json()["completed"] is True
    event = LearningEvent.objects.get(
        user=user,
        event_type=LearningEvent.EventType.PLAN_TASK_COMPLETED,
        source_record_id=str(summary_task.pk),
    )
    assert event.content_version_id == sheet.published_version_id
    profile = StudentLearningProfile.objects.get(user=user)
    assert profile.last_activity_at is not None


def test_started_exam_period_and_past_schedule_do_not_drop_upcoming_tasks(curriculum):
    from ..exam_models import ExamSchedule

    user, subject, period = (curriculum[k] for k in ("user", "subject", "period"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    period.starts_on = today - timedelta(days=2)
    period.ends_on = today + timedelta(days=8)
    period.save(update_fields=["starts_on", "ends_on"])
    ExamSchedule.objects.create(
        period=period,
        subject=subject,
        exam_type=ExamSchedule.ExamType.PRACTICAL,
        scheduled_on=today - timedelta(days=1),
    )
    upcoming = ExamSchedule.objects.create(
        period=period,
        subject=subject,
        exam_type=ExamSchedule.ExamType.THEORY,
        scheduled_on=today + timedelta(days=5),
    )

    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "title": "Ongoing exam period",
            "goal_type": "exam_period",
            "exam_period_id": str(period.pk),
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    assert created.json()["generation"]["status"] == "scheduled"
    scheduled = StudyPlanItem.objects.filter(user=user, status=StudyPlanItem.Status.PLANNED)
    assert scheduled.exists()
    assert not scheduled.filter(scheduled_date__gte=upcoming.scheduled_on).exists()


def test_task_dismiss_defer_and_restore_queue_automatic_replan(curriculum):
    from ..v3_models import StudyPlan

    user, subject = curriculum["user"], curriculum["subject"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "title": "Auto replan actions",
            "goal_type": "custom_date",
            "target_date": str(today + timedelta(days=7)),
            "scopes": [{"catalog_subject_id": str(subject.pk)}],
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    plan = StudyPlan.objects.get(pk=created.json()["id"])
    task = StudyPlanItem.objects.filter(user=user, status=StudyPlanItem.Status.PLANNED).first()
    assert task is not None

    original_due = plan.next_replan_at
    deferred = client.post(
        f"{BASE}/tasks/{task.pk}/defer",
        {"until_date": str(today + timedelta(days=2))},
        format="json",
    )
    assert deferred.status_code == 200, deferred.json()
    plan.refresh_from_db()
    assert plan.next_replan_at < original_due

    StudyPlan.objects.filter(pk=plan.pk).update(next_replan_at=original_due)
    restored = client.post(f"{BASE}/tasks/{task.pool_item_id}/restore", {}, format="json")
    assert restored.status_code == 200, restored.json()
    plan.refresh_from_db()
    assert plan.next_replan_at < original_due


def test_feasibility_uses_unsaved_wizard_availability_without_mutating_profile(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    profile = setup_catalog_plan(curriculum, pages=8)
    today = plan_today(profile)
    client = authenticated_client(user)
    response = client.post(
        f"{BASE}/plans/preview-feasibility",
        {
            "target_date": str(today + timedelta(days=2)),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
            "availability": {
                "daily_minutes": 120,
                "weekdays": list(range(7)),
                "weekly_minutes": {},
                "date_minutes": {str(today): 0, str(today + timedelta(days=1)): 0},
            },
        },
        format="json",
    )
    assert response.status_code == 200, response.json()
    assert response.json()["available_minutes"] == 120
    assert response.json()["days_available"] == 1
    old_daily, old_revision, old_dates = (
        profile.daily_minutes,
        profile.revision,
        profile.date_minutes,
    )
    profile.refresh_from_db()
    assert (profile.daily_minutes, profile.revision, profile.date_minutes) == (
        old_daily,
        old_revision,
        old_dates,
    )


def test_completed_task_and_pool_cannot_be_deferred(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    client = authenticated_client(user)
    created = client.post(
        f"{BASE}/plans",
        {
            "target_date": str(today + timedelta(days=7)),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    task = StudyPlanItem.objects.filter(user=user, status="planned").first()
    assert task is not None
    pool = task.pool_item
    task.status = StudyPlanItem.Status.COMPLETED
    task.save(update_fields=["status"])
    for task_id in (task.pk, pool.pk):
        if task_id == pool.pk:
            pool.state = TaskPoolItem.State.COMPLETED
            pool.save(update_fields=["state"])
        receipt = client.post(
            f"{BASE}/tasks/{task_id}/defer",
            {"until_date": str(today + timedelta(days=2))},
            format="json",
        )
        assert receipt.status_code == 400, receipt.json()
    task.refresh_from_db()
    pool.refresh_from_db()
    assert task.status == StudyPlanItem.Status.COMPLETED
    assert pool.state == TaskPoolItem.State.COMPLETED
    assert pool.deferred_until is None


def test_rescue_reports_required_minutes_not_scheduled(curriculum):
    user = curriculum["user"]
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=12))
    client = authenticated_client(user)
    response = client.post(
        f"{BASE}/plans",
        {
            "target_date": str(today),
            "scopes": [{"catalog_subject_id": str(curriculum["subject"].pk)}],
            "availability": {"daily_minutes": 10, "weekdays": list(range(7))},
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    assert response.json()["rescue_active"]
    data = client.get(f"{BASE}/today").json()
    assert data["summary"]["rescue_active"]
    health = data["summary"]["schedule_health"]
    assert health["unscheduled_required_count"] > 0
    assert health["unscheduled_required_minutes"] > 0
    assert health["scheduled_required_minutes"] <= 10
