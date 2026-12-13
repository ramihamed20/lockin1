"""Shared activity inventory for generation and workload preview."""

from datetime import datetime
from math import ceil

from django.db.models import Count, Exists, F, OuterRef, Q, QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.assessments.models import Attempt, AttemptResult, Quiz, QuizVersion
from apps.assessments.selectors import published_quizzes
from apps.questions.models import WrittenAttempt, WrittenQuestion
from apps.review.models import ReviewItem


def available_mastery_quizzes(user: User) -> QuerySet[Quiz]:
    prior_result = AttemptResult.objects.filter(
        attempt__user=user,
        attempt__quiz_version_id=OuterRef("published_version_id"),
        attempt__status=Attempt.Status.SUBMITTED,
        answered_count__gt=0,
    )
    return (
        published_quizzes(mode=QuizVersion.Mode.MASTERY)
        .filter(
            Q(published_version__available_from__isnull=True)
            | Q(published_version__available_from__lte=timezone.now()),
            ~Exists(prior_result),
        )
        .annotate(
            attempts_used=Count(
                "attempts",
                filter=Q(attempts__user=user) & ~Q(attempts__status=Attempt.Status.ACTIVE),
            )
        )
        .filter(
            Q(published_version__maximum_attempts=0)
            | Q(published_version__maximum_attempts__gt=F("attempts_used"))
        )
    )


def mastery_quiz_minutes(duration_seconds: int | None, question_count: int) -> int:
    if duration_seconds:
        return max(5, ceil(duration_seconds / 60))
    return max(5, question_count * 2)


def due_review_items(user: User, *, through: datetime | None = None) -> QuerySet[ReviewItem]:
    return ReviewItem.objects.filter(
        user=user,
        state=ReviewItem.State.ACTIVE,
        next_review_at__lte=through or timezone.now(),
    ).order_by("next_review_at", "id")


def unattempted_written_questions(user: User) -> QuerySet[WrittenQuestion]:
    prior_attempt = WrittenAttempt.objects.filter(user=user, question_id=OuterRef("pk"))
    return WrittenQuestion.objects.filter(is_published=True).filter(~Exists(prior_attempt))
