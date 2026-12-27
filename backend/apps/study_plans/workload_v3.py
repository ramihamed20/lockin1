"""Study Plan 3.0 decomposed workload estimator and Bayesian speed calibrator (SP12).

Strictly separates sheet difficulty (4-level D) from question bank hardness via shrinkage
residual Delta_H (never double-counting), separates U_reading from U_practice with
k-anonymity cohort prior (>=20), and never includes Flash Cards.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from math import ceil
from typing import Any
from uuid import UUID

from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import Count, Exists, OuterRef, Q, Subquery
from django.db.models.functions import JSONObject
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.content.editions import UNIVERSITY, primary_role
from apps.content.models import CatalogDocument, LearningObject, StudyAssistanceIdea
from apps.content.planning import published_planning_sheets, sheet_matches_exam
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready
from apps.focus.planning import published_checkpoint_targets
from apps.questions.models import Question, QuestionAnswer, QuestionVersion

from .curriculum_sources_v3 import (
    available_mastery_quizzes,
    due_review_items,
    mastery_quiz_minutes,
    unattempted_written_questions,
)
from .learning_snapshot import (
    exam_plan_default_scopes,
    exam_plan_target_date,
    student_exam_periods,
    student_exam_schedules,
)
from .models import StudySheetDifficulty
from .scheduler_v3 import build_horizon_capacities
from .services import plan_today, profile_for
from .v3_models import (
    SheetDifficultyProfile,
    StudentLearningProfile,
    map_legacy_difficulty,
)
from .v3_services import (
    DAILY_WARNING_MINUTES,
    active_planner_config,
)


@dataclass(frozen=True)
class ReadingTarget:
    file: ManagedFile
    pages: int


def reading_target(sheet: LearningObject, edition: str) -> ReadingTarget | None:
    version = sheet.published_version
    if version is None:
        return None
    role = primary_role(edition)
    asset = next((asset for asset in version.assets.all() if asset.role == role), None)
    if asset is None or not managed_file_delivery_ready(asset.managed_file):
        return None
    pages = asset.managed_file.pdf_page_count
    if pages is None and edition == UNIVERSITY:
        pages = version.page_count
    return ReadingTarget(asset.managed_file, pages) if pages else None


@dataclass(frozen=True)
class SheetWorkloadBreakdown:
    sheet_id: str
    difficulty_level: str
    difficulty_factor: float
    delta_h: float
    effective_difficulty: float
    reading_minutes: int
    active_study_minutes: int
    normal_questions_minutes: int
    past_years_minutes: int
    written_minutes: int
    companion_minutes: int
    total_minutes: int


@dataclass(frozen=True)
class WorkloadEstimate:
    total_minutes: int
    low_minutes: int
    high_minutes: int
    confidence: str
    u_reading: float
    u_practice: float
    components: dict[str, int]


def compute_residual_delta_h(
    *,
    difficulty_level: str,
    hard_question_count: int,
    rated_question_count: int,
    config: dict[str, Any],
) -> float:
    """Compute shrinkage-bounded residual Delta_H without double-counting sheet difficulty."""
    if rated_question_count <= 0:
        return 0.0
    expected_map = config.get("expected_hard_ratio", {})
    expected_hard = float(expected_map.get(difficulty_level, 0.25))
    alpha = float(config.get("alpha_residual_h", 0.35))
    min_rated = max(1, int(config.get("min_rated_questions_for_h", 10)))

    actual_hard = max(0.0, min(1.0, hard_question_count / rated_question_count))
    shrink = rated_question_count / (rated_question_count + min_rated)
    raw = alpha * shrink * (actual_hard - expected_hard)
    return round(max(-0.15, min(0.35, raw)), 4)


def bayesian_speed_multiplier(
    *,
    observed_ratios: list[float],
    cohort_prior: float | None = None,
    cohort_sample_size: int = 0,
    config: dict[str, Any],
) -> tuple[float, float]:
    """Return `(u_multiplier, confidence)` using shrinkage toward cohort/neutral prior."""
    k_anon = int(config.get("cohort_k_anonymity_min", 20))
    prior_weight = float(config.get("bayesian_prior_weight_k", 5.0))
    bounds = config.get("u_bounds", {"min": 0.55, "max": 1.85})
    u_min = float(bounds.get("min", 0.55))
    u_max = float(bounds.get("max", 1.85))

    prior = (
        float(cohort_prior) if cohort_prior is not None and cohort_sample_size >= k_anon else 1.0
    )
    cleaned = [max(u_min, min(u_max, float(r))) for r in observed_ratios if r > 0]
    n = len(cleaned)
    posterior = (prior_weight * prior + sum(cleaned)) / (prior_weight + n)
    clamped = round(max(u_min, min(u_max, posterior)), 4)
    confidence = round(min(0.95, 0.15 + 0.80 * (n / (n + prior_weight))), 3)
    return clamped, confidence


def estimate_sheet_workload(
    *,
    sheet_id: str,
    pages: int,
    difficulty_level: str,
    active_questions: int = 0,
    normal_questions: int = 0,
    past_years_questions: int = 0,
    written_questions: int = 0,
    rated_questions: int = 0,
    hard_questions: int = 0,
    companion_cards: int = 0,
    include_companion: bool = False,
    u_reading: float = 1.0,
    u_practice: float = 1.0,
    config: dict[str, Any] | None = None,
) -> SheetWorkloadBreakdown:
    """Compute decomposed minutes for a single sheet across all non-flashcard activities."""
    cfg = config or active_planner_config()[0]
    factors = cfg.get("difficulty_factors", {})
    base = cfg.get("base_minutes", {})

    d_factor = float(factors.get(difficulty_level, 1.0))
    delta_h = compute_residual_delta_h(
        difficulty_level=difficulty_level,
        hard_question_count=hard_questions,
        rated_question_count=rated_questions,
        config=cfg,
    )
    d_eff = max(0.55, min(2.10, d_factor + delta_h))

    w_read = round(max(0, pages) * float(base.get("page", 4.5)) * d_factor * u_reading)
    w_active = round(
        max(0, active_questions)
        * float(base.get("active_question", 1.8))
        * (1.0 + 0.5 * (d_factor - 1.0))
        * u_practice
    )
    w_normal = round(
        max(0, normal_questions) * float(base.get("practice_question", 2.2)) * d_eff * u_practice
    )
    w_past = round(
        max(0, past_years_questions)
        * float(base.get("practice_question", 2.2))
        * d_eff
        * u_practice
    )
    w_written = round(
        max(0, written_questions) * float(base.get("written_question", 4.0)) * d_eff * u_practice
    )
    w_companion = (
        round(max(0, companion_cards) * float(base.get("companion_card", 1.5)))
        if include_companion
        else 0
    )
    total = w_read + w_active + w_normal + w_past + w_written + w_companion
    return SheetWorkloadBreakdown(
        sheet_id=sheet_id,
        difficulty_level=difficulty_level,
        difficulty_factor=round(d_factor, 3),
        delta_h=delta_h,
        effective_difficulty=round(d_eff, 3),
        reading_minutes=w_read,
        active_study_minutes=w_active,
        normal_questions_minutes=w_normal,
        past_years_minutes=w_past,
        written_minutes=w_written,
        companion_minutes=w_companion,
        total_minutes=total,
    )


def estimate_range_from_confidence(total_minutes: int, u_confidence: float) -> tuple[int, int, str]:
    """Return `(low, high, confidence_label)` reflecting calibration uncertainty."""
    if u_confidence < 0.35:
        spread = 0.25
        label = "low"
    elif u_confidence < 0.70:
        spread = 0.16
        label = "medium"
    else:
        spread = 0.10
        label = "high"
    low = max(0, round(total_minutes * (1.0 - spread)))
    high = max(low, round(total_minutes * (1.0 + spread)))
    return low, high, label


def resolve_sheet_difficulty_map(sheet_ids: list[UUID]) -> dict[UUID, str]:
    """Batch-resolve 4-level sheet difficulty with legacy and medium fallback."""
    if not sheet_ids:
        return {}
    result: dict[UUID, str] = {}
    v3_rows = SheetDifficultyProfile.objects.filter(
        sheet_id__in=sheet_ids, content_version__isnull=True
    ).values_list("sheet_id", "level")
    for sid, level in v3_rows:
        result[sid] = str(level)

    missing = [sid for sid in sheet_ids if sid not in result]
    if missing:
        legacy_rows = StudySheetDifficulty.objects.filter(sheet_id__in=missing).values_list(
            "sheet_id", "level"
        )
        for sid, level_int in legacy_rows:
            result[sid] = map_legacy_difficulty(int(level_int))

    for sid in sheet_ids:
        result.setdefault(sid, SheetDifficultyProfile.Level.MEDIUM)
    return result


def preview_plan_feasibility(*, user: User, data: dict[str, Any]) -> dict[str, Any]:
    """Estimate workload from the published activities available to the student."""
    cfg, _ = active_planner_config(user)
    profile = profile_for(user)
    learning = StudentLearningProfile.objects.filter(user=user).first()
    u_read = learning.u_reading if learning is not None else 1.0
    u_prac = learning.u_practice if learning is not None else 1.0
    u_conf = learning.u_confidence if learning is not None else 0.15

    # Use the wizard's unsaved draft, without persisting preferences.
    # Legacy callers can continue to submit daily_minutes at the top level.
    draft = data.get("availability") or {}
    for field in (
        "daily_minutes",
        "weekdays",
        "weekly_minutes",
        "date_minutes",
        "timezone",
        "post_exam_study_enabled",
        "post_exam_capacity_pct",
    ):
        if field in draft:
            setattr(profile, field, draft[field])
    today = plan_today(profile)
    target_date: date | None = data.get("target_date")
    daily_m = int(draft.get("daily_minutes", data.get("daily_minutes") or profile.daily_minutes))
    edition = str(data.get("edition") or UNIVERSITY)
    include_companion = bool(data.get("include_companion", False))
    scopes_input: list[dict[str, Any]] = list(data.get("scopes") or [])
    excluded_ids = {entry["sheet_id"] for entry in (data.get("exclusions") or [])}
    exam_deadlines: dict[UUID, date] = {}
    exam_capacity_pct: dict[date, int] = {}
    fallback_exam_deadline: date | None = None
    period = None
    if period_id := data.get("exam_period_id"):
        period = student_exam_periods(user=user).filter(pk=period_id).first()
        if period is None:
            raise ValidationError({"exam_period_id": "Exam period is not available for you."})
        schedules = student_exam_schedules(user=user, period=period)
        target_date = exam_plan_target_date(period, schedules)
        scopes_input = scopes_input or exam_plan_default_scopes(user=user, period=period)
        fallback_exam_deadline = period.starts_on - timedelta(days=1)
        for exam in schedules:
            day = exam.scheduled_on
            exam_deadlines.setdefault(exam.subject_id, day - timedelta(days=1))
            post_exam_capacity = (
                profile.post_exam_capacity_pct
                if profile.post_exam_study_enabled and exam.ends_at is not None
                else 0
            )
            exam_capacity_pct[day] = min(exam_capacity_pct.get(day, 100), post_exam_capacity)
    if target_date is None:
        raise ValidationError({"target_date": "Choose a date or exam period."})

    if target_date < today:
        raise ValidationError({"target_date": "Target date must be today or later."})
    scopes = {scope["catalog_subject_id"]: scope for scope in scopes_input}
    written_counts = (
        unattempted_written_questions(user)
        .filter(subject_id=OuterRef("pk"))
        .order_by()
        .values("subject_id")
        .annotate(total=Count("id"))
        .values("total")
    )
    mastery_quizzes = (
        available_mastery_quizzes(user)
        .filter(published_version__academic_node_id=OuterRef("source_node_id"))
        .order_by()
        .values(
            preview=JSONObject(
                duration="published_version__duration_seconds",
                questions="published_version__question_count",
                closes="published_version__available_until",
            )
        )
    )
    due_reviews = (
        due_review_items(user)
        .filter(subject_id=OuterRef("source_node_id"))
        .values(preview=JSONObject(due="next_review_at", id="pk"))[:80]
    )
    selected_subjects = list(
        student_subjects(user)
        .filter(pk__in=scopes)
        .select_related("source_node")
        .annotate(
            preview_written=Subquery(written_counts),
            preview_quizzes=ArraySubquery(mastery_quizzes),
            preview_reviews=ArraySubquery(due_reviews),
        )
    )
    if set(scopes) - {subject.pk for subject in selected_subjects}:
        raise ValidationError({"scopes": "Choose subjects available to your account."})
    subject_deadlines = {
        subject.pk: min(
            target_date,
            scopes[subject.pk].get("subject_deadline") or target_date,
            exam_deadlines.get(subject.pk, fallback_exam_deadline or target_date),
        )
        for subject in selected_subjects
    }

    sheet_objects: dict[UUID, LearningObject] = {}
    sheet_deadlines: dict[UUID, date] = {}
    if selected_subjects:
        by_subject = published_planning_sheets(user=user, subjects=selected_subjects)
        for subj in selected_subjects:
            scope = scopes[subj.pk]
            chosen = set(scope.get("sheet_ids") or [])
            for sheet in by_subject.get(subj.pk, []):
                if not sheet_matches_exam(sheet, period.kind if period else None):
                    continue
                if sheet.pk in excluded_ids:
                    continue
                if sheet.pk not in chosen and (
                    chosen or not scope.get("include_future_sheets", True)
                ):
                    continue
                sheet_objects[sheet.pk] = sheet
                deadline = subject_deadlines[subj.pk]
                sheet_deadlines[sheet.pk] = min(deadline, sheet_deadlines.get(sheet.pk, deadline))

    available_documents = set(
        CatalogDocument.objects.filter(
            is_active=True,
            edition=edition,
            version_id__in=[sheet.published_version_id for sheet in sheet_objects.values()],
        ).values_list("version_id", "managed_file_id")
    )
    reading_targets = {}
    for sheet in sheet_objects.values():
        target = reading_target(sheet, edition)
        if target and (sheet.published_version_id, target.file.pk) in available_documents:
            reading_targets[sheet.pk] = target

    sheet_ids = list(reading_targets)
    diff_map = resolve_sheet_difficulty_map(sheet_ids)

    # Single batched aggregation of published questions per sheet & difficulty.
    q_stats: dict[UUID, dict[str, int]] = {}
    if sheet_ids:
        answered = QuestionAnswer.objects.filter(user=user, question_id=OuterRef("pk"))
        rows = (
            Question.objects.filter(
                published_version__source_learning_object_id__in=sheet_ids,
                workflow_status=Question.WorkflowStatus.PUBLISHED,
                published_version__isnull=False,
                retired_at__isnull=True,
            )
            .filter(~Exists(answered))
            .values("published_version__source_learning_object_id")
            .annotate(
                normal=Count(
                    "id",
                    filter=Q(published_version__source_kind=QuestionVersion.SourceKind.AI_SHEET),
                ),
                past=Count(
                    "id", filter=Q(published_version__source_kind=QuestionVersion.SourceKind.EXAM)
                ),
                hard=Count(
                    "id", filter=Q(published_version__difficulty=QuestionVersion.Difficulty.HARD)
                ),
                rated=Count(
                    "id", filter=Q(published_version__difficulty__in=("easy", "medium", "hard"))
                ),
            )
        )
        for row in rows:
            sid = row["published_version__source_learning_object_id"]
            if sid is not None:
                q_stats[sid] = {
                    "normal": int(row["normal"]),
                    "past": int(row["past"]),
                    "hard": int(row["hard"]),
                    "rated": int(row["rated"]),
                }

    checkpoint_parts = published_checkpoint_targets(
        sheets=[sheet_objects[sid] for sid in reading_targets], edition=edition
    )
    companion_versions = (
        set(
            StudyAssistanceIdea.objects.filter(
                source_version_id__in=[
                    sheet_objects[sid].published_version_id for sid in reading_targets
                ],
                edition=edition,
                view="study",
                is_published=True,
            )
            .order_by()
            .values_list("source_version_id", flat=True)
            .distinct()
        )
        if include_companion and reading_targets
        else set()
    )
    minutes_by_deadline: dict[date, int] = defaultdict(int)
    comp_read = 0
    comp_active = 0
    comp_practice = 0
    comp_companion = 0
    for sheet_id, target in reading_targets.items():
        sheet = sheet_objects[sheet_id]
        stats = q_stats.get(sheet.pk, {"normal": 0, "past": 0, "hard": 0, "rated": 0})
        difficulty = diff_map.get(sheet.pk, SheetDifficultyProfile.Level.MEDIUM)
        est = estimate_sheet_workload(
            sheet_id=str(sheet.pk),
            pages=target.pages,
            difficulty_level=difficulty,
            normal_questions=min(stats["normal"], 8),
            past_years_questions=min(stats["past"], 8),
            rated_questions=stats["rated"],
            hard_questions=stats["hard"],
            u_reading=u_read,
            u_practice=u_prac,
            config=cfg,
        )
        # Match the scheduler's whole-page minimum rather than advertising
        # fractional study minutes that cannot become persisted tasks.
        read_minutes = target.pages * max(5, ceil(est.reading_minutes / target.pages))
        comp_read += read_minutes
        practice = sum(
            max(5, minutes)
            for kind, minutes in (
                ("normal", est.normal_questions_minutes),
                ("past", est.past_years_minutes),
            )
            if stats[kind]
        )
        comp_practice += practice
        active = sum(
            max(
                5,
                estimate_sheet_workload(
                    sheet_id=str(sheet.pk),
                    pages=0,
                    difficulty_level=difficulty,
                    active_questions=part["question_count"],
                    u_practice=u_prac,
                    config=cfg,
                ).active_study_minutes,
            )
            for part in checkpoint_parts.get(sheet.pk, [])
            if 1 <= part["start_page"] <= part["end_page"] <= target.pages
        )
        comp_active += active
        companion = 5 if sheet.published_version_id in companion_versions else 0
        comp_companion += companion
        minutes_by_deadline[sheet_deadlines[sheet.pk]] += read_minutes + practice + active

    comp_written = 0
    comp_exam = 0
    reviews: list[tuple[str, str, date]] = []
    seen_nodes: set[UUID] = set()
    for subject in sorted(selected_subjects, key=lambda item: subject_deadlines[item.pk]):
        deadline = subject_deadlines[subject.pk]
        if written := getattr(subject, "preview_written", None):
            minutes = max(5, min(3, written) * 4)
            minutes_by_deadline[deadline] += minutes
            comp_written += minutes
        if subject.source_node_id is None or subject.source_node_id in seen_nodes:
            continue
        seen_nodes.add(subject.source_node_id)
        for quiz in subject.preview_quizzes:
            closes = parse_datetime(quiz["closes"]) if quiz["closes"] else None
            quiz_deadline = (
                min(deadline, timezone.localdate(closes) - timedelta(days=1))
                if closes
                else deadline
            )
            minutes = mastery_quiz_minutes(quiz["duration"], quiz["questions"])
            minutes_by_deadline[quiz_deadline] += minutes
            comp_exam += minutes
        reviews.extend((item["due"], item["id"], deadline) for item in subject.preview_reviews)

    comp_review = 0
    review_minutes = max(1, round(float(cfg["base_minutes"]["review_item"])))
    for _, _, deadline in sorted(reviews)[:80]:
        minutes_by_deadline[deadline] += review_minutes
        comp_review += review_minutes

    total_required = sum(minutes_by_deadline.values())
    low_m, high_m, conf_label = estimate_range_from_confidence(total_required, u_conf)

    # Materialize the same calendar rules used by the real scheduler once.
    # Prefix totals make each subject deadline check O(1), even across a full year.
    calendar = build_horizon_capacities(
        start=today,
        end=min(target_date, today + timedelta(days=365)),
        weekdays=list(profile.weekdays),
        daily_minutes=daily_m,
        weekly_minutes=profile.weekly_minutes or {},
        date_minutes=profile.date_minutes or {},
    )
    prefix_minutes = [0]
    prefix_days = [0]
    for day_capacity in calendar:
        effective = round(day_capacity.minutes * exam_capacity_pct.get(day_capacity.day, 100) / 100)
        prefix_minutes.append(prefix_minutes[-1] + effective)
        prefix_days.append(prefix_days[-1] + int(effective > 0))

    def capacity_through(end: date) -> tuple[int, int]:
        idx = max(0, min(len(calendar), (end - today).days + 1))
        return prefix_days[idx], prefix_minutes[idx]

    active_days, available_minutes = capacity_through(target_date)
    ratio = available_minutes / total_required if total_required else 1.0
    due_minutes = 0
    shortfall = max(0, total_required - available_minutes)
    suggested = ceil(total_required / max(1, active_days))
    for deadline, required in sorted(minutes_by_deadline.items()):
        due_minutes += required
        if due_minutes:
            days_to_deadline, capacity = capacity_through(deadline)
            ratio = min(ratio, capacity / due_minutes)
            shortfall = max(shortfall, due_minutes - capacity)
            suggested = max(suggested, ceil(due_minutes / max(1, days_to_deadline)))
    ratio = round(ratio, 3)
    recommended_daily = min(DAILY_WARNING_MINUTES, max(15, suggested))
    return {
        "edition": edition,
        "target_date": target_date,
        "sheets_count": len(reading_targets),
        "unavailable_sheets_count": len(sheet_objects) - len(reading_targets),
        "excluded_sheets_count": len(excluded_ids),
        "days_available": active_days,
        "daily_minutes": daily_m,
        "available_minutes": available_minutes,
        "estimated_required_minutes": total_required,
        "estimate_range": {"low": low_m, "high": high_m, "confidence": conf_label},
        "components": {
            "reading": comp_read,
            "active_study": comp_active,
            "practice": comp_practice,
            "written": comp_written,
            "final_review": comp_exam,
            "review": comp_review,
            "companion_optional": comp_companion,
        },
        "calibration": {
            "u_reading": u_read,
            "u_practice": u_prac,
            "u_confidence": u_conf,
        },
        "feasibility_ratio": ratio,
        "rescue_recommended": shortfall > 0,
        "estimated_shortfall_minutes": shortfall,
        "estimate_only": True,
        # Never auto-suggest > 8 hours (480m/day).
        "suggested_daily_minutes": recommended_daily,
        "warning_over_8h": daily_m > DAILY_WARNING_MINUTES,
    }
