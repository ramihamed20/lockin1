"""Study Plan 3.0 activity capability resolver & event-driven reconciliation (SP20-SP21).

Explicitly excludes Flash Cards (removed by owner decision). Supports:
reading, active_study, questions, written, comprehensive_exam, review, optional companion.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import CatalogSubject, LearningObject, StudyAssistanceIdea
from apps.questions.models import Question, QuestionAnswer, QuestionRetryLog, WrittenQuestion

from .models import StudyPlanItem
from .remediation_v3 import handle_active_study_failure, reset_remediation_on_pass
from .v3_models import StudentLearningProfile, TaskPoolItem

SUPPORTED_V3_ACTIVITIES = frozenset(
    {
        "reading",
        "active_study",
        "questions",
        "written",
        "comprehensive_exam",
        "review",
        "companion",
        "manual",
    }
)


@dataclass(frozen=True)
class SheetCapabilities:
    sheet_id: str
    has_reading_pdf: bool
    has_active_study: bool
    normal_questions_count: int
    past_years_questions_count: int
    written_questions_count: int
    companion_ideas_count: int
    available_activities: tuple[str, ...]


def resolve_sheet_capabilities(
    *,
    sheet: LearningObject,
    catalog_subject: CatalogSubject | None = None,
    include_companion: bool = False,
) -> SheetCapabilities:
    """Resolve real available learning activities for a sheet (strictly zero Flash Cards)."""
    version = sheet.published_version
    has_pdf = bool(version is not None and version.content_type == "pdf")
    has_active = bool(sheet.active_study_page_bank_enabled)

    published_qs = Question.objects.filter(
        workflow_status=Question.WorkflowStatus.PUBLISHED,
        retired_at__isnull=True,
        published_version__source_learning_object=sheet,
    )
    past_count = published_qs.filter(published_version__source_kind="exam").count()
    total_q = published_qs.count()
    normal_count = max(0, total_q - past_count)

    written_count = (
        WrittenQuestion.objects.filter(subject=catalog_subject, is_published=True).count()
        if catalog_subject is not None
        else 0
    )
    companion_count = (
        StudyAssistanceIdea.objects.filter(source_version=version, is_published=True).count()
        if include_companion and version is not None
        else 0
    )

    activities: list[str] = []
    if has_pdf:
        activities.append("reading")
    if has_active:
        activities.append("active_study")
    if total_q > 0:
        activities.append("questions")
    if written_count > 0:
        activities.append("written")
    if include_companion and companion_count > 0:
        activities.append("companion")

    return SheetCapabilities(
        sheet_id=str(sheet.pk),
        has_reading_pdf=has_pdf,
        has_active_study=has_active,
        normal_questions_count=normal_count,
        past_years_questions_count=past_count,
        written_questions_count=written_count,
        companion_ideas_count=companion_count,
        available_activities=tuple(activities),
    )


@transaction.atomic
def record_question_retry_zero_xp(
    *,
    user: User,
    question: Question,
    selected_option_ids: list[str],
    is_correct: bool,
    source_context: str = "study_plan",
) -> dict[str, Any]:
    """Record a practice retry on an already-answered question with ZERO duplicate XP."""
    version = question.published_version or question.current_version
    if version is None:
        return {"recorded": False, "xp_awarded": 0}
    already_answered = QuestionAnswer.objects.filter(user=user, question=question).exists()
    log = QuestionRetryLog.objects.create(
        user=user,
        question=question,
        version=version,
        selected_option_ids=selected_option_ids,
        is_correct=is_correct,
        source_context=source_context[:32],
    )
    StudentLearningProfile.objects.update_or_create(
        user=user, defaults={"last_activity_at": timezone.now()}
    )
    return {
        "recorded": True,
        "retry_log_id": str(log.id),
        "already_answered": already_answered,
        "is_correct": is_correct,
        "xp_awarded": 0,
    }


@transaction.atomic
def reconcile_learning_event_v3(
    user: User,
    *,
    activity: str,
    sheet: LearningObject | None = None,
    catalog_subject: CatalogSubject | None = None,
    content_version: Any = None,
    edition: str = "university",
    passed: bool = True,
    weak_pages: list[int] | None = None,
    difficulty: str = "medium",
) -> dict[str, Any]:
    """Event-driven task reconciliation when a student completes an authoritative activity."""
    User.objects.select_for_update().get(pk=user.pk)
    now = timezone.now()
    StudentLearningProfile.objects.update_or_create(user=user, defaults={"last_activity_at": now})

    if activity == "active_study" and sheet is not None:
        if not passed:
            remediation = handle_active_study_failure(
                user,
                sheet=sheet,
                catalog_subject=catalog_subject,
                content_version=content_version,
                edition=edition,
                weak_pages=weak_pages,
                difficulty=difficulty,
            )
            return {"completed_tasks": 0, "remediation": remediation}
        reset_remediation_on_pass(user, sheet_id=sheet.pk, edition=edition)

    open_items = StudyPlanItem.objects.filter(
        user=user,
        activity=activity,
        status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
    )
    if sheet is not None:
        open_items = open_items.filter(content_version__learning_object=sheet)
    elif catalog_subject is not None:
        open_items = open_items.filter(catalog_subject=catalog_subject)

    items_list = list(open_items.select_related("pool_item")[:5])
    completed_ids: list[str] = []
    for item in items_list:
        item.status = StudyPlanItem.Status.COMPLETED
        item.completed_at = now
        item.status_changed_at = now
        item.evidence_source = "objective"
        item.revision += 1
        item.save(
            update_fields=[
                "status",
                "completed_at",
                "status_changed_at",
                "evidence_source",
                "revision",
                "updated_at",
            ]
        )
        completed_ids.append(str(item.id))
        if item.pool_item is not None:
            pool = item.pool_item
            pool.state = TaskPoolItem.State.COMPLETED
            pool.evidence_source = TaskPoolItem.EvidenceSource.OBJECTIVE
            pool.remaining_minutes = 0
            pool.revision += 1
            pool.save(
                update_fields=[
                    "state",
                    "evidence_source",
                    "remaining_minutes",
                    "revision",
                    "updated_at",
                ]
            )
    return {
        "completed_tasks": len(completed_ids),
        "completed_item_ids": completed_ids,
        "evidence_source": "objective",
    }
