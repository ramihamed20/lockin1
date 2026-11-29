"""Resolve executable curriculum from the same published catalog as the reader."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.content.editions import UNIVERSITY, primary_role
from apps.content.models import CatalogDocument, CatalogSubject, LearningObject
from apps.content.planning import published_planning_sheets
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready

from .learning_snapshot import student_exam_periods, student_exam_schedules
from .v3_models import PlanTaskLink, SheetDifficultyProfile, StudentLearningProfile, StudyPlan
from .v3_services import attach_reading_range_to_plan
from .workload_v3 import estimate_sheet_workload, resolve_sheet_difficulty_map


@dataclass(frozen=True)
class ReadingTarget:
    sheet: LearningObject
    file: ManagedFile
    pages: int


def reading_target(sheet: LearningObject, edition: str) -> ReadingTarget | None:
    version = sheet.published_version
    if version is None:
        return None
    asset = next(
        (asset for asset in version.assets.all() if asset.role == primary_role(edition)), None
    )
    if asset is None or not managed_file_delivery_ready(asset.managed_file):
        return None
    pages = asset.managed_file.pdf_page_count
    if pages is None and edition == UNIVERSITY:
        pages = version.page_count
    if not pages:
        return None
    return ReadingTarget(sheet, asset.managed_file, pages)


def refresh_curriculum(
    user: User,
    plans: list[StudyPlan],
    *,
    config: dict[str, Any],
    learning: StudentLearningProfile | None,
) -> None:
    """Update generated links without rewriting history or clearing explicit suppressions."""
    allowed = {
        subject.pk: subject for subject in student_subjects(user).select_related("source_node")
    }
    grouped = published_planning_sheets(user=user, subjects=list(allowed.values()))
    sheet_ids = list({sheet.pk for sheets in grouped.values() for sheet in sheets})
    difficulty = resolve_sheet_difficulty_map(sheet_ids)
    documents = {
        (doc.version_id, doc.edition, doc.managed_file_id): doc
        for doc in CatalogDocument.objects.filter(
            is_active=True, version__learning_object_id__in=sheet_ids
        )
    }
    eligible_periods = (
        {period.pk: period for period in student_exam_periods(user=user)}
        if any(plan.exam_period_id for plan in plans)
        else {}
    )
    links_by_plan: dict[UUID, set[UUID]] = defaultdict(set)

    for plan in plans:
        period = eligible_periods.get(plan.exam_period_id) if plan.exam_period_id else None
        if plan.exam_period_id and period is None:
            continue

        schedules: dict[UUID, date] = {}
        if period is not None:
            for schedule in student_exam_schedules(user=user, period=period):
                schedules.setdefault(schedule.subject_id, schedule.scheduled_on)

        excluded = {entry.sheet_id for entry in plan.exclusions.all()}
        for scope in plan.scopes.all():
            subject: CatalogSubject | None = allowed.get(scope.catalog_subject_id)
            if subject is None:
                continue
            explicit = {sheet.pk for sheet in scope.sheets.all()}
            deadlines = [plan.target_date]
            if scope.subject_deadline:
                deadlines.append(scope.subject_deadline)
            if period is not None:
                deadlines.append(schedules.get(subject.pk, period.starts_on) - timedelta(days=1))
            deadline = min(deadlines)
            for sheet in grouped.get(subject.pk, []):
                if sheet.pk in excluded:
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
                chunk_pages = max(
                    1, int((10 if plan.mode == StudyPlan.Mode.BEGINNING else 25) / rate)
                )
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

    for plan in plans:
        PlanTaskLink.objects.filter(
            plan=plan,
            pool_item__canonical_key__startswith="curriculum:",
            suppressed_for_plan=False,
        ).exclude(pool_item_id__in=links_by_plan[plan.pk]).delete()
