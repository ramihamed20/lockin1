from typing import Any

import pytest
from django.db import IntegrityError

from apps.content.tests.helpers import published_pdf
from apps.education.tests.helpers import create_admin, published_path

from ..events import LessonCompleted
from ..models import Bookmark, LearningProgress
from ..selectors import learning_dashboard
from ..services import (
    ProgressConflictError,
    complete_lesson,
    set_bookmark,
    update_learning_progress,
)

pytestmark = pytest.mark.django_db


def test_bookmark_is_idempotent_and_uniquely_constrained() -> None:
    from apps.accounts.tests.helpers import create_user

    admin = create_admin()
    student = create_user()
    _, _, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)

    first, created = set_bookmark(user=student, learning_object_id=content.id)
    second, repeated = set_bookmark(user=student, learning_object_id=content.id)

    assert created is True
    assert repeated is False
    assert first.id == second.id
    with pytest.raises(IntegrityError):
        Bookmark.objects.create(user=student, learning_object=content)


def test_progress_updates_are_revision_aware_and_version_bound() -> None:
    from apps.accounts.tests.helpers import create_user

    admin = create_admin()
    student = create_user()
    _, _, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)

    progress = update_learning_progress(
        user=student,
        learning_object_id=content.id,
        expected_revision=0,
        status=LearningProgress.Status.IN_PROGRESS,
        completion_percent=35,
        position={"page": 8, "zoom": 1.25},
    )

    assert progress.version_id == content.published_version_id
    assert progress.revision == 1
    with pytest.raises(ProgressConflictError):
        update_learning_progress(
            user=student,
            learning_object_id=content.id,
            expected_revision=0,
            status=LearningProgress.Status.COMPLETED,
            completion_percent=100,
            position={"page": 9},
        )


def test_lesson_completion_is_idempotent_and_emits_once(
    django_capture_on_commit_callbacks: Any,
) -> None:
    from apps.accounts.tests.helpers import create_user
    from platform_core.events import DomainEvent, domain_events

    admin = create_admin()
    student = create_user()
    _, _, lesson = published_path(admin=admin)
    received: list[DomainEvent] = []
    unsubscribe = domain_events.subscribe(LessonCompleted, received.append)
    try:
        with django_capture_on_commit_callbacks(execute=True):
            first = complete_lesson(user=student, lesson_id=lesson.id, expected_revision=0)
        second = complete_lesson(
            user=student,
            lesson_id=lesson.id,
            expected_revision=first.revision,
        )
    finally:
        unsubscribe()

    assert first.id == second.id
    assert len(received) == 1
    assert isinstance(received[0], LessonCompleted)
    assert received[0].lesson_id == lesson.id


def test_dashboard_prefers_resume_over_bookmark() -> None:
    from apps.accounts.tests.helpers import create_user

    admin = create_admin()
    student = create_user()
    _, _, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)
    set_bookmark(user=student, learning_object_id=content.id)
    update_learning_progress(
        user=student,
        learning_object_id=content.id,
        expected_revision=0,
        status=LearningProgress.Status.IN_PROGRESS,
        completion_percent=42,
        position={"page": 4},
    )

    dashboard = learning_dashboard(user=student)

    assert dashboard["next_item"] == {
        "learning_object_id": content.id,
        "focus_document_version_id": content.published_version_id,
        "title": "Cranial nerves guide",
        "content_type": "pdf",
        "reason": "resume",
        "completion_percent": 42,
    }
    assert dashboard["bookmark_count"] == 1


def test_position_validation_and_catalog_bookmarks() -> None:
    from apps.accounts.tests.helpers import create_user
    from apps.content.models import LearningObjectVersion

    from ..services import (
        ProgressRuleError,
        _validate_position,
        remove_bookmark,
        remove_catalog_bookmark,
        set_catalog_bookmark,
    )

    with pytest.raises(ProgressRuleError, match="too large"):
        _validate_position(
            content_type=LearningObjectVersion.ContentType.PDF,
            position={"page": 1, "pad": "x" * 2100},
        )
    for bad_page in (0, -2, True, "1"):
        with pytest.raises(ProgressRuleError, match="positive integer"):
            _validate_position(
                content_type=LearningObjectVersion.ContentType.PDF,
                position={"page": bad_page},
            )
    for bad_seconds in (-1, True, "5"):
        with pytest.raises(ProgressRuleError, match="cannot be negative"):
            _validate_position(
                content_type=LearningObjectVersion.ContentType.AUDIO,
                position={"seconds": bad_seconds},
            )
    assert _validate_position(
        content_type=LearningObjectVersion.ContentType.AUDIO,
        position={"seconds": 12.5},
    ) == {"seconds": 12.5}
    with pytest.raises(ProgressRuleError, match="unsupported fields"):
        _validate_position(
            content_type=LearningObjectVersion.ContentType.PDF,
            position={"page": 1, "extra": 2},
        )
    with pytest.raises(ProgressRuleError, match="unsupported fields"):
        _validate_position(content_type="other", position={"page": 1})

    student = create_user()
    bookmark, created = set_catalog_bookmark(
        user=student,
        material_slug="biochemistry-1",
        material_title=" Biochemistry ",
        sheet_slug="vitamin-1",
        sheet_title=" Vitamins ",
        position={"page": 3, "zoom": 1.2},
    )
    assert created is True
    assert bookmark.catalog_material_title == "Biochemistry"
    updated, created_again = set_catalog_bookmark(
        user=student,
        material_slug="biochemistry-1",
        material_title="Biochemistry",
        sheet_slug="vitamin-1",
        sheet_title="Vitamins",
        position={"page": 5},
    )
    assert created_again is False
    assert updated.id == bookmark.id
    assert updated.position == {"page": 5}
    assert (
        remove_catalog_bookmark(
            user=student,
            material_slug="biochemistry-1",
            sheet_slug="vitamin-1",
        )
        is True
    )
    assert (
        remove_catalog_bookmark(
            user=student,
            material_slug="biochemistry-1",
            sheet_slug="vitamin-1",
        )
        is False
    )
    assert remove_bookmark(user=student, learning_object_id=bookmark.id) is False


