"""Bounded, read-only planning facts and server-side references for Starmo."""

import hashlib
import json
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID

from django.db.models import Count, OuterRef, Q, Subquery
from django.utils import timezone

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.intelligence.ai_privacy import PrivacyComplianceBlock, sanitize_student_prompt_text
from apps.intelligence.models import LearnerConceptState, LearnerMemoryProfile, LearningDecision
from apps.review.models import ReviewItem

from .learning_snapshot import student_exam_periods, student_exam_schedules_for_periods
from .models import StudyPlanItem
from .services import plan_today, profile_for
from .v3_models import MasterySnapshot, PlanRevision, PlanScope, StudyPlan, TaskPoolItem

OPEN = (StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS)
ACTIVE = (StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)


@dataclass(frozen=True)
class PlanChatContext:
    today: date
    facts: dict[str, Any]
    plans: dict[str, StudyPlan]
    tasks: dict[str, StudyPlanItem]
    version: str


def _safe_text(value: str, limit: int = 100) -> str:
    if not value.strip():
        return ""
    try:
        cleaned, _ = sanitize_student_prompt_text(value[:limit])
        return cleaned
    except PrivacyComplianceBlock:
        return ""


def _learning_evidence(user: User, *, language: str) -> dict[str, Any]:
    memory = (
        LearnerMemoryProfile.objects.filter(user=user)
        .values("memory_epoch", "personalization_enabled")
        .first()
    )
    if memory and not memory["personalization_enabled"]:
        return {"available": False}
    epoch = memory["memory_epoch"] if memory else 1
    subjects = student_subjects(user).values("pk")
    mastery_rows = MasterySnapshot.objects.filter(user=user, sheet__isnull=True)
    latest_mastery = (
        mastery_rows.filter(catalog_subject_id=OuterRef("catalog_subject_id"))
        .order_by("-computed_at", "id")
        .values("id")[:1]
    )
    mastery = (
        mastery_rows.filter(catalog_subject__in=subjects, pk=Subquery(latest_mastery))
        .order_by("-computed_at", "id")
        .select_related("catalog_subject")[:5]
    )
    concepts = (
        LearnerConceptState.objects.filter(
            user=user,
            memory_epoch=epoch,
            concept__status="published",
            status__in=("needs_practice", "improving", "needs_verification", "good_evidence"),
        )
        .select_related("concept")
        .order_by("next_review_at", "-evidence_count", "id")[:6]
    )
    decisions = (
        LearningDecision.objects.filter(
            user=user,
            memory_epoch=epoch,
            concept__status="published",
        )
        .exclude(decision_type=LearningDecision.DecisionType.NO_ACTION)
        .select_related("concept")[:4]
    )
    return {
        "available": True,
        "subject_estimates": [
            {
                "subject": _safe_text(row.catalog_subject.title),
                "mastery_score": row.mastery_score,
                "readiness_score": row.readiness_score,
                "sample_size": row.sample_size,
                "confidence": row.confidence,
                "as_of": row.computed_at.date().isoformat(),
            }
            for row in mastery
        ],
        "concepts": [
            {
                "concept": _safe_text(
                    row.concept.title_ar if language == "ar" else row.concept.title_en
                ),
                "status": row.status,
                "confidence": row.confidence,
                "evidence_count": row.evidence_count,
                "next_review": row.next_review_at.date().isoformat()
                if row.next_review_at
                else None,
            }
            for row in concepts
        ],
        "intelligence_decisions": [
            {
                "concept": _safe_text(
                    row.concept.title_ar if language == "ar" else row.concept.title_en
                ),
                "decision": row.decision_type,
                "reason": _safe_text(
                    row.rationale_ar if language == "ar" else row.rationale_en, 260
                ),
                "as_of": row.created_at.date().isoformat(),
            }
            for row in decisions
        ],
        "memory_epoch": epoch,
    }


