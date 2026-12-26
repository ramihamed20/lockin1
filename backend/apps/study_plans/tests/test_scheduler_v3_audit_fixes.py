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
