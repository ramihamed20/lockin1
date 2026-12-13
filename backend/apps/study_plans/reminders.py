"""Account-owned daily briefing projection for existing notification & web push producers (SP34)."""

from datetime import date, timedelta
from typing import Any

from django.conf import settings
from django.utils import timezone

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.review.models import ReviewItem

from .models import StudyPlanItem
from .v3_models import AnalysisRun, StudyPlan
from .v3_services import is_v3_enabled_for_user


def daily_plan_briefing(*, user: User, today: date) -> dict[str, Any] | None:
    """Return today's study briefing counts for Study Plan 3.0 (or v2 fallback)."""
    v3_enabled, _ = is_v3_enabled_for_user(user)
    if v3_enabled:
        active_plans = list(
            StudyPlan.objects.filter(
                user=user,
                status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
            ).only("id", "rescue_active", "target_date")
        )
        rows = list(
            StudyPlanItem.objects.filter(
                user=user,
                status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
                scheduled_date=today,
            )
            .order_by("created_at", "id")
            .values("duration_minutes")[:48]
        )
        due_reviews = ReviewItem.objects.filter(
            user=user, state=ReviewItem.State.ACTIVE, next_review_at__lte=timezone.now()
        ).count()
        has_recent_report = AnalysisRun.objects.filter(
            user=user,
            created_at__gte=timezone.now() - timedelta(hours=48),
            status__in=(AnalysisRun.Status.SUCCEEDED, AnalysisRun.Status.FALLBACK),
        ).exists()
        rescue_active = any(p.rescue_active for p in active_plans)
        upcoming_exam_days = min(
            ((p.target_date - today).days for p in active_plans if p.target_date >= today),
            default=None,
        )
        deadline_near = upcoming_exam_days is not None and 0 <= upcoming_exam_days <= 3
        if not rows and due_reviews == 0 and not has_recent_report and not deadline_near:
            return None
        return {
            "count": len(rows),
            "minutes": sum(int(row["duration_minutes"]) for row in rows),
            "due_reviews": due_reviews,
            "rescue_active": rescue_active,
            "upcoming_exam_days": upcoming_exam_days,
            "has_new_48h_report": has_recent_report,
            "plan_version": 3,
        }

    if not getattr(settings, "STUDY_PLAN_V2_ENABLED", False) or user.cohort_id is None:
        return None
    allowed = getattr(settings, "STUDY_PLAN_V2_USER_IDS", [])
    if allowed and str(user.pk) not in allowed:
        return None
    rows = list(
        StudyPlanItem.objects.filter(
            user=user,
            status="planned",
            scheduled_date=today,
            catalog_subject__in=student_subjects(user),
            planner_run__period__cohort_id=user.cohort_id,
        )
        .order_by("created_at", "id")
        .values("duration_minutes")[:48]
    )
    if not rows:
        return None
    return {"count": len(rows), "minutes": sum(row["duration_minutes"] for row in rows)}
