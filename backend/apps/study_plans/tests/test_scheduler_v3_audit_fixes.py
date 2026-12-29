"""Regression tests for 0.1.7 deep engineering audit EdTech algorithm fixes."""

from __future__ import annotations

from datetime import date

from apps.study_plans.scheduler_v3 import (
    V3WorkUnit,
    build_horizon_capacities,
    build_schedule_v3,
)


def test_weekday_rest_mask_precedence_and_active_day_override() -> None:
    """Weekday rest mask stays authoritative; active study days honor date_minutes."""
    # 2026-12-24 is Thu (3, active), 2026-12-25 is Fri (4, excluded).
    caps = build_horizon_capacities(
        start=date(2026, 12, 24),
        end=date(2026, 12, 26),
        weekdays=[0, 1, 2, 3],
        daily_minutes=90,
        date_minutes={"2026-12-24": 150, "2026-12-25": 120},
    )
    by_day = {c.day.isoformat(): c.minutes for c in caps}
    assert by_day["2026-12-24"] == 150
    assert by_day["2026-12-25"] == 0
    assert by_day["2026-12-26"] == 0


def test_review_share_does_not_deadlock_below_min_slice_minutes() -> None:
    """Short study days (60m at 20% review_share = 12m < 15m) still schedule reviews."""
    caps = build_horizon_capacities(
        start=date(2026, 12, 26),
        end=date(2026, 12, 30),
        weekdays=[0, 1, 2, 3, 4, 5, 6],
        daily_minutes=60,
    )
    units = (
        V3WorkUnit(
            key="rev-1",
            activity="review_due",
            tier="review",
            minutes=45,
            earliest=date(2026, 12, 26),
            deadline=date(2026, 12, 30),
            subject="anatomy",
        ),
    )
    res = build_schedule_v3(
        units=units,
        capacities=caps,
        daily_review_share_pct=20,
        min_slice_minutes=15,
    )
    assert not res.unscheduled
    assert sum(a.minutes for a in res.assignments) == 45
    assert len({a.day for a in res.assignments}) == 3


def test_session_length_does_not_limit_whole_day() -> None:
    day = date(2026, 12, 27)
    caps = build_horizon_capacities(start=day, end=day, daily_minutes=180, weekdays=[6])
    unit = V3WorkUnit("reading", 180, day, day, "reading", minutes_per_page=5)
    result = build_schedule_v3((unit,), caps, max_slice_minutes=30)
    assert not result.unscheduled
    assert [a.minutes for a in result.assignments] == [30] * 6
    assert [a.slice_index for a in result.assignments] == list(range(6))
    assert result.days[0].remaining_minutes == 0
    assert not result.rescue_active


def test_due_today_work_is_not_starved_by_later_high_priority_work() -> None:
    day = date(2026, 12, 27)
    tomorrow = date(2026, 12, 28)
    caps = build_horizon_capacities(start=day, end=tomorrow, daily_minutes=60, weekdays=[0, 6])
    units = (
        V3WorkUnit("later", 60, day, tomorrow, "questions", "urgent"),
        V3WorkUnit("today", 60, day, day, "reading", "core"),
    )
    result = build_schedule_v3(units, caps)
    assert not result.unscheduled
    assert {a.key: a.day for a in result.assignments} == {"today": day, "later": tomorrow}


def test_atomic_shortfall_activates_rescue_even_when_total_capacity_is_sufficient() -> None:
    day = date(2026, 12, 27)
    tomorrow = date(2026, 12, 28)
    caps = build_horizon_capacities(start=day, end=tomorrow, daily_minutes=60, weekdays=[0, 6])
    units = (
        V3WorkUnit("exam", 90, day, tomorrow, "comprehensive_exam"),
        V3WorkUnit("optional", 15, day, tomorrow, "companion", "optional"),
    )
    result = build_schedule_v3(units, caps)
    assert result.feasibility_ratio > 1  # Legacy theoretical capacity metric.
    assert result.rescue_active
    assert "required_work_unscheduled" in result.reason_codes
    assert not result.assignments
    assert {u.key for u in result.unscheduled} == {"exam", "optional"}


def test_due_today_atomic_review_can_exceed_soft_review_share() -> None:
    day = date(2026, 12, 27)
    caps = build_horizon_capacities(start=day, end=day, daily_minutes=60, weekdays=[6])
    units = (V3WorkUnit("review", 25, day, day, "review", "review", atomic=True),)
    result = build_schedule_v3(units, caps, daily_review_share_pct=20)
    assert not result.unscheduled
    assert result.days[0].review_allocated == 25


def test_welcome_back_does_not_raise_short_daily_capacity() -> None:
    day = date(2026, 12, 27)
    caps = build_horizon_capacities(start=day, end=day, daily_minutes=5, weekdays=[6])
    result = build_schedule_v3(
        (V3WorkUnit("reading", 5, day, day, "reading"),),
        caps,
        days_since_last_activity=5,
        has_missed_tasks=True,
    )
    assert result.days[0].effective_capacity == 5
