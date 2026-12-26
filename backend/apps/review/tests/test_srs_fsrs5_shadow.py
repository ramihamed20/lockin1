"""Deterministic simulations, FSRS-5 reference vectors & 12-cohort shadow tests."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from apps.intelligence.memory_model import EvidencePoint, compute_concept_state
from apps.review.scheduling_v2 import (
    Fsrs5Engine,
    LegacyLadderEngine,
    LockinPedagogicalRatingPolicy,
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


def test_legacy_ladder_engine_matches_production_review_bank_vs_weekly_recall() -> None:
    now = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    legacy = LegacyLadderEngine()

    # In REVIEW_BANK, first correct keeps mastery_level=1 (7d), matching review/services.py:289
    rb = legacy.schedule(
        MemoryCardState(mastery_level=0),
        ReviewOutcome(was_correct=True, context="review_bank"),
        now=now,
    )
    assert rb.next_state.mastery_level == 1
    assert rb.interval_days == 7.0

    # In WEEKLY_RECALL, correct advances mastery_level=min(4, max(1, level)+1) -> 2 (14d)
    wr = legacy.schedule(
        MemoryCardState(mastery_level=1),
        ReviewOutcome(was_correct=True, context="weekly_recall"),
        now=now,
    )
    assert wr.next_state.mastery_level == 2
    assert wr.interval_days == 14.0


def test_pedagogical_rating_policy_guards_guessing_long_delays_and_written() -> None:
    # Ultra-fast guessing (<3s) is capped at Good(3), never Easy(4)
    guess = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=1)
    assert LockinPedagogicalRatingPolicy.map_outcome(guess) == 3

    # Long interruption (>120s) maps to Hard(2)
    interrupted = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=180)
    assert LockinPedagogicalRatingPolicy.map_outcome(interrupted) == 2

    # Unsure correct maps to Hard(2)
    unsure = ReviewOutcome(was_correct=True, confidence="unsure", active_seconds=10)
    assert LockinPedagogicalRatingPolicy.map_outcome(unsure) == 2

    # Written partial credit maps to Good(3), full >=95% maps to Easy(4)
    written_mid = ReviewOutcome(
        was_correct=True, question_type="written", score_ratio=0.80, active_seconds=30
    )
    written_high = ReviewOutcome(
        was_correct=True, question_type="written", score_ratio=1.0, active_seconds=30
    )
    assert LockinPedagogicalRatingPolicy.map_outcome(written_mid) == 3
    assert LockinPedagogicalRatingPolicy.map_outcome(written_high) == 4


def test_shadow_evaluation_across_twelve_student_cohorts() -> None:
    start = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    good = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=18)
    easy = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=8)
    unsure = ReviewOutcome(was_correct=True, confidence="unsure", active_seconds=25)
    wrong = ReviewOutcome(was_correct=False, confidence="unsure", active_seconds=30)
    offline_delayed = ReviewOutcome(was_correct=True, confidence="confident", active_seconds=150)

    cohorts = [
        ("new", [(0, good)], None),
        ("sparse", [(0, good), (12, unsure)], None),
        ("weak", [(0, wrong), (1, wrong), (2, unsure), (5, wrong), (6, unsure)], None),
        ("strong", [(0, easy), (4, easy), (14, easy), (35, easy)], None),
        ("inactive", [(0, good), (30, wrong)], None),
        ("returning", [(0, good), (25, unsure), (27, good), (32, good)], None),
        ("exam_approaching", [(0, good), (3, good), (6, good)], date(2026, 12, 15)),
        ("recurring_mistakes", [(i, wrong) for i in range(5)], None),
        ("multi_subject", [(0, good), (2, unsure), (7, good)], None),
        ("excessive_workload", [(0, unsure), (1, unsure), (3, wrong), (4, unsure)], None),
        ("missed_study_days", [(0, good), (10, good), (24, unsure)], None),
        ("offline_sync", [(0, offline_delayed), (4, good)], None),
    ]
    reports = {
        name: shadow_compare_sequence(cohort=name, steps=steps, start=start, exam_date=ex)
        for name, steps, ex in cohorts
    }
    assert len(reports) == 12
    assert reports["weak"].fsrs5_final_difficulty > 5.0
    assert reports["strong"].fsrs5_final_stability_days > reports["weak"].fsrs5_final_stability_days
    assert reports["exam_approaching"].fsrs5_final_interval_days <= 6.0
    assert reports["recurring_mistakes"].fsrs5_final_interval_days == 1.0
    assert all(0.0 <= rep.fsrs5_brier_score <= 1.0 for rep in reports.values())


def test_fsrs5_independent_reference_vectors_across_all_four_ratings() -> None:
    """Verify published FSRS-5 equations across ratings 1..4 and multi-step histories."""
    now = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    assert isinstance(get_scheduler("legacy_v1"), LegacyLadderEngine)
    fsrs = Fsrs5Engine(desired_retention=0.90)

    # Exact power-law identity: R(S, S) == 0.90
    assert abs(fsrs5_retrievability(10.0, 10.0) - 0.90) < 1e-6

    # Initial stability S0(1..4) == w[0..3] and monotonic difficulty D0(1) > D0(2) > D0(3) > D0(4)
    init_decs = {
        r: fsrs.schedule_rating(MemoryCardState(), r, now=now) for r in (1, 2, 3, 4)
    }
    assert abs(init_decs[1].next_state.stability_days - 0.4026) < 1e-4
    assert abs(init_decs[2].next_state.stability_days - 1.1839) < 1e-4
    assert abs(init_decs[3].next_state.stability_days - 3.1730) < 1e-4
    assert abs(init_decs[4].next_state.stability_days - 15.6911) < 1e-4
    assert abs(init_decs[1].next_state.difficulty - 7.1949) < 1e-4
    assert (
        init_decs[1].next_state.difficulty
        > init_decs[2].next_state.difficulty
        > init_decs[3].next_state.difficulty
        > init_decs[4].next_state.difficulty
    )

    # Same-day review (elapsed < 1 day) uses FSRS-5 w17/w18 formula
    same_day = fsrs.schedule_rating(
        init_decs[1].next_state, 3, now=now + timedelta(hours=2)
    )
    assert same_day.next_state.stability_days > init_decs[1].next_state.stability_days

    # Multi-step recall growth: Good(3) -> +3d Good(3) -> +10d Good(3) strictly grows stability
    s1 = init_decs[3].next_state
    s2 = fsrs.schedule_rating(s1, 3, now=now + timedelta(days=3)).next_state
    s3 = fsrs.schedule_rating(s2, 3, now=now + timedelta(days=13)).next_state
    assert s3.stability_days > s2.stability_days > s1.stability_days

    # Lapse after long inactivity must never increase stability above pre-lapse S
    lapsed = fsrs.schedule_rating(
        MemoryCardState(
            mastery_level=1,
            stability_days=0.45,
            difficulty=5.0,
            reps=2,
            last_reviewed_at=now,
        ),
        1,
        now=now + timedelta(days=30),
    )
    assert lapsed.next_state.stability_days <= 0.45
