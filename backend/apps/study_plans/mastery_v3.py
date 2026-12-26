"""Mastery, Readiness (0-100), Coverage, and Schedule Risk analytics engine (SP24).

Enforces strict separation:
- Task Completion % != Verified Coverage % != Declared External % != Mastery != Readiness
- Recency-weighted accuracy (`exp(-days / 30)`) with Bayesian shrinkage (`c0 = 5` toward 0.50)
- `confidence = 'insufficient_data'` whenever objective sample size < 10
- Exclusions (`studied_externally`) NEVER claim objective mastery
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from django.db.models import F
from django.utils import timezone

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.content.editions import PRIMARY_ROLE_BY_EDITION, UNIVERSITY
from apps.content.models import CatalogSubject, LearningObject
from apps.content.planning import published_planning_sheets
from apps.focus.models import ActiveStudyAttempt
from apps.questions.models import QuestionAnswer, QuestionRetryLog
from apps.review.models import ReviewItem

from .models import StudyEvidence
from .v3_models import (
    AnalysisRun,
    MasterySnapshot,
    PlanScopeExclusion,
    StudyPlan,
    TaskPoolItem,
)
from .v3_services import merge_page_intervals

BAYESIAN_SHRINKAGE_C0 = 5.0
RECENCY_HALF_SCALE_DAYS = 30.0
MIN_SAMPLE_FOR_CONFIDENCE = 10


@dataclass(frozen=True)
class MasteryCalculation:
    mastery_score: float | None
    confidence: str
    sample_size: int
    student_level: str


def compute_bayesian_mastery(
    outcomes: list[tuple[bool, float]],
    *,
    c0: float = BAYESIAN_SHRINKAGE_C0,
    min_sample: int = MIN_SAMPLE_FOR_CONFIDENCE,
) -> MasteryCalculation:
    """Compute recency-decayed Bayesian mastery score from `(is_correct, age_days)` pairs."""
    n = len(outcomes)
    if n == 0:
        return MasteryCalculation(
            mastery_score=None,
            confidence=MasterySnapshot.Confidence.INSUFFICIENT,
            sample_size=0,
            student_level="average",
        )

    weighted_correct = 0.0
    weighted_total = 0.0
    for is_correct, age_days in outcomes:
        w = math.exp(-max(0.0, float(age_days)) / RECENCY_HALF_SCALE_DAYS)
        weighted_total += w
        if is_correct:
            weighted_correct += w

    posterior = (weighted_correct + c0 * 0.50) / (weighted_total + c0)
    score = round(max(0.0, min(1.0, posterior)) * 100.0, 2)

    if n < min_sample:
        conf = MasterySnapshot.Confidence.INSUFFICIENT
    elif n < 20:
        conf = MasterySnapshot.Confidence.LOW
    elif n < 40:
        conf = MasterySnapshot.Confidence.MEDIUM
    else:
        conf = MasterySnapshot.Confidence.HIGH

    if score < 55.0:
        level = "weak"
    elif score < 72.0:
        level = "average"
    elif score < 86.0:
        level = "good"
    else:
        level = "excellent"

    return MasteryCalculation(
        mastery_score=score if n >= min_sample else None,
        confidence=str(conf),
        sample_size=n,
        student_level=level,
    )


def recent_planning_mastery(
    user: User, sheet_subjects: dict[UUID, str], *, now: datetime
) -> dict[str, float]:
    """Use the latest graded result per published question in the active curriculum."""
    if not sheet_subjects:
        return {}
    attempts: dict[UUID, tuple[str, bool, datetime]] = {}
    for model in (QuestionAnswer, QuestionRetryLog):
        rows = model.objects.filter(
            user=user,
            version__source_learning_object_id__in=sheet_subjects,
            version_id=F("question__published_version_id"),
            question__retired_at__isnull=True,
            answered_at__range=(now - timedelta(days=60), now),
        ).values_list(
            "question_id", "version__source_learning_object_id", "is_correct", "answered_at"
        )
        for question_id, sheet_id, correct, answered_at in rows.iterator(chunk_size=1000):
            previous = attempts.get(question_id)
            if previous is None or answered_at > previous[2]:
                attempts[question_id] = (sheet_subjects[sheet_id], correct, answered_at)
    outcomes: dict[str, list[tuple[bool, float]]] = defaultdict(list)
    for subject, correct, answered_at in attempts.values():
        outcomes[subject].append((correct, (now - answered_at).total_seconds() / 86400))
    scores = {}
    for subject, history in outcomes.items():
        score = compute_bayesian_mastery(history).mastery_score
        if score is not None:
            scores[subject] = score
    return scores


def determine_sheet_state(
    *,
    has_reading_evidence: bool,
    reading_complete: bool,
    active_study_passed: bool,
    practice_sample: int,
    mastery_score: float | None,
) -> str:
    """Map objective signals onto the 5 canonical sheet states."""
    if mastery_score is not None and mastery_score >= 80.0 and active_study_passed:
        return str(MasterySnapshot.SheetState.MASTERED)
    if practice_sample >= 5 or active_study_passed:
        return str(MasterySnapshot.SheetState.PRACTICE_DONE)
    if reading_complete:
        return str(MasterySnapshot.SheetState.READING_DONE)
    if has_reading_evidence or practice_sample > 0:
        return str(MasterySnapshot.SheetState.IN_PROGRESS)
    return str(MasterySnapshot.SheetState.NOT_STARTED)


def compute_readiness_score(
    *,
    verified_coverage_pct: float,
    mastery_score: float | None,
    active_study_pass_rate_pct: float,
    review_health_pct: float,
) -> float | None:
    """Weighted 0-100 readiness score separating coverage, mastery, active study, and reviews."""
    if mastery_score is None and verified_coverage_pct <= 0:
        return None
    cov = max(0.0, min(100.0, verified_coverage_pct))
    active = max(0.0, min(100.0, active_study_pass_rate_pct))
    review = max(0.0, min(100.0, review_health_pct))
    if mastery_score is None:
        # Without question/assessment evidence, readiness reflects only observed
        # reading/active-study/review progress and never fabricates a 50% mastery bonus.
        score = 0.35 * cov + 0.15 * active + 0.10 * review
        return round(max(0.0, min(60.0, score)), 1)
    score = 0.35 * cov + 0.40 * max(0.0, min(100.0, mastery_score)) + 0.15 * active + 0.10 * review
    return round(max(0.0, min(100.0, score)), 1)


def compute_schedule_risk(feasibility_ratio: float | None) -> str:
    if feasibility_ratio is None or feasibility_ratio >= 1.05:
        return str(MasterySnapshot.ScheduleRisk.ON_TRACK)
    if feasibility_ratio >= 0.90:
        return str(MasterySnapshot.ScheduleRisk.TIGHT)
    if feasibility_ratio >= 0.70:
        return str(MasterySnapshot.ScheduleRisk.AT_RISK)
    return str(MasterySnapshot.ScheduleRisk.CRITICAL)


def compute_subject_mastery_snapshot(
    *,
    user: User,
    subject: CatalogSubject,
    sheets: list[LearningObject],
    now: datetime | None = None,
    persist: bool = False,
    preloaded: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute separated coverage, external share, mastery, readiness, and risk for a subject."""
    ref_now = now or timezone.now()
    sheet_ids = [s.pk for s in sheets]
    sheet_id_set = set(sheet_ids)
    total_sheets = len(sheet_ids)

    if preloaded is not None:
        excluded_sheet_ids = preloaded["excluded_sheet_ids"] & sheet_id_set
        outcomes_all = [
            (correct, (ref_now - answered_at).total_seconds() / 86400.0)
            for sid in sheet_ids
            for correct, answered_at in preloaded["attempts_by_sheet"].get(sid, ())
        ]
        passed_active_sheets = preloaded["passed_active_sheets"] & sheet_id_set
        pool_total, pool_done = preloaded["pool_counts"].get(subject.pk, (0, 0))
        total_rev, due_rev = preloaded["review_counts"].get(subject.source_node_id, (0, 0))
        has_rescue = subject.pk in preloaded["rescue_subject_ids"]
    else:
        excluded_sheet_ids = set(
            PlanScopeExclusion.objects.filter(
                plan__user=user,
                sheet_id__in=sheet_ids,
                reason=PlanScopeExclusion.Reason.STUDIED_EXTERNALLY,
            )
            .exclude(plan__status=StudyPlan.Status.ARCHIVED)
            .values_list("sheet_id", flat=True)
        )

        # Count the most recent graded outcome per current question, including practice retries.
        attempts: dict[UUID, tuple[bool, datetime]] = {}
        for model in (QuestionAnswer, QuestionRetryLog):
            rows = model.objects.filter(
                user=user,
                version__source_learning_object_id__in=sheet_ids,
                version_id=F("question__published_version_id"),
                question__retired_at__isnull=True,
                answered_at__lte=ref_now,
            ).values_list("question_id", "is_correct", "answered_at")
            for question_id, correct, answered_at in rows.iterator(chunk_size=1000):
                current = attempts.get(question_id)
                if current is None or answered_at > current[1]:
                    attempts[question_id] = (correct, answered_at)
        outcomes_all = [
            (correct, (ref_now - answered_at).total_seconds() / 86400.0)
            for correct, answered_at in attempts.values()
        ]

        versions_map = {
            sheet.published_version_id: sheet for sheet in sheets if sheet.published_version_id
        }
        passed_active_sheets = set(
            ActiveStudyAttempt.objects.filter(
                run__user=user,
                run__sheet_id__in=sheet_ids,
                submitted_at__lte=ref_now,
                source_evidence__study_source_version__in=[
                    str(version_id) for version_id in versions_map
                ],
                kind=ActiveStudyAttempt.Kind.FINAL,
                passed=True,
            ).values_list("run__sheet_id", flat=True)
        )

        pool_qs = TaskPoolItem.objects.filter(user=user, catalog_subject=subject).exclude(
            state__in=(TaskPoolItem.State.ARCHIVED, TaskPoolItem.State.DISMISSED)
        )
        pool_total = pool_qs.count()
        pool_done = pool_qs.filter(state=TaskPoolItem.State.COMPLETED).count()

        subj_reviews = ReviewItem.objects.filter(user=user, subject=subject.source_node)
        total_rev = subj_reviews.count()
        due_rev = subj_reviews.filter(
            state=ReviewItem.State.ACTIVE, next_review_at__lte=ref_now
        ).count()

        has_rescue = StudyPlan.objects.filter(
            user=user,
            status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
            rescue_active=True,
            scopes__catalog_subject=subject,
        ).exists()

    versions = {sheet.published_version_id: sheet for sheet in sheets if sheet.published_version_id}
    targets: dict[tuple[UUID, UUID, str], int] = {}
    for sheet in versions.values():
        version = sheet.published_version
        if version is None:
            continue
        for edition, role in PRIMARY_ROLE_BY_EDITION.items():
            asset = next((asset for asset in version.assets.all() if asset.role == role), None)
            if asset is None:
                continue
            pages = asset.managed_file.pdf_page_count
            if pages is None and edition == UNIVERSITY:
                pages = version.page_count
            if pages:
                targets[sheet.pk, asset.managed_file_id, edition] = pages

    reports: dict[tuple[UUID, UUID, str], list[tuple[int, int]]] = defaultdict(list)
    if targets:
        if preloaded is not None:
            for key, intervals in preloaded["reports_by_key"].items():
                if key in targets:
                    max_p = targets[key]
                    for first, last in intervals:
                        reports[key].append((max(1, first), min(last, max_p)))
        else:
            reports_query = (
                StudyEvidence.objects.filter(
                    user=user,
                    content_version__learning_object_id__in=sheet_ids,
                    source_file_id__in={file_id for _, file_id, _ in targets},
                    activity="reading",
                    page_start__isnull=False,
                    page_end__isnull=False,
                    created_at__lte=ref_now,
                )
                .exclude(result__has_key="pool_item")
                .values_list(
                    "content_version__learning_object_id",
                    "source_file_id",
                    "edition",
                    "page_start",
                    "page_end",
                )
            )
            for sheet_id, file_id, edition, first, last in reports_query.iterator(chunk_size=1000):
                if (
                    sheet_id is not None
                    and file_id is not None
                    and first is not None
                    and last is not None
                ):
                    key = sheet_id, file_id, edition
                    if key in targets:
                        reports[key].append((max(1, first), min(last, targets[key])))

    coverage_by_sheet: dict[UUID, float] = defaultdict(float)
    for key, intervals in reports.items():
        sheet_id = key[0]
        pages_read = sum(last - first + 1 for first, last in merge_page_intervals(intervals))
        coverage_by_sheet[sheet_id] = max(coverage_by_sheet[sheet_id], pages_read / targets[key])
    read_sheets = {sheet_id for sheet_id, fraction in coverage_by_sheet.items() if fraction > 0}
    verified_covered_sheets = {
        sheet_id for sheet_id, fraction in coverage_by_sheet.items() if fraction >= 1.0
    }
    verified_cov_pct = (
        round(sum(coverage_by_sheet.values()) * 100.0 / total_sheets, 1) if total_sheets else 0.0
    )
    declared_ext_pct = (
        round((len(excluded_sheet_ids) / total_sheets) * 100.0, 1) if total_sheets else 0.0
    )
    active_pass_pct = (
        round((len(passed_active_sheets) / total_sheets) * 100.0, 1) if total_sheets else 0.0
    )

    task_completion_pct = round((pool_done / pool_total) * 100.0, 1) if pool_total else 0.0
    review_health_pct = (
        round(((total_rev - due_rev) / total_rev) * 100.0, 1) if total_rev else 100.0
    )

    mastery_calc = compute_bayesian_mastery(outcomes_all)
    readiness = compute_readiness_score(
        verified_coverage_pct=verified_cov_pct,
        mastery_score=mastery_calc.mastery_score,
        active_study_pass_rate_pct=active_pass_pct,
        review_health_pct=review_health_pct,
    )
    risk = compute_schedule_risk(0.80 if has_rescue else 1.10)

    sheet_state = determine_sheet_state(
        has_reading_evidence=bool(read_sheets),
        reading_complete=verified_cov_pct >= 80.0,
        active_study_passed=bool(passed_active_sheets),
        practice_sample=mastery_calc.sample_size,
        mastery_score=mastery_calc.mastery_score,
    )

    payload = {
        "catalog_subject_id": str(subject.pk),
        "subject_title": subject.title,
        "material_slug": subject.material_slug,
        "sheet_state": sheet_state,
        "task_completion_pct": task_completion_pct,
        "verified_coverage_pct": verified_cov_pct,
        "declared_external_pct": declared_ext_pct,
        "mastery_score": mastery_calc.mastery_score,
        "readiness_score": readiness,
        "schedule_risk": risk,
        "confidence": mastery_calc.confidence,
        "sample_size": mastery_calc.sample_size,
        "student_level": mastery_calc.student_level,
        "breakdown": {
            "total_sheets": total_sheets,
            "verified_sheets": len(verified_covered_sheets),
            "declared_external_sheets": len(excluded_sheet_ids),
            "active_study_passed_sheets": len(passed_active_sheets),
            "due_reviews": due_rev,
        },
    }

    if persist:
        MasterySnapshot.objects.create(
            user=user,
            catalog_subject=subject,
            sheet=None,
            sheet_state=sheet_state,
            task_completion_pct=task_completion_pct,
            verified_coverage_pct=verified_cov_pct,
            declared_external_pct=declared_ext_pct,
            mastery_score=mastery_calc.mastery_score,
            readiness_score=readiness,
            schedule_risk=risk,
            confidence=mastery_calc.confidence,
            sample_size=mastery_calc.sample_size,
            student_level=mastery_calc.student_level,
            breakdown=payload["breakdown"],
        )
    return payload


