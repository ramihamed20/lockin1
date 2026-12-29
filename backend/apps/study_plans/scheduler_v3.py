"""Study Plan 3.0 pressure-aware O((D + N) log N) scheduler with Rescue, Hybrid, and Welcome-Back.

Pure deterministic scheduling engine (zero DB calls). Enforces:
- Hard daily capacity (up to 960 min/day) net of fixed/locked tasks
- Prerequisite ordering and earliest/deadline windows
- Final review day reservation + multi-exam same-day conflict reporting
- Post-exam 40% (configurable) capacity ONLY for OTHER subjects (0 if no ends_at or opt-out)
- Daily review share reservation (default 20%)
- Bounded splitting for divisible activities without splitting atomic tests
- Rescue mode hysteresis plus explicit unscheduled core detection; deadline-first priority
- Beginning gradual cap & Welcome-Back 4-day silent absence 85% day-1 ramp (zero penalty)
"""

from __future__ import annotations

import heapq
from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

ATOMIC_ACTIVITIES = frozenset({"active_study", "comprehensive_exam", "written", "final_review"})
DIVISIBLE_ACTIVITIES = frozenset({"reading", "questions", "companion", "manual"})

TIER_ORDER: dict[str, int] = {
    "urgent": 0,
    "remedial": 1,
    "review": 2,
    "core": 3,
    "optional": 4,
}


@dataclass(frozen=True)
class V3WorkUnit:
    key: str
    minutes: int
    earliest: date
    deadline: date
    activity: str
    tier: str = "core"
    subject: str = ""
    priority: int = 0
    is_past_years: bool = False
    requires: tuple[str, ...] = ()
    atomic: bool | None = None
    pool_item_id: str | None = None
    minutes_per_page: int = 0

    @property
    def is_atomic(self) -> bool:
        if self.atomic is not None:
            return self.atomic
        return self.activity in ATOMIC_ACTIVITIES


@dataclass(frozen=True)
class V3DayCapacity:
    day: date
    minutes: int
    exam_subjects: tuple[str, ...] = ()
    exam_has_ends_at: bool = False
    is_final_review_for: tuple[str, ...] = ()


@dataclass(frozen=True)
class V3FixedWork:
    key: str
    day: date
    minutes: int
    subject: str = ""
    locked: bool = True


@dataclass(frozen=True)
class V3Assignment:
    key: str
    day: date
    minutes: int
    slice_index: int
    activity: str
    tier: str
    subject: str
    pool_item_id: str | None = None


@dataclass(frozen=True)
class V3Unscheduled:
    key: str
    remaining_minutes: int
    reason: str
    tier: str


@dataclass(frozen=True)
class V3DaySummary:
    day: date
    base_capacity: int
    effective_capacity: int
    fixed_minutes: int
    allocated_minutes: int
    review_allocated: int
    remaining_minutes: int
    exam_subjects: tuple[str, ...] = ()


@dataclass(frozen=True)
class V3ScheduleResult:
    assignments: tuple[V3Assignment, ...]
    unscheduled: tuple[V3Unscheduled, ...]
    days: tuple[V3DaySummary, ...]
    feasibility_ratio: float
    rescue_active: bool
    welcome_back_triggered: bool
    warnings: tuple[str, ...]
    reason_codes: tuple[str, ...]


def evaluate_rescue_hysteresis(
    *,
    feasibility_ratio: float,
    was_rescue_active: bool,
    enter_threshold: float = 0.90,
    exit_threshold: float = 1.00,
) -> bool:
    """Apply rescue mode hysteresis to prevent oscillation around the threshold."""
    if was_rescue_active:
        return feasibility_ratio < exit_threshold
    return feasibility_ratio < enter_threshold


