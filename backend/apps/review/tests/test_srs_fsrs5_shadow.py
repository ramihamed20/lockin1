"""Deterministic simulations and behavioral tests for Phase 2 EdTech algorithms."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from apps.intelligence.memory_model import EvidencePoint, compute_concept_state
from apps.review.scheduling_v2 import (
    Fsrs5Engine,
    LegacyLadderEngine,
    MemoryCardState,
    ReviewOutcome,
    fsrs5_retrievability,
    get_scheduler,
    shadow_compare_sequence,
)


def test_fsrs5_retrievability_strictly_decreases_with_inactivity() -> None:
    r0 = fsrs5_retrievability(0.0, 10.0)
    r7 = fsrs5_retrievability(7.0, 10.0)
    r30 = fsrs5_retrievability(30.0, 10.0)
    assert r0 == 1.0
    assert r0 > r7 > r30 > 0.0


def test_memory_model_separates_retention_so_weak_students_do_not_gain_retention_idle() -> None:
    base = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    evidences = [
        EvidencePoint(
            dimension="recall",
            evidence_kind="objective",
            outcome=0.0 if i < 7 else 1.0,
            weight=1.0,
            difficulty="medium",
            item_type="mcq",
            item_key=f"q-{i}",
            session_day="2026-12-01",
            occurred_at=base + timedelta(minutes=i),
        )
        for i in range(9)
    ]
    day0 = compute_concept_state(evidences, now=base + timedelta(hours=1))
    day30 = compute_concept_state(evidences, now=base + timedelta(days=30))

    assert day0.retrievability > day30.retrievability
    assert day0.effective_retention_score is not None
    assert day30.effective_retention_score is not None
    assert day30.effective_retention_score < day0.effective_retention_score


def test_shadow_evaluation_across_six_student_cohorts() -> None:
    start = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    confident = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=14)
    unsure = ReviewOutcome(was_correct=True, confidence="unsure", active_seconds=25)
    wrong = ReviewOutcome(was_correct=False, confidence="unsure", active_seconds=30)

    # 1. New student (single correct recall)
    new_rep = shadow_compare_sequence(cohort="new", steps=[(0, confident)], start=start)
    assert new_rep.fsrs5_final_interval_days >= 1.0

    # 2. Weak student (repeated failures + unsure pass)
    weak_rep = shadow_compare_sequence(
        cohort="weak",
        steps=[(0, wrong), (1, wrong), (2, unsure), (5, wrong), (6, unsure)],
        start=start,
    )
    assert weak_rep.fsrs5_final_difficulty > 5.0
    assert weak_rep.fsrs5_final_interval_days < weak_rep.legacy_final_interval_days

    # 3. Strong student (4 consecutive confident recalls)
    strong_rep = shadow_compare_sequence(
        cohort="strong",
        steps=[(0, confident), (3, confident), (10, confident), (25, confident)],
        start=start,
    )
    assert strong_rep.fsrs5_final_stability_days > weak_rep.fsrs5_final_stability_days

    # 4. Long inactivity (30-day gap after first pass)
    idle_rep = shadow_compare_sequence(
        cohort="long_inactivity",
        steps=[(0, confident), (30, wrong)],
        start=start,
    )
    assert idle_rep.fsrs5_final_interval_days == 1.0

    # 5. Exam deadline (14 days out) clamps FSRS-5 interval before exam
    exam_date = date(2026, 12, 15)
    exam_rep = shadow_compare_sequence(
        cohort="exam_deadline",
        steps=[(0, confident), (3, confident), (6, confident)],
        start=start,
        exam_date=exam_date,
    )
    assert exam_rep.fsrs5_final_interval_days <= 6.0

    # 6. Repeated failures (5 consecutive misses)
    fail_rep = shadow_compare_sequence(
        cohort="repeated_failures",
        steps=[(i, wrong) for i in range(5)],
        start=start,
    )
    assert fail_rep.fsrs5_final_interval_days == 1.0
    assert fail_rep.fsrs5_final_difficulty >= 7.0


def test_versioned_scheduler_registry_and_unsure_confidence_differentiation() -> None:
    now = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    assert isinstance(get_scheduler("legacy_v1"), LegacyLadderEngine)
    fsrs = get_scheduler("fsrs5_v1")
    assert isinstance(fsrs, Fsrs5Engine)

    confident_dec = fsrs.schedule(
        MemoryCardState(),
        ReviewOutcome(was_correct=True, confidence="confident", active_seconds=12),
        now=now,
    )
    unsure_dec = fsrs.schedule(
        MemoryCardState(),
        ReviewOutcome(was_correct=True, confidence="unsure", active_seconds=25),
        now=now,
    )
    assert unsure_dec.interval_days < confident_dec.interval_days


def test_fsrs5_reference_test_vectors_and_invariants() -> None:
    """Verify exact published FSRS-5 mathematical identities and edge cases."""
    now = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    fsrs = Fsrs5Engine(desired_retention=0.90)

    # 1. Exact FSRS-5 forgetting curve identity: R(S, S) == 0.90
    assert abs(fsrs5_retrievability(10.0, 10.0) - 0.90) < 1e-6

    # 2. Initial rating=1 (Again) yields D0(1) == w[4] == 7.1949, S0(1) == w[0] == 0.40255
    again = fsrs.schedule(
        MemoryCardState(),
        ReviewOutcome(was_correct=False, confidence="unsure", active_seconds=20),
        now=now,
    )
    assert abs(again.next_state.difficulty - 7.1949) < 1e-4
    assert abs(again.next_state.stability_days - 0.4026) < 1e-4

    # 3. Same-day review (elapsed < 1 day) uses FSRS-5 w17/w18 formula
    same_day = fsrs.schedule(
        again.next_state,
        ReviewOutcome(was_correct=True, confidence="confident", active_seconds=12),
        now=now + timedelta(hours=2),
    )
    assert same_day.next_state.stability_days > again.next_state.stability_days

    # 4. Lapse after long inactivity must never increase stability above pre-lapse S
    lapsed = fsrs.schedule(
        MemoryCardState(
            mastery_level=1,
            stability_days=0.45,
            difficulty=5.0,
            reps=2,
            last_reviewed_at=now,
        ),
        ReviewOutcome(was_correct=False, confidence="unsure", active_seconds=20),
        now=now + timedelta(days=30),
    )
    assert lapsed.next_state.stability_days <= 0.45

