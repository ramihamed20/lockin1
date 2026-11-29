"""Study Plan 3.0 decomposed workload estimator and Bayesian speed calibrator (SP12).

Strictly separates sheet difficulty (4-level D) from question bank hardness via shrinkage
residual Delta_H (never double-counting), separates U_reading from U_practice with
k-anonymity cohort prior (>=20), and never includes Flash Cards.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from django.db.models import Count, Q

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.content.editions import UNIVERSITY, primary_role
from apps.content.models import CatalogDocument, LearningObject
from apps.content.planning import published_planning_sheets
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready
from apps.questions.models import Question, QuestionVersion

from .models import StudySheetDifficulty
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


def _count_study_days(
    *,
    start: date,
    end: date,
    weekdays: set[int],
    daily_minutes: int,
    weekly_minutes: dict[str, int],
    date_minutes: dict[str, int],
) -> tuple[int, int]:
    """Return `(active_days, total_available_minutes)` over `[start, end]` inclusive."""
    total_days = max(1, (end - start).days + 1)
    active_days = 0
    total_minutes = 0
    for offset in range(total_days):
        day = start + timedelta(days=offset)
        iso = day.isoformat()
        if iso in date_minutes:
            cap = int(date_minutes[iso])
        elif str(day.weekday()) in weekly_minutes:
            cap = int(weekly_minutes[str(day.weekday())])
        elif day.weekday() in weekdays:
            cap = daily_minutes
        else:
            cap = 0
        if cap > 0:
            active_days += 1
            total_minutes += cap
    return active_days, total_minutes


def preview_plan_feasibility(*, user: User, data: dict[str, Any]) -> dict[str, Any]:
    """Bounded-query feasibility preview for wizard/plan creation (<=15 queries)."""
    cfg, _ = active_planner_config(user)
    profile = profile_for(user)
    learning = StudentLearningProfile.objects.filter(user=user).first()
    u_read = learning.u_reading if learning is not None else 1.0
    u_prac = learning.u_practice if learning is not None else 1.0
    u_conf = learning.u_confidence if learning is not None else 0.15

    today = plan_today(profile)
    target_date: date = data["target_date"]
    daily_m = int(data.get("daily_minutes") or profile.daily_minutes)
    edition = str(data.get("edition") or UNIVERSITY)
    include_companion = bool(data.get("include_companion", False))
    scopes_input: list[dict[str, Any]] = list(data.get("scopes") or [])
    excluded_ids = {entry["sheet_id"] for entry in (data.get("exclusions") or [])}

    allowed_subjects = {s.pk: s for s in student_subjects(user).select_related("source_node")}
    selected_subjects = [
        allowed_subjects[s["catalog_subject_id"]]
        for s in scopes_input
        if s["catalog_subject_id"] in allowed_subjects
    ]
    explicit_sheets_by_subj = {
        s["catalog_subject_id"]: set(s.get("sheet_ids") or [])
        for s in scopes_input
        if s.get("sheet_ids")
    }

    sheet_objects: list[LearningObject] = []
    if selected_subjects:
        by_subject = published_planning_sheets(user=user, subjects=selected_subjects)
        for subj in selected_subjects:
            chosen = explicit_sheets_by_subj.get(subj.pk)
            for sheet in by_subject.get(subj.pk, []):
                if sheet.pk in excluded_ids:
                    continue
                if chosen and sheet.pk not in chosen:
                    continue
                sheet_objects.append(sheet)

    available_documents = set(
        CatalogDocument.objects.filter(
            is_active=True,
            edition=edition,
            version_id__in=[sheet.published_version_id for sheet in sheet_objects],
        ).values_list("version_id", "managed_file_id")
    )
    reading_targets = {}
    for sheet in sheet_objects:
        target = reading_target(sheet, edition)
        if target and (sheet.published_version_id, target.file.pk) in available_documents:
            reading_targets[sheet.pk] = target

    sheet_ids = list(reading_targets)
    diff_map = resolve_sheet_difficulty_map(sheet_ids)

    # Single batched aggregation of published questions per sheet & difficulty.
    q_stats: dict[UUID, dict[str, int]] = {}
    if sheet_ids:
        rows = (
            Question.objects.filter(
                published_version__source_learning_object_id__in=sheet_ids,
                workflow_status=Question.WorkflowStatus.PUBLISHED,
                published_version__isnull=False,
                retired_at__isnull=True,
            )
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

    comp_read = 0
    comp_active = 0
    comp_practice = 0
    comp_companion = 0
    for sheet in sheet_objects:
        target = reading_targets.get(sheet.pk)
        if target is None:
            continue
        stats = q_stats.get(sheet.pk, {"normal": 0, "past": 0, "hard": 0, "rated": 0})
        est = estimate_sheet_workload(
            sheet_id=str(sheet.pk),
            pages=target.pages,
            difficulty_level=diff_map.get(sheet.pk, SheetDifficultyProfile.Level.MEDIUM),
            normal_questions=min(stats["normal"], 8),
            past_years_questions=min(stats["past"], 8),
            rated_questions=stats["rated"],
            hard_questions=stats["hard"],
            include_companion=include_companion,
            u_reading=u_read,
            u_practice=u_prac,
            config=cfg,
        )
        comp_read += est.reading_minutes
        comp_active += est.active_study_minutes
        comp_practice += est.normal_questions_minutes + est.past_years_minutes
        comp_companion += est.companion_minutes

    # The current curriculum produces executable reading and practice tasks.
    # Reserve final/review time only when those activities join the generated inventory.
    total_required = comp_read + comp_active + comp_practice + comp_companion
    low_m, high_m, conf_label = estimate_range_from_confidence(total_required, u_conf)

    weekdays_set = set(int(w) for w in profile.weekdays)
    active_days, available_minutes = _count_study_days(
        start=today,
        end=max(today, target_date),
        weekdays=weekdays_set,
        daily_minutes=daily_m,
        weekly_minutes=dict(profile.weekly_minutes or {}),
        date_minutes=dict(profile.date_minutes or {}),
    )
    ratio = round(available_minutes / max(1, total_required), 3) if total_required > 0 else 1.0
    rescue_enter = float(cfg.get("rescue_enter_feasibility", 0.90))
    recommended_daily = min(
        DAILY_WARNING_MINUTES,
        max(15, round(total_required / max(1, active_days))),
    )
    return {
        "edition": edition,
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
            "final_review": 0,
            "review": 0,
            "companion_optional": comp_companion,
        },
        "calibration": {
            "u_reading": u_read,
            "u_practice": u_prac,
            "u_confidence": u_conf,
        },
        "feasibility_ratio": ratio,
        "rescue_recommended": ratio < rescue_enter,
        # Never auto-suggest > 8 hours (480m/day).
        "suggested_daily_minutes": recommended_daily,
        "warning_over_8h": daily_m > DAILY_WARNING_MINUTES,
    }
