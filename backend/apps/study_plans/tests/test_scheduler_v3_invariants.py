"""Property-based scheduling invariant tests for Study Plan v3."""

from __future__ import annotations

import random
from datetime import date, timedelta

from apps.study_plans.scheduler_v3 import (
    V3WorkUnit,
    build_horizon_capacities,
    build_schedule_v3,
)


def test_scheduler_v3_invariants_across_500_randomized_scenarios() -> None:
    """Verify minute conservation, rest-day safety, deadlines, and capacity bounds."""
    rng = random.Random(20261226)  # noqa: S311 - deterministic test-only RNG
    base_day = date(2026, 12, 26)

    for trial in range(500):
        horizon_days = rng.randint(5, 21)
        daily_minutes = rng.choice([45, 60, 90, 120, 180])
        active_weekdays = sorted(rng.sample(range(7), k=rng.randint(3, 7)))
        caps = build_horizon_capacities(
            start=base_day,
            end=base_day + timedelta(days=horizon_days - 1),
            weekdays=active_weekdays,
            daily_minutes=daily_minutes,
        )
        cap_by_day = {c.day: c.minutes for c in caps}

        units_list: list[V3WorkUnit] = []
        for idx in range(rng.randint(2, 12)):
            tier = rng.choice(["review", "core", "practice"])
            activity = "review_due" if tier == "review" else rng.choice(["reading", "questions"])
            earliest_off = rng.randint(0, max(0, horizon_days - 3))
            deadline_off = rng.randint(earliest_off + 1, horizon_days - 1)
            units_list.append(
                V3WorkUnit(
                    key=f"t{trial}-u{idx}",
                    activity=activity,
                    tier=tier,
                    minutes=rng.choice([15, 30, 45, 60, 90]),
                    earliest=base_day + timedelta(days=earliest_off),
                    deadline=base_day + timedelta(days=deadline_off),
                    subject=rng.choice(["anatomy", "physiology", "biochem"]),
                )
            )
        units = tuple(units_list)
        result = build_schedule_v3(
            units=units,
            capacities=caps,
            daily_review_share_pct=rng.choice([15, 20, 30]),
            min_slice_minutes=15,
        )

        # Invariant 1: Minute conservation (scheduled + unscheduled == requested)
        requested_total = sum(u.minutes for u in units)
        scheduled_total = sum(a.minutes for a in result.assignments)
        unscheduled_total = sum(u.remaining_minutes for u in result.unscheduled)
        assert scheduled_total + unscheduled_total == requested_total

        # Invariant 2: No negative/zero slices, no rest-day assignments, no deadline violations
        unit_by_key = {u.key: u for u in units}
        used_by_day: dict[date, int] = {}
        for a in result.assignments:
            assert a.minutes > 0
            assert cap_by_day[a.day] > 0
            unit = unit_by_key[a.key]
            assert unit.earliest <= a.day <= unit.deadline
            used_by_day[a.day] = used_by_day.get(a.day, 0) + a.minutes

        # Invariant 3: Daily assigned minutes never exceed daily capacity
        for day, used in used_by_day.items():
            assert used <= cap_by_day[day]

        # Any required work left out must be visible and trigger rescue.
        if any(u.tier != "optional" and u.remaining_minutes for u in result.unscheduled):
            assert result.rescue_active
            assert "required_work_unscheduled" in result.reason_codes
