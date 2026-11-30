"""Idempotent, batched backfill from Study Plan v1/v2 records into Study Plan 3.0 tables.

Supports `--dry-run` and `--batch-size N` (default 200). Never deletes or mutates legacy
`StudySheetDifficulty`, `StudyPlanProfile`, `PlannerRun`, `StudyPlanItem`, or `StudyEvidence` rows.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

from apps.study_plans.models import StudyPlanItem, StudyPlanProfile, StudySheetDifficulty
from apps.study_plans.services import plan_today
from apps.study_plans.v3_models import (
    PlanTaskLink,
    SheetDifficultyProfile,
    StudentLearningProfile,
    StudyPlan,
    TaskPoolItem,
    map_legacy_difficulty,
)


class Command(BaseCommand):
    help = "Idempotently backfill Study Plan v1/v2 data into Study Plan 3.0 domain models."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--batch-size",
            type=int,
            default=200,
            help="Number of records per batch transaction (default: 200).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Compute exact backfill counts without committing any database writes.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        batch_size = max(1, int(options["batch_size"]))
        dry_run = bool(options["dry_run"])

        diff_created = 0
        diff_existing = 0
        plans_created = 0
        profiles_created = 0
        pool_created = 0
        items_linked = 0

        # 1. SheetDifficultyProfile backfill from StudySheetDifficulty (1..5 -> 4 levels).
        legacy_diffs = list(
            StudySheetDifficulty.objects.select_related("sheet").order_by("sheet_id")
        )
        for offset in range(0, len(legacy_diffs), batch_size):
            chunk = legacy_diffs[offset : offset + batch_size]
            with transaction.atomic():
                for row in chunk:
                    exists = SheetDifficultyProfile.objects.filter(
                        sheet_id=row.sheet_id, content_version__isnull=True
                    ).exists()
                    if exists:
                        diff_existing += 1
                        continue
                    diff_created += 1
                    if not dry_run:
                        SheetDifficultyProfile.objects.create(
                            sheet_id=row.sheet_id,
                            content_version=None,
                            level=map_legacy_difficulty(row.level),
                            source=SheetDifficultyProfile.Source.MIGRATED_LEGACY,
                            confidence=0.7,
                            legacy_level_1_to_5=row.level,
                        )

        # 2. StudyPlanProfile -> StudyPlan + StudentLearningProfile + TaskPoolItem linkage.
        profiles = list(StudyPlanProfile.objects.select_related("user").order_by("user_id"))
        for offset in range(0, len(profiles), batch_size):
            profile_chunk = profiles[offset : offset + batch_size]
            with transaction.atomic():
                for prof in profile_chunk:
                    user = prof.user
                    if not StudentLearningProfile.objects.filter(user=user).exists():
                        profiles_created += 1
                        if not dry_run:
                            StudentLearningProfile.objects.create(user=user)

                    legacy_plan = StudyPlan.objects.filter(
                        user=user, title="Migrated Study Plan"
                    ).first()
                    if legacy_plan is None:
                        plans_created += 1
                        if not dry_run:
                            today = plan_today(prof)
                            latest_item = (
                                StudyPlanItem.objects.filter(user=user)
                                .order_by("-scheduled_date")
                                .first()
                            )
                            target_date = (
                                max(today, latest_item.scheduled_date)
                                if latest_item is not None
                                else today + timedelta(days=30)
                            )
                            legacy_plan = StudyPlan.objects.create(
                                user=user,
                                title="Migrated Study Plan",
                                mode=prof.mode,
                                goal_type=StudyPlan.GoalType.CUSTOM_DATE,
                                target_date=target_date,
                                status=StudyPlan.Status.ACTIVE,
                            )

                    open_items = list(
                        StudyPlanItem.objects.filter(user=user, pool_item__isnull=True)
                        .exclude(status=StudyPlanItem.Status.SUPERSEDED)
                        .select_related("content_version")
                        .order_by("scheduled_date", "id")
                    )
                    for item in open_items:
                        canonical_key = item.planning_key or f"legacy-item:{item.pk}"
                        pool_item = (
                            TaskPoolItem.objects.filter(user=user, canonical_key=canonical_key)
                            .exclude(state=TaskPoolItem.State.ARCHIVED)
                            .first()
                        )
                        if pool_item is None:
                            pool_created += 1
                            if not dry_run:
                                status_map: dict[str, str] = {
                                    str(StudyPlanItem.Status.COMPLETED): str(
                                        TaskPoolItem.State.COMPLETED
                                    ),
                                    str(StudyPlanItem.Status.DISMISSED): str(
                                        TaskPoolItem.State.DISMISSED
                                    ),
                                    str(StudyPlanItem.Status.DEFERRED): str(
                                        TaskPoolItem.State.DEFERRED
                                    ),
                                    str(StudyPlanItem.Status.IN_PROGRESS): str(
                                        TaskPoolItem.State.IN_PROGRESS
                                    ),
                                }
                                mapped_state = status_map.get(
                                    str(item.status), str(TaskPoolItem.State.SCHEDULED)
                                )
                                pool_item = TaskPoolItem.objects.create(
                                    user=user,
                                    canonical_key=canonical_key,
                                    tier=TaskPoolItem.Tier.CORE,
                                    activity=item.activity,
                                    title=item.title,
                                    catalog_subject_id=item.catalog_subject_id,
                                    sheet_id=(
                                        item.content_version.learning_object_id
                                        if item.content_version is not None
                                        else None
                                    ),
                                    content_version_id=item.content_version_id,
                                    source_file_id=item.source_file_id,
                                    catalog_document_id=item.catalog_document_id,
                                    review_item_id=item.review_item_id,
                                    edition=item.edition,
                                    page_start=item.page_start,
                                    page_end=item.page_end,
                                    completed_page_end=item.completed_page_end,
                                    question_ids=item.question_ids,
                                    question_source=item.question_source,
                                    difficulty=item.difficulty,
                                    estimated_minutes=max(1, min(480, item.duration_minutes)),
                                    remaining_minutes=(
                                        0
                                        if mapped_state == TaskPoolItem.State.COMPLETED
                                        else max(1, min(480, item.duration_minutes))
                                    ),
                                    state=mapped_state,
                                    evidence_source=TaskPoolItem.EvidenceSource.LEGACY,
                                )
                        items_linked += 1
                        if not dry_run and pool_item is not None:
                            item.pool_item = pool_item
                            item.save(update_fields=["pool_item"])
                            if legacy_plan is not None:
                                PlanTaskLink.objects.get_or_create(
                                    plan=legacy_plan,
                                    pool_item=pool_item,
                                    defaults={"plan_deadline": legacy_plan.target_date},
                                )

        mode_label = "DRY-RUN" if dry_run else "APPLIED"
        self.stdout.write(
            self.style.SUCCESS(
                f"[{mode_label}] difficulties_created={diff_created} "
                f"difficulties_existing={diff_existing} "
                f"learning_profiles_created={profiles_created} "
                f"plans_created={plans_created} "
                f"pool_items_created={pool_created} "
                f"items_linked={items_linked}"
            )
        )