def _preload_analytics_batch(
    *,
    user: User,
    subjects: list[CatalogSubject],
    sheets_by_subj: dict[UUID, list[LearningObject]],
    ref_now: datetime,
) -> dict[str, Any]:
    """Batch-load all subject analytics inputs in constant queries (eliminating N+1 loops)."""
    from django.db.models import Count, Q

    all_sheets = [s for sheets in sheets_by_subj.values() for s in sheets]
    all_sheet_ids = [s.pk for s in all_sheets]
    all_version_ids = [str(s.published_version_id) for s in all_sheets if s.published_version_id]
    subject_ids = [s.pk for s in subjects]
    source_node_ids = [s.source_node_id for s in subjects if s.source_node_id is not None]

    excluded_sheet_ids = (
        set(
            PlanScopeExclusion.objects.filter(
                plan__user=user,
                sheet_id__in=all_sheet_ids,
                reason=PlanScopeExclusion.Reason.STUDIED_EXTERNALLY,
            )
            .exclude(plan__status=StudyPlan.Status.ARCHIVED)
            .values_list("sheet_id", flat=True)
        )
        if all_sheet_ids
        else set()
    )

    latest_attempts: dict[UUID, tuple[UUID, bool, datetime]] = {}
    if all_sheet_ids:
        for model in (QuestionAnswer, QuestionRetryLog):
            rows = model.objects.filter(
                user=user,
                version__source_learning_object_id__in=all_sheet_ids,
                version_id=F("question__published_version_id"),
                question__retired_at__isnull=True,
                answered_at__lte=ref_now,
            ).values_list(
                "question_id", "version__source_learning_object_id", "is_correct", "answered_at"
            )
            for q_id, sheet_id, correct, answered_at in rows.iterator(chunk_size=1000):
                current = latest_attempts.get(q_id)
                if current is None or answered_at > current[2]:
                    latest_attempts[q_id] = (sheet_id, correct, answered_at)
    attempts_by_sheet: dict[UUID, list[tuple[bool, datetime]]] = defaultdict(list)
    for sheet_id, correct, answered_at in latest_attempts.values():
        attempts_by_sheet[sheet_id].append((correct, answered_at))

    passed_active_sheets = (
        set(
            ActiveStudyAttempt.objects.filter(
                run__user=user,
                run__sheet_id__in=all_sheet_ids,
                submitted_at__lte=ref_now,
                source_evidence__study_source_version__in=all_version_ids,
                kind=ActiveStudyAttempt.Kind.FINAL,
                passed=True,
            ).values_list("run__sheet_id", flat=True)
        )
        if all_sheet_ids and all_version_ids
        else set()
    )

    reports_by_key: dict[tuple[UUID, UUID, str], list[tuple[int, int]]] = defaultdict(list)
    if all_sheet_ids:
        for sheet_id, file_id, edition, first, last in (
            StudyEvidence.objects.filter(
                user=user,
                content_version__learning_object_id__in=all_sheet_ids,
                activity="reading",
                page_start__isnull=False,
                page_end__isnull=False,
                created_at__lte=ref_now,
            )
            .exclude(result__has_key="pool_item")
            .values_list(
                "content_version__learning_object_id",
                "source_file_id",
                "edition",
                "page_start",
                "page_end",
            )
            .iterator(chunk_size=1000)
        ):
            if (
                sheet_id is not None
                and file_id is not None
                and first is not None
                and last is not None
            ):
                reports_by_key[(sheet_id, file_id, edition)].append((first, last))

    pool_counts: dict[UUID, tuple[int, int]] = {}
    if subject_ids:
        for row in (
            TaskPoolItem.objects.filter(user=user, catalog_subject_id__in=subject_ids)
            .exclude(state__in=(TaskPoolItem.State.ARCHIVED, TaskPoolItem.State.DISMISSED))
            .values("catalog_subject_id")
            .annotate(
                total=Count("id"),
                done=Count("id", filter=Q(state=TaskPoolItem.State.COMPLETED)),
            )
        ):
            pool_counts[row["catalog_subject_id"]] = (int(row["total"]), int(row["done"]))

    review_counts: dict[UUID, tuple[int, int]] = {}
    if source_node_ids:
        for row in (
            ReviewItem.objects.filter(user=user, subject_id__in=source_node_ids)
            .values("subject_id")
            .annotate(
                total=Count("id"),
                due=Count(
                    "id",
                    filter=Q(state=ReviewItem.State.ACTIVE, next_review_at__lte=ref_now),
                ),
            )
        ):
            review_counts[row["subject_id"]] = (int(row["total"]), int(row["due"]))

    rescue_subject_ids = (
        set(
            StudyPlan.objects.filter(
                user=user,
                status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
                rescue_active=True,
                scopes__catalog_subject_id__in=subject_ids,
            ).values_list("scopes__catalog_subject_id", flat=True)
        )
        if subject_ids
        else set()
    )

    return {
        "excluded_sheet_ids": excluded_sheet_ids,
        "attempts_by_sheet": attempts_by_sheet,
        "passed_active_sheets": passed_active_sheets,
        "reports_by_key": reports_by_key,
        "pool_counts": pool_counts,
        "review_counts": review_counts,
        "rescue_subject_ids": rescue_subject_ids,
    }


