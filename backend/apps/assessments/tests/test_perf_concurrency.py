"""PostgreSQL concurrency regressions for exam start and deadline finalization."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from django.contrib.auth.models import Group
from django.db import close_old_connections
from django.utils import timezone

from apps.accounts.roles import Role
from apps.accounts.tests.helpers import create_user
from apps.education.tests.helpers import create_admin, published_path
from apps.questions.tests.helpers import published_question

from ..attempt_services import AttemptClosedError, save_answer, start_attempt, submit_attempt
from ..models import Attempt, AttemptResult
from .helpers import published_quiz


@pytest.fixture
def exam_admin():
    Group.objects.get_or_create(name=Role.ADMINISTRATOR.value)
    return create_admin(email="exam-concurrent-admin@example.com")


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_multiple_students_start_same_exam_concurrently_without_quiz_lock_contention(
    exam_admin,
) -> None:
    admin = exam_admin
    _, _, lesson = published_path(admin=admin)
    questions = tuple(
        published_question(actor=admin, node=lesson, prompt=f"Concurrent exam Q{i}?")
        for i in range(2)
    )
    quiz = published_quiz(actor=admin, node=lesson, questions=questions)
    students = [create_user(email=f"concurrent-student-{i}@example.com") for i in range(4)]
    barrier = Barrier(len(students))

    def worker(student):
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            return start_attempt(user=student, quiz_id=quiz.id, idempotency_key=uuid4())
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=len(students)) as pool:
        results = list(pool.map(worker, students))

    assert len({r.attempt.id for r in results}) == len(students)
    assert all(not r.resumed for r in results)
    assert Attempt.objects.filter(quiz=quiz).count() == len(students)


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_save_answer_and_submit_at_deadline_do_not_deadlock(exam_admin) -> None:
    admin = exam_admin
    student = create_user(email="deadline-student@example.com")
    _, _, lesson = published_path(admin=admin)
    questions = tuple(
        published_question(actor=admin, node=lesson, prompt=f"Deadline Q{i}?") for i in range(2)
    )
    quiz = published_quiz(actor=admin, node=lesson, questions=questions)
    version = quiz.published_version
    assert version is not None
    version.duration_seconds = 60
    version.save(update_fields=("duration_seconds",))
    started_at = timezone.now() - timedelta(seconds=61)
    started = start_attempt(
        user=student,
        quiz_id=quiz.id,
        idempotency_key=uuid4(),
        now=started_at,
    )
    attempt_question = started.attempt.questions.order_by("position").first()
    assert attempt_question is not None
    option_id = UUID(str(attempt_question.option_snapshot[0]["id"]))
    at_deadline = started.attempt.deadline_at
    assert at_deadline is not None

    barrier = Barrier(2)

    def do_save() -> str:
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            try:
                save_answer(
                    user=student,
                    attempt_id=started.attempt.id,
                    attempt_question_id=attempt_question.id,
                    selected_option_ids=(option_id,),
                    client_revision=1,
                    now=at_deadline,
                )
            except AttemptClosedError:
                return "closed"
            return "saved"
        finally:
            close_old_connections()

    def do_submit() -> str:
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            submit_attempt(
                user=student,
                attempt_id=started.attempt.id,
                idempotency_key=uuid4(),
                now=at_deadline,
            )
            return "submitted"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_save = pool.submit(do_save)
        f_submit = pool.submit(do_submit)
        assert f_save.result(timeout=15) == "closed"
        assert f_submit.result(timeout=15) == "submitted"

    assert AttemptResult.objects.filter(attempt=started.attempt).count() == 1
