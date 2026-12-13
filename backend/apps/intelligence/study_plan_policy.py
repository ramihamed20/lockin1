"""Deterministic planning decisions from study evidence and calendar capacity."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from statistics import median
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from apps.study_plans.scheduler_v3 import V3WorkUnit


@dataclass(frozen=True)
class StudyPlanPolicy:
    mode: str
    intensity: str
    session_minutes: int
    review_share_pct: int
    capacity_pct: int
    priorities: dict[str, int]


def choose_study_plan_policy(
    *,
    work: Sequence[V3WorkUnit],
    capacity: Mapping[date, int],
    mastery: Mapping[str, float],
    observed: bool,
    reading_speed: float,
) -> StudyPlanPolicy:
    """Use the tightest deadline, current performance, and actual available minutes."""
    work_by_deadline: dict[date, int] = defaultdict(int)
    review_minutes = 0
    for item in work:
        if item.tier != "optional":
            work_by_deadline[item.deadline] += item.minutes
        if item.tier == "review":
            review_minutes += item.minutes

    days = sorted(capacity.items())
    day_index = 0
    minutes_available = 0
    minutes_due = 0
    pressure = 0.0
    for deadline, minutes in sorted(work_by_deadline.items()):
        while day_index < len(days) and days[day_index][0] <= deadline:
            minutes_available += days[day_index][1]
            day_index += 1
        minutes_due += minutes
        pressure = max(pressure, minutes_due / max(1, minutes_available))

    review_load = review_minutes / max(1, minutes_due)
    priorities = {subject: round((70 - score) / 5) for subject, score in mastery.items()}
    weak_mastery = any(score < 60 for score in mastery.values())
    if pressure >= 0.85:
        intensity, capacity_pct = "intensive", 100
    elif pressure >= 0.45 or weak_mastery:
        intensity, capacity_pct = "balanced", 100
    else:
        intensity, capacity_pct = "relaxed", 85

    positive_days = [minutes for minutes in capacity.values() if minutes > 0]
    typical_minutes = int(median(positive_days)) if positive_days else 0
    starting = not observed and not mastery and pressure < 0.85
    pace_minutes = 60 if intensity == "intensive" else 45
    if starting or reading_speed > 1.2:
        pace_minutes = 30
    return StudyPlanPolicy(
        mode="beginning" if starting else "normal",
        intensity=intensity,
        session_minutes=max(10, min(pace_minutes, typical_minutes)),
        review_share_pct=min(45, 15 + round(review_load * 35) + (10 if weak_mastery else 0)),
        capacity_pct=capacity_pct,
        priorities=priorities,
    )
