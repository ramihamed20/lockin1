"""Versioned spaced-repetition engine interface, FSRS-5 scheduler & shadow evaluation.

Provides a deterministic, zero-external-dependency scheduling interface so Lock-in
can shadow-evaluate FSRS-5 against the existing fixed-interval ladder without
mutating existing student schedules until owner activation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Protocol

# Published FSRS-5 default weights (w0..w18) from open-spaced-repetition/fsrs4anki.
FSRS5_DEFAULT_WEIGHTS: tuple[float, ...] = (
    0.40255,
    1.18385,
    3.173,
    15.69105,
    7.1949,
    0.5345,
    1.4604,
    0.0046,
    1.54575,
    0.1192,
    1.01925,
    1.9395,
    0.11,
    0.29605,
    2.2698,
    0.2315,
    2.9898,
    0.51655,
    0.6621,
)

# Power-law forgetting curve constants: R(t, S) = (1 + FACTOR * t / S) ** DECAY
FSRS5_DECAY = -0.5
FSRS5_FACTOR = 19.0 / 81.0

LEGACY_LADDER_DAYS: dict[int, int] = {0: 0, 1: 7, 2: 14, 3: 30, 4: 90}


@dataclass(frozen=True)
class MemoryCardState:
    """Version-agnostic per-item memory state (compatible with legacy ReviewItem)."""

    mastery_level: int = 0
    stability_days: float = 0.0
    difficulty: float = 5.0
    reps: int = 0
    lapses: int = 0
    last_reviewed_at: datetime | None = None


@dataclass(frozen=True)
class ReviewOutcome:
    """Observed recall outcome from Review Bank, Daily Review, or Weekly Recall."""

    was_correct: bool
    confidence: str = "confident"  # "confident" | "unsure"
    active_seconds: int = 15

    def fsrs_rating(self) -> int:
        """Map Lock-in binary correctness + confidence onto FSRS 1..4 scale."""
        if not self.was_correct:
            return 1  # Again
        if self.confidence == "unsure":
            return 2  # Hard
        if self.active_seconds <= 8:
            return 4  # Easy
        return 3  # Good


@dataclass(frozen=True)
class ScheduleDecision:
    """Output of a single scheduling step."""

    engine_version: str
    next_state: MemoryCardState
    interval_days: float
    next_review_at: datetime
    retrievability_at_review: float


class SpacedRepetitionEngine(Protocol):
    version: str

    def retrievability(self, state: MemoryCardState, *, now: datetime) -> float: ...

    def schedule(
        self,
        state: MemoryCardState,
        outcome: ReviewOutcome,
        *,
        now: datetime,
        exam_date: date | None = None,
    ) -> ScheduleDecision: ...


def fsrs5_retrievability(elapsed_days: float, stability_days: float) -> float:
    """Strictly decreasing FSRS-5 power-law forgetting curve in (0, 1]."""
    if stability_days <= 0.0:
        return 0.0
    t = max(0.0, elapsed_days)
    return float((1.0 + FSRS5_FACTOR * (t / stability_days)) ** FSRS5_DECAY)


def _clamp_exam_horizon(interval_days: float, *, now: datetime, exam_date: date | None) -> float:
    if exam_date is None:
        return interval_days
    days_until = (exam_date - now.date()).days
    if days_until <= 1:
        return min(interval_days, 1.0)
    horizon_cap = max(1.0, math.floor(0.45 * days_until))
    return min(interval_days, horizon_cap, float(days_until - 1))


class LegacyLadderEngine:
    """Models Lock-in's existing fixed-interval mastery ladder (legacy_v1)."""

    version = "legacy_v1"

    def retrievability(self, state: MemoryCardState, *, now: datetime) -> float:
        if state.last_reviewed_at is None:
            return 0.0
        elapsed = max(0.0, (now - state.last_reviewed_at).total_seconds() / 86400.0)
        approx_s = max(1.0, float(LEGACY_LADDER_DAYS.get(state.mastery_level, 7) or 1))
        return fsrs5_retrievability(elapsed, approx_s)

    def schedule(
        self,
        state: MemoryCardState,
        outcome: ReviewOutcome,
        *,
        now: datetime,
        exam_date: date | None = None,
    ) -> ScheduleDecision:
        r = self.retrievability(state, now=now) if state.last_reviewed_at else 1.0
        if outcome.was_correct:
            next_level = min(4, max(1, state.mastery_level) + 1)
            interval = float(LEGACY_LADDER_DAYS[next_level])
            next_state = MemoryCardState(
                mastery_level=next_level,
                stability_days=interval,
                difficulty=state.difficulty,
                reps=state.reps + 1,
                lapses=state.lapses,
                last_reviewed_at=now,
            )
        else:
            interval = 0.0
            next_state = MemoryCardState(
                mastery_level=0,
                stability_days=0.4,
                difficulty=min(10.0, state.difficulty + 0.8),
                reps=state.reps + 1,
                lapses=state.lapses + 1,
                last_reviewed_at=now,
            )
        return ScheduleDecision(
            engine_version=self.version,
            next_state=next_state,
            interval_days=interval,
            next_review_at=now + timedelta(days=interval),
            retrievability_at_review=round(r, 4),
        )


