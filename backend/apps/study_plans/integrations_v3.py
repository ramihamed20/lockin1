"""Study Plan 3.0 activity capability resolver & event-driven reconciliation (SP20-SP21).

Explicitly excludes Flash Cards (removed by owner decision). Supports:
reading, active_study, questions, written, comprehensive_exam, review, optional companion.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Exists, F, OuterRef, QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import CatalogSubject, LearningObject, StudyAssistanceIdea
from apps.entitlements.services import entitlement_decision
from apps.focus.events import ActiveStudyExamPassed
from apps.focus.models import ActiveStudyAttempt
from apps.questions.events import QuestionAnswerRecorded
from apps.questions.models import Question, QuestionAnswer, QuestionRetryLog, WrittenQuestion
from platform_core.events import domain_events

from .models import StudyPlanItem
from .v3_models import PlanTaskLink, StudentLearningProfile, TaskPoolItem
from .v3_services import _ACTIVE_PLAN_STATUSES, is_v3_enabled_for_user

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


_registered = False


def register_learning_subscribers() -> None:
    global _registered
    if _registered:
        return
    domain_events.subscribe(QuestionAnswerRecorded, _on_question_answer)
    domain_events.subscribe(ActiveStudyExamPassed, _on_active_study_pass)
    _registered = True


def _eligible_student(user_id: UUID) -> User | None:
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if (
        user is not None
        and is_v3_enabled_for_user(user)[0]
        and entitlement_decision(user=user, entitlement_code="content.premium").allowed
    ):
        return user
    return None


def _open_tasks(user: User, *, activity: str) -> QuerySet[StudyPlanItem]:
    active_link = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pool_item_id"),
        plan__user=user,
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    )
    return (
        StudyPlanItem.objects.filter(
            user=user,
            activity=activity,
            status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
        )
        .exclude(
            pool_item__state__in=(
                TaskPoolItem.State.DISMISSED,
                TaskPoolItem.State.ARCHIVED,
                TaskPoolItem.State.COMPLETED,
            )
        )
        .filter(Exists(active_link))
        .select_related("pool_item")
    )


def _complete_matching_task(item: StudyPlanItem) -> None:
    now = timezone.now()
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
    pool = item.pool_item
    if pool is None or (
        (pool.page_start, pool.page_end, pool.question_ids)
        != (item.page_start, item.page_end, item.question_ids)
    ):
        return
    pool.state = TaskPoolItem.State.COMPLETED
    pool.evidence_source = TaskPoolItem.EvidenceSource.OBJECTIVE
    pool.remaining_minutes = 0
    pool.completed_minutes = pool.estimated_minutes
    pool.revision += 1
    pool.save(
        update_fields=[
            "state",
            "evidence_source",
            "remaining_minutes",
            "completed_minutes",
            "revision",
            "updated_at",
        ]
    )


@transaction.atomic
def reconcile_question_answer(*, user_id: UUID, answer_id: UUID) -> None:
    """Complete a question task only once every ID in its issued batch was graded."""
    user = _eligible_student(user_id)
    if user is None:
        return
    answer = (
        QuestionAnswer.objects.filter(
            pk=answer_id,
            user=user,
            version_id=F("question__published_version_id"),
        )
        .select_related("version__source_learning_object")
        .first()
    )
    sheet = answer.version.source_learning_object if answer else None
    if answer is None or sheet is None or sheet.published_version_id is None:
        return
    tasks = _open_tasks(user, activity=StudyPlanItem.Activity.QUESTIONS).filter(
        content_version_id=sheet.published_version_id,
    )
    for task in tasks:
        expected = set(task.question_ids)
        if str(answer.question_id) not in expected:
            continue
        graded = {
            str(question_id)
            for question_id in QuestionAnswer.objects.filter(
                user=user,
                question_id__in=expected,
                question__retired_at__isnull=True,
                version_id=F("question__published_version_id"),
                version__source_learning_object_id=sheet.pk,
            ).values_list("question_id", flat=True)
        }
        if expected and graded == expected:
            _complete_matching_task(task)


def _on_question_answer(event: QuestionAnswerRecorded) -> None:
    reconcile_question_answer(user_id=event.user_id, answer_id=event.answer_id)


@transaction.atomic
def _on_active_study_pass(event: ActiveStudyExamPassed) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    attempt = ActiveStudyAttempt.objects.filter(
        pk=event.attempt_id,
        run_id=event.run_id,
        run__user=user,
        run__sheet_id=event.sheet_id,
        passed=True,
        submitted_at__isnull=False,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
    ).first()
    if attempt is None:
        return
    anchor = attempt.source_evidence
    start, end, bank = (anchor.get(key) for key in ("page_start", "page_end", "bank_revision"))
    if (
        not all(type(value) is int and value > 0 for value in (start, end, bank))
        or not anchor.get("study_source_version")
        or not anchor.get("study_source_file")
    ):
        return
    for task in _open_tasks(user, activity=StudyPlanItem.Activity.ACTIVE_STUDY).filter(
        content_version_id=anchor["study_source_version"],
        source_file_id=anchor["study_source_file"],
        edition=anchor["edition"],
        difficulty=anchor["difficulty"],
        page_start=start,
        page_end=end,
        bank_revision=bank,
    ):
        _complete_matching_task(task)