def student_analytics_payload(user: User) -> dict[str, Any]:
    """Read-only analytics payload served by `GET /api/v1/study-plan/v3/analytics`."""
    subjects = list(student_subjects(user).select_related("source_node")[:25])
    sheets_by_subj = published_planning_sheets(user=user, subjects=subjects)
    now = timezone.now()
    preloaded = _preload_analytics_batch(
        user=user,
        subjects=subjects,
        sheets_by_subj=sheets_by_subj,
        ref_now=now,
    )
    subject_rows = [
        compute_subject_mastery_snapshot(
            user=user,
            subject=subj,
            sheets=sheets_by_subj.get(subj.pk, []),
            now=now,
            persist=False,
            preloaded=preloaded,
        )
        for subj in subjects
    ]
    readiness_vals = [
        float(r["readiness_score"]) for r in subject_rows if r["readiness_score"] is not None
    ]
    overall = round(sum(readiness_vals) / len(readiness_vals), 1) if readiness_vals else None
    latest_run = (
        AnalysisRun.objects.filter(
            user=user,
            status__in=(
                AnalysisRun.Status.SUCCEEDED,
                AnalysisRun.Status.FALLBACK,
                AnalysisRun.Status.SKIPPED_UNCHANGED,
            ),
        )
        .order_by("-created_at")
        .first()
    )
    return {
        "subjects": subject_rows,
        "overall_readiness": overall,
        "latest_report": (
            {
                "id": str(latest_run.id),
                "status": latest_run.status,
                "fallback_used": latest_run.fallback_used,
                "output": latest_run.output_json,
                "created_at": latest_run.created_at,
            }
            if latest_run is not None
            else None
        ),
    }
