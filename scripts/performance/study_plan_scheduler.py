#!/usr/bin/env python3
"""Measure deterministic Study Plan scheduling without a server or student data."""

import argparse
import json
import math
from datetime import date, timedelta
from statistics import median
from time import perf_counter

from apps.study_plans.scheduler_v3 import V3WorkUnit, build_horizon_capacities, build_schedule_v3


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=25)
    parser.add_argument("--units", type=int, nargs="+", default=[500, 2000, 5000])
    args = parser.parse_args()
    if args.repeats < 1 or any(count < 1 for count in args.units):
        parser.error("Repeat and unit counts must be positive.")
    first = date(2026, 1, 1)
    last = first + timedelta(days=89)
    capacity = build_horizon_capacities(
        start=first, end=last, daily_minutes=180, weekdays=list(range(7))
    )
    for count in args.units:
        units = tuple(
            V3WorkUnit(
                key=str(index),
                minutes=10 + 5 * (index % 5),
                earliest=first,
                deadline=first + timedelta(days=10 + index % 80),
                activity="reading" if index % 3 else "active_study",
                subject=f"subject-{index % 6}",
                is_past_years=index % 3 == 1,
            )
            for index in range(count)
        )
        runs = []
        for _ in range(args.repeats):
            start = perf_counter()
            result = build_schedule_v3(units, capacity)
            runs.append((perf_counter() - start) * 1000)
            if any(day.allocated_minutes > day.effective_capacity for day in result.days):
                raise RuntimeError("The schedule exceeds a day's capacity.")
            if any(item.day > units[int(item.key)].deadline for item in result.assignments):
                raise RuntimeError("A scheduled item exceeds its deadline.")
        print(
            json.dumps(
                {
                    "units": count,
                    "trials": args.repeats,
                    "p50_ms": round(median(runs), 2),
                    "p95_ms": round(sorted(runs)[math.ceil(0.95 * len(runs)) - 1], 2),
                    "assigned_slices": len(result.assignments),
                    "unscheduled_units": len(result.unscheduled),
                    "feasibility_ratio": result.feasibility_ratio,
                }
            )
        )


if __name__ == "__main__":
    main()