def read_plan_chat_context(user: User, *, language: str) -> PlanChatContext:
    profile = profile_for(user)
    today = plan_today(profile)
    active = StudyPlan.objects.filter(user=user, status__in=ACTIVE)
    plans = {f"P{index}": plan for index, plan in enumerate(active[:6], 1)}
    scopes = (
        PlanScope.objects.filter(
            plan__in=plans.values(),
            catalog_subject__in=student_subjects(user),
        )
        .select_related("catalog_subject")
        .order_by("priority_order", "id")[:14]
    )
    scopes_by_plan: dict[UUID, list[dict[str, Any]]] = {}
    for scope in scopes:
        scopes_by_plan.setdefault(scope.plan_id, []).append(
            {
                "subject": _safe_text(scope.catalog_subject.title),
                "deadline": scope.subject_deadline.isoformat() if scope.subject_deadline else None,
            }
        )
    periods = list(student_exam_periods(user=user)[:5])
    exams = [
        {"subject": _safe_text(row.subject.title), "date": row.scheduled_on.isoformat()}
        for row in student_exam_schedules_for_periods(user=user, periods=periods)
        if row.scheduled_on >= today
    ][:8]
    authorized_subjects = student_subjects(user)
    visible_tasks = StudyPlanItem.objects.filter(
        Q(catalog_subject__isnull=True) | Q(catalog_subject__in=authorized_subjects),
        user=user,
        status__in=(*OPEN, StudyPlanItem.Status.COMPLETED),
    ).select_related("catalog_subject", "content_version")
    open_tasks = visible_tasks.filter(status__in=OPEN)
    records = {
        "today": visible_tasks.filter(scheduled_date=today)[:8],
        "upcoming": open_tasks.filter(scheduled_date__gt=today)[:7],
        "overdue": open_tasks.filter(scheduled_date__lt=today).order_by("-scheduled_date", "id")[
            :4
        ],
        "recently_completed": visible_tasks.filter(status=StudyPlanItem.Status.COMPLETED)
        .exclude(scheduled_date=today)
        .order_by("-completed_at", "id")[:4],
    }
    tasks: dict[str, StudyPlanItem] = {}
    schedule: dict[str, list[dict[str, object]]] = {}
    for section, rows in records.items():
        schedule[section] = []
        for row in rows:
            ref = f"T{len(tasks) + 1}"
            tasks[ref] = row
            schedule[section].append(
                {
                    "ref": ref,
                    "subject": _safe_text(row.catalog_subject.title) if row.catalog_subject else "",
                    "sheet": _safe_text(row.content_version.title) if row.content_version else "",
                    "activity": row.activity,
                    "status": row.status,
                    "date": row.scheduled_date.isoformat(),
                    "minutes": row.duration_minutes,
                    "pages": [row.page_start, row.page_end] if row.page_start else None,
                    "evidence": row.evidence_source
                    if row.status == StudyPlanItem.Status.COMPLETED
                    else None,
                }
            )
    remaining = TaskPoolItem.objects.filter(
        Q(catalog_subject__isnull=True) | Q(catalog_subject__in=authorized_subjects),
        user=user,
        plan_links__plan__in=active,
        plan_links__suppressed_for_plan=False,
        state__in=("pool_ready", "curriculum_backlog", "scheduled", "in_progress", "deferred"),
    ).distinct()
    revision = PlanRevision.objects.filter(user=user).first()
    today_counts = {
        row["status"]: row["total"]
        for row in visible_tasks.filter(scheduled_date=today)
        .order_by()
        .values("status")
        .annotate(total=Count("id"))
    }
    facts = {
        "language": language,
        "local_date": today.isoformat(),
        "active_plan_count": active.count(),
        "plans": [
            {
                "ref": ref,
                "mode": row.mode,
                "goal": row.goal_type,
                "target_date": row.target_date.isoformat(),
                "status": row.status,
                "automatic_planning": row.auto_replan_enabled,
                "subjects": scopes_by_plan.get(row.pk, []),
            }
            for ref, row in plans.items()
        ],
        "exams": exams,
        "schedule": schedule,
        "today_tasks": sum(today_counts.values()),
        "today_completed": today_counts.get(StudyPlanItem.Status.COMPLETED, 0),
        "overdue_tasks": open_tasks.filter(scheduled_date__lt=today).count(),
        "remaining_curriculum_tasks": remaining.count(),
        "remaining_curriculum_sample": [
            {
                "subject": _safe_text(row.catalog_subject.title) if row.catalog_subject else "",
                "activity": row.activity,
                "remaining_minutes": row.remaining_minutes,
                "state": row.state,
                "priority": row.tier,
            }
            for row in remaining.select_related("catalog_subject").order_by("tier", "id")[:5]
        ],
        "due_reviews": ReviewItem.objects.filter(
            user=user,
            state=ReviewItem.State.ACTIVE,
            next_review_at__lte=timezone.now(),
        ).count(),
        "availability": {
            "configured": not profile._state.adding,
            "daily_minutes": profile.daily_minutes,
            "weekdays_monday_zero": profile.weekdays,
            "weekly_overrides": profile.weekly_minutes,
            "date_overrides": dict(
                sorted(
                    (day, minutes)
                    for day, minutes in (profile.date_minutes or {}).items()
                    if day >= today.isoformat()
                )[:16]
            ),
        },
        "latest_planning_decision": {
            "trigger": revision.trigger,
            "reason_codes": [_safe_text(str(code), 60) for code in revision.reason_codes[:8]],
        }
        if revision
        else None,
        "academic_evidence": _learning_evidence(user, language=language),
    }
    # Do not send identifiers, versions or private user-authored task titles to the model.
    version_input = {
        "facts": facts,
        "revision": str(revision.pk) if revision else "",
        "plans": [(str(row.pk), row.revision, row.title) for row in plans.values()],
        "tasks": [(str(row.pk), row.revision, row.title) for row in tasks.values()],
        "availability": profile.revision,
    }
    encoded = json.dumps(version_input, sort_keys=True, default=str, ensure_ascii=False)
    version = hashlib.sha256(encoded.encode()).hexdigest()
    return PlanChatContext(today, facts, plans, tasks, version)
