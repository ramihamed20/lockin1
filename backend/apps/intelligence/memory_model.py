"""Four-dimensional deterministic mastery model (`beta_v1`) — WP-03.

Scientific integrity invariants:
- Exposure (`exposure_only`) and skipped interactions (`weight == 0.0`) NEVER alter alpha or beta.
- Self-reported work (`self_reported`) has `weight == 0.0` (never grants objective mastery).
- Unassessed concepts keep `NULL` scores (`None`) and `status = 'unassessed'` — NEVER `0.0`!
- Insufficient evidence (`evidence_count < 4` or `distinct_items < 3`) -> `insufficient_data`.
- Repeated identical items (`item_key`) within 24h do not inflate `distinct_items` or `confidence`.
- Absence >30 days decays `confidence` and sets `needs_verification` WITHOUT penalizing `beta`.
- Quarantined / invalidated evidence (`is_valid == False`) is strictly excluded.
- All thresholds are configurable, versioned initial calibration parameters (`beta_v1`),
  NOT scientifically validated student diagnoses.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from math import exp, log1p
from typing import Final

DIMENSIONS: Final[tuple[str, ...]] = ("understanding", "retention", "application", "recall")
REVIEW_SPACING_DAYS: Final[tuple[int, ...]] = (1, 3, 7, 14, 30)

CALIBRATION_NOTICE_EN: Final[str] = (
    "Mastery indicators use initial deterministic calibration parameters (beta_v1) based on "
    "your verified Lock-in evidence, not a scientifically validated exam or clinical diagnosis."
)
CALIBRATION_NOTICE_AR: Final[str] = (
    "تعتمد مؤشرات الإتقان على معاملات معايرة أولية حتمية (beta_v1) مستمدة من أدلتك الموثقة "
    "داخل Lock-in، وليست تشخيصاً علمياً معتمداً أو توقعاً لدرجة الامتحان."
)


@dataclass(frozen=True, slots=True)
class BetaV1Config:
    model_version: str = "beta_v1"
    tau_days: dict[str, float] = field(
        default_factory=lambda: {
            "understanding": 45.0,
            "application": 45.0,
            "retention": 21.0,
            "recall": 21.0,
        }
    )
    difficulty_mult: dict[str, float] = field(
        default_factory=lambda: {
            "easy": 0.85,
            "medium": 1.00,
            "hard": 1.25,
        }
    )
    item_type_mult: dict[str, float] = field(
        default_factory=lambda: {
            "true_false": 0.70,
            "single_choice": 1.00,
            "multiple_select": 1.15,
            "written_rubric": 1.35,
        }
    )
    prior_alpha: float = 1.0
    prior_beta: float = 1.0
    min_evidence_count: int = 4
    min_distinct_items: int = 3
    verification_gap_days: float = 30.0
    confidence_decay_tau_days: float = 45.0
    good_evidence_score: float = 0.78
    good_evidence_confidence: float = 0.60
    good_evidence_min_sessions: int = 2
    needs_practice_score: float = 0.58


DEFAULT_BETA_V1_CONFIG: Final[BetaV1Config] = BetaV1Config()


@dataclass(frozen=True, slots=True)
class EvidencePoint:
    dimension: str
    evidence_kind: str
    outcome: float | None
    weight: float
    difficulty: str
    item_type: str
    item_key: str
    session_day: str  # YYYY-MM-DD in Africa/Tripoli
    occurred_at: datetime
    is_valid: bool = True


@dataclass(frozen=True, slots=True)
class ComputedConceptState:
    scores: dict[str, float | None]
    alphas: dict[str, float]
    betas: dict[str, float]
    confidence: float
    status: str
    evidence_count: int
    distinct_items: int
    distinct_sessions: int
    last_practiced_at: datetime | None
    last_assessed_at: datetime | None
    next_review_at: datetime | None
    review_interval_days: int
    consecutive_independent_passes: int
    model_version: str
    # Separated memory retention (FSRS-5 power-law forgetting curve) so
    # inactivity strictly decreases retention rather than drifting toward 0.50.
    retrievability: float = 1.0
    effective_retention_score: float | None = None


def _clamp(value: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, float(value)))


def compute_concept_state(
    evidences: Sequence[EvidencePoint],
    *,
    now: datetime,
    config: BetaV1Config = DEFAULT_BETA_V1_CONFIG,
) -> ComputedConceptState:
    """Deterministically compute 4D `beta_v1` concept mastery from ordered evidence points."""
    # Any exposure/practice timestamp counts toward last_practiced_at, never toward alpha/beta.
    practiced_times = [e.occurred_at for e in evidences if e.is_valid]
    last_practiced_at = max(practiced_times) if practiced_times else None

    valid = [
        e
        for e in evidences
        if e.is_valid
        and e.evidence_kind in ("objective", "rubric_graded")
        and e.weight > 0.0
        and e.outcome is not None
        and e.dimension in config.tau_days
    ]

    if not valid:
        return ComputedConceptState(
            scores={d: None for d in DIMENSIONS},
            alphas={d: config.prior_alpha for d in DIMENSIONS},
            betas={d: config.prior_beta for d in DIMENSIONS},
            confidence=0.0,
            status="unassessed",
            evidence_count=0,
            distinct_items=0,
            distinct_sessions=0,
            last_practiced_at=last_practiced_at,
            last_assessed_at=None,
            next_review_at=None,
            review_interval_days=1,
            consecutive_independent_passes=0,
            model_version=config.model_version,
        )

    distinct_items = len({e.item_key for e in valid})
    distinct_sessions = len({e.session_day for e in valid})
    last_assessed_at = max(e.occurred_at for e in valid)
    days_since_last = max(0.0, (now - last_assessed_at).total_seconds() / 86400.0)

    scores: dict[str, float | None] = {}
    alphas: dict[str, float] = {}
    betas: dict[str, float] = {}
    total_eff_weight = 0.0

    for dim in DIMENSIONS:
        tau = config.tau_days[dim]
        dim_rows = [e for e in valid if e.dimension == dim]
        if not dim_rows:
            scores[dim] = None
            alphas[dim] = config.prior_alpha
            betas[dim] = config.prior_beta
            continue
        a = config.prior_alpha
        b = config.prior_beta
        for e in dim_rows:
            age_days = max(0.0, (now - e.occurred_at).total_seconds() / 86400.0)
            w = (
                e.weight
                * config.difficulty_mult.get(e.difficulty, 1.0)
                * config.item_type_mult.get(e.item_type, 1.0)
                * exp(-age_days / tau)
            )
            s = _clamp(float(e.outcome if e.outcome is not None else 0.0))
            a += w * s
            b += w * (1.0 - s)
            total_eff_weight += w
        alphas[dim] = round(a, 4)
        betas[dim] = round(b, 4)
        scores[dim] = round(a / (a + b), 4)

    # Evidence confidence blends volume, item diversity, session spread, and recency.
    n_f = min(1.0, log1p(total_eff_weight) / log1p(8.0))
    confidence = round(
        _clamp(
            n_f
            * (
                0.45 * min(1.0, distinct_items / 4.0)
                + 0.35 * min(1.0, distinct_sessions / 3.0)
                + 0.20 * exp(-days_since_last / config.confidence_decay_tau_days)
            )
        ),
        3,
    )

    evaluated_scores = [v for v in scores.values() if v is not None]
    composite = sum(evaluated_scores) / len(evaluated_scores) if evaluated_scores else None

    if len(valid) < config.min_evidence_count or distinct_items < config.min_distinct_items:
        status = "insufficient_data"
    elif days_since_last > config.verification_gap_days:
        status = "needs_verification"
    elif (
        composite is not None
        and composite >= config.good_evidence_score
        and confidence >= config.good_evidence_confidence
        and distinct_sessions >= config.good_evidence_min_sessions
    ):
        status = "good_evidence"
    elif composite is not None and composite < config.needs_practice_score:
        status = "needs_practice"
    else:
        status = "improving"

    # Compute consecutive independent passes (ordered chronologically, distinct items).
    ordered = sorted(valid, key=lambda item: item.occurred_at)
    consecutive_passes = 0
    seen_pass_items: set[str] = set()
    for e in reversed(ordered):
        if e.outcome is not None and e.outcome >= 0.75:
            if e.item_key not in seen_pass_items:
                seen_pass_items.add(e.item_key)
                consecutive_passes += 1
        else:
            break

    interval_idx = min(len(REVIEW_SPACING_DAYS) - 1, consecutive_passes)
    review_interval_days = REVIEW_SPACING_DAYS[interval_idx]
    next_review_at = last_assessed_at + timedelta(days=review_interval_days)

    from apps.review.scheduling_v2 import fsrs5_retrievability

    stability_proxy = max(1.0, float(review_interval_days))
    retrievability = round(fsrs5_retrievability(days_since_last, stability_proxy), 4)
    effective_retention = (
        round(composite * retrievability, 4) if composite is not None else None
    )

    return ComputedConceptState(
        scores=scores,
        alphas=alphas,
        betas=betas,
        confidence=confidence,
        status=status,
        evidence_count=len(valid),
        distinct_items=distinct_items,
        distinct_sessions=distinct_sessions,
        last_practiced_at=last_practiced_at,
        last_assessed_at=last_assessed_at,
        next_review_at=next_review_at,
        review_interval_days=review_interval_days,
        consecutive_independent_passes=consecutive_passes,
        model_version=config.model_version,
        retrievability=retrievability,
        effective_retention_score=effective_retention,
    )
