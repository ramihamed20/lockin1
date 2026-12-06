from uuid import UUID

from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.accounts.models import User

from .models import Bookmark, LearningProgress, QuestionReview


def planning_reading_progress(
    *, user: User, version_ids: list[UUID]
) -> dict[UUID, dict[str, object]]:
    """Version-specific, self-reported reading evidence, never a mastery score."""
    return {
        row["version_id"]: {
            "completion_percent": row["completion_percent"],
            "status": row["status"],
            "updated_at": row["updated_at"],
        }
        for row in LearningProgress.objects.filter(user=user, version_id__in=version_ids).values(
            "version_id", "completion_percent", "status", "updated_at"
        )
    }


def bookmarks_for_user(*, user: User) -> QuerySet[Bookmark]:
    return (
        Bookmark.objects.filter(
            user=user,
        )
        .filter(
            Q(learning_object__isnull=True)
            | Q(
                learning_object__archived_at__isnull=True,
                learning_object__published_version__academic_node__is_discoverable=True,
            )
        )
        .select_related("learning_object__published_version__academic_node")
        .prefetch_related("learning_object__published_version__assets__managed_file")
    )


def resumable_progress(*, user: User) -> QuerySet[LearningProgress]:
    return (
        LearningProgress.objects.filter(
            user=user,
            status=LearningProgress.Status.IN_PROGRESS,
            learning_object__archived_at__isnull=True,
            learning_object__published_version__academic_node__is_discoverable=True,
        )
        .select_related(
            "learning_object__published_version__academic_node",
            "version",
        )
        .order_by("-updated_at", "id")
    )


def due_question_reviews(
    *, user: User, academic_path: str | None = None
) -> QuerySet[QuestionReview]:
    queryset = QuestionReview.objects.filter(
        user=user,
        due_at__lte=timezone.now(),
        question__retired_at__isnull=True,
        question__published_version__isnull=False,
        question__published_version__academic_node__is_discoverable=True,
    )
    if academic_path:
        queryset = queryset.filter(
            question__published_version__academic_node__path__startswith=academic_path
        )
    return queryset.select_related(
        "question__published_version__academic_node",
        "last_question_version",
    ).order_by("due_at", "id")


def learning_dashboard(*, user: User) -> dict[str, object]:
    next_progress = resumable_progress(user=user).first()
    from apps.content.models import LearningObject
    from apps.education.policies import filter_queryset_by_cohort_path

    next_item = None
    if next_progress is not None:
        version = next_progress.learning_object.published_version
        if version is not None:
            next_item = {
                "learning_object_id": next_progress.learning_object_id,
                "focus_document_version_id": version.id if version.content_type == "pdf" else None,
                "title": version.title,
                "content_type": version.content_type,
                "reason": "resume",
                "completion_percent": next_progress.completion_percent,
            }
    else:
        recent_bookmark = (
            Bookmark.objects.filter(
                user=user,
                learning_object__isnull=False,
                learning_object__archived_at__isnull=True,
                learning_object__published_version__academic_node__is_discoverable=True,
            )
            .select_related("learning_object__published_version")
            .only(
                "id",
                "learning_object_id",
                "learning_object__published_version__id",
                "learning_object__published_version__title",
                "learning_object__published_version__content_type",
            )
            .first()
        )
        if recent_bookmark is not None and recent_bookmark.learning_object is not None:
            version = recent_bookmark.learning_object.published_version
            if version is not None:
                next_item = {
                    "learning_object_id": recent_bookmark.learning_object_id,
                    "focus_document_version_id": (
                        version.id if version.content_type == "pdf" else None
                    ),
                    "title": version.title,
                    "content_type": version.content_type,
                    "reason": "bookmark",
                    "completion_percent": 0,
                }

    # Dashboard only displays id, title, and content_type; skip owner and
    # published_version__assets__managed_file prefetches from published_learning_objects().
    recent_content_rows = list(
        filter_queryset_by_cohort_path(
            LearningObject.objects.filter(
                archived_at__isnull=True,
                published_version__isnull=False,
                published_version__academic_node__is_discoverable=True,
            ),
            user=user,
            path_field="published_version__academic_node__path",
        )
        .order_by("-updated_at", "id")
        .values_list(
            "id",
            "published_version__title",
            "published_version__content_type",
        )[:4]
    )

    from apps.review.models import ReviewItem

    review_due_items = list(
        filter_queryset_by_cohort_path(
            ReviewItem.objects.filter(
                user=user,
                state=ReviewItem.State.ACTIVE,
                next_review_at__lte=timezone.now(),
                question__isnull=False,
                question__retired_at__isnull=True,
                question__published_version__isnull=False,
            ),
            user=user,
            path_field="question__published_version__academic_node__path",
        )
        .select_related("question__published_version__academic_node")
        .only(
            "id",
            "question_id",
            "next_review_at",
            "review_correct_count",
            "question__id",
            "question__published_version__id",
            "question__published_version__prompt",
            "question__published_version__academic_node_id",
            "question__published_version__academic_node__title",
        )
        .order_by("next_review_at", "id")[:4]
    )
    bookmark_count = (
        Bookmark.objects.filter(user=user)
        .filter(
            Q(learning_object__isnull=True)
            | Q(
                learning_object__archived_at__isnull=True,
                learning_object__published_version__academic_node__is_discoverable=True,
            )
        )
        .count()
    )
    return {
        "next_item": next_item,
        "bookmark_count": bookmark_count,
        "completed_count": LearningProgress.objects.filter(
            user=user, status=LearningProgress.Status.COMPLETED
        ).count(),
        "recent_content": [
            {
                "learning_object_id": object_id,
                "title": title,
                "content_type": content_type,
            }
            for object_id, title, content_type in recent_content_rows
        ],
        "review_due": [
            {
                "question_id": review.question_id,
                "prompt": review.question.published_version.prompt[:220],
                "academic_node_id": review.question.published_version.academic_node_id,
                "academic_node_title": review.question.published_version.academic_node.title,
                "due_at": review.next_review_at,
                "repetitions": review.review_correct_count,
            }
            for review in review_due_items
            if review.question is not None and review.question.published_version is not None
        ],
    }
