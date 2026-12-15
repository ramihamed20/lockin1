"""Study Plan 3.0 activity capability resolver & event-driven reconciliation (SP20-SP21).

Explicitly excludes Flash Cards (removed by owner decision). Supports:
reading, active_study, questions, written, comprehensive_exam, review, optional companion.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.assessments.events import QuizAttemptSubmitted
from apps.assessments.models import Attempt, AttemptResult
from apps.content.models import CatalogSubject, LearningObject, StudyAssistanceIdea
from apps.entitlements.services import entitlement_decision
from apps.focus.events import (
    ActiveStudyCheckpointFailed,
    ActiveStudyExamPassed,
    FocusSessionCompleted,
)
from apps.focus.models import ActiveStudyAttempt, FocusSession
from apps.questions.events import QuestionAnswerRecorded, WrittenAttemptGraded, WrittenExamCompleted
from apps.questions.models import (
    Question,
    QuestionAnswer,
    QuestionRetryLog,
    WrittenAttempt,
    WrittenExamSession,
    WrittenQuestion,
)
from apps.review.events import ReviewAnswerRecorded
from apps.review.models import ReviewAnswerLog
from platform_core.events import domain_events

from .models import StudyEvidence, StudyPlanItem
from .services import plan_today, profile_for
from .v3_models import PlanTaskLink, StudentLearningProfile, TaskPoolItem
from .v3_services import (
    _ACTIVE_PLAN_STATUSES,
    is_v3_enabled_for_user,
    promote_curriculum_backlog,
    queue_progress_replan,
    upsert_pool_item,
)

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
    from apps.intelligence.backfill import build_question_retry_event_kwargs
    from apps.intelligence.events import emit_learning_event

    emit_learning_event(**build_question_retry_event_kwargs(log))
    StudentLearningProfile.objects.update_or_create(
        user=user, defaults={"last_activity_at": timezone.now()}
    )
    queue_progress_replan(user)
    return {
        "recorded": True,
        "retry_log_id": str(log.id),
        "already_answered": already_answered,
        "is_correct": is_correct,
        "xp_awarded": 0,
    }


_registered = False


def mark_affected_plans_due(
    *,
    exam_period_id: UUID | None = None,
    subject_id: UUID | None = None,
    sheet_id: UUID | None = None,
) -> int:
    """Schedule an immediate background replan for active plans affected by admin changes."""
    from .v3_models import StudyPlan

    qs = StudyPlan.objects.filter(status__in=_ACTIVE_PLAN_STATUSES)
    if exam_period_id is not None:
        qs = qs.filter(exam_period_id=exam_period_id)
    elif subject_id is not None:
        qs = qs.filter(scopes__catalog_subject_id=subject_id).distinct()
    elif sheet_id is not None:
        from apps.content.models import LearningObject

        row = (
            LearningObject.objects.filter(pk=sheet_id)
            .values_list(
                "published_version__academic_node_id",
                "published_version__academic_node__path",
            )
            .first()
        )
        if not row or row[0] is None:
            return 0
        node_id, node_path = row
        prefixes: list[str] = []
        if node_path:
            leading = "/" if node_path.startswith("/") else ""
            parts = [p for p in node_path.strip("/").split("/") if p]
            for i in range(1, len(parts) + 1):
                joined = f"{leading}{'/'.join(parts[:i])}"
                prefixes.append(joined)
                prefixes.append(f"{joined}/")
        node_q = Q(scopes__catalog_subject__source_node_id=node_id)
        if prefixes:
            node_q |= Q(scopes__catalog_subject__source_node__path__in=prefixes)
        qs = qs.filter(node_q)
    else:
        return 0
    now = timezone.now()
    return StudyPlan.objects.filter(pk__in=qs.values("pk")).update(
        next_replan_at=now, updated_at=now
    )


def _on_exam_period_changed(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    period_id = getattr(instance, "pk", None)
    if period_id is not None:
        mark_affected_plans_due(exam_period_id=period_id)


def _on_exam_child_changed(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    period_id = getattr(instance, "period_id", None) or getattr(instance, "exam_period_id", None)
    if period_id is not None:
        mark_affected_plans_due(exam_period_id=period_id)


def _on_difficulty_profile_changed(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    sheet_id = getattr(instance, "sheet_id", None) or getattr(instance, "learning_object_id", None)
    if sheet_id is not None:
        mark_affected_plans_due(sheet_id=sheet_id)


def _on_learning_object_saved(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    if getattr(instance, "workflow_status", None) == "published":
        sheet_id = getattr(instance, "pk", None)
        if sheet_id is not None:
            mark_affected_plans_due(sheet_id=sheet_id)


def _on_content_asset_saved(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    version = getattr(instance, "version", None)
    sheet_id = getattr(version, "learning_object_id", None) if version is not None else None
    if sheet_id is not None:
        mark_affected_plans_due(sheet_id=sheet_id)


def register_learning_subscribers() -> None:
    global _registered
    if _registered:
        return
    domain_events.subscribe(QuestionAnswerRecorded, _on_question_answer)
    domain_events.subscribe(QuizAttemptSubmitted, _on_mastery_exam_submitted)
    domain_events.subscribe(ReviewAnswerRecorded, _on_review_answer)
    domain_events.subscribe(WrittenAttemptGraded, _on_written_grade)
    domain_events.subscribe(WrittenExamCompleted, _on_written_exam_completed)
    domain_events.subscribe(ActiveStudyExamPassed, _on_active_study_pass)
    domain_events.subscribe(ActiveStudyCheckpointFailed, _on_active_study_failure)
    domain_events.subscribe(FocusSessionCompleted, _on_focus_session_completed)

    from django.db.models.signals import post_delete, post_save

    from apps.content.models import LearningObject, LearningObjectAsset

    from .exam_models import ExamPeriod, ExamSchedule, ExamSyllabusScope
    from .v3_models import SheetDifficultyProfile

    post_save.connect(
        _on_exam_period_changed, sender=ExamPeriod, dispatch_uid="sp3_exam_period_save"
    )
    post_save.connect(
        _on_exam_child_changed, sender=ExamSchedule, dispatch_uid="sp3_exam_schedule_save"
    )
    post_delete.connect(
        _on_exam_child_changed, sender=ExamSchedule, dispatch_uid="sp3_exam_schedule_del"
    )
    post_save.connect(
        _on_exam_child_changed, sender=ExamSyllabusScope, dispatch_uid="sp3_exam_scope_save"
    )
    post_delete.connect(
        _on_exam_child_changed, sender=ExamSyllabusScope, dispatch_uid="sp3_exam_scope_del"
    )
    post_save.connect(
        _on_difficulty_profile_changed, sender=SheetDifficultyProfile, dispatch_uid="sp3_diff_save"
    )
    post_save.connect(
        _on_learning_object_saved, sender=LearningObject, dispatch_uid="sp3_lo_publish_save"
    )
    post_save.connect(
        _on_content_asset_saved, sender=LearningObjectAsset, dispatch_uid="sp3_asset_save"
    )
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


def _open_tasks(user: User, *, activity: str | None = None) -> QuerySet[StudyPlanItem]:
    active_link = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pool_item_id"),
        plan__user=user,
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    )
    tasks = (
        StudyPlanItem.objects.filter(
            user=user,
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
    return tasks.filter(activity=activity) if activity is not None else tasks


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
    StudentLearningProfile.objects.update_or_create(
        user=item.user, defaults={"last_activity_at": now}
    )
    from apps.intelligence.events import emit_learning_event
    from apps.intelligence.models import LearningEvent

    emit_learning_event(
        user=item.user,
        event_type=LearningEvent.EventType.PLAN_TASK_COMPLETED,
        source_system="study_plans",
        source_record_id=str(item.pk),
        idempotency_key=f"study_plans:task_complete:{item.pk}",
        content_version_id=item.content_version_id,
        occurred_at=now,
        payload={
            "target_type": "study_plan_item",
            "target_id": str(item.pk),
            "evidence_source": "objective",
        },
    )
    queue_progress_replan(item.user)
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
    pool.consecutive_failures = 0
    pool.revision += 1
    pool.save(
        update_fields=[
            "state",
            "evidence_source",
            "remaining_minutes",
            "completed_minutes",
            "consecutive_failures",
            "revision",
            "updated_at",
        ]
    )
    promote_curriculum_backlog(pool.user)


@transaction.atomic
def reconcile_question_answer(*, user_id: UUID, answer_id: UUID) -> None:
    """Reconcile question answers: update page evidence, partial batch progress, and completions."""
    user = _eligible_student(user_id)
    if user is None:
        return
    answer = (
        QuestionAnswer.objects.filter(
            pk=answer_id,
            user=user,
            version_id=F("question__published_version_id"),
        )
        .select_related("version__source_learning_object__published_version")
        .first()
    )
    sheet = answer.version.source_learning_object if answer else None
    if answer is None or sheet is None or sheet.published_version_id is None:
        return
    from .tracking_v3 import (
        record_activity_slice_from_domain_event,
        record_question_page_evidence,
    )
    from .v3_models import StudyActivitySlice

    if sheet.published_version is not None:
        record_question_page_evidence(
            user=user,
            content_version=sheet.published_version,
            source_page=answer.version.source_page,
            is_correct=answer.is_correct,
            difficulty=str(answer.version.difficulty or ""),
        )
    queue_progress_replan(user)
    tasks = list(
        _open_tasks(user, activity=StudyPlanItem.Activity.QUESTIONS)
        .filter(content_version_id=sheet.published_version_id)
        .select_related("content_version__learning_object")
    )
    matching = [task for task in tasks if str(answer.question_id) in task.question_ids]
    completed_ids = _complete_question_batches(user, matching)
    classification = (
        StudyActivitySlice.Classification.SCHEDULED
        if matching
        else StudyActivitySlice.Classification.ADDITIONAL
    )
    record_activity_slice_from_domain_event(
        user=user,
        event_seed=f"question_answer:{answer.pk}",
        activity=StudyActivitySlice.Activity.QUESTIONS,
        classification=classification,
        started_at=answer.answered_at,
        ended_at=answer.answered_at,
        reported_active_seconds=0,
        sheet=sheet,
        content_version=sheet.published_version,
        completed_task_ids=completed_ids,
    )


def _complete_question_batches(user: User, tasks: list[StudyPlanItem]) -> list[str]:
    completed_ids: list[str] = []
    if not tasks:
        return completed_ids
    graded_questions = {
        str(question_id): (str(version_id), sheet_id)
        for question_id, version_id, sheet_id in QuestionAnswer.objects.filter(
            user=user,
            question_id__in={qid for task in tasks for qid in task.question_ids},
            question__retired_at__isnull=True,
            question__workflow_status=Question.WorkflowStatus.PUBLISHED,
            version_id=F("question__published_version_id"),
        ).values_list("question_id", "version_id", "version__source_learning_object_id")
    }
    now = timezone.now()
    for task in tasks:
        version = task.content_version
        if (
            not task.question_ids
            or version is None
            or version.learning_object.published_version_id != version.pk
        ):
            continue
        graded = {
            qid: result[0]
            for qid in task.question_ids
            if (result := graded_questions.get(qid)) and result[1] == version.learning_object_id
        }
        pinned = task.pool_item.question_version_ids if task.pool_item else {}
        if graded.keys() == set(task.question_ids) and (not pinned or graded == pinned):
            _complete_matching_task(task)
            completed_ids.append(str(task.pk))
        elif graded:
            # Record partial batch progress without completing the task prematurely.
            if task.status == StudyPlanItem.Status.PLANNED:
                task.status = StudyPlanItem.Status.IN_PROGRESS
                task.status_changed_at = now
                task.evidence_source = "objective"
                task.revision += 1
                task.save(
                    update_fields=[
                        "status",
                        "status_changed_at",
                        "evidence_source",
                        "revision",
                        "updated_at",
                    ]
                )
            pool = task.pool_item
            if (
                pool is not None
                and pool.question_ids
                and pool.state != TaskPoolItem.State.COMPLETED
            ):
                total_q = len(pool.question_ids)
                remaining_q = max(0, total_q - len(graded))
                pool.remaining_minutes = max(
                    1, round(pool.estimated_minutes * remaining_q / max(1, total_q))
                )
                pool.completed_minutes = max(0, pool.estimated_minutes - pool.remaining_minutes)
                pool.state = TaskPoolItem.State.IN_PROGRESS
                pool.evidence_source = TaskPoolItem.EvidenceSource.OBJECTIVE
                pool.revision += 1
                pool.save(
                    update_fields=[
                        "remaining_minutes",
                        "completed_minutes",
                        "state",
                        "evidence_source",
                        "revision",
                        "updated_at",
                    ]
                )
    return completed_ids


def _on_question_answer(event: QuestionAnswerRecorded) -> None:
    reconcile_question_answer(user_id=event.user_id, answer_id=event.answer_id)


@transaction.atomic
def _on_mastery_exam_submitted(event: QuizAttemptSubmitted) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    result = (
        AttemptResult.objects.filter(
            pk=event.result_id,
            attempt_id=event.attempt_id,
            attempt__user=user,
            attempt__quiz_version_id=event.quiz_version_id,
            attempt__status=Attempt.Status.SUBMITTED,
            answered_count__gt=0,
        )
        .select_related("attempt")
        .first()
    )
    if result is None:
        return
    completed_ids: list[str] = []
    for task in _open_tasks(user, activity=StudyPlanItem.Activity.COMPREHENSIVE_EXAM).filter(
        pool_item__quiz_version_id=event.quiz_version_id, created_at__lte=result.submitted_at
    ):
        _complete_matching_task(task)
        completed_ids.append(str(task.pk))
    from .tracking_v3 import record_activity_slice_from_domain_event
    from .v3_models import StudyActivitySlice

    started = result.attempt.started_at or result.submitted_at
    duration_secs = max(0, int((result.submitted_at - started).total_seconds()))
    record_activity_slice_from_domain_event(
        user=user,
        event_seed=f"quiz_attempt:{result.attempt_id}",
        activity=StudyActivitySlice.Activity.COMPREHENSIVE_EXAM,
        classification=(
            StudyActivitySlice.Classification.SCHEDULED
            if completed_ids
            else StudyActivitySlice.Classification.ADDITIONAL
        ),
        started_at=started,
        ended_at=result.submitted_at,
        reported_active_seconds=duration_secs,
        completed_task_ids=completed_ids,
    )


@transaction.atomic
def _on_review_answer(event: ReviewAnswerRecorded) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    answer = ReviewAnswerLog.objects.filter(pk=event.answer_id, user=user).first()
    if answer is None:
        return
    queue_progress_replan(user)
    completed_ids: list[str] = []
    for task in _open_tasks(user, activity=StudyPlanItem.Activity.REVIEW).filter(
        review_item_id=answer.review_item_id,
        created_at__lte=answer.answered_at,
    ):
        _complete_matching_task(task)
        completed_ids.append(str(task.pk))
    from datetime import timedelta

    from .tracking_v3 import (
        record_activity_slice_from_domain_event,
        update_practice_speed_profile,
    )
    from .v3_models import StudyActivitySlice

    active_secs = max(0, int(answer.active_seconds or 0))
    if active_secs > 0:
        update_practice_speed_profile(
            user=user, active_seconds=active_secs, question_count=1, now=answer.answered_at
        )
    is_weekly = str(answer.context or "").lower().startswith("weekly")
    record_activity_slice_from_domain_event(
        user=user,
        event_seed=f"review_answer:{answer.pk}",
        activity=(
            StudyActivitySlice.Activity.WEEKLY_RECALL
            if is_weekly
            else StudyActivitySlice.Activity.REVIEW
        ),
        classification=(
            StudyActivitySlice.Classification.SCHEDULED
            if completed_ids
            else StudyActivitySlice.Classification.ADDITIONAL
        ),
        started_at=answer.answered_at - timedelta(seconds=active_secs),
        ended_at=answer.answered_at,
        reported_active_seconds=active_secs,
        completed_task_ids=completed_ids,
    )


@transaction.atomic
def _on_written_grade(event: WrittenAttemptGraded) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    attempt = (
        WrittenAttempt.objects.filter(
            pk=event.attempt_id,
            user=user,
            status="final",
            question__is_published=True,
        )
        .select_related("question")
        .first()
    )
    if attempt is None:
        return
    tasks = _open_tasks(user, activity=StudyPlanItem.Activity.WRITTEN).filter(
        catalog_subject_id=attempt.question.subject_id
    )
    _complete_written_batches(
        user, [task for task in tasks if str(attempt.question_id) in task.question_ids]
    )


@transaction.atomic
def _on_written_exam_completed(event: WrittenExamCompleted) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    session = (
        WrittenExamSession.objects.filter(
            pk=event.session_id,
            user=user,
            status=WrittenExamSession.Status.COMPLETED,
        )
        .select_related("exam")
        .first()
    )
    if session is None:
        return
    tasks = _open_tasks(user, activity=StudyPlanItem.Activity.WRITTEN).filter(
        pool_item__canonical_key=f"curriculum:written-exam:{session.exam_id}",
        catalog_subject_id=session.exam.subject_id,
    )
    _complete_written_exams(user, list(tasks))


def _complete_written_exams(user: User, tasks: list[StudyPlanItem]) -> None:
    exam_ids = {task.question_ids[0] for task in tasks if len(task.question_ids) == 1}
    completed = {
        (str(exam_id), subject_id)
        for exam_id, subject_id in WrittenExamSession.objects.filter(
            user=user,
            exam_id__in=exam_ids,
            status=WrittenExamSession.Status.COMPLETED,
        )
        .exclude(responses={})
        .exclude(snapshot__has_key="preview")
        .values_list("exam_id", "exam__subject_id")
        .distinct()
    }
    for task in tasks:
        if (
            len(task.question_ids) == 1
            and (task.question_ids[0], task.catalog_subject_id) in completed
        ):
            _complete_matching_task(task)


def _complete_written_batches(user: User, tasks: list[StudyPlanItem]) -> None:
    graded = {
        str(qid): subject_id
        for qid, subject_id, revision, snapshot in WrittenAttempt.objects.filter(
            user=user,
            question_id__in={qid for task in tasks for qid in task.question_ids},
            question__is_published=True,
            status="final",
        ).values_list(
            "question_id", "question__subject_id", "question__revision", "snapshot__revision"
        )
        if snapshot == revision
    }
    for task in tasks:
        if task.question_ids and all(
            graded.get(qid) == task.catalog_subject_id and qid in graded
            for qid in task.question_ids
        ):
            _complete_matching_task(task)


def reconcile_open_plan_evidence(user: User) -> None:
    """Recover persisted grades and objective reading evidence before replacing projections."""
    from .tracking_v3 import reconcile_open_reading_evidence

    reconcile_open_reading_evidence(user)
    activity = StudyPlanItem.Activity
    review_answer = ReviewAnswerLog.objects.filter(
        user=user,
        review_item_id=OuterRef("review_item_id"),
        answered_at__gte=OuterRef("pool_item__created_at"),
    )
    mastery_result = AttemptResult.objects.filter(
        attempt__user=user,
        attempt__quiz_version_id=OuterRef("pool_item__quiz_version_id"),
        attempt__status=Attempt.Status.SUBMITTED,
        answered_count__gt=0,
        submitted_at__gte=OuterRef("pool_item__created_at"),
    )
    tasks: dict[str, list[StudyPlanItem]] = defaultdict(list)
    for task in (
        _open_tasks(user)
        .filter(
            Q(activity__in=(activity.QUESTIONS, activity.WRITTEN, activity.ACTIVE_STUDY))
            | Q(activity=activity.REVIEW) & Exists(review_answer)
            | Q(activity=activity.COMPREHENSIVE_EXAM) & Exists(mastery_result)
        )
        .select_related("content_version__learning_object", "pool_item")
    ):
        tasks[task.activity].append(task)

    _complete_question_batches(user, tasks[activity.QUESTIONS])
    written_exams, written_bank = [], []
    for task in tasks[activity.WRITTEN]:
        if task.pool_item and task.pool_item.canonical_key.startswith("curriculum:written-exam:"):
            written_exams.append(task)
        else:
            written_bank.append(task)
    _complete_written_batches(user, written_bank)
    _complete_written_exams(user, written_exams)
    for task in tasks[activity.REVIEW] + tasks[activity.COMPREHENSIVE_EXAM]:
        _complete_matching_task(task)

    checkpoints = tasks[activity.ACTIVE_STUDY]
    if not checkpoints:
        return
    anchors = (
        "study_source_version",
        "study_source_file",
        "edition",
        "difficulty",
        "page_start",
        "page_end",
        "bank_revision",
    )
    passed = {
        tuple(anchor.get(key) for key in anchors)
        for anchor in ActiveStudyAttempt.objects.filter(
            run__user=user,
            kind=ActiveStudyAttempt.Kind.CHECKPOINT,
            passed=True,
            submitted_at__isnull=False,
            source_evidence__study_source_version__in={
                str(task.content_version_id) for task in checkpoints
            },
        )
        .values_list("source_evidence", flat=True)
        .iterator(chunk_size=500)
    }
    for task in checkpoints:
        if (
            str(task.content_version_id),
            str(task.source_file_id),
            task.edition,
            task.difficulty,
            task.page_start,
            task.page_end,
            task.bank_revision,
        ) in passed:
            _complete_checkpoint(task)


def _matching_checkpoint_tasks(
    user: User, *, attempt_id: UUID, run_id: UUID, sheet_id: UUID, passed: bool
) -> QuerySet[StudyPlanItem]:
    attempt = ActiveStudyAttempt.objects.filter(
        pk=attempt_id,
        run_id=run_id,
        run__user=user,
        run__sheet_id=sheet_id,
        passed=passed,
        submitted_at__isnull=False,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
    ).first()
    if attempt is None:
        return StudyPlanItem.objects.none()
    anchor = attempt.source_evidence
    start, end, bank = (anchor.get(key) for key in ("page_start", "page_end", "bank_revision"))
    if (
        not all(type(value) is int and value > 0 for value in (start, end, bank))
        or not anchor.get("study_source_version")
        or not anchor.get("study_source_file")
    ):
        return StudyPlanItem.objects.none()
    return _open_tasks(user, activity=StudyPlanItem.Activity.ACTIVE_STUDY).filter(
        content_version_id=anchor["study_source_version"],
        source_file_id=anchor["study_source_file"],
        edition=anchor["edition"],
        difficulty=anchor["difficulty"],
        page_start=start,
        page_end=end,
        bank_revision=bank,
    )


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
    ).first()
    completed_ids: list[str] = []
    for task in _matching_checkpoint_tasks(
        user, attempt_id=event.attempt_id, run_id=event.run_id, sheet_id=event.sheet_id, passed=True
    ):
        _complete_checkpoint(task)
        completed_ids.append(str(task.pk))
    if attempt is not None:
        from .tracking_v3 import (
            record_active_study_page_evidence,
            record_activity_slice_from_domain_event,
        )
        from .v3_models import StudyActivitySlice

        page_res = record_active_study_page_evidence(
            user=user,
            attempt=attempt,
            passed=True,
        )
        completed_ids.extend(page_res.get("completed_reading_tasks", []))
        started = attempt.created_at
        ended = attempt.submitted_at or timezone.now()
        duration_secs = max(0, int((ended - started).total_seconds()))
        record_activity_slice_from_domain_event(
            user=user,
            event_seed=f"active_study_pass:{attempt.pk}",
            activity=StudyActivitySlice.Activity.ACTIVE_STUDY,
            classification=(
                StudyActivitySlice.Classification.SCHEDULED
                if completed_ids
                else StudyActivitySlice.Classification.ADDITIONAL
            ),
            started_at=started,
            ended_at=ended,
            reported_active_seconds=duration_secs,
            completed_task_ids=completed_ids,
        )


def _complete_checkpoint(task: StudyPlanItem) -> None:
    _complete_matching_task(task)
    if task.pool_item_id:
        repairs = TaskPoolItem.objects.filter(
            user_id=task.user_id,
            canonical_key__startswith=f"remedial:checkpoint:{task.pool_item_id}:",
            state__in=(TaskPoolItem.State.POOL_READY, TaskPoolItem.State.SCHEDULED),
        )
        now = timezone.now()
        StudyPlanItem.objects.filter(
            user_id=task.user_id,
            pool_item__in=repairs,
            status=StudyPlanItem.Status.PLANNED,
        ).update(
            status=StudyPlanItem.Status.SUPERSEDED,
            status_changed_at=now,
            revision=F("revision") + 1,
            updated_at=now,
        )
        repairs.update(state=TaskPoolItem.State.ARCHIVED, updated_at=now)


@transaction.atomic
def _on_active_study_failure(event: ActiveStudyCheckpointFailed) -> None:
    user = _eligible_student(event.user_id)
    if user is None:
        return
    attempt = ActiveStudyAttempt.objects.filter(
        pk=event.attempt_id,
        run_id=event.run_id,
        run__user=user,
        run__sheet_id=event.sheet_id,
        passed=False,
        submitted_at__isnull=False,
    ).first()
    if attempt is not None:
        from .tracking_v3 import record_active_study_page_evidence

        record_active_study_page_evidence(
            user=user,
            attempt=attempt,
            passed=False,
            weak_pages=list(event.weak_pages),
        )
    if StudyEvidence.objects.filter(user=user, client_request_id=event.attempt_id).exists():
        return
    match = _matching_checkpoint_tasks(
        user,
        attempt_id=event.attempt_id,
        run_id=event.run_id,
        sheet_id=event.sheet_id,
        passed=False,
    ).first()
    if match is None or match.pool_item is None or not (match.page_start and match.page_end):
        return
    pool = match.pool_item
    if pool.consecutive_failures >= 3:
        return
    pages = sorted(
        {page for page in event.weak_pages if match.page_start <= page <= match.page_end}
    )
    if not pages:
        return
    pool.consecutive_failures += 1
    pool.weak_pages = sorted(set(pool.weak_pages) | set(pages))
    pool.revision += 1
    pool.save(update_fields=["consecutive_failures", "weak_pages", "revision", "updated_at"])
    StudyEvidence.objects.create(
        user=user,
        task=match,
        client_request_id=event.attempt_id,
        request_digest=event.attempt_id.hex,
        activity=TaskPoolItem.Activity.ACTIVE_STUDY,
        occurred_on=plan_today(profile_for(user)),
        result={"failed_checkpoint": str(event.attempt_id)},
    )
    if pool.consecutive_failures >= 3:
        return
    links = pool.plan_links.filter(
        plan__status__in=_ACTIVE_PLAN_STATUSES, suppressed_for_plan=False
    ).select_related("plan")
    created_remedial = False
    for link in links:
        for page in pages:
            upsert_pool_item(
                user,
                plan=link.plan,
                plan_deadline=link.plan_deadline,
                canonical_key=f"remedial:checkpoint:{pool.pk}:{page}",
                activity=TaskPoolItem.Activity.READING,
                title=f"{pool.title} (p. {page})",
                tier=TaskPoolItem.Tier.REMEDIAL,
                sheet=pool.sheet,
                catalog_subject=pool.catalog_subject,
                content_version=pool.content_version,
                source_file=pool.source_file,
                catalog_document=pool.catalog_document,
                edition=pool.edition,
                page_start=page,
                page_end=page,
                estimated_minutes=5,
                priority_reasons=["active_study_below_80"],
            )
            created_remedial = True
    if created_remedial:
        queue_progress_replan(user)


@transaction.atomic
def _on_focus_session_completed(event: FocusSessionCompleted) -> None:
    """Record Focus/Pomodoro session time without completing reading or assessment tasks."""
    user = _eligible_student(event.user_id)
    if user is None or event.active_duration_seconds <= 0:
        return
    session = FocusSession.objects.filter(pk=event.session_id, user=user).first()
    if session is None:
        return
    from .tracking_v3 import record_activity_slice_from_domain_event
    from .v3_models import StudyActivitySlice

    started = session.started_at
    ended = session.ended_at or timezone.now()
    record_activity_slice_from_domain_event(
        user=user,
        event_seed=f"focus_session:{session.pk}",
        activity=StudyActivitySlice.Activity.FOCUS,
        classification=StudyActivitySlice.Classification.ADDITIONAL,
        started_at=started,
        ended_at=ended,
        reported_active_seconds=int(event.active_duration_seconds),
        completed_task_ids=[],
    )
