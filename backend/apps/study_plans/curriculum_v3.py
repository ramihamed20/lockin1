"""Resolve executable curriculum from the same published catalog as the reader."""

from collections import defaultdict
from datetime import date, timedelta
from hashlib import sha256
from typing import Any
from uuid import UUID

from django.utils import timezone

from apps.accounts.models import User
from apps.assessments.models import QuizVersion
from apps.content.added_subjects import student_subjects
from apps.content.edition_documents import edition_asset
from apps.content.editions import SUMMARY
from apps.content.models import CatalogDocument, CatalogSubject, StudyAssistanceIdea
from apps.content.planning import published_planning_sheets, sheet_matches_exam
from apps.files.services import managed_file_delivery_ready
from apps.focus.planning import checkpoint_targets
from apps.questions.models import Question, QuestionVersion, WrittenExam, WrittenExamSession
from apps.questions.written_exams import feature_enabled
from apps.review.models import ReviewItem

from .curriculum_sources_v3 import (
    available_mastery_quizzes,
    due_review_items,
    mastery_quiz_minutes,
    unattempted_written_questions,
)
from .learning_snapshot import (
    student_exam_periods,
    student_exam_schedules,
    student_exam_schedules_for_periods,
)
from .question_sampler_v3 import sample_stratified_questions
from .services import plan_today, profile_for
from .v3_models import (
    PlanTaskLink,
    SheetDifficultyProfile,
    StudentLearningProfile,
    StudyPlan,
    TaskPoolItem,
)
from .v3_services import (
    attach_reading_range_to_plan,
    enforce_active_task_pool_cap,
    upsert_pool_item,
)
from .workload_v3 import estimate_sheet_workload, reading_target, resolve_sheet_difficulty_map