class Fsrs5Engine:
    """Lightweight deterministic FSRS-5 scheduler with exam-horizon clamping."""

    version = "fsrs5_v1"

    def __init__(
        self,
        *,
        weights: tuple[float, ...] = FSRS5_DEFAULT_WEIGHTS,
        desired_retention: float = 0.90,
        max_interval_days: float = 180.0,
    ) -> None:
        self.w = weights
        self.desired_retention = max(0.70, min(0.97, desired_retention))
        self.max_interval_days = max_interval_days

    def retrievability(self, state: MemoryCardState, *, now: datetime) -> float:
        if state.last_reviewed_at is None or state.stability_days <= 0.0:
            return 0.0
        elapsed = max(0.0, (now - state.last_reviewed_at).total_seconds() / 86400.0)
        return fsrs5_retrievability(elapsed, state.stability_days)

    def _next_interval(self, stability_days: float) -> float:
        factor = (self.desired_retention ** (1.0 / FSRS5_DECAY) - 1.0) / FSRS5_FACTOR
        raw = stability_days * factor
        return max(1.0, min(self.max_interval_days, round(raw, 2)))

    def _init_difficulty(self, rating: int) -> float:
        d0 = self.w[4] - math.exp(self.w[5] * (rating - 1)) + 1.0
        return max(1.0, min(10.0, d0))

    def _next_difficulty(self, d: float, rating: int) -> float:
        delta = -self.w[6] * (rating - 3)
        d_next = d + delta * ((10.0 - d) / 9.0)
        # Mean reversion toward D0(4)
        d0_easy = self._init_difficulty(4)
        d_reverted = self.w[7] * d0_easy + (1.0 - self.w[7]) * d_next
        return max(1.0, min(10.0, d_reverted))

    def schedule(
        self,
        state: MemoryCardState,
        outcome: ReviewOutcome,
        *,
        now: datetime,
        exam_date: date | None = None,
    ) -> ScheduleDecision:
        rating = outcome.fsrs_rating()
        if state.reps == 0 or state.stability_days <= 0.0:
            s_next = max(0.1, self.w[rating - 1])
            d_next = self._init_difficulty(rating)
            r = 1.0
        else:
            elapsed_days = (
                max(0.0, (now - state.last_reviewed_at).total_seconds() / 86400.0)
                if state.last_reviewed_at is not None
                else 0.0
            )
            r = self.retrievability(state, now=now)
            d_next = self._next_difficulty(state.difficulty, rating)
            if elapsed_days < 1.0:
                # Official FSRS-5 same-day stability update using w17 and w18.
                s_next = max(
                    0.1,
                    state.stability_days * math.exp(self.w[17] * (rating - 3 + self.w[18])),
                )
            elif rating == 1:
                s_fail = (
                    self.w[11]
                    * (d_next ** (-self.w[12]))
                    * (((state.stability_days + 1.0) ** self.w[13]) - 1.0)
                    * math.exp(self.w[14] * (1.0 - r))
                )
                # A lapse must never increase stability above pre-lapse stability.
                s_next = max(0.1, min(s_fail, state.stability_days))
            else:
                hard_penalty = self.w[15] if rating == 2 else 1.0
                easy_bonus = self.w[16] if rating == 4 else 1.0
                s_inc = (
                    math.exp(self.w[8])
                    * (11.0 - d_next)
                    * (state.stability_days ** (-self.w[9]))
                    * (math.exp(self.w[10] * (1.0 - r)) - 1.0)
                    * hard_penalty
                    * easy_bonus
                )
                s_next = max(state.stability_days, state.stability_days * (1.0 + s_inc))

        interval = 1.0 if rating == 1 else self._next_interval(s_next)
        interval = _clamp_exam_horizon(interval, now=now, exam_date=exam_date)
        next_level = (
            0
            if rating == 1
            else min(4, max(1, int(math.floor(math.log2(max(1.0, s_next / 3.0)) + 1))))
        )
        next_state = MemoryCardState(
            mastery_level=next_level,
            stability_days=round(s_next, 4),
            difficulty=round(d_next, 4),
            reps=state.reps + 1,
            lapses=state.lapses + (1 if rating == 1 else 0),
            last_reviewed_at=now,
        )
        return ScheduleDecision(
            engine_version=self.version,
            next_state=next_state,
            interval_days=interval,
            next_review_at=now + timedelta(days=interval),
            retrievability_at_review=round(r, 4),
        )