def test_progress_and_lesson_error_paths_and_sm2_outcomes() -> None:
    from datetime import timedelta
    from decimal import Decimal
    from uuid import uuid4

    from django.utils import timezone

    from apps.accounts.tests.helpers import create_user
    from apps.questions.tests.helpers import published_question

    from ..services import ProgressRuleError, record_question_outcome

    admin = create_admin()
    student = create_user()
    _, _, lesson = published_path(admin=admin)
    content = published_pdf(actor=admin, node=lesson)

    with pytest.raises(ProgressRuleError, match="Unsupported progress status"):
        update_learning_progress(
            user=student,
            learning_object_id=content.id,
            expected_revision=0,
            status="invalid",
            completion_percent=10,
            position={"page": 1},
        )
    with pytest.raises(ProgressRuleError, match="between 0 and 100"):
        update_learning_progress(
            user=student,
            learning_object_id=content.id,
            expected_revision=0,
            status=LearningProgress.Status.IN_PROGRESS,
            completion_percent=101,
            position={"page": 1},
        )
    with pytest.raises(ProgressConflictError):
        update_learning_progress(
            user=student,
            learning_object_id=content.id,
            expected_revision=1,
            status=LearningProgress.Status.IN_PROGRESS,
            completion_percent=10,
            position={"page": 1},
        )

    first = update_learning_progress(
        user=student,
        learning_object_id=content.id,
        expected_revision=0,
        status=LearningProgress.Status.IN_PROGRESS,
        completion_percent=50,
        position={"page": 2},
    )
    completed = update_learning_progress(
        user=student,
        learning_object_id=content.id,
        expected_revision=first.revision,
        status=LearningProgress.Status.COMPLETED,
        completion_percent=80,
        position={"page": 5},
    )
    assert completed.completion_percent == 100
    assert completed.completed_at is not None
    assert completed.revision == 2

    with pytest.raises(ProgressRuleError, match="Lesson not found"):
        complete_lesson(user=student, lesson_id=uuid4(), expected_revision=0)
    with pytest.raises(ProgressConflictError):
        complete_lesson(user=student, lesson_id=lesson.id, expected_revision=1)
    done = complete_lesson(user=student, lesson_id=lesson.id, expected_revision=0)
    with pytest.raises(ProgressConflictError):
        complete_lesson(user=student, lesson_id=lesson.id, expected_revision=done.revision + 1)

    question = published_question(actor=admin, node=lesson)
    version = question.published_version
    assert version is not None
    now = timezone.now()
    r1_id = uuid4()
    rev1 = record_question_outcome(
        user=student,
        question_version=version,
        result_id=r1_id,
        attempt_question_id=uuid4(),
        was_correct=True,
        reviewed_at=now,
    )
    assert rev1.repetitions == 1
    assert rev1.interval_days == 1
    # Replaying the same result_id is idempotent.
    replay = record_question_outcome(
        user=student,
        question_version=version,
        result_id=r1_id,
        attempt_question_id=uuid4(),
        was_correct=False,
        reviewed_at=now + timedelta(minutes=1),
    )
    assert replay.id == rev1.id
    assert replay.repetitions == 1

    rev2 = record_question_outcome(
        user=student,
        question_version=version,
        result_id=uuid4(),
        attempt_question_id=uuid4(),
        was_correct=True,
        reviewed_at=now + timedelta(days=1),
    )
    assert rev2.repetitions == 2
    assert rev2.interval_days == 6

    rev3 = record_question_outcome(
        user=student,
        question_version=version,
        result_id=uuid4(),
        attempt_question_id=uuid4(),
        was_correct=True,
        reviewed_at=now + timedelta(days=7),
    )
    assert rev3.repetitions == 3
    assert rev3.interval_days > 6

    lapsed = record_question_outcome(
        user=student,
        question_version=version,
        result_id=uuid4(),
        attempt_question_id=uuid4(),
        was_correct=False,
        reviewed_at=now + timedelta(days=10),
    )
    assert lapsed.repetitions == 0
    assert lapsed.interval_days == 1
    assert lapsed.lapses == 1
    assert lapsed.ease_factor >= Decimal("1.30")
