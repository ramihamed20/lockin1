"""Active Study weak-page remediation with 3-failure loop cap (SP18)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import CatalogSubject, LearningObject

from .services import plan_today, profile_for
from .v3_models import StudyPlan, TaskPoolItem
from .v3_services import active_planner_config, upsert_pool_item


@transaction.atomic
def handle_active_study_failure(
    user: User,
    *,
    sheet: LearningObject,
    catalog_subject: CatalogSubject | None = None,
    content_version: Any = None,
    edition: str = "university",
    weak_pages: list[int] | None = None,
    difficulty: str = "medium",
) -> dict[str, Any]:
    """Generate or escalate a targeted remedial TaskPoolItem; cap after 3 consecutive failures."""
    User.objects.select_for_update().get(pk=user.pk)
    cfg, _ = active_planner_config(user)
    max_failures = int(cfg.get("remediation_max_failures", 3))
    today = plan_today(profile_for(user))

    pages = sorted({int(p) for p in (weak_pages or []) if int(p) >= 1})
    page_start = pages[0] if pages else None
    page_end = pages[-1] if pages else None
    canonical_key = (
        f"remedial:active_study:{sheet.pk}:{edition}:p{page_start}-{page_end}"
        if page_start and page_end
        else f"remedial:active_study:{sheet.pk}:{edition}"
    )

    plan = (
        StudyPlan.objects.filter(
            user=user,
            status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
        )
        .order_by("target_date", "id")
        .first()
    )

    existing = (
        TaskPoolItem.objects.filter(user=user, canonical_key=canonical_key)
        .exclude(state=TaskPoolItem.State.ARCHIVED)
        .first()
    )

    if existing is None:
        if plan is not None:
            existing, _, _ = upsert_pool_item(
                user,
                plan=plan,
                plan_deadline=min(plan.target_date, today + timedelta(days=2)),
                canonical_key=canonical_key,
                activity=TaskPoolItem.Activity.READING,
                title=f"Review weak pages ({page_start}-{page_end})"
                if page_start and page_end
                else "Review weak Active Study section",
                tier=TaskPoolItem.Tier.REMEDIAL,
                catalog_subject=catalog_subject,
                sheet=sheet,
                content_version=content_version,
                edition=edition,
                page_start=page_start,
                page_end=page_end,
                difficulty=difficulty,
                estimated_minutes=max(10, min(45, len(pages) * 5 if pages else 15)),
                priority_reasons=["active_study_below_80"],
            )
        else:
            existing = TaskPoolItem.objects.create(
                user=user,
                canonical_key=canonical_key,
                tier=TaskPoolItem.Tier.REMEDIAL,
                activity=TaskPoolItem.Activity.READING,
                title="Review weak Active Study section",
                catalog_subject=catalog_subject,
                sheet=sheet,
                content_version=content_version,
                edition=edition,
                page_start=page_start,
                page_end=page_end,
                difficulty=difficulty,
                estimated_minutes=max(10, min(45, len(pages) * 5 if pages else 15)),
                remaining_minutes=max(10, min(45, len(pages) * 5 if pages else 15)),
                priority_reasons=["active_study_below_80"],
            )

    existing.attempt_count += 1
    existing.consecutive_failures += 1
    existing.weak_pages = sorted(set(list(existing.weak_pages or []) + pages))

    capped = existing.consecutive_failures >= max_failures
    alternative: str | None = None
    if capped:
        existing.state = TaskPoolItem.State.REMEDIATION_CAPPED
        existing.deferred_until = today + timedelta(days=2)
        if difficulty == "hard":
            alternative = "lower_difficulty_medium"
        elif difficulty == "medium":
            alternative = "lower_difficulty_easy_or_companion"
        else:
            alternative = "study_companion_or_48h_defer"
        reasons = list(existing.priority_reasons or [])
        if "remediation_loop_capped" not in reasons:
            reasons.append("remediation_loop_capped")
        existing.priority_reasons = reasons
    else:
        existing.state = TaskPoolItem.State.POOL_READY
        existing.deferred_until = None

    existing.revision += 1
    existing.updated_at = timezone.now()
    existing.save()
    return {
        "pool_item_id": str(existing.id),
        "weak_pages": existing.weak_pages,
        "consecutive_failures": existing.consecutive_failures,
        "remediation_capped": capped,
        "alternative": alternative,
        "state": existing.state,
        "mastery_claimed": False,
    }


@transaction.atomic
def reset_remediation_on_pass(user: User, *, sheet_id: UUID, edition: str = "university") -> int:
    """Clear active remedial items for a sheet once the student passes Active Study at >=80%."""
    now = timezone.now()
    return TaskPoolItem.objects.filter(
        user=user,
        sheet_id=sheet_id,
        edition=edition,
        tier=TaskPoolItem.Tier.REMEDIAL,
        state__in=(
            TaskPoolItem.State.POOL_READY,
            TaskPoolItem.State.SCHEDULED,
            TaskPoolItem.State.DEFERRED,
            TaskPoolItem.State.REMEDIATION_CAPPED,
        ),
    ).update(
        state=TaskPoolItem.State.COMPLETED,
        remaining_minutes=0,
        consecutive_failures=0,
        updated_at=now,
    )
