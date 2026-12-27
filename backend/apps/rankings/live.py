"""Live, cohort-scoped standings from the existing ranking evidence projection."""

import hashlib
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from django.db import connection
from django.db.models import Count, Q, Sum
from django.utils import timezone

from apps.accounts.models import User

from .models import RankingFact, RankingProfile

RANKING_TIMEZONE = ZoneInfo("Africa/Tripoli")


def period_bounds(*, period: str, now: datetime) -> tuple[datetime | None, datetime | None]:
    local = now.astimezone(RANKING_TIMEZONE)
    if period == "all_time":
        return None, None
    start = local.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "weekly":
        start -= timedelta(days=start.weekday())
        return start, start + timedelta(days=7)
    if period == "monthly":
        start = start.replace(day=1)
        end = (start + timedelta(days=32)).replace(day=1)
        return start, end
    raise ValueError("Unsupported ranking period")


def live_ranking(*, viewer: User, period: str = "weekly") -> dict[str, object]:
    now = timezone.now()
    start, end = period_bounds(period=period, now=now)
    cohort = viewer.cohort
    payload: dict[str, object] = {
        "period": period,
        "period_start": start,
        "period_end": end,
        "timezone": "Africa/Tripoli",
        "generated_at": now,
        "scope": "cohort",
        "cohort_required": cohort is None,
        "cohort_name": (cohort.name_ar if viewer.preferred_language == "ar" else cohort.name_en)
        if cohort
        else "",
        "participant_count": 0,
        "entries": [],
        "own_entry": None,
        "points_to_next_rank": None,
    }
    # An unassigned student must never fall back to a global comparison.
    if cohort is None:
        return payload
    if connection.vendor == "postgresql":
        if start is not None and end is not None:
            sql = """
                WITH agg AS (
                    SELECT
                        f.user_id,
                        SUM(f.points)::bigint AS score,
                        COUNT(f.id) FILTER (WHERE f.points > 0)::bigint AS evidence_count
                    FROM rankings_rankingfact f
                    INNER JOIN accounts_user u ON u.id = f.user_id
                    LEFT OUTER JOIN rankings_rankingprofile rp ON rp.user_id = u.id
                    WHERE f.is_valid = TRUE
                      AND f.occurred_at <= %s
                      AND f.cohort_id = %s
                      AND u.cohort_id = %s
                      AND u.is_active = TRUE
                      AND u.status = %s
                      AND (rp.included = TRUE OR rp.user_id IS NULL)
                      AND f.occurred_at >= %s
                      AND f.occurred_at < %s
                    GROUP BY f.user_id
                    HAVING SUM(f.points) > 0
                ),
                ranked AS (
                    SELECT
                        user_id,
                        score,
                        evidence_count,
                        RANK() OVER (ORDER BY score DESC) AS position,
                        ROW_NUMBER() OVER (ORDER BY score DESC, user_id ASC) AS rn,
                        COUNT(*) OVER () AS participant_count,
                        MIN(score) OVER (
                            ORDER BY score ASC
                            RANGE BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
                        ) AS next_higher_score
                    FROM agg
                )
                SELECT
                    user_id,
                    score,
                    evidence_count,
                    position,
                    rn,
                    participant_count,
                    next_higher_score
                FROM ranked
                WHERE rn <= 100 OR user_id = %s
                ORDER BY rn ASC
            """
            params: list[Any] = [
                now,
                cohort.id,
                cohort.id,
                User.Status.ACTIVE,
                start,
                end,
                viewer.id,
            ]
        else:
            sql = """
                WITH agg AS (
                    SELECT
                        f.user_id,
                        SUM(f.points)::bigint AS score,
                        COUNT(f.id) FILTER (WHERE f.points > 0)::bigint AS evidence_count
                    FROM rankings_rankingfact f
                    INNER JOIN accounts_user u ON u.id = f.user_id
                    LEFT OUTER JOIN rankings_rankingprofile rp ON rp.user_id = u.id
                    WHERE f.is_valid = TRUE
                      AND f.occurred_at <= %s
                      AND f.cohort_id = %s
                      AND u.cohort_id = %s
                      AND u.is_active = TRUE
                      AND u.status = %s
                      AND (rp.included = TRUE OR rp.user_id IS NULL)
                    GROUP BY f.user_id
                    HAVING SUM(f.points) > 0
                ),
                ranked AS (
                    SELECT
                        user_id,
                        score,
                        evidence_count,
                        RANK() OVER (ORDER BY score DESC) AS position,
                        ROW_NUMBER() OVER (ORDER BY score DESC, user_id ASC) AS rn,
                        COUNT(*) OVER () AS participant_count,
                        MIN(score) OVER (
                            ORDER BY score ASC
                            RANGE BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
                        ) AS next_higher_score
                    FROM agg
                )
                SELECT
                    user_id,
                    score,
                    evidence_count,
                    position,
                    rn,
                    participant_count,
                    next_higher_score
                FROM ranked
                WHERE rn <= 100 OR user_id = %s
                ORDER BY rn ASC
            """
            params = [
                now,
                cohort.id,
                cohort.id,
                User.Status.ACTIVE,
                viewer.id,
            ]
        with connection.cursor() as cur:
            cur.execute(sql, params)
            rows_raw = cur.fetchall()
        if not rows_raw:
            return payload
        participant_count = int(rows_raw[0][5])
        top_rows: list[dict[str, Any]] = []
        own_row: dict[str, Any] | None = None
        for uid, sc, ev, pos, rn, _pc, next_hi in rows_raw:
            row_dict = {
                "user_id": uid,
                "score": int(sc),
                "evidence_count": int(ev),
                "position": int(pos),
                "next_higher_score": int(next_hi) if next_hi is not None else None,
            }
            if rn <= 100:
                top_rows.append(row_dict)
            if uid == viewer.id:
                own_row = row_dict
        user_ids = {row["user_id"] for row in top_rows}
        if own_row is not None:
            user_ids.add(viewer.id)
        users = {
            user.id: user
            for user in User.objects.filter(id__in=user_ids).select_related("ranking_profile")
        }

        def serialize_pg(row: dict[str, Any]) -> dict[str, object]:
            user = users[row["user_id"]]
            profile = getattr(user, "ranking_profile", None)
            mode = profile.display_mode if profile else RankingProfile.DisplayMode.INITIALS
            key = hashlib.sha256(str(user.id).encode()).hexdigest()[:16]
            if user.id == viewer.id or mode == RankingProfile.DisplayMode.FULL_NAME:
                name = user.full_name or "Learner"
            elif mode == RankingProfile.DisplayMode.ANONYMOUS:
                name = f"Learner {key[:4].upper()}"
            else:
                name = " ".join(f"{word[0].upper()}." for word in user.full_name.split()[:3])
            return {
                "entry_key": key,
                "position": row["position"],
                "score": row["score"],
                "evidence_count": row["evidence_count"],
                "display_name": name or "Learner",
                "is_me": user.id == viewer.id,
            }

        entries = [serialize_pg(row) for row in top_rows]
        own_entry = next((entry for entry in entries if entry["is_me"]), None)
        if own_row is not None:
            if own_entry is None:
                own_entry = serialize_pg(own_row)
            if own_row["next_higher_score"] is not None:
                payload["points_to_next_rank"] = own_row["next_higher_score"] - own_row["score"]
        payload.update(participant_count=participant_count, entries=entries, own_entry=own_entry)
        return payload

    facts = RankingFact.objects.filter(
        is_valid=True,
        occurred_at__lte=now,
        cohort_id=cohort.id,
        user__cohort_id=cohort.id,
        user__is_active=True,
        user__status=User.Status.ACTIVE,
    ).filter(Q(user__ranking_profile__included=True) | Q(user__ranking_profile__isnull=True))
    if start is not None:
        facts = facts.filter(occurred_at__gte=start, occurred_at__lt=end)
    scores = (
        facts.values("user_id")
        .annotate(score=Sum("points"), evidence_count=Count("id", filter=Q(points__gt=0)))
        .filter(score__gt=0)
        .order_by("-score", "user_id")
    )
    all_scores = list(scores)
    top = all_scores[:100]
    own_index = next(
        (idx for idx, row in enumerate(all_scores) if row["user_id"] == viewer.id),
        None,
    )
    own = all_scores[own_index] if own_index is not None else None
    user_ids = {row["user_id"] for row in top}
    if own:
        user_ids.add(viewer.id)
    users = {
        user.id: user
        for user in User.objects.filter(id__in=user_ids).select_related("ranking_profile")
    }

    def serialize(row: dict[str, Any], position: int) -> dict[str, object]:
        user = users[row["user_id"]]
        profile = getattr(user, "ranking_profile", None)
        mode = profile.display_mode if profile else RankingProfile.DisplayMode.INITIALS
        key = hashlib.sha256(str(user.id).encode()).hexdigest()[:16]
        if user.id == viewer.id or mode == RankingProfile.DisplayMode.FULL_NAME:
            name = user.full_name or "Learner"
        elif mode == RankingProfile.DisplayMode.ANONYMOUS:
            name = f"Learner {key[:4].upper()}"
        else:
            name = " ".join(f"{word[0].upper()}." for word in user.full_name.split()[:3])
        return {
            "entry_key": key,
            "position": position,
            "score": row["score"],
            "evidence_count": row["evidence_count"],
            "display_name": name or "Learner",
            "is_me": user.id == viewer.id,
        }

    entries = []
    position = 0
    last_score = None
    for ordinal, row in enumerate(top, start=1):
        if row["score"] != last_score:
            position = ordinal
            last_score = row["score"]
        entries.append(serialize(row, position))
    own_entry = next((entry for entry in entries if entry["is_me"]), None)
    if own is not None and own_index is not None:
        higher_count = 0
        next_higher_score: int | None = None
        for idx in range(own_index - 1, -1, -1):
            candidate_score = all_scores[idx]["score"]
            if candidate_score > own["score"]:
                if next_higher_score is None:
                    next_higher_score = candidate_score
                higher_count = idx + 1
                break
        if own_entry is None:
            own_entry = serialize(own, higher_count + 1)
        if next_higher_score is not None:
            payload["points_to_next_rank"] = next_higher_score - own["score"]
    payload.update(participant_count=len(all_scores), entries=entries, own_entry=own_entry)
    return payload