def beginner_daily_cap(completed_distinct_days: int) -> int:
    """Gradual Beginning-mode session escalation (10 -> 15 -> 20 -> 25m every 3 active days)."""
    steps = (10, 15, 20, 25)
    idx = min(max(0, completed_distinct_days) // 3, len(steps) - 1)
    return steps[idx]


def build_schedule_v3(
    units: tuple[V3WorkUnit, ...],
    capacities: tuple[V3DayCapacity, ...],
    fixed: tuple[V3FixedWork, ...] = (),
    *,
    mode: str = "normal",
    beginner_completed_days: int = 0,
    was_rescue_active: bool = False,
    rescue_enter: float = 0.90,
    rescue_exit: float = 1.00,
    post_exam_study_enabled: bool = True,
    post_exam_capacity_pct: int = 40,
    daily_review_share_pct: int = 20,
    min_slice_minutes: int = 15,
    max_slice_minutes: int = 90,
    days_since_last_activity: int = 0,
    has_missed_tasks: bool = False,
    silent_absence_days: int = 4,
    welcome_back_day1_pct: int = 85,
) -> V3ScheduleResult:
    """Compute a deterministic O((D + N) log N) schedule respecting all Study Plan 3.0 rules."""
    if not capacities:
        raise ValueError("Capacities must be non-empty.")

    sorted_caps = sorted(capacities, key=lambda c: c.day)
    dates = [c.day for c in sorted_caps]
    date_to_idx = {d: i for i, d in enumerate(dates)}
    if len(date_to_idx) != len(dates):
        raise ValueError("Capacity dates must be unique.")

    warnings: list[str] = []
    reason_codes: list[str] = []

    welcome_back = bool(
        has_missed_tasks and days_since_last_activity >= max(1, silent_absence_days)
    )
    if welcome_back:
        reason_codes.append("welcome_back_rebalance")

    # Compute effective per-day capacity (including Beginning cap, Welcome-Back day-1 85%,
    # and post-exam capacity policy).
    beg_cap = beginner_daily_cap(beginner_completed_days) if mode == "beginning" else None
    fixed_by_day: list[int] = [0] * len(sorted_caps)
    for fx in fixed:
        idx = date_to_idx.get(fx.day)
        if idx is not None and fx.minutes > 0:
            fixed_by_day[idx] += fx.minutes

    effective_cap: list[int] = []
    free_cap: list[int] = []
    review_cap_limit: list[int] = []
    review_used: list[int] = [0] * len(sorted_caps)
    exam_blocked_subjects: list[frozenset[str]] = []

    for idx, day_cap in enumerate(sorted_caps):
        if day_cap.minutes < 0 or day_cap.minutes > 960:
            raise ValueError(f"Invalid daily capacity {day_cap.minutes} for {day_cap.day}.")
        cap = day_cap.minutes
        if beg_cap is not None and cap > 0:
            cap = min(cap, beg_cap)
        if welcome_back and idx == 0 and cap > 0:
            cap = min(cap, max(10, round(cap * welcome_back_day1_pct / 100)))

        blocked = frozenset(day_cap.exam_subjects)
        if day_cap.exam_subjects:
            if post_exam_study_enabled and day_cap.exam_has_ends_at:
                cap = round(cap * max(0, min(100, post_exam_capacity_pct)) / 100)
            else:
                cap = 0
        if len(day_cap.is_final_review_for) > 1:
            warnings.append(
                f"exam_conflict:{day_cap.day.isoformat()}:{','.join(day_cap.is_final_review_for)}"
            )

        effective_cap.append(cap)
        free = max(0, cap - fixed_by_day[idx])
        free_cap.append(free)
        raw_review_cap = max(0, round(free * max(5, min(50, daily_review_share_pct)) / 100))
        if free > 0 and raw_review_cap < min_slice_minutes:
            raw_review_cap = min(free, min_slice_minutes)
        review_cap_limit.append(raw_review_cap)
        exam_blocked_subjects.append(blocked)

    # Prefix sums for O(log D) suffix/window capacity lookup.
    prefix_free: list[int] = [0] * (len(free_cap) + 1)
    for i, val in enumerate(free_cap):
        prefix_free[i + 1] = prefix_free[i] + val

    def window_free(lo_idx: int, hi_idx: int) -> int:
        if lo_idx > hi_idx or hi_idx < 0 or lo_idx >= len(free_cap):
            return 0
        lo = max(0, lo_idx)
        hi = min(len(free_cap) - 1, hi_idx)
        return prefix_free[hi + 1] - prefix_free[lo]

    core_by_deadline: dict[int, int] = defaultdict(int)
    for unit in units:
        if unit.tier != "optional" and unit.minutes > 0:
            core_by_deadline[bisect_right(dates, unit.deadline)] += unit.minutes
    ratios: list[float] = []
    required = 0
    for day_count, minutes in sorted(core_by_deadline.items()):
        required += minutes
        ratios.append(prefix_free[day_count] / required)
    feasibility = round(min(ratios), 4) if ratios else 1.0
    rescue_active = evaluate_rescue_hysteresis(
        feasibility_ratio=feasibility,
        was_rescue_active=was_rescue_active,
        enter_threshold=rescue_enter,
        exit_threshold=rescue_exit,
    )
    if rescue_active:
        reason_codes.append("rescue_mode_active")

    # Dependency graph (topological readiness).
    unit_by_key = {u.key: u for u in units}
    dependents: dict[str, list[str]] = defaultdict(list)
    in_degree: dict[str, int] = {}
    prereq_finish_day: dict[str, date] = {}

    for u in units:
        valid_reqs = {r for r in u.requires if r in unit_by_key and r != u.key}
        in_degree[u.key] = len(valid_reqs)
        for req in valid_reqs:
            dependents[req].append(u.key)

    # Propagate dependent deadlines for priority only: a late-due reading block
    # must not prevent its earlier-due checkpoint from being reached.
    effective_deadlines = {u.key: u.deadline for u in units}
    pending_children = {u.key: len(dependents.get(u.key, ())) for u in units}
    leaves = [key for key, count in pending_children.items() if count == 0]
    while leaves:
        key = leaves.pop()
        for req in set(unit_by_key[key].requires):
            if req not in unit_by_key or req == key:
                continue
            effective_deadlines[req] = min(effective_deadlines[req], effective_deadlines[key])
            pending_children[req] -= 1
            if pending_children[req] == 0:
                leaves.append(req)

    # Deadline first, then tier/mastery/past-year pressure among comparable work.
    # Final review keeps its reserved-day priority; optional work is always last.
    def _heap_key(u: V3WorkUnit) -> tuple[Any, ...]:
        tier_rank = TIER_ORDER.get(u.tier, 3)
        if u.activity == "final_review":
            tier_rank = -1
        past_rank = 0 if (rescue_active and u.is_past_years) else (1 if rescue_active else 0)
        lo_i = bisect_left(dates, u.earliest)
        hi_i = bisect_right(dates, u.deadline) - 1
        avail = max(1, window_free(lo_i, hi_i))
        pressure = u.minutes / avail
        # Higher pressure -> lower (-pressure) -> scheduled earlier!
        return (
            1 if u.tier == "optional" else 0,
            0 if u.activity == "final_review" else 1,
            effective_deadlines[u.key],
            tier_rank,
            past_rank,
            0 if u.is_past_years else 1,
            -u.priority,
            -round(pressure, 4),
            u.key,
        )

    ready_heap: list[tuple[Any, str]] = []
    for u in units:
        if in_degree[u.key] == 0:
            heapq.heappush(ready_heap, (_heap_key(u), u.key))

    # Maintain per-day active remaining capacities plus a fast next-available pointer per tier.
    rem_cap = list(free_cap)
    # Disjoint-set next-day skip pointers for O(alpha(D)) amortized lookup of non-full days!
    parent = list(range(len(dates) + 1))

    def _find_next_open(i: int) -> int:
        root = i
        while root < len(dates) and parent[root] != root:
            root = parent[root]
        while i != root:
            nxt = parent[i]
            parent[i] = root
            i = nxt
        return root

    def _mark_full(i: int) -> None:
        if i < len(dates) and rem_cap[i] <= 0:
            parent[i] = _find_next_open(i + 1)

    for i in range(len(dates)):
        if rem_cap[i] <= 0:
            _mark_full(i)

    assignments: list[V3Assignment] = []
    unscheduled: list[V3Unscheduled] = []
    remaining_core_count = sum(u.tier != "optional" for u in units)

    while ready_heap:
        _, key = heapq.heappop(ready_heap)
        u = unit_by_key[key]

        # Under Rescue (or tight capacity), optional tasks NEVER displace unscheduled core work.
        if u.tier == "optional" and (rescue_active or remaining_core_count):
            unscheduled.append(
                V3Unscheduled(
                    key=u.key,
                    remaining_minutes=u.minutes,
                    reason="deferred_optional_rescue" if rescue_active else "deferred_optional",
                    tier=u.tier,
                )
            )
            continue

        effective_earliest = u.earliest
        if u.key in prereq_finish_day:
            effective_earliest = max(effective_earliest, prereq_finish_day[u.key])

        lo_i = bisect_left(dates, effective_earliest)
        hi_i = bisect_right(dates, u.deadline) - 1
        if lo_i > hi_i or hi_i < 0 or lo_i >= len(dates):
            unscheduled.append(
                V3Unscheduled(
                    key=u.key,
                    remaining_minutes=u.minutes,
                    reason="outside_horizon",
                    tier=u.tier,
                )
            )
            continue

        remaining = u.minutes
        slice_idx = 0
        last_day_used: date | None = None

        # Final review tries to land as close to deadline as possible (the reserved review day).
        candidate_indices = range(hi_i, lo_i - 1, -1) if u.activity == "final_review" else None

        if candidate_indices is not None:
            for d_idx in candidate_indices:
                if u.subject and u.subject in exam_blocked_subjects[d_idx]:
                    continue
                if rem_cap[d_idx] >= remaining:
                    rem_cap[d_idx] -= remaining
                    if rem_cap[d_idx] <= 0:
                        _mark_full(d_idx)
                    assignments.append(
                        V3Assignment(
                            key=u.key,
                            day=dates[d_idx],
                            minutes=remaining,
                            slice_index=0,
                            activity=u.activity,
                            tier=u.tier,
                            subject=u.subject,
                            pool_item_id=u.pool_item_id,
                        )
                    )
                    last_day_used = dates[d_idx]
                    remaining = 0
                    break
        else:
            d_idx = _find_next_open(lo_i)
            while d_idx <= hi_i and remaining > 0:
                if u.subject and u.subject in exam_blocked_subjects[d_idx]:
                    d_idx = _find_next_open(d_idx + 1)
                    continue

                avail_today = rem_cap[d_idx]
                if u.tier == "review":
                    rev_left = max(0, review_cap_limit[d_idx] - review_used[d_idx])
                    # The review share is a soft limit, not a reason to miss today's deadline.
                    if dates[d_idx] < u.deadline:
                        if rev_left <= 0:
                            d_idx = _find_next_open(d_idx + 1)
                            continue
                        avail_today = min(avail_today, rev_left)

                if u.is_atomic:
                    if avail_today >= remaining:
                        rem_cap[d_idx] -= remaining
                        if u.tier == "review":
                            review_used[d_idx] += remaining
                        if rem_cap[d_idx] <= 0:
                            _mark_full(d_idx)
                        assignments.append(
                            V3Assignment(
                                key=u.key,
                                day=dates[d_idx],
                                minutes=remaining,
                                slice_index=0,
                                activity=u.activity,
                                tier=u.tier,
                                subject=u.subject,
                                pool_item_id=u.pool_item_id,
                            )
                        )
                        last_day_used = dates[d_idx]
                        remaining = 0
                        break
                    d_idx = _find_next_open(d_idx + 1)
                else:
                    # Divisible activity: take bounded slice (at least min_slice unless finishing).
                    take = min(avail_today, remaining, max(max_slice_minutes, u.minutes_per_page))
                    if u.minutes_per_page:
                        take -= take % u.minutes_per_page
                    minimum_slice = u.minutes_per_page or min_slice_minutes
                    if take < remaining and take < minimum_slice:
                        d_idx = _find_next_open(d_idx + 1)
                        continue
                    if take <= 0:
                        d_idx = _find_next_open(d_idx + 1)
                        continue
                    rem_cap[d_idx] -= take
                    if u.tier == "review":
                        review_used[d_idx] += take
                    if rem_cap[d_idx] <= 0:
                        _mark_full(d_idx)
                    assignments.append(
                        V3Assignment(
                            key=u.key,
                            day=dates[d_idx],
                            minutes=take,
                            slice_index=slice_idx,
                            activity=u.activity,
                            tier=u.tier,
                            subject=u.subject,
                            pool_item_id=u.pool_item_id,
                        )
                    )
                    slice_idx += 1
                    last_day_used = dates[d_idx]
                    remaining -= take
                    # A session limit is not a daily limit. Fill the remaining day
                    # with another bounded session, while spreading routine reviews.
                    if u.tier == "review" and dates[d_idx] < u.deadline:
                        d_idx = _find_next_open(d_idx + 1)
                    else:
                        d_idx = _find_next_open(d_idx)

        if remaining > 0:
            unscheduled.append(
                V3Unscheduled(
                    key=u.key,
                    remaining_minutes=remaining,
                    reason="insufficient_capacity_before_deadline",
                    tier=u.tier,
                )
            )
        else:
            if u.tier != "optional":
                remaining_core_count -= 1
            for dep_key in dependents.get(u.key, ()):
                if last_day_used is not None:
                    prev_req = prereq_finish_day.get(dep_key)
                    prereq_finish_day[dep_key] = (
                        max(prev_req, last_day_used) if prev_req else last_day_used
                    )
                in_degree[dep_key] -= 1
                if in_degree[dep_key] == 0:
                    dep_unit = unit_by_key[dep_key]
                    heapq.heappush(ready_heap, (_heap_key(dep_unit), dep_key))

    # Any cyclic/blocked dependents left with in_degree > 0 are explicitly reported unscheduled.
    for u in units:
        if in_degree[u.key] > 0:
            unscheduled.append(
                V3Unscheduled(
                    key=u.key,
                    remaining_minutes=u.minutes,
                    reason="prerequisite_unscheduled",
                    tier=u.tier,
                )
            )

    # A theoretical capacity ratio can be optimistic when work is indivisible,
    # blocked by prerequisites, restricted to a narrow window or an exam day.
    # Never report a feasible plan with missing required work.
    missing_core = sum(u.remaining_minutes for u in unscheduled if u.tier != "optional")
    if missing_core:
        rescue_active = True
        reason_codes.append("required_work_unscheduled")
        if "rescue_mode_active" not in reason_codes:
            reason_codes.append("rescue_mode_active")

    alloc_by_day: list[int] = [0] * len(sorted_caps)
    for a in assignments:
        alloc_by_day[date_to_idx[a.day]] += a.minutes

    day_summaries = tuple(
        V3DaySummary(
            day=sorted_caps[i].day,
            base_capacity=sorted_caps[i].minutes,
            effective_capacity=effective_cap[i],
            fixed_minutes=fixed_by_day[i],
            allocated_minutes=alloc_by_day[i],
            review_allocated=review_used[i],
            remaining_minutes=rem_cap[i],
            exam_subjects=sorted_caps[i].exam_subjects,
        )
        for i in range(len(sorted_caps))
    )

    return V3ScheduleResult(
        assignments=tuple(assignments),
        unscheduled=tuple(unscheduled),
        days=day_summaries,
        feasibility_ratio=feasibility,
        rescue_active=rescue_active,
        welcome_back_triggered=welcome_back,
        warnings=tuple(warnings),
        reason_codes=tuple(reason_codes),
    )


def build_horizon_capacities(
    *,
    start: date,
    end: date,
    daily_minutes: int,
    weekdays: list[int],
    weekly_minutes: dict[str, int] | None = None,
    date_minutes: dict[str, int] | None = None,
    exam_days: dict[date, tuple[list[str], bool]] | None = None,
) -> tuple[V3DayCapacity, ...]:
    """Helper to materialize V3DayCapacity entries across `[start, end]` inclusive."""
    wd = set(int(d) for d in weekdays)
    wm = weekly_minutes or {}
    dm = date_minutes or {}
    exams = exam_days or {}

    review_map: dict[date, list[str]] = defaultdict(list)
    for ex_day, (subjects, _has_end) in exams.items():
        prev_day = ex_day - timedelta(days=1)
        for subj in subjects:
            review_map[prev_day].append(subj)

    total_days = max(1, (end - start).days + 1)
    result: list[V3DayCapacity] = []
    for offset in range(total_days):
        day = start + timedelta(days=offset)
        iso = day.isoformat()
        if day.weekday() not in wd:
            mins = 0
        elif iso in dm:
            mins = int(dm[iso])
        elif str(day.weekday()) in wm:
            mins = int(wm[str(day.weekday())])
        else:
            mins = int(daily_minutes)
        ex_subjs, has_end = exams.get(day, ([], False))
        result.append(
            V3DayCapacity(
                day=day,
                minutes=max(0, min(960, mins)),
                exam_subjects=tuple(ex_subjs),
                exam_has_ends_at=bool(has_end),
                is_final_review_for=tuple(review_map.get(day, ())),
            )
        )
    return tuple(result)