def get_scheduler(version: str = "legacy_v1") -> SpacedRepetitionEngine:
    if version == "fsrs5_v1":
        return Fsrs5Engine()
    return LegacyLadderEngine()


@dataclass(frozen=True)
class ShadowCohortReport:
    cohort: str
    legacy_final_interval_days: float
    fsrs5_final_interval_days: float
    legacy_mean_retrievability: float
    fsrs5_mean_retrievability: float
    fsrs5_final_stability_days: float
    fsrs5_final_difficulty: float


def shadow_compare_sequence(
    *,
    cohort: str,
    steps: list[tuple[int, ReviewOutcome]],
    start: datetime,
    exam_date: date | None = None,
) -> ShadowCohortReport:
    """Replay an identical review sequence on both engines for shadow evaluation."""
    legacy = LegacyLadderEngine()
    fsrs = Fsrs5Engine()
    l_state = MemoryCardState()
    f_state = MemoryCardState()
    l_r: list[float] = []
    f_r: list[float] = []
    l_int = 0.0
    f_int = 0.0
    for day_offset, outcome in steps:
        now = start + timedelta(days=day_offset)
        l_dec = legacy.schedule(l_state, outcome, now=now, exam_date=exam_date)
        f_dec = fsrs.schedule(f_state, outcome, now=now, exam_date=exam_date)
        l_state = l_dec.next_state
        f_state = f_dec.next_state
        l_int = l_dec.interval_days
        f_int = f_dec.interval_days
        l_r.append(l_dec.retrievability_at_review)
        f_r.append(f_dec.retrievability_at_review)
    return ShadowCohortReport(
        cohort=cohort,
        legacy_final_interval_days=round(l_int, 2),
        fsrs5_final_interval_days=round(f_int, 2),
        legacy_mean_retrievability=round(sum(l_r) / max(1, len(l_r)), 4),
        fsrs5_mean_retrievability=round(sum(f_r) / max(1, len(f_r)), 4),
        fsrs5_final_stability_days=round(f_state.stability_days, 2),
        fsrs5_final_difficulty=round(f_state.difficulty, 2),
    )
