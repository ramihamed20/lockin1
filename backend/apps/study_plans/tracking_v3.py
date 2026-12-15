"""Lock-in Intelligence — Automatic Study Tracking 1.0 reconciliation engine.

Server-authoritative, deterministic, idempotent, zero-XP reconciliation of:
- Passive PDF reading (Focus Workspace, Materials, Active Reading, split-screen, offline).
- Active Study page-level assessment & reading dimensions.
- Questions, Written Questions, Final Exams, Daily Review, Weekly Recall, and Focus sessions.
- Additional Study Activity beyond today's scheduled plan.
- Conservative Bayesian adaptive learning profile calibration (`u_reading`, `u_practice`).
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.accounts.models import User
from apps.content.active_study_readiness import edition_file_id, edition_version_page_count
from apps.content.editions import UnknownEditionError, normalize_edition
from apps.content.models import (
    CatalogDocument,
    CatalogSubject,
    LearningObject,
    LearningObjectVersion,
)
from apps.entitlements.services import entitlement_decision
from apps.files.models import ManagedFile
from apps.focus.models import ActiveStudyAnswer, ActiveStudyAttempt

from .models import StudyPlanItem
from .services import plan_today, profile_for
from .v3_models import (
    PageLearningEvidence,
    PlanScope,
    PlanTaskLink,
    SheetDifficultyProfile,
    StudentLearningProfile,
    StudyActivitySlice,
    TaskPoolItem,
    VersionPageMap,
)
from .v3_services import (
    _ACTIVE_PLAN_STATUSES,
    active_planner_config,
    declared_reading_ranges,
    is_v3_enabled_for_user,
    merge_page_intervals,
    promote_curriculum_backlog,
    queue_progress_replan,
    uncovered_page_intervals,
)
from .workload_v3 import bayesian_speed_multiplier

# Evidence qualification thresholds (deterministic, conservative).
MIN_PAGE_DWELL_SECONDS = 20
MIN_PASSIVE_DWELL_SECONDS = 30
MAX_BATCH_WINDOW_SECONDS = 1800
MAX_PAGE_BATCH_SECONDS = 300
MAX_PAGES_PER_BATCH = 50
MAX_CLOCK_SKEW_SECONDS = 300
MAX_OFFLINE_AGE_DAYS = 14
MIN_ADAPTIVE_SAMPLES = 3
MAX_RATIO_HISTORY = 30
ACTIVE_STUDY_MASTERY_MIN_QUESTIONS = 2


@dataclass(frozen=True)
class AuthorizedReadingTarget:
    sheet: LearningObject
    catalog_subject: CatalogSubject | None
    content_version: LearningObjectVersion
    source_file: ManagedFile
    catalog_document: CatalogDocument | None
    edition: str
    page_count: int | None


def _pages_to_intervals(pages: set[int]) -> list[tuple[int, int]]:
    """Convert a set of physical page numbers into contiguous `(start, end)` intervals."""
    if not pages:
        return []
    ordered = sorted(p for p in pages if p >= 1)
    if not ordered:
        return []
    intervals: list[tuple[int, int]] = []
    start = end = ordered[0]
    for page in ordered[1:]:
        if page == end + 1:
            end = page
        else:
            intervals.append((start, end))
            start = end = page
    intervals.append((start, end))
    return intervals


def _expand_intervals(intervals: list[tuple[int, int]]) -> set[int]:
    pages: set[int] = set()
    for start, end in intervals:
        if start >= 1 and end >= start:
            pages.update(range(start, end + 1))
    return pages


def _contiguous_prefix_end(page_start: int, page_end: int, covered_pages: set[int]) -> int | None:
    """Return the highest contiguous page starting from `page_start` without skipping gaps."""
    cursor = page_start
    while cursor <= page_end and cursor in covered_pages:
        cursor += 1
    return cursor - 1 if cursor > page_start else None


def deduplicate_interval_seconds(
    *,
    user: User,
    started_at: datetime,
    ended_at: datetime,
    reported_seconds: int,
) -> int:
    """Subtract overlapping intervals already credited to `user` across devices/tabs/panes."""
    if reported_seconds <= 0 or ended_at <= started_at:
        return 0
    wall_seconds = int((ended_at - started_at).total_seconds())
    bounded_reported = min(reported_seconds, wall_seconds, MAX_BATCH_WINDOW_SECONDS)
    if bounded_reported <= 0:
        return 0

    existing = list(
        StudyActivitySlice.objects.filter(
            user=user,
            credited_active_seconds__gt=0,
            started_at__lt=ended_at,
            ended_at__gt=started_at,
        )
        .values_list("started_at", "ended_at")
        .order_by("started_at")
    )
    if not existing:
        return bounded_reported

    # Merge overlapping intervals clipped to [started_at, ended_at].
    merged: list[tuple[datetime, datetime]] = []
    for s_at, e_at in existing:
        clipped_start = max(started_at, s_at)
        clipped_end = min(ended_at, e_at)
        if clipped_end <= clipped_start:
            continue
        if merged and clipped_start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], clipped_end))
        else:
            merged.append((clipped_start, clipped_end))

    overlap_seconds = sum(int((e - s).total_seconds()) for s, e in merged)
    free_seconds = max(0, wall_seconds - overlap_seconds)
    return min(bounded_reported, free_seconds)


def mapped_covered_pages_for_version(
    *,
    user: User,
    content_version: LearningObjectVersion,
    source_file_id: UUID | None,
    edition: str,
) -> set[int]:
    """Return reading-covered pages for `(user, content_version, edition)` including verified maps.

    - Strictly scoped to `edition` (never transfers university <-> lockin).
    - Carries over pages from older versions ONLY via verified 1-to-1 `VersionPageMap` rows.
    """
    qs = PageLearningEvidence.objects.filter(
        user=user,
        content_version=content_version,
        edition=edition,
        reading_covered=True,
    )
    if source_file_id is not None:
        qs = qs.filter(source_file_id=source_file_id)
    covered = set(qs.values_list("physical_page", flat=True))

    # Carry over verified 1-to-1 mappings from previous versions of the same edition.
    verified_maps = list(
        VersionPageMap.objects.filter(
            new_version=content_version,
            edition=edition,
            verified=True,
            new_page__isnull=False,
        ).values_list("old_version_id", "old_page", "new_page")
    )
    if verified_maps:
        old_version_ids = {row[0] for row in verified_maps}
        old_covered = set(
            PageLearningEvidence.objects.filter(
                user=user,
                content_version_id__in=old_version_ids,
                edition=edition,
                reading_covered=True,
            ).values_list("content_version_id", "physical_page")
        )
        for old_ver_id, old_page, new_page in verified_maps:
            if new_page is not None and (old_ver_id, old_page) in old_covered:
                covered.add(new_page)
    return covered


def covered_reading_ranges_for_pool(user: User, pool: TaskPoolItem) -> list[tuple[int, int]]:
    """Unified reading coverage for `pool` (objective + verified version map + declared)."""
    declared = declared_reading_ranges(pool.pk)
    if pool.content_version is None:
        return declared
    objective_pages = mapped_covered_pages_for_version(
        user=user,
        content_version=pool.content_version,
        source_file_id=pool.source_file_id,
        edition=pool.edition or "university",
    )
    return merge_page_intervals(declared + _pages_to_intervals(objective_pages))


def _resolve_authorized_reading_target(
    *,
    user: User,
    content_version_id: UUID,
    source_file_id: UUID | None,
    edition: str,
) -> AuthorizedReadingTarget:
    """Validate that `user` is authorized to track reading for this exact version/edition/file."""
    try:
        normalized_edition = normalize_edition(edition or "university")
    except UnknownEditionError as exc:
        raise ValidationError({"edition": [str(exc)]}) from exc

    version = (
        LearningObjectVersion.objects.select_related(
            "learning_object",
            "academic_node",
        )
        .prefetch_related("assets__managed_file")
        .filter(
            pk=content_version_id,
            learning_object__archived_at__isnull=True,
        )
        .first()
    )
    if version is None:
        raise NotFound("Content version not found.")

    sheet = version.learning_object
    from apps.content.views import _catalog_subjects_for, _subject_for_path

    catalog_subject = _subject_for_path(
        _catalog_subjects_for(user),
        version.academic_node.path if version.academic_node_id else "",
    )
    if catalog_subject is None:
        # Allow if the student explicitly has an active StudyPlanItem referencing this version
        # (for instance in test setups with direct academic scopes).
        has_plan_access = (
            StudyPlanItem.objects.filter(user=user, content_version_id=version.pk).exists()
            or TaskPoolItem.objects.filter(user=user, content_version_id=version.pk).exists()
        )
        if not has_plan_access:
            raise PermissionDenied("You do not have access to this learning material.")

    expected_file_id = edition_file_id(version=version, edition=normalized_edition)
    if source_file_id is not None:
        if expected_file_id is not None and expected_file_id != source_file_id:
            raise PermissionDenied("Source file does not match this content version and edition.")
        source_file = ManagedFile.objects.filter(pk=source_file_id).first()
        if source_file is None:
            raise NotFound("Source file not found.")
        if expected_file_id is None:
            # Verify the file is actually attached to this version.
            attached = any(
                asset.managed_file_id == source_file.pk for asset in version.assets.all()
            )
            if not attached:
                raise PermissionDenied("Source file is not attached to this content version.")
    else:
        if expected_file_id is None:
            raise ValidationError(
                {"source_file_id": ["No PDF file is configured for this edition."]}
            )
        source_file = ManagedFile.objects.filter(pk=expected_file_id).first()
        if source_file is None:
            raise NotFound("Source file not found.")

    catalog_doc = CatalogDocument.objects.filter(
        version=version,
        managed_file=source_file,
    ).first()
    page_count = edition_version_page_count(source_version=version, edition=normalized_edition)
    return AuthorizedReadingTarget(
        sheet=sheet,
        catalog_subject=catalog_subject,
        content_version=version,
        source_file=source_file,
        catalog_document=catalog_doc,
        edition=normalized_edition,
        page_count=page_count,
    )


def _is_sheet_in_active_plan(user: User, sheet_id: UUID, catalog_subject_id: UUID | None) -> bool:
    """Return True if the sheet or its subject is part of any active Study Plan for `user`."""
    if TaskPoolItem.objects.filter(
        user=user,
        sheet_id=sheet_id,
        plan_links__plan__status__in=_ACTIVE_PLAN_STATUSES,
        plan_links__suppressed_for_plan=False,
    ).exists():
        return True
    return bool(
        catalog_subject_id is not None
        and PlanScope.objects.filter(
            plan__user=user,
            plan__status__in=_ACTIVE_PLAN_STATUSES,
            catalog_subject_id=catalog_subject_id,
        ).exists()
    )


def _update_reading_speed_profile(
    *,
    user: User,
    target: AuthorizedReadingTarget,
    credited_seconds: int,
    qualified_page_count: int,
    now: datetime,
) -> None:
    """Calibrate `StudentLearningProfile.u_reading` deterministically with Bayesian shrinkage."""
    if credited_seconds < MIN_PAGE_DWELL_SECONDS or qualified_page_count <= 0:
        return
    cfg, _ = active_planner_config(user)
    base_page_minutes = float(cfg.get("base_minutes", {}).get("page", 4.5))
    diff_row = SheetDifficultyProfile.objects.filter(sheet=target.sheet).first()
    diff_level = diff_row.level if diff_row is not None else "medium"
    d_factor = float(cfg.get("difficulty_factors", {}).get(diff_level, 1.0))
    expected_minutes_per_page = max(0.5, base_page_minutes * d_factor)

    actual_minutes_per_page = (credited_seconds / 60.0) / float(qualified_page_count)
    raw_ratio = actual_minutes_per_page / expected_minutes_per_page
    # Reject extreme outliers before recording.
    if raw_ratio < 0.25 or raw_ratio > 4.0:
        return

    bounds = cfg.get("u_bounds", {"min": 0.55, "max": 1.85})
    clamped_ratio = round(
        max(float(bounds.get("min", 0.55)), min(float(bounds.get("max", 1.85)), raw_ratio)),
        4,
    )

    profile, _ = StudentLearningProfile.objects.get_or_create(user=user)
    counts = dict(profile.sample_counts or {})
    history = [float(x) for x in counts.get("reading_ratios", []) if isinstance(x, (int, float))]
    history.append(clamped_ratio)
    history = history[-MAX_RATIO_HISTORY:]
    counts["reading_ratios"] = history
    counts["reading_samples"] = int(counts.get("reading_samples", 0)) + qualified_page_count
    counts["reading_active_minutes"] = round(
        float(counts.get("reading_active_minutes", 0.0)) + (credited_seconds / 60.0), 2
    )

    if target.catalog_subject is not None:
        subj_key = str(target.catalog_subject.pk)
        subj_map = dict(counts.get("subject_reading_speed", {}))
        subj_hist = [
            float(x)
            for x in subj_map.get(subj_key, {}).get("ratios", [])
            if isinstance(x, (int, float))
        ]
        subj_hist.append(clamped_ratio)
        subj_hist = subj_hist[-MAX_RATIO_HISTORY:]
        subj_u, subj_conf = bayesian_speed_multiplier(observed_ratios=subj_hist, config=cfg)
        subj_map[subj_key] = {
            "ratios": subj_hist,
            "u_reading": subj_u,
            "confidence": subj_conf,
            "samples": len(subj_hist),
            "minutes_per_page": round(actual_minutes_per_page, 2),
        }
        counts["subject_reading_speed"] = subj_map

    # Only shift global u_reading once conservative minimum sample threshold is reached.
    if len(history) >= MIN_ADAPTIVE_SAMPLES:
        u_reading, confidence = bayesian_speed_multiplier(observed_ratios=history, config=cfg)
        profile.u_reading = u_reading
        profile.u_confidence = max(profile.u_confidence, confidence)

    profile.sample_counts = counts
    profile.last_activity_at = now
    profile.save(
        update_fields=[
            "u_reading",
            "u_confidence",
            "sample_counts",
            "last_activity_at",
            "updated_at",
        ]
    )


def update_practice_speed_profile(
    *,
    user: User,
    active_seconds: int,
    question_count: int = 1,
    now: datetime | None = None,
) -> None:
    """Calibrate `StudentLearningProfile.u_practice` from observed question-solving speed."""
    if active_seconds <= 0 or question_count <= 0:
        return
    cfg, _ = active_planner_config(user)
    base_q_minutes = float(cfg.get("base_minutes", {}).get("practice_question", 2.2))
    actual_minutes_per_q = (active_seconds / 60.0) / float(question_count)
    raw_ratio = actual_minutes_per_q / max(0.3, base_q_minutes)
    if raw_ratio < 0.20 or raw_ratio > 4.0:
        return

    bounds = cfg.get("u_bounds", {"min": 0.55, "max": 1.85})
    clamped_ratio = round(
        max(float(bounds.get("min", 0.55)), min(float(bounds.get("max", 1.85)), raw_ratio)),
        4,
    )
    profile, _ = StudentLearningProfile.objects.get_or_create(user=user)
    counts = dict(profile.sample_counts or {})
    history = [float(x) for x in counts.get("practice_ratios", []) if isinstance(x, (int, float))]
    history.append(clamped_ratio)
    history = history[-MAX_RATIO_HISTORY:]
    counts["practice_ratios"] = history
    counts["practice_samples"] = int(counts.get("practice_samples", 0)) + question_count
    if len(history) >= MIN_ADAPTIVE_SAMPLES:
        u_practice, confidence = bayesian_speed_multiplier(observed_ratios=history, config=cfg)
        profile.u_practice = u_practice
        profile.u_confidence = max(profile.u_confidence, confidence)
    profile.sample_counts = counts
    profile.last_activity_at = now or timezone.now()
    profile.save(
        update_fields=[
            "u_practice",
            "u_confidence",
            "sample_counts",
            "last_activity_at",
            "updated_at",
        ]
    )


def _build_feedback(
    *,
    completed_count: int,
    additional_pages_count: int,
    replan_queued: bool,
) -> list[dict[str, str]]:
    """Build concise bilingual feedback items matching the Lock-in student UX contract."""
    messages: list[dict[str, str]] = []
    if completed_count == 1:
        messages.append(
            {
                "code": "task_completed_auto",
                "message_en": "Task completed automatically.",
                "message_ar": "تم إكمال المهمة تلقائيًا.",
            }
        )
    elif completed_count > 1:
        messages.append(
            {
                "code": "tasks_completed_auto",
                "message_en": f"{completed_count} tasks completed automatically.",
                "message_ar": f"تم إكمال {completed_count} مهام تلقائيًا.",
            }
        )
    if additional_pages_count > 0:
        messages.append(
            {
                "code": "additional_pages_recorded",
                "message_en": (
                    f"{additional_pages_count} additional "
                    f"{'page' if additional_pages_count == 1 else 'pages'} recorded."
                ),
                "message_ar": (
                    "تم تسجيل صفحة إضافية واحدة."
                    if additional_pages_count == 1
                    else f"تم تسجيل {additional_pages_count} صفحات إضافية."
                ),
            }
        )
    if replan_queued and (completed_count > 0 or additional_pages_count > 0):
        messages.append(
            {
                "code": "plan_updated_progress",
                "message_en": "Your plan will be updated based on your progress.",
                "message_ar": "سيتم تحديث خطتك بناءً على تقدمك.",
            }
        )
    return messages


def _open_reading_tasks_for_target(
    user: User,
    *,
    content_version_id: UUID,
    source_file_id: UUID,
    edition: str,
) -> list[StudyPlanItem]:
    active_link = PlanTaskLink.objects.filter(
        pool_item_id=OuterRef("pool_item_id"),
        plan__user=user,
        plan__status__in=_ACTIVE_PLAN_STATUSES,
        suppressed_for_plan=False,
    )
    return list(
        StudyPlanItem.objects.filter(
            user=user,
            activity=StudyPlanItem.Activity.READING,
            content_version_id=content_version_id,
            source_file_id=source_file_id,
            edition=edition,
            status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
            page_start__isnull=False,
            page_end__isnull=False,
        )
        .exclude(
            pool_item__state__in=(
                TaskPoolItem.State.DISMISSED,
                TaskPoolItem.State.ARCHIVED,
                TaskPoolItem.State.COMPLETED,
            )
        )
        .filter(Q(pool_item__isnull=True) | Exists(active_link))
        .select_related("pool_item")
        .order_by("scheduled_date", "page_start", "id")
    )


def _reconcile_reading_tasks(
    *,
    user: User,
    content_version: LearningObjectVersion,
    source_file_id: UUID,
    edition: str,
    newly_covered_pages: set[int],
    today: date,
    now: datetime,
) -> tuple[list[str], list[str], int, bool, bool]:
    """Reconcile objective reading coverage against today's and future reading tasks.

    Returns `(completed_ids, updated_ids, additional_pages, touched_today, touched_future)`.
    """
    covered_pages = mapped_covered_pages_for_version(
        user=user,
        content_version=content_version,
        source_file_id=source_file_id,
        edition=edition,
    )
    open_tasks = _open_reading_tasks_for_target(
        user,
        content_version_id=content_version.pk,
        source_file_id=source_file_id,
        edition=edition,
    )

    today_planned_pages: set[int] = set()
    for t in open_tasks:
        if t.scheduled_date <= today and t.page_start and t.page_end:
            today_planned_pages.update(range(t.page_start, t.page_end + 1))

    completed_task_ids: list[str] = []
    updated_task_ids: list[str] = []
    touched_today = False
    touched_future = False
    touched_pools: dict[UUID, TaskPoolItem] = {}

    from apps.intelligence.events import emit_learning_event
    from apps.intelligence.models import LearningEvent

    for item in open_tasks:
        if item.page_start is None or item.page_end is None:
            continue
        task_pages = set(range(item.page_start, item.page_end + 1))
        pool_covered = (
            _expand_intervals(covered_reading_ranges_for_pool(user, item.pool_item))
            if item.pool_item is not None
            else covered_pages
        )
        effective_covered = covered_pages | pool_covered
        matched = task_pages & effective_covered
        if not matched:
            continue

        uncovered = uncovered_page_intervals(
            item.page_start, item.page_end, _pages_to_intervals(effective_covered)
        )
        prefix_end = _contiguous_prefix_end(item.page_start, item.page_end, effective_covered)

        if not uncovered:
            item.status = StudyPlanItem.Status.COMPLETED
            item.completed_at = now
            item.status_changed_at = now
            item.completed_page_end = item.page_end
            item.evidence_source = "objective"
            item.revision += 1
            item.save(
                update_fields=[
                    "status",
                    "completed_at",
                    "status_changed_at",
                    "completed_page_end",
                    "evidence_source",
                    "revision",
                    "updated_at",
                ]
            )
            completed_task_ids.append(str(item.pk))
            if item.scheduled_date <= today:
                touched_today = True
            else:
                touched_future = True
            emit_learning_event(
                user=user,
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
                    "automatic_tracking": True,
                },
            )
        else:
            changed = False
            if item.status != StudyPlanItem.Status.IN_PROGRESS:
                item.status = StudyPlanItem.Status.IN_PROGRESS
                item.status_changed_at = now
                changed = True
            if prefix_end is not None and (item.completed_page_end or 0) < prefix_end:
                item.completed_page_end = prefix_end
                changed = True
            if item.evidence_source != "objective":
                item.evidence_source = "objective"
                changed = True
            if changed:
                item.revision += 1
                item.save(
                    update_fields=[
                        "status",
                        "status_changed_at",
                        "completed_page_end",
                        "evidence_source",
                        "revision",
                        "updated_at",
                    ]
                )
                updated_task_ids.append(str(item.pk))
                if item.scheduled_date <= today:
                    touched_today = True
                else:
                    touched_future = True

        if item.pool_item is not None:
            touched_pools[item.pool_item.pk] = item.pool_item

    # Also check open TaskPoolItems that may not have a scheduled item yet (backlog / future).
    pool_qs = TaskPoolItem.objects.filter(
        user=user,
        activity=TaskPoolItem.Activity.READING,
        content_version=content_version,
        source_file_id=source_file_id,
        edition=edition,
        state__in=(
            TaskPoolItem.State.POOL_READY,
            TaskPoolItem.State.SCHEDULED,
            TaskPoolItem.State.IN_PROGRESS,
            TaskPoolItem.State.DEFERRED,
        ),
        page_start__isnull=False,
        page_end__isnull=False,
    )
    for pool in pool_qs:
        if pool.pk not in touched_pools and pool.page_start and pool.page_end:
            pool_pages = set(range(pool.page_start, pool.page_end + 1))
            if pool_pages & covered_pages:
                touched_pools[pool.pk] = pool

    completed_any_pool = False
    for pool in touched_pools.values():
        if not (pool.page_start and pool.page_end):
            continue
        intervals = covered_reading_ranges_for_pool(user, pool)
        gaps = uncovered_page_intervals(pool.page_start, pool.page_end, intervals)
        total_pages = pool.page_end - pool.page_start + 1
        remaining_pages = sum(end - start + 1 for start, end in gaps)
        complete = remaining_pages == 0
        prefix_end = gaps[0][0] - 1 if gaps else pool.page_end
        pool.completed_page_end = prefix_end if prefix_end >= pool.page_start else None
        pool.remaining_minutes = (
            0
            if complete
            else max(1, round(pool.estimated_minutes * remaining_pages / max(1, total_pages)))
        )
        pool.completed_minutes = max(0, pool.estimated_minutes - pool.remaining_minutes)
        pool.state = TaskPoolItem.State.COMPLETED if complete else TaskPoolItem.State.IN_PROGRESS
        pool.evidence_source = TaskPoolItem.EvidenceSource.OBJECTIVE
        pool.revision += 1
        pool.save(
            update_fields=[
                "state",
                "completed_page_end",
                "evidence_source",
                "remaining_minutes",
                "completed_minutes",
                "revision",
                "updated_at",
            ]
        )
        if complete:
            completed_any_pool = True

    if completed_any_pool:
        promote_curriculum_backlog(user)

    additional_pages = newly_covered_pages - today_planned_pages
    return (
        completed_task_ids,
        updated_task_ids,
        len(additional_pages),
        touched_today,
        touched_future,
    )


def reconcile_open_reading_evidence(user: User) -> int:
    """Reconcile any open reading tasks against persisted PageLearningEvidence + VersionPageMap.

    Called by `integrations_v3.reconcile_open_plan_evidence(user)` before replanning.
    """
    profile = profile_for(user)
    today = plan_today(profile)
    now = timezone.now()
    open_targets = (
        StudyPlanItem.objects.filter(
            user=user,
            activity=StudyPlanItem.Activity.READING,
            status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
            content_version__isnull=False,
            source_file__isnull=False,
        )
        .select_related("content_version")
        .values_list("content_version_id", "source_file_id", "edition")
        .distinct()
    )
    completed_total = 0
    for version_id, file_id, edition in open_targets:
        version = LearningObjectVersion.objects.filter(pk=version_id).first()
        if version is None or file_id is None:
            continue
        completed_ids, _, _, _, _ = _reconcile_reading_tasks(
            user=user,
            content_version=version,
            source_file_id=file_id,
            edition=edition or "university",
            newly_covered_pages=set(),
            today=today,
            now=now,
        )
        completed_total += len(completed_ids)
    return completed_total


@transaction.atomic
def record_reading_tracking_batch(
    *,
    user: User,
    client_event_id: UUID,
    content_version_id: UUID,
    source_file_id: UUID | None,
    edition: str,
    started_at: datetime,
    ended_at: datetime,
    pages: list[dict[str, Any]],
    device_id: str = "",
    session_id: UUID | None = None,
    activity: str = StudyActivitySlice.Activity.READING,
    provenance: str = StudyActivitySlice.Provenance.LIVE,
) -> dict[str, Any]:
    """Server-authoritative ingestion & Study Plan reconciliation of passive reading activity."""
    user = User.objects.select_for_update().get(pk=user.pk)

    if not entitlement_decision(user=user, entitlement_code="content.premium").allowed:
        raise PermissionDenied("Premium access is required for Study Plan tracking.")
    enabled, _ = is_v3_enabled_for_user(user)
    if not enabled:
        raise PermissionDenied("Study Plan 3.0 is not enabled for your cohort yet.")

    # Idempotency & duplicate/offline replay guard.
    existing = StudyActivitySlice.objects.filter(user=user, client_event_id=client_event_id).first()
    if existing is not None:
        return {
            "accepted": True,
            "deduplicated": True,
            "slice_id": str(existing.pk),
            "credited_active_seconds": existing.credited_active_seconds,
            "qualified_pages": list(existing.qualified_pages),
            "additional_pages_count": existing.additional_pages_count,
            "classification": existing.classification,
            "completed_task_ids": list(existing.completed_task_ids),
            "updated_task_ids": list(existing.updated_task_ids),
            "replan_queued": existing.replan_queued,
            "xp_awarded": 0,
            "feedback": list(existing.feedback),
        }

    if activity not in (
        StudyActivitySlice.Activity.READING,
        StudyActivitySlice.Activity.ACTIVE_READING,
        StudyActivitySlice.Activity.ACTIVE_STUDY,
    ):
        raise ValidationError({"activity": ["Unsupported reading tracking activity."]})

    now = timezone.now()
    # Clamp future clock skew and reject implausibly stale offline replays.
    if ended_at > now + timedelta(seconds=MAX_CLOCK_SKEW_SECONDS):
        ended_at = now
    if started_at > ended_at:
        raise ValidationError({"started_at": ["started_at must be <= ended_at."]})
    if (ended_at - started_at).total_seconds() > MAX_BATCH_WINDOW_SECONDS:
        started_at = ended_at - timedelta(seconds=MAX_BATCH_WINDOW_SECONDS)
    if (now - ended_at).days > MAX_OFFLINE_AGE_DAYS:
        raise ValidationError(
            {"ended_at": ["Tracking batch is older than the allowed offline window."]}
        )

    if not pages or len(pages) > MAX_PAGES_PER_BATCH:
        raise ValidationError(
            {"pages": [f"Provide between 1 and {MAX_PAGES_PER_BATCH} page entries."]}
        )

    target = _resolve_authorized_reading_target(
        user=user,
        content_version_id=content_version_id,
        source_file_id=source_file_id,
        edition=edition,
    )

    # Aggregate valid visible page intervals, rejecting non-visible or out-of-range pages.
    per_page_seconds: dict[int, int] = defaultdict(int)
    per_page_interactions: dict[int, int] = defaultdict(int)
    logical_labels: dict[str, str] = {}
    for entry in pages:
        if not entry.get("visible", True):
            continue
        p_num = entry.get("physical_page")
        secs = entry.get("active_seconds", 0)
        interactions = entry.get("interaction_count", 0)
        if (
            isinstance(p_num, bool)
            or not isinstance(p_num, int)
            or p_num < 1
            or (target.page_count is not None and p_num > target.page_count)
        ):
            continue
        if isinstance(secs, bool) or not isinstance(secs, int) or secs <= 0:
            continue
        if isinstance(interactions, bool) or not isinstance(interactions, int) or interactions < 0:
            interactions = 0
        clamped_secs = min(secs, MAX_PAGE_BATCH_SECONDS)
        per_page_seconds[p_num] = min(
            MAX_PAGE_BATCH_SECONDS, per_page_seconds[p_num] + clamped_secs
        )
        per_page_interactions[p_num] += min(500, interactions)
        label = str(entry.get("logical_page_label") or "").strip()[:32]
        if label:
            logical_labels[str(p_num)] = label

    reported_total = sum(per_page_seconds.values())
    credited_seconds = deduplicate_interval_seconds(
        user=user,
        started_at=started_at,
        ended_at=ended_at,
        reported_seconds=reported_total,
    )

    # Scale per-page seconds proportionally when cross-device overlap reduced credited time.
    scale = (credited_seconds / reported_total) if reported_total > 0 else 0.0
    physical_pages = sorted(per_page_seconds.keys())
    newly_covered_pages: set[int] = set()
    already_covered_pages: set[int] = set()

    for p_num in physical_pages:
        add_secs = int(round(per_page_seconds[p_num] * scale))
        add_interactions = per_page_interactions[p_num] if add_secs > 0 else 0
        ev, _ = PageLearningEvidence.objects.get_or_create(
            user=user,
            content_version=target.content_version,
            source_file=target.source_file,
            edition=target.edition,
            physical_page=p_num,
            defaults={
                "sheet": target.sheet,
                "catalog_subject": target.catalog_subject,
                "logical_page_label": logical_labels.get(str(p_num), ""),
            },
        )
        was_covered = ev.reading_covered
        if was_covered:
            already_covered_pages.add(p_num)

        ev.reading_active_seconds += add_secs
        ev.reading_interaction_count += add_interactions
        if add_secs > 0:
            ev.reading_sessions_count += 1
        if logical_labels.get(str(p_num)):
            ev.logical_page_label = logical_labels[str(p_num)]
        ev.last_tracked_at = now

        # Server-authoritative reading qualification rule:
        # Requires meaningful active dwell AND interaction (or extended passive dwell).
        qualifies = ev.reading_active_seconds >= MIN_PAGE_DWELL_SECONDS and (
            ev.reading_interaction_count >= 1
            or ev.reading_active_seconds >= MIN_PASSIVE_DWELL_SECONDS
        )
        if qualifies and not ev.reading_covered:
            ev.reading_covered = True
            ev.reading_covered_at = now
            ev.reading_source = PageLearningEvidence.ReadingSource.AUTOMATIC
            newly_covered_pages.add(p_num)

        ev.save(
            update_fields=[
                "logical_page_label",
                "reading_covered",
                "reading_covered_at",
                "reading_active_seconds",
                "reading_interaction_count",
                "reading_sessions_count",
                "reading_source",
                "last_tracked_at",
                "updated_at",
            ]
        )

    profile = profile_for(user)
    today = plan_today(profile)
    in_active_plan = _is_sheet_in_active_plan(
        user,
        target.sheet.pk,
        target.catalog_subject.pk if target.catalog_subject else None,
    )

    completed_task_ids: list[str] = []
    updated_task_ids: list[str] = []
    additional_pages_count = 0
    touched_today = False
    touched_future = False

    if in_active_plan and (newly_covered_pages or physical_pages):
        (
            completed_task_ids,
            updated_task_ids,
            additional_pages_count,
            touched_today,
            touched_future,
        ) = _reconcile_reading_tasks(
            user=user,
            content_version=target.content_version,
            source_file_id=target.source_file.pk,
            edition=target.edition,
            newly_covered_pages=newly_covered_pages,
            today=today,
            now=now,
        )
    elif not in_active_plan:
        additional_pages_count = len(newly_covered_pages)

    # Classify activity without double-counting already-covered pages or mutating unrelated plans.
    if not in_active_plan:
        classification = StudyActivitySlice.Classification.OUTSIDE_PLAN
    elif (
        physical_pages
        and not newly_covered_pages
        and len(already_covered_pages) == len(physical_pages)
    ):
        classification = StudyActivitySlice.Classification.REPEATED_PRACTICE
    elif touched_future and not touched_today:
        classification = StudyActivitySlice.Classification.EARLY_FUTURE
    elif additional_pages_count > 0 and not touched_today:
        classification = StudyActivitySlice.Classification.ADDITIONAL
    else:
        classification = StudyActivitySlice.Classification.SCHEDULED

    replan_queued = False
    if in_active_plan and (completed_task_ids or updated_task_ids or additional_pages_count > 0):
        queue_progress_replan(user)
        replan_queued = True

    if newly_covered_pages and credited_seconds > 0:
        _update_reading_speed_profile(
            user=user,
            target=target,
            credited_seconds=credited_seconds,
            qualified_page_count=len(newly_covered_pages),
            now=now,
        )
    elif credited_seconds > 0:
        StudentLearningProfile.objects.update_or_create(
            user=user, defaults={"last_activity_at": now}
        )

    feedback = _build_feedback(
        completed_count=len(completed_task_ids),
        additional_pages_count=additional_pages_count,
        replan_queued=replan_queued,
    )

    slice_row = StudyActivitySlice.objects.create(
        user=user,
        client_event_id=client_event_id,
        device_id=device_id[:64],
        session_id=session_id,
        activity=activity,
        classification=classification,
        provenance=provenance,
        sheet=target.sheet,
        catalog_subject=target.catalog_subject,
        content_version=target.content_version,
        source_file=target.source_file,
        catalog_document=target.catalog_document,
        edition=target.edition,
        physical_pages=physical_pages,
        qualified_pages=sorted(newly_covered_pages),
        logical_page_labels=logical_labels,
        started_at=started_at,
        ended_at=ended_at,
        reported_active_seconds=reported_total,
        credited_active_seconds=credited_seconds,
        occurred_on=today,
        completed_task_ids=completed_task_ids,
        updated_task_ids=updated_task_ids,
        additional_pages_count=additional_pages_count,
        replan_queued=replan_queued,
        xp_awarded=0,
        feedback=feedback,
    )

    # Emit structured PII-free LearningEvent into existing intelligence outbox.
    from apps.intelligence.events import emit_learning_event
    from apps.intelligence.models import LearningEvent

    emit_learning_event(
        user=user,
        event_type=LearningEvent.EventType.READING_PROGRESS,
        source_system="study_plans",
        source_record_id=str(slice_row.pk),
        idempotency_key=f"study_plans:reading_slice:{client_event_id}",
        content_version_id=target.content_version.pk,
        session_id=session_id,
        occurred_at=ended_at,
        provenance=(
            LearningEvent.Provenance.OFFLINE_REPLAY
            if provenance == StudyActivitySlice.Provenance.OFFLINE_REPLAY
            else LearningEvent.Provenance.LIVE
        ),
        payload={
            "edition": target.edition,
            "source_file_id": str(target.source_file.pk),
            "physical_pages": physical_pages,
            "qualified_pages": sorted(newly_covered_pages),
            "credited_active_seconds": credited_seconds,
            "classification": classification,
            "additional_pages_count": additional_pages_count,
        },
    )

    return {
        "accepted": True,
        "deduplicated": False,
        "slice_id": str(slice_row.pk),
        "credited_active_seconds": credited_seconds,
        "qualified_pages": sorted(newly_covered_pages),
        "additional_pages_count": additional_pages_count,
        "classification": classification,
        "completed_task_ids": completed_task_ids,
        "updated_task_ids": updated_task_ids,
        "replan_queued": replan_queued,
        "xp_awarded": 0,
        "feedback": feedback,
    }


def record_active_study_page_evidence(
    *,
    user: User,
    attempt: ActiveStudyAttempt,
    passed: bool,
    weak_pages: list[int] | None = None,
) -> dict[str, Any]:
    """Update page-level Active Study evidence preserving distinct learning dimensions.

    - Never erases `reading_covered=True` when a checkpoint fails.
    - Never marks `mastery_established=True` from a single question alone.
    - Reconciles matching reading tasks on a passed checkpoint only for the exact
      `(content_version, source_file, edition, [page_start, page_end])`.
    """
    anchor = attempt.source_evidence or {}
    version_id = anchor.get("study_source_version")
    file_id = anchor.get("study_source_file")
    edition = str(anchor.get("edition") or "university")
    difficulty = str(anchor.get("difficulty") or "")
    bank_revision = anchor.get("bank_revision")
    page_start = anchor.get("page_start")
    page_end = anchor.get("page_end")

    if not (version_id and file_id and isinstance(page_start, int) and isinstance(page_end, int)):
        return {"updated_pages": 0, "completed_reading_tasks": []}

    version = (
        LearningObjectVersion.objects.select_related("learning_object")
        .filter(pk=version_id)
        .first()
    )
    source_file = ManagedFile.objects.filter(pk=file_id).first()
    if version is None or source_file is None:
        return {"updated_pages": 0, "completed_reading_tasks": []}

    now = timezone.now()
    # Group actual ActiveStudyAnswer records by their snapshotted source page.
    page_stats: dict[int, tuple[int, int]] = defaultdict(lambda: (0, 0))
    answers = ActiveStudyAnswer.objects.filter(attempt=attempt).only(
        "was_correct", "question_snapshot"
    )
    for ans in answers:
        snapshot = ans.question_snapshot if isinstance(ans.question_snapshot, dict) else {}
        src_page = snapshot.get("page")
        if not isinstance(src_page, int):
            src_page = snapshot.get("source_page")
        if isinstance(src_page, int) and page_start <= src_page <= page_end:
            total, correct = page_stats[src_page]
            page_stats[src_page] = (total + 1, correct + (1 if ans.was_correct else 0))

    weak_set = {p for p in (weak_pages or []) if page_start <= p <= page_end}
    newly_covered_pages: set[int] = set()
    updated_pages = 0

    for p_num in range(page_start, page_end + 1):
        ev, _ = PageLearningEvidence.objects.get_or_create(
            user=user,
            content_version=version,
            source_file=source_file,
            edition=edition,
            physical_page=p_num,
            defaults={
                "sheet": version.learning_object,
                "bank_revision": bank_revision if isinstance(bank_revision, int) else None,
                "difficulty": difficulty[:16],
            },
        )
        q_total, q_correct = page_stats.get(p_num, (0, 0))
        if q_total > 0 or p_num in weak_set or passed:
            ev.assessment_attempted = True
        ev.assessment_attempts_count += q_total
        ev.assessment_correct_count += q_correct
        if isinstance(bank_revision, int):
            ev.bank_revision = bank_revision
        if difficulty:
            ev.difficulty = difficulty[:16]

        if passed:
            ev.assessment_passed = True
            ev.assessment_passed_at = ev.assessment_passed_at or now
            ev.review_required = False
            ev.review_required_reason = ""
            # Sufficient assessment evidence for mastery: requires >= 2 questions on that page
            # with >= 80% accuracy (never assumes 1 question proves mastery of an entire page).
            if (
                ev.assessment_attempts_count >= ACTIVE_STUDY_MASTERY_MIN_QUESTIONS
                and ev.assessment_correct_count / max(1, ev.assessment_attempts_count) >= 0.80
            ):
                ev.mastery_established = True
                ev.mastery_established_at = ev.mastery_established_at or now
            # Approved Active Study pass policy: records reading coverage for the checkpoint range.
            if not ev.reading_covered:
                ev.reading_covered = True
                ev.reading_covered_at = now
                ev.reading_source = PageLearningEvidence.ReadingSource.ACTIVE_STUDY
                newly_covered_pages.add(p_num)
        else:
            # Failed assessment NEVER erases valid reading_covered!
            if p_num in weak_set or (q_total > 0 and q_correct < q_total):
                ev.review_required = True
                ev.review_required_reason = "active_study_below_80"

        ev.last_tracked_at = now
        ev.save()
        updated_pages += 1

    completed_reading_tasks: list[str] = []
    if passed and newly_covered_pages:
        profile = profile_for(user)
        today = plan_today(profile)
        completed_reading_tasks, _, _, _, _ = _reconcile_reading_tasks(
            user=user,
            content_version=version,
            source_file_id=source_file.pk,
            edition=edition,
            newly_covered_pages=newly_covered_pages,
            today=today,
            now=now,
        )

    return {
        "updated_pages": updated_pages,
        "completed_reading_tasks": completed_reading_tasks,
    }


def record_question_page_evidence(
    *,
    user: User,
    content_version: LearningObjectVersion,
    source_page: int | None,
    is_correct: bool,
    difficulty: str = "",
    edition: str = "university",
) -> None:
    """Update page-level assessment evidence when a student answers a page-mapped question.

    Preserves reading_covered; never sets mastery_established from a single question.
    """
    if source_page is None or source_page < 1:
        return
    file_id = edition_file_id(version=content_version, edition=edition)
    if file_id is None:
        return
    now = timezone.now()
    ev, _ = PageLearningEvidence.objects.get_or_create(
        user=user,
        content_version=content_version,
        source_file_id=file_id,
        edition=edition,
        physical_page=source_page,
        defaults={
            "sheet": content_version.learning_object,
            "difficulty": difficulty[:16],
        },
    )
    ev.assessment_attempted = True
    ev.assessment_attempts_count += 1
    if is_correct:
        ev.assessment_correct_count += 1
        if (
            ev.assessment_attempts_count >= ACTIVE_STUDY_MASTERY_MIN_QUESTIONS
            and ev.assessment_correct_count / ev.assessment_attempts_count >= 0.80
        ):
            ev.assessment_passed = True
            ev.assessment_passed_at = ev.assessment_passed_at or now
            ev.review_required = False
            ev.review_required_reason = ""
    else:
        # Incorrect answer never erases reading_covered; flags page for review.
        ev.review_required = True
        ev.review_required_reason = "question_incorrect"
    ev.last_tracked_at = now
    ev.save(
        update_fields=[
            "assessment_attempted",
            "assessment_attempts_count",
            "assessment_correct_count",
            "assessment_passed",
            "assessment_passed_at",
            "review_required",
            "review_required_reason",
            "last_tracked_at",
            "updated_at",
        ]
    )


def record_activity_slice_from_domain_event(
    *,
    user: User,
    event_seed: str,
    activity: str,
    classification: str,
    started_at: datetime,
    ended_at: datetime,
    reported_active_seconds: int,
    sheet: LearningObject | None = None,
    catalog_subject: CatalogSubject | None = None,
    content_version: LearningObjectVersion | None = None,
    completed_task_ids: list[str] | None = None,
) -> StudyActivitySlice | None:
    """Idempotently record non-reading activity slices (questions, reviews, exams, focus)."""
    client_event_id = uuid.uuid5(uuid.NAMESPACE_URL, f"lockin:slice:{user.pk}:{event_seed}")
    existing = StudyActivitySlice.objects.filter(user=user, client_event_id=client_event_id).first()
    if existing is not None:
        return existing

    if ended_at < started_at:
        ended_at = started_at
    credited = deduplicate_interval_seconds(
        user=user,
        started_at=started_at,
        ended_at=ended_at,
        reported_seconds=max(0, reported_active_seconds),
    )
    today = plan_today(profile_for(user))
    return StudyActivitySlice.objects.create(
        user=user,
        client_event_id=client_event_id,
        activity=activity,
        classification=classification,
        sheet=sheet,
        catalog_subject=catalog_subject,
        content_version=content_version,
        started_at=started_at,
        ended_at=ended_at,
        reported_active_seconds=max(0, reported_active_seconds),
        credited_active_seconds=credited,
        occurred_on=today,
        completed_task_ids=completed_task_ids or [],
        xp_awarded=0,
    )


def today_tracking_summary(user: User, today: date) -> dict[str, Any]:
    """Pure read-only daily summary of actual study time & Additional Study Activity."""
    slices = list(
        StudyActivitySlice.objects.filter(user=user, occurred_on=today)
        .select_related("sheet__published_version", "catalog_subject")
        .order_by("-ended_at")
    )
    total_seconds = sum(s.credited_active_seconds for s in slices)
    additional_classes = {
        StudyActivitySlice.Classification.ADDITIONAL,
        StudyActivitySlice.Classification.EARLY_FUTURE,
        StudyActivitySlice.Classification.OUTSIDE_PLAN,
    }
    additional_slices = [
        s for s in slices if s.classification in additional_classes or s.additional_pages_count > 0
    ]
    additional_seconds = sum(
        s.credited_active_seconds for s in slices if s.classification in additional_classes
    )
    additional_pages = sum(s.additional_pages_count for s in slices)

    items: list[dict[str, Any]] = []
    for s in additional_slices[:10]:
        sheet_title = ""
        if s.sheet is not None and s.sheet.published_version is not None:
            sheet_title = s.sheet.published_version.title
        items.append(
            {
                "id": str(s.pk),
                "activity": s.activity,
                "classification": s.classification,
                "sheet_title": sheet_title,
                "subject_name": s.catalog_subject.title if s.catalog_subject else "",
                "pages_count": s.additional_pages_count or len(s.qualified_pages),
                "minutes": round(s.credited_active_seconds / 60.0, 1),
                "occurred_at": s.ended_at,
            }
        )

    return {
        "actual_study_minutes": int(round(total_seconds / 60.0)),
        "actual_study_seconds": total_seconds,
        "additional_study_minutes": int(round(additional_seconds / 60.0)),
        "additional_pages_count": additional_pages,
        "additional_activities_count": len(additional_slices),
        "additional_items": items,
    }