def refresh_curriculum(
    user: User,
    plans: list[StudyPlan],
    *,
    config: dict[str, Any],
    learning: StudentLearningProfile | None,
) -> None:
    """Update generated links without rewriting history or clearing explicit suppressions."""
    scopes_by_plan = {plan.pk: list(plan.scopes.all()) for plan in plans}
    subject_ids = {
        scope.catalog_subject_id for scopes in scopes_by_plan.values() for scope in scopes
    }
    allowed = {
        subject.pk: subject
        for subject in student_subjects(user)
        .filter(pk__in=subject_ids)
        .select_related("source_node")
    }
    grouped = published_planning_sheets(user=user, subjects=list(allowed.values()))
    sheet_ids = list({sheet.pk for sheets in grouped.values() for sheet in sheets})
    written_exams: dict[UUID, list[WrittenExam]] = defaultdict(list)
    if sheet_ids and feature_enabled():
        completed_exams = (
            WrittenExamSession.objects.filter(
                user=user,
                status=WrittenExamSession.Status.COMPLETED,
            )
            .exclude(responses={})
            .exclude(snapshot__has_key="preview")
            .order_by()
            .values("exam_id")
        )
        for written_exam in WrittenExam.objects.filter(
            is_published=True,
            sheet_id__in=sheet_ids,
            subject_id__in=allowed,
        ).exclude(pk__in=completed_exams):
            written_exams[written_exam.subject_id].append(written_exam)
    difficulty = resolve_sheet_difficulty_map(sheet_ids)
    question_sources = set(
        Question.objects.filter(
            published_version__source_learning_object_id__in=sheet_ids,
            workflow_status=Question.WorkflowStatus.PUBLISHED,
            retired_at__isnull=True,
        )
        .order_by()
        .values_list(
            "published_version__source_learning_object_id", "published_version__source_kind"
        )
        .distinct()
    )
    question_batches = list(
        TaskPoolItem.objects.filter(
            user=user,
            canonical_key__startswith="curriculum:questions:",
            content_version__learning_object_id__in=sheet_ids,
        )
        .exclude(state=TaskPoolItem.State.ARCHIVED)
        .order_by("-created_at", "id")
    )
    pinned_ids = {qid for item in question_batches for qid in item.question_version_ids}
    published_versions = {
        str(qid): str(vid)
        for qid, vid in Question.objects.filter(
            pk__in=pinned_ids,
            workflow_status=Question.WorkflowStatus.PUBLISHED,
            retired_at__isnull=True,
        ).values_list("pk", "published_version_id")
    }
    existing_batches: dict[tuple[UUID, str], TaskPoolItem] = {}
    for item in question_batches:
        if item.content_version_id is None:
            continue
        batch_key = (item.content_version_id, item.question_source)
        if item.state in (TaskPoolItem.State.COMPLETED, TaskPoolItem.State.DISMISSED):
            existing_batches[batch_key] = item
        elif (
            set(item.question_version_ids) == set(item.question_ids)
            and item.question_version_ids
            and all(
                published_versions.get(qid) == vid for qid, vid in item.question_version_ids.items()
            )
        ):
            existing_batches.setdefault(batch_key, item)
    suppressed_batches = set(
        PlanTaskLink.objects.filter(
            plan__in=plans,
            pool_item__in=question_batches,
            suppressed_for_plan=True,
        ).values_list("plan_id", "pool_item__content_version_id", "pool_item__question_source")
    )
    documents = {
        (doc.version_id, doc.edition, doc.managed_file_id): doc
        for doc in CatalogDocument.objects.filter(
            is_active=True, version__learning_object_id__in=sheet_ids
        )
    }
    mastery_assessments: dict[UUID, list[QuizVersion]] = defaultdict(list)
    node_ids = [subject.source_node_id for subject in allowed.values() if subject.source_node_id]
    for quiz in available_mastery_quizzes(user).filter(
        published_version__academic_node_id__in=node_ids
    ):
        assessment_version = quiz.published_version
        if assessment_version is not None:
            mastery_assessments[assessment_version.academic_node_id].append(assessment_version)
    due_reviews: dict[UUID, list[ReviewItem]] = defaultdict(list)
    for review_item in due_review_items(user, through=timezone.now() + timedelta(days=7)).filter(
        subject_id__in=node_ids
    )[:80]:
        if review_item.subject_id:
            due_reviews[review_item.subject_id].append(review_item)
    companion_sources = (
        set(
            StudyAssistanceIdea.objects.filter(
                source_version__learning_object_id__in=sheet_ids,
                is_published=True,
                view="study",
            )
            .order_by()
            .values_list("source_version_id", "edition")
            .distinct()
        )
        if any(plan.include_companion for plan in plans)
        else set()
    )
    written_by_subject = {
        item.catalog_subject_id: item.question_ids
        for item in TaskPoolItem.objects.filter(
            user=user, canonical_key__startswith="curriculum:written:"
        ).exclude(state=TaskPoolItem.State.ARCHIVED)
    }
    eligible_periods = (
        {period.pk: period for period in student_exam_periods(user=user)}
        if any(
            plan.exam_period_id or plan.goal_type == StudyPlan.GoalType.CONTINUOUS for plan in plans
        )
        else {}
    )
    links_by_plan: dict[UUID, set[UUID]] = defaultdict(set)
    checkpoints: dict[tuple[UUID, str], list[dict[str, Any]]] = {}
    today = plan_today(profile_for(user))
    continuous_exam_dates: dict[UUID, date] = {}
    if any(plan.goal_type == StudyPlan.GoalType.CONTINUOUS for plan in plans):
        for schedule in student_exam_schedules_for_periods(
            user=user, periods=list(eligible_periods.values())
        ):
            if schedule.scheduled_on >= today:
                continuous_exam_dates.setdefault(schedule.subject_id, schedule.scheduled_on)

    for plan in plans:
        period = eligible_periods.get(plan.exam_period_id) if plan.exam_period_id else None
        if plan.exam_period_id and period is None:
            continue

        schedules: dict[UUID, date] = {}
        if period is not None:
            period_schedules = student_exam_schedules(user=user, period=period)
            for schedule in period_schedules:
                if schedule.scheduled_on >= today:
                    schedules.setdefault(schedule.subject_id, schedule.scheduled_on)
            for schedule in period_schedules:
                schedules.setdefault(schedule.subject_id, schedule.scheduled_on)
        elif plan.goal_type == StudyPlan.GoalType.CONTINUOUS:
            schedules = continuous_exam_dates

        excluded = {entry.sheet_id for entry in plan.exclusions.all()}
        for scope in scopes_by_plan[plan.pk]:
            subject: CatalogSubject | None = allowed.get(scope.catalog_subject_id)
            if subject is None:
                continue
            explicit = {sheet.pk for sheet in scope.sheets.all()}
            deadlines = [plan.target_date]
            if scope.subject_deadline:
                deadlines.append(scope.subject_deadline)
            if period is not None:
                if subject.pk in schedules:
                    deadlines.append(schedules[subject.pk] - timedelta(days=1))
                elif period.starts_on > today:
                    deadlines.append(period.starts_on - timedelta(days=1))
            elif subject.pk in schedules:
                deadlines.append(schedules[subject.pk] - timedelta(days=1))
            deadline = min(deadlines)
            if subject.pk not in written_by_subject:
                written_by_subject[subject.pk] = [
                    str(question_id)
                    for question_id in unattempted_written_questions(user)
                    .filter(subject=subject)
                    .values_list("id", flat=True)[:3]
                ]
            written_ids = written_by_subject[subject.pk]
            if written_ids:
                written, _, _ = upsert_pool_item(
                    user,
                    plan=plan,
                    plan_deadline=deadline,
                    canonical_key=f"curriculum:written:{subject.pk}",
                    activity=TaskPoolItem.Activity.WRITTEN,
                    title=subject.title,
                    catalog_subject=subject,
                    question_ids=written_ids,
                    question_source="written",
                    estimated_minutes=max(5, len(written_ids) * 4),
                )
                links_by_plan[plan.pk].add(written.pk)
            eligible_sheets = {
                sheet.pk
                for sheet in grouped[subject.pk]
                if sheet_matches_exam(sheet, period.kind if period else None)
                and (
                    not explicit
                    or sheet.pk in explicit
                    or (
                        scope.include_future_sheets
                        and (sheet.published_at or sheet.created_at) > plan.created_at
                    )
                )
            } - excluded
            for written_exam in written_exams[subject.pk]:
                if written_exam.sheet_id not in eligible_sheets:
                    continue
                written_task, _, _ = upsert_pool_item(
                    user,
                    plan=plan,
                    plan_deadline=deadline,
                    canonical_key=f"curriculum:written-exam:{written_exam.pk}",
                    activity=TaskPoolItem.Activity.WRITTEN,
                    title=written_exam.title,
                    catalog_subject=subject,
                    question_ids=[str(written_exam.pk)],
                    question_source="written",
                    estimated_minutes=max(5, len(written_exam.questions) * 4),
                )
                links_by_plan[plan.pk].add(written_task.pk)
            if subject.source_node_id:
                for quiz_version in mastery_assessments[subject.source_node_id]:
                    quiz_deadline = deadline
                    if quiz_version.available_until is not None:
                        # Without a time of day on the calendar, leave the closing day clear.
                        quiz_deadline = min(
                            quiz_deadline,
                            timezone.localdate(quiz_version.available_until) - timedelta(days=1),
                        )
                    exam, _, _ = upsert_pool_item(
                        user,
                        plan=plan,
                        plan_deadline=quiz_deadline,
                        canonical_key=f"curriculum:exam:{quiz_version.pk}",
                        activity=TaskPoolItem.Activity.COMPREHENSIVE_EXAM,
                        title=quiz_version.title,
                        catalog_subject=subject,
                        quiz_version=quiz_version,
                        estimated_minutes=mastery_quiz_minutes(
                            quiz_version.duration_seconds, quiz_version.question_count
                        ),
                    )
                    links_by_plan[plan.pk].add(exam.pk)
                for review_item in due_reviews[subject.source_node_id]:
                    review_task, _, _ = upsert_pool_item(
                        user,
                        plan=plan,
                        plan_deadline=deadline,
                        canonical_key=(
                            f"curriculum:review:{review_item.pk}:{review_item.next_review_at.isoformat()}"
                        ),
                        activity=TaskPoolItem.Activity.REVIEW,
                        tier=TaskPoolItem.Tier.REVIEW,
                        title=review_item.prompt_snapshot,
                        catalog_subject=subject,
                        review_item=review_item,
                        estimated_minutes=max(
                            1, round(float(config["base_minutes"]["review_item"]))
                        ),
                    )
                    links_by_plan[plan.pk].add(review_task.pk)

            for sheet in grouped.get(subject.pk, []):
                if sheet.pk in excluded or not sheet_matches_exam(
                    sheet, period.kind if period else None
                ):
                    continue
                if sheet.pk not in explicit and (
                    not scope.include_future_sheets
                    or (explicit and (sheet.published_at or sheet.created_at) <= plan.created_at)
                ):
                    continue
                target = reading_target(sheet, plan.edition)
                if target is None:
                    continue
                version = sheet.published_version
                if version is None:
                    continue
                document = documents.get((version.pk, plan.edition, target.file.pk))
                if document is None:
                    continue
                level = difficulty.get(sheet.pk, SheetDifficultyProfile.Level.MEDIUM)
                estimate = estimate_sheet_workload(
                    sheet_id=str(sheet.pk),
                    pages=target.pages,
                    difficulty_level=level,
                    u_reading=learning.u_reading if learning else 1.0,
                    config=config,
                )
                rate = max(1.0, estimate.reading_minutes / target.pages)
                chunk_pages = max(1, int(60 / rate))
                items = attach_reading_range_to_plan(
                    user,
                    plan=plan,
                    plan_deadline=deadline,
                    catalog_subject=subject,
                    sheet=sheet,
                    content_version=version,
                    source_file=target.file,
                    catalog_document=document,
                    edition=plan.edition,
                    page_start=1,
                    page_end=target.pages,
                    minutes_per_page=rate,
                    difficulty=level,
                    chunk_pages=chunk_pages,
                )
                links_by_plan[plan.pk].update(item.pk for item in items)
                if plan.include_lockin_summary:
                    lockin_target = reading_target(sheet, "lockin")
                    lockin_document = (
                        documents.get((version.pk, "lockin", lockin_target.file.pk))
                        if lockin_target
                        else None
                    )
                    summary_doc = lockin_document or document
                    summary_edition = "lockin" if lockin_document is not None else plan.edition
                    summary_asset = edition_asset(
                        version=version, edition=summary_edition, view=SUMMARY
                    )[0]
                    summary = (
                        summary_asset.managed_file
                        if summary_asset is not None
                        and managed_file_delivery_ready(summary_asset.managed_file)
                        else None
                    )
                    if summary and summary_doc:
                        optional_summary, _, _ = upsert_pool_item(
                            user,
                            plan=plan,
                            plan_deadline=deadline,
                            canonical_key=f"curriculum:lockin-summary:{version.pk}:{summary.pk}",
                            activity=TaskPoolItem.Activity.MANUAL,
                            tier=TaskPoolItem.Tier.OPTIONAL,
                            title=f"{version.title} — Lock-in Summary",
                            catalog_subject=subject,
                            sheet=sheet,
                            content_version=version,
                            source_file=summary,
                            catalog_document=summary_doc,
                            edition=summary_edition,
                            estimated_minutes=max(5, min(30, (summary.pdf_page_count or 5) * 2)),
                            is_required=False,
                        )
                        links_by_plan[plan.pk].add(optional_summary.pk)

                if plan.include_companion and (version.pk, plan.edition) in companion_sources:
                    companion, _, _ = upsert_pool_item(
                        user,
                        plan=plan,
                        plan_deadline=deadline,
                        canonical_key=(
                            f"curriculum:companion:{version.pk}:{target.file.pk}:{plan.edition}"
                        ),
                        activity=TaskPoolItem.Activity.COMPANION,
                        tier=TaskPoolItem.Tier.OPTIONAL,
                        title=version.title,
                        catalog_subject=subject,
                        sheet=sheet,
                        content_version=version,
                        source_file=target.file,
                        catalog_document=document,
                        edition=plan.edition,
                        estimated_minutes=5,
                        is_required=False,
                    )
                    links_by_plan[plan.pk].add(companion.pk)

                if sheet.active_study_page_bank_enabled:
                    lookup = (sheet.pk, plan.edition)
                    if lookup not in checkpoints:
                        checkpoints[lookup] = checkpoint_targets(
                            user=user,
                            sheet_ids=[sheet.pk],
                            edition=plan.edition,
                            difficulty="medium",
                            page_bank_only=True,
                        ).get(str(sheet.pk), [])
                    for checkpoint in checkpoints[lookup]:
                        first, last = checkpoint["start_page"], checkpoint["end_page"]
                        bank = checkpoint["bank_revision"]
                        if (
                            checkpoint.get("study_source_version") != str(version.pk)
                            or checkpoint.get("study_source_file") != str(target.file.pk)
                            or not 1 <= first <= last <= target.pages
                        ):
                            continue
                        duration = estimate_sheet_workload(
                            sheet_id=str(sheet.pk),
                            pages=0,
                            difficulty_level=level,
                            active_questions=checkpoint["question_count"],
                            u_practice=learning.u_practice if learning else 1.0,
                            config=config,
                        ).active_study_minutes
                        checkpoint_item, _, _ = upsert_pool_item(
                            user,
                            plan=plan,
                            plan_deadline=deadline,
                            canonical_key=(
                                f"curriculum:active:{version.pk}:{target.file.pk}:"
                                f"{plan.edition}:{bank}:{first}-{last}"
                            ),
                            activity=TaskPoolItem.Activity.ACTIVE_STUDY,
                            title=version.title,
                            catalog_subject=subject,
                            sheet=sheet,
                            content_version=version,
                            catalog_document=document,
                            source_file=target.file,
                            edition=plan.edition,
                            page_start=first,
                            page_end=last,
                            bank_revision=bank,
                            estimated_minutes=max(5, duration),
                        )
                        links_by_plan[plan.pk].add(checkpoint_item.pk)

                for source in (
                    QuestionVersion.SourceKind.EXAM,
                    QuestionVersion.SourceKind.AI_SHEET,
                ):
                    if (sheet.pk, source) not in question_sources:
                        continue
                    if (plan.pk, version.pk, source) in suppressed_batches:
                        continue
                    batch_key = (version.pk, source)
                    existing = existing_batches.get(batch_key)
                    is_exam = source == QuestionVersion.SourceKind.EXAM
                    if existing is None:
                        batch = sample_stratified_questions(
                            user=user,
                            sheet_id=sheet.pk,
                            batch_size=8,
                            prefer_past_years=False,
                            source_kind=source,
                            config=config,
                        )
                        question_ids = list(batch.question_ids)
                        version_ids = batch.question_version_ids
                        digest = sha256(
                            ",".join(version_ids[qid] for qid in question_ids).encode()
                        ).hexdigest()
                        key = f"curriculum:questions:{version.pk}:{source}:{digest}"
                    else:
                        question_ids = existing.question_ids
                        version_ids = existing.question_version_ids
                        key = existing.canonical_key
                    if not question_ids:
                        continue
                    practice = estimate_sheet_workload(
                        sheet_id=str(sheet.pk),
                        pages=0,
                        difficulty_level=level,
                        normal_questions=0 if is_exam else len(question_ids),
                        past_years_questions=len(question_ids) if is_exam else 0,
                        u_practice=learning.u_practice if learning else 1.0,
                        config=config,
                    )
                    batch_item, _, _ = upsert_pool_item(
                        user,
                        plan=plan,
                        plan_deadline=deadline,
                        canonical_key=key,
                        activity=TaskPoolItem.Activity.QUESTIONS,
                        title=version.title,
                        catalog_subject=subject,
                        sheet=sheet,
                        content_version=version,
                        question_ids=question_ids,
                        question_version_ids=version_ids,
                        question_source=source,
                        is_past_years=is_exam,
                        estimated_minutes=max(5, practice.total_minutes),
                        difficulty=level,
                    )
                    existing_batches[batch_key] = batch_item
                    links_by_plan[plan.pk].add(batch_item.pk)

    for plan in plans:
        PlanTaskLink.objects.filter(
            plan=plan,
            pool_item__canonical_key__startswith="curriculum:",
            suppressed_for_plan=False,
        ).exclude(pool_item_id__in=links_by_plan[plan.pk]).delete()

    enforce_active_task_pool_cap(
        user,
        max_active=int(config.get("max_active_task_pool_size", 80)),
    )
