"""SQL-indexed stratified question sampler scaling past 100,000 questions (SP19).

Uses composite index `qver_sampler_strat_idx (source_learning_object, source_kind, difficulty, id)`
and anti-join against `QuestionAnswer(user, question)` — zero `order_by("?")` table scans.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db.models import Exists, OuterRef

from apps.accounts.models import User
from apps.questions.models import Question, QuestionAnswer, QuestionVersion

from .v3_services import active_planner_config

DEFAULT_MIX_BY_LEVEL: dict[str, dict[str, float]] = {
    "weak": {"easy": 0.60, "medium": 0.30, "hard": 0.10},
    "average": {"easy": 0.25, "medium": 0.50, "hard": 0.25},
    "good": {"easy": 0.10, "medium": 0.40, "hard": 0.50},
    "excellent": {"easy": 0.05, "medium": 0.25, "hard": 0.70},
}


@dataclass(frozen=True)
class SampledBatch:
    question_ids: tuple[str, ...]
    question_version_ids: dict[str, str]
    counts_by_difficulty: dict[str, int]
    counts_by_source: dict[str, int]
    requested: int
    shortfall_redistributed: bool


def _allocate_counts(total: int, weights: dict[str, float]) -> dict[str, int]:
    """Largest-remainder deterministic integer allocation summing to `total`."""
    if total <= 0:
        return {"easy": 0, "medium": 0, "hard": 0}
    raw = {k: total * float(weights.get(k, 0.0)) for k in ("easy", "medium", "hard")}
    floors = {k: int(v) for k, v in raw.items()}
    rem = total - sum(floors.values())
    order = sorted(
        ("easy", "medium", "hard"),
        key=lambda k: (-(raw[k] - floors[k]), k),
    )
    for key in order[: max(0, rem)]:
        floors[key] += 1
    return floors


def sample_stratified_questions(
    *,
    user: User,
    sheet_id: UUID,
    batch_size: int = 20,
    student_level: str = "average",
    rescue_mode: bool = False,
    prefer_past_years: bool = True,
    exclude_answered: bool = True,
    exclude_ids: set[UUID] | None = None,
    config: dict[str, Any] | None = None,
    source_kind: str | None = None,
) -> SampledBatch:
    """Sample up to `batch_size` published questions for a sheet using indexed SQL queries."""
    cfg = config or active_planner_config(user)[0]
    mix_map = cfg.get("question_mix_by_level", DEFAULT_MIX_BY_LEVEL)
    weights = mix_map.get(student_level, DEFAULT_MIX_BY_LEVEL["average"])
    past_share = float(
        cfg.get("past_years_rescue_share", 0.75)
        if rescue_mode
        else cfg.get("past_years_min_share", 0.50)
    )
    target = max(1, min(100, int(batch_size)))
    excluded = set(exclude_ids or ())

    base_qs = Question.objects.filter(
        workflow_status=Question.WorkflowStatus.PUBLISHED,
        retired_at__isnull=True,
        published_version__isnull=False,
        published_version__source_learning_object_id=sheet_id,
    )
    if source_kind is not None:
        base_qs = base_qs.filter(published_version__source_kind=source_kind)
    if exclude_answered:
        answered_subquery = QuestionAnswer.objects.filter(user=user, question_id=OuterRef("pk"))
        base_qs = base_qs.annotate(_answered=Exists(answered_subquery)).filter(_answered=False)
    if excluded:
        base_qs = base_qs.exclude(pk__in=excluded)

    selected: list[UUID] = []
    version_ids: dict[str, str] = {}
    seen: set[UUID] = set()
    counts_diff: dict[str, int] = {"easy": 0, "medium": 0, "hard": 0}
    counts_src: dict[str, int] = {"exam": 0, "ai-sheet": 0, "lab": 0, "other": 0}
    shortfall = False

    def _pull_bucket(
        *,
        limit: int,
        difficulty: str | None = None,
        source_kind: str | None = None,
    ) -> int:
        if limit <= 0:
            return 0
        qs = base_qs
        if difficulty is not None:
            qs = qs.filter(published_version__difficulty=difficulty)
        if source_kind is not None:
            qs = qs.filter(published_version__source_kind=source_kind)
        if seen:
            qs = qs.exclude(pk__in=seen)
        # Indexed scan on QuestionVersion(source_learning_object, source_kind, difficulty, id)
        rows = list(
            qs.order_by("published_version_id").values_list(
                "id",
                "published_version_id",
                "published_version__difficulty",
                "published_version__source_kind",
            )[:limit]
        )
        for qid, version_id, diff, src in rows:
            if qid in seen:
                continue
            seen.add(qid)
            selected.append(qid)
            version_ids[str(qid)] = str(version_id)
            counts_diff[str(diff)] = counts_diff.get(str(diff), 0) + 1
            counts_src[str(src)] = counts_src.get(str(src), 0) + 1
        return len(rows)

    # Phase 1: Past-years exams stratified by target difficulty mix.
    past_target = round(target * past_share) if prefer_past_years else 0
    if past_target > 0:
        past_alloc = _allocate_counts(past_target, weights)
        for diff in ("easy", "medium", "hard"):
            got = _pull_bucket(
                limit=past_alloc[diff],
                difficulty=diff,
                source_kind=QuestionVersion.SourceKind.EXAM,
            )
            if got < past_alloc[diff]:
                shortfall = True
        # Top up remaining past-years quota from any difficulty of past exams.
        rem_past = past_target - len(selected)
        if rem_past > 0:
            _pull_bucket(limit=rem_past, source_kind=QuestionVersion.SourceKind.EXAM)

    # Phase 2: Fill remaining batch by target difficulty mix across all sheet sources.
    total_alloc = _allocate_counts(target, weights)
    for diff in ("easy", "medium", "hard"):
        need = max(0, total_alloc[diff] - counts_diff.get(diff, 0))
        if need > 0 and len(selected) < target:
            got = _pull_bucket(limit=min(need, target - len(selected)), difficulty=diff)
            if got < need:
                shortfall = True

    # Phase 3: Shortfall redistribution — pull any remaining unanswered questions on this sheet.
    if len(selected) < target:
        shortfall = True
        _pull_bucket(limit=target - len(selected))

    return SampledBatch(
        question_ids=tuple(str(qid) for qid in selected),
        question_version_ids=version_ids,
        counts_by_difficulty=counts_diff,
        counts_by_source=counts_src,
        requested=target,
        shortfall_redistributed=shortfall,
    )
