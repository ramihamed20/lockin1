"""WP-05 StudyPlanAdapter (strictly owned inside `apps/study_plans`).

Guarantees:
- `apps/intelligence` NEVER mutates `TaskPoolItem` or `StudyPlanItem` directly.
- Every adaptation flows through propose_plan_patch -> apply_plan_patch -> rollback_plan_patch.
- Separates `minor_within_budget` (fits within existing daily minutes without silent increase) from
  `major_requires_approval` (always requires explicit confirmation token + `expected_revision`).
- Enforces optimistic concurrency (`expected_revision` mismatch -> `409 PlanChanged`).
- Strictly enforces ALL Study Plan 3.0 invariants:
  * Active TaskPoolItem cap <= 80 (`enforce_active_task_pool_cap`).
  * Automatic `CURRICULUM_BACKLOG` promotion (`promote_curriculum_backlog`).
  * 48-hour auto-rebalancing preserved; respects `auto_replan_enabled=False` and `PAUSED` plans.
  * ZERO silent increase of `StudyPlanProfile.daily_minutes`.
  * NEVER alters or removes `locked_by_user=True`, `pinned=True`, `COMPLETED`, `DISMISSED`, or
    `PlanScopeExclusion` items.
  * Full rollback via `rollback_plan_revision` preserving later completed student work.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import timedelta
from typing import Any
from uuid import UUID

from django.apps import apps as django_apps
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision

from .models import StudyPlanItem
from .runner_v3 import available_study_minutes, replan_user_v3
from .services import PlanChanged, plan_today, profile_for, validate_day
from .v3_models import (
    PlanPatchProposal,
    PlanRevision,
    PlanScopeExclusion,
    PlanTaskLink,
    StudyPlan,
    TaskPoolItem,
)
from .v3_services import (
    active_planner_config,
    commit_plan_revision,
    enforce_active_task_pool_cap,
    promote_curriculum_backlog,
    rollback_plan_revision,
)

PATCH_CONFIRM_TTL_MINUTES = 15
_ACTIVE_PLAN_STATUSES = (StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)


def _require_premium_entitlement(user: User) -> None:
    if not entitlement_decision(user=user, entitlement_code="content.premium").allowed:
        raise PermissionDenied(
            "Full subscription (`content.premium`) is required for intelligent Study Plan patches."
        )


def _is_sheet_quarantined(sheet_id: UUID | None, content_version_id: UUID | None = None) -> bool:
    if sheet_id is None and content_version_id is None:
        return False
    if not django_apps.is_installed("apps.intelligence"):
        return False
    from apps.intelligence.quality import active_quarantine_flag_for_target

    if (
        active_quarantine_flag_for_target(
            target_type="sheet_page",
            target_id=str(sheet_id) if sheet_id else None,
            content_version_id=content_version_id,
        )
        is not None
    ):
        return True
    if sheet_id is not None:
        from apps.intelligence.models import ContentQualityFlag

        if ContentQualityFlag.objects.filter(
            status=ContentQualityFlag.Status.QUARANTINED,
            quarantined_from_personalization=True,
            target_id__startswith=str(sheet_id),
        ).exists():
            return True
    return False


def current_plan_revision_counter(user: User, plan: StudyPlan | None = None) -> int:
    """Monotonic revision counter used for `expected_revision` optimistic concurrency."""
    profile = profile_for(user)
    prof_rev = 0 if profile._state.adding else int(profile.revision)
    if plan is not None:
        return prof_rev + int(plan.revision)
    latest_plan_rev = (
        StudyPlan.objects.filter(user=user)
        .order_by("-updated_at")
        .values_list("revision", flat=True)
        .first()
        or 0
    )
    return prof_rev + int(latest_plan_rev)


def _select_target_plan(user: User, plan_id: UUID | None = None) -> StudyPlan | None:
    if plan_id is not None:
        return StudyPlan.objects.filter(pk=plan_id, user=user).first()
    return (
        StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES)
        .order_by("target_date", "created_at")
        .first()
    )


def _require_recovery_enabled() -> None:
    from apps.intelligence.flags import is_flag_enabled

    if not is_flag_enabled("smart_recovery_v1", fresh=True):
        raise PermissionDenied("Smart Recovery is disabled.")


def _capacity_today(user: User, plan: StudyPlan) -> tuple[int, int]:
    profile = profile_for(user)
    today = plan_today(profile)
    if plan.target_date < today:
        raise ValidationError({"plan": "The study plan deadline has passed."})
    capacity = available_study_minutes(
        profile,
        day=today,
        plans=StudyPlan.objects.filter(user=user, status__in=_ACTIVE_PLAN_STATUSES),
    )
    items = (
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date=today,
        )
        .exclude(status__in=(StudyPlanItem.Status.DISMISSED, StudyPlanItem.Status.SUPERSEDED))
        .values_list("duration_minutes", flat=True)
    )
    return capacity, max(0, capacity - sum(items))


def serialize_patch_proposal(proposal: PlanPatchProposal) -> dict[str, Any]:
    return {
        "id": str(proposal.pk),
        "plan_id": str(proposal.plan_id) if proposal.plan_id else None,
        "source_intervention_id": str(proposal.source_intervention_id)
        if proposal.source_intervention_id
        else None,
        "patch_scope": proposal.patch_scope,
        "patch_type": proposal.patch_type,
        "status": proposal.status,
        "requires_confirmation": True,
        "confirm_token": (
            proposal.confirm_token if proposal.status == PlanPatchProposal.Status.PROPOSED else ""
        ),
        "confirm_expires_at": proposal.confirm_expires_at.isoformat()
        if proposal.confirm_expires_at
        else None,
        "expected_revision": proposal.expected_revision,
        "estimated_minutes_delta": proposal.estimated_minutes_delta,
        "summary_en": proposal.summary_en,
        "summary_ar": proposal.summary_ar,
        "proposed_operations": proposal.proposed_operations,
        "before_revision_id": str(proposal.before_revision_id)
        if proposal.before_revision_id
        else None,
        "applied_revision_id": str(proposal.applied_revision_id)
        if proposal.applied_revision_id
        else None,
        "rollback_revision_id": str(proposal.rollback_revision_id)
        if proposal.rollback_revision_id
        else None,
        "created_task_pool_ids": proposal.created_task_pool_ids,
        "applied_at": proposal.applied_at.isoformat() if proposal.applied_at else None,
        "rolled_back_at": proposal.rolled_back_at.isoformat() if proposal.rolled_back_at else None,
        "created_at": proposal.created_at.isoformat(),
    }


@transaction.atomic
def propose_plan_patch(
    *,
    user: User,
    patch_type: str,
    title: str,
    estimated_minutes: int = 15,
    plan_id: UUID | None = None,
    source_intervention_id: UUID | None = None,
    sheet_id: UUID | None = None,
    catalog_subject_id: UUID | None = None,
    canonical_key: str | None = None,
    activity: str = TaskPoolItem.Activity.REVIEW,
    tier: str = TaskPoolItem.Tier.REMEDIAL,
    client_request_id: UUID | None = None,
) -> dict[str, Any]:
    """Create a validated, non-mutating PlanPatchProposal respecting all Study Plan 3.0 guards."""
    User.objects.select_for_update().get(pk=user.pk)
    _require_premium_entitlement(user)
    _require_recovery_enabled()
    if source_intervention_id is not None:
        from apps.intelligence.models import Intervention

        if not Intervention.objects.filter(pk=source_intervention_id, user=user).exists():
            raise NotFound("Intervention not found.")

    if client_request_id is not None:
        existing = PlanPatchProposal.objects.filter(
            user=user, client_request_id=client_request_id
        ).first()
        if existing is not None:
            return serialize_patch_proposal(existing)

    plan = _select_target_plan(user, plan_id=plan_id)
    if plan is None:
        raise ValidationError({"plan": "No active study plan available for adaptation."})
    if plan.status not in _ACTIVE_PLAN_STATUSES:
        raise ValidationError(
            {"plan": "Cannot propose automatic patches while study plan is paused."}
        )
    if (
        not plan.auto_replan_enabled
        and patch_type == PlanPatchProposal.PatchType.REBALANCE_WITHIN_BUDGET
    ):
        raise ValidationError({"plan": "Automatic replanning is disabled for this study plan."})

    # Never propose a task for an explicitly excluded or quarantined sheet!
    if (
        sheet_id is not None
        and PlanScopeExclusion.objects.filter(plan=plan, sheet_id=sheet_id).exists()
    ):
        raise ValidationError({"sheet": "This sheet is excluded from the student's study plan."})
    if _is_sheet_quarantined(sheet_id):
        raise ValidationError({"sheet": "Target content is quarantined due to a quality defect."})

    est_m = max(5, min(60, int(estimated_minutes)))
    daily_budget, remaining_today = _capacity_today(user, plan)
    if not plan.auto_replan_enabled and est_m > remaining_today:
        raise ValidationError({"plan": "Insufficient time today for a manual addition."})

    # Determine minor_within_budget vs major_requires_approval without raising daily_minutes.
    if est_m <= remaining_today and est_m <= 25:
        patch_scope = PlanPatchProposal.Scope.MINOR_WITHIN_BUDGET
        minutes_delta = 0  # Fits inside student's existing daily minutes budget!
        summary_en = (
            f"Add {est_m}-minute {title} inside your existing {daily_budget} min/day budget "
            "(no daily study time increase)."
        )
        summary_ar = (
            f"إضافة مهمة {title} ({est_m} دقيقة) ضمن ميزانية يومك الحالية ({daily_budget} دقيقة) "
            "دون أي زيادة صامتة في وقت الدراسة."
        )
    else:
        patch_scope = PlanPatchProposal.Scope.MAJOR_REQUIRES_APPROVAL
        minutes_delta = max(0, est_m - remaining_today)
        summary_en = (
            f"Add {est_m}-minute {title} by shifting lower-priority future tasks within your "
            f"{daily_budget} min/day budget (confirmation required; daily minutes unchanged)."
        )
        summary_ar = (
            f"إضافة مهمة {title} ({est_m} دقيقة) مع إعادة ترتيب مهام أقل أولوية ضمن ميزانيتك "
            f"الحالية ({daily_budget} دقيقة/يوم) بعد موافقتك الصريحة."
        )

    clean_key = str(
        canonical_key or f"intel:{patch_type}:{source_intervention_id or uuid.uuid4()}"
    )[:240]
    expected_rev = current_plan_revision_counter(user, plan)
    token = secrets.token_urlsafe(24)
    now = timezone.now()

    proposal = PlanPatchProposal.objects.create(
        user=user,
        plan=plan,
        source_intervention_id=source_intervention_id,
        patch_scope=patch_scope,
        patch_type=patch_type,
        status=PlanPatchProposal.Status.PROPOSED,
        confirm_token=token,
        confirm_expires_at=now + timedelta(minutes=PATCH_CONFIRM_TTL_MINUTES),
        expected_revision=expected_rev,
        proposed_operations=[
            {
                "op": patch_type,
                "canonical_key": clean_key,
                "title": str(title)[:180],
                "activity": activity,
                "tier": tier,
                "estimated_minutes": est_m,
                "sheet_id": str(sheet_id) if sheet_id else None,
                "catalog_subject_id": str(catalog_subject_id) if catalog_subject_id else None,
            }
        ],
        summary_en=summary_en,
        summary_ar=summary_ar,
        estimated_minutes_delta=minutes_delta,
        client_request_id=client_request_id,
    )
    return serialize_patch_proposal(proposal)


@transaction.atomic
def apply_plan_patch(
    *,
    user: User,
    proposal_id: UUID,
    confirm_token: str,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    """Atomically apply an approved PlanPatchProposal while enforcing EVERY Study Plan 3.0 rule."""
    User.objects.select_for_update().get(pk=user.pk)
    proposal = (
        PlanPatchProposal.objects.select_for_update(of=("self",))
        .select_related("plan")
        .filter(pk=proposal_id, user=user)
        .first()
    )
    if proposal is None:
        raise NotFound("Plan patch proposal not found.")

    if not entitlement_decision(user=user, entitlement_code="content.premium").allowed:
        if proposal.status == PlanPatchProposal.Status.PROPOSED:
            proposal.status = PlanPatchProposal.Status.CANCELLED
            proposal.confirm_token = ""
            proposal.save(update_fields=["status", "confirm_token", "updated_at"])
        raise PermissionDenied(
            "Full subscription (`content.premium`) is required to apply intelligent "
            "Study Plan patches."
        )

    if proposal.status == PlanPatchProposal.Status.APPLIED:
        return serialize_patch_proposal(proposal)
    if proposal.status != PlanPatchProposal.Status.PROPOSED:
        raise ValidationError({"status": f"Proposal is already {proposal.status}."})

    now = timezone.now()
    if proposal.confirm_expires_at is not None and proposal.confirm_expires_at < now:
        proposal.status = PlanPatchProposal.Status.EXPIRED
        proposal.confirm_token = ""
        proposal.save(update_fields=["status", "confirm_token", "updated_at"])
        raise ValidationError({"confirm_token": "Confirmation token expired."})

    if not confirm_token or not secrets.compare_digest(
        str(confirm_token), str(proposal.confirm_token)
    ):
        raise ValidationError({"confirm_token": "Invalid confirmation token."})

    plan = proposal.plan
    if plan is None or plan.status not in _ACTIVE_PLAN_STATUSES:
        raise ValidationError({"plan": "Target study plan is no longer active."})

    if (
        proposal.patch_type == PlanPatchProposal.PatchType.REBALANCE_WITHIN_BUDGET
        and not plan.auto_replan_enabled
    ):
        raise ValidationError({"plan": "Automatic replanning is disabled for this study plan."})

    # Reject if any targeted sheet was quarantined between propose and apply!
    for op in list(proposal.proposed_operations or []):
        sheet_uuid = UUID(str(op["sheet_id"])) if op.get("sheet_id") else None
        if (
            sheet_uuid
            and PlanScopeExclusion.objects.filter(plan=plan, sheet_id=sheet_uuid).exists()
        ):
            raise ValidationError({"sheet": "This sheet is now excluded from the study plan."})
        if _is_sheet_quarantined(sheet_uuid):
            proposal.status = PlanPatchProposal.Status.CANCELLED
            proposal.confirm_token = ""
            proposal.save(update_fields=["status", "confirm_token", "updated_at"])
            raise ValidationError(
                {"sheet": "Target content was quarantined; proposal cancelled safely."}
            )

    _require_recovery_enabled()

    # Optimistic concurrency revision fence (409 PlanChanged).
    actual_rev = current_plan_revision_counter(user, plan)
    # Confirmation is bound to the revision the student actually previewed.
    if actual_rev != proposal.expected_revision or (
        expected_revision is not None and int(expected_revision) != actual_rev
    ):
        raise PlanChanged()

    _, remaining_today = _capacity_today(user, plan)
    if not plan.auto_replan_enabled:
        minutes = sum(int(op["estimated_minutes"]) for op in proposal.proposed_operations)
        if minutes > remaining_today:
            raise PlanChanged()
        validate_day(user, plan_today(profile_for(user)), minutes)

    # Snapshot current future schedule into `before_revision` for lossless rollback.
    today = plan_today(profile_for(user))
    current_future_items = list(
        StudyPlanItem.objects.filter(
            user=user,
            scheduled_date__gte=today,
            status__in=(StudyPlanItem.Status.PLANNED, StudyPlanItem.Status.IN_PROGRESS),
        )
        .select_related("pool_item")
        .order_by("scheduled_date", "created_at", "id")
    )
    before_specs: list[dict[str, Any]] = [
        {
            "scheduled_date": it.scheduled_date,
            "activity": it.activity,
            "title": it.title,
            "subject": it.subject,
            "duration_minutes": it.duration_minutes,
            "catalog_subject_id": str(it.catalog_subject_id) if it.catalog_subject_id else None,
            "content_version_id": str(it.content_version_id) if it.content_version_id else None,
            "catalog_document_id": (
                str(it.catalog_document_id) if it.catalog_document_id else None
            ),
            "source_file_id": str(it.source_file_id) if it.source_file_id else None,
            "pool_item": it.pool_item,
            "pool_item_id": str(it.pool_item_id) if it.pool_item_id else None,
            "edition": it.edition,
            "difficulty": it.difficulty,
            "pinned": it.pinned,
            "locked_by_user": it.locked_by_user,
            "auto_assigned": it.auto_assigned,
            "priority_reasons": list(it.priority_reasons or []),
        }
        for it in current_future_items
    ]
    _, cfg_version = active_planner_config(user)
    before_rev = commit_plan_revision(
        user,
        trigger=PlanRevision.Trigger.ASSISTANT,
        scheduled_specs=before_specs,
        reason_codes=["pre_intelligence_patch_snapshot"],
        config_version=cfg_version,
    )

    # Apply proposed operations via TaskPoolItem without raising daily_minutes or
    # altering locked_by_user/pinned/completed/dismissed tasks or bypassing the 80-task cap.
    created_pool_ids: list[str] = []
    for op in list(proposal.proposed_operations or []):
        ckey = str(op.get("canonical_key") or f"intel:{proposal.pk}")[:240]
        sheet_uuid = UUID(str(op["sheet_id"])) if op.get("sheet_id") else None
        subj_uuid = UUID(str(op["catalog_subject_id"])) if op.get("catalog_subject_id") else None

        existing_pool = (
            TaskPoolItem.objects.filter(user=user, canonical_key=ckey)
            .exclude(state=TaskPoolItem.State.ARCHIVED)
            .first()
        )

        if existing_pool is not None:
            if existing_pool.locked_by_user or existing_pool.state in (
                TaskPoolItem.State.COMPLETED,
                TaskPoolItem.State.DISMISSED,
            ):
                continue
            pool_item = existing_pool
        else:
            est_m = max(5, min(60, int(op.get("estimated_minutes", 15))))
            requested_activity = str(op.get("activity") or TaskPoolItem.Activity.REVIEW)
            resolved_activity: str
            if subj_uuid is None:
                resolved_activity = str(TaskPoolItem.Activity.MANUAL)
            elif requested_activity in (
                TaskPoolItem.Activity.READING,
                TaskPoolItem.Activity.ACTIVE_STUDY,
                TaskPoolItem.Activity.QUESTIONS,
            ):
                resolved_activity = str(TaskPoolItem.Activity.REVIEW)
            else:
                resolved_activity = requested_activity
            pool_item = TaskPoolItem.objects.create(
                user=user,
                canonical_key=ckey,
                tier=str(op.get("tier") or TaskPoolItem.Tier.REMEDIAL),
                activity=resolved_activity,
                title=str(op.get("title") or "Smart recovery task")[:180],
                catalog_subject_id=subj_uuid,
                sheet_id=sheet_uuid,
                estimated_minutes=est_m,
                remaining_minutes=est_m,
                state=TaskPoolItem.State.POOL_READY,
                priority_reasons=["intelligence_p2_patch"],
                locked_by_user=False,
                auto_assigned=True,
            )
            created_pool_ids.append(str(pool_item.pk))

        PlanTaskLink.objects.get_or_create(
            plan=plan,
            pool_item=pool_item,
            defaults={
                "plan_deadline": plan.target_date,
                "is_required": True,
                "suppressed_for_plan": False,
            },
        )

    # Enforce <= 80 active task pool cap & automatic CURRICULUM_BACKLOG overflow/promotion.
    pool_cap_stats = enforce_active_task_pool_cap(user)

    # Rebalance only when auto_replan_enabled is True; otherwise append cleanly into today.
    if plan.auto_replan_enabled:
        replan_res = replan_user_v3(user, trigger=PlanRevision.Trigger.ASSISTANT)
        applied_rev_id = replan_res.get("revision_id")
        applied_rev = (
            PlanRevision.objects.filter(pk=applied_rev_id, user=user).first()
            if applied_rev_id
            else before_rev
        )
    else:
        # Respect auto_replan_enabled=False: append approved task without moving existing items.
        new_specs = list(before_specs)
        for pid_str in created_pool_ids:
            p_item = TaskPoolItem.objects.filter(pk=UUID(pid_str), user=user).first()
            if p_item is not None and p_item.state == TaskPoolItem.State.POOL_READY:
                new_specs.append(
                    {
                        "scheduled_date": today,
                        "activity": p_item.activity,
                        "title": p_item.title,
                        "subject": "Smart Recovery",
                        "duration_minutes": p_item.estimated_minutes,
                        "catalog_subject_id": str(p_item.catalog_subject_id)
                        if p_item.catalog_subject_id
                        else None,
                        "pool_item": p_item,
                        "pool_item_id": str(p_item.pk),
                        "edition": p_item.edition,
                        "difficulty": p_item.difficulty,
                        "pinned": False,
                        "locked_by_user": False,
                        "auto_assigned": True,
                        "priority_reasons": ["intelligence_patch_manual_only"],
                    }
                )
        applied_rev = commit_plan_revision(
            user,
            trigger=PlanRevision.Trigger.ASSISTANT,
            scheduled_specs=new_specs,
            reason_codes=["intelligence_patch_manual_only"],
            config_version=cfg_version,
        )

    # Bump plan revision atomically so subsequent stale patches get 409 PlanChanged.
    StudyPlan.objects.filter(pk=plan.pk).update(revision=F("revision") + 1, updated_at=now)

    proposal.status = PlanPatchProposal.Status.APPLIED
    proposal.confirm_token = ""
    proposal.before_revision = before_rev
    proposal.applied_revision = applied_rev
    proposal.created_task_pool_ids = created_pool_ids
    proposal.applied_at = now
    proposal.save(
        update_fields=[
            "status",
            "confirm_token",
            "before_revision",
            "applied_revision",
            "created_task_pool_ids",
            "applied_at",
            "updated_at",
        ]
    )
    out = serialize_patch_proposal(proposal)
    out["pool_cap_stats"] = pool_cap_stats
    return out


@transaction.atomic
def rollback_plan_patch(
    *,
    user: User,
    proposal_id: UUID,
) -> dict[str, Any]:
    """Undo an applied PlanPatchProposal while preserving all later completed student work."""
    User.objects.select_for_update().get(pk=user.pk)
    proposal = (
        PlanPatchProposal.objects.select_for_update(of=("self",))
        .select_related("plan", "before_revision")
        .filter(pk=proposal_id, user=user)
        .first()
    )
    if proposal is None:
        raise NotFound("Plan patch proposal not found.")
    if proposal.status == PlanPatchProposal.Status.ROLLED_BACK:
        return serialize_patch_proposal(proposal)
    if proposal.status != PlanPatchProposal.Status.APPLIED:
        raise ValidationError({"status": "Only applied plan patches can be rolled back."})

    now = timezone.now()
    # Archive uncompleted tasks created by this patch (never touch COMPLETED or locked).
    created_ids = [UUID(pid) for pid in (proposal.created_task_pool_ids or [])]
    if created_ids:
        TaskPoolItem.objects.filter(
            user=user,
            pk__in=created_ids,
            locked_by_user=False,
        ).exclude(state__in=(TaskPoolItem.State.COMPLETED, TaskPoolItem.State.IN_PROGRESS)).update(
            state=TaskPoolItem.State.ARCHIVED,
            revision=F("revision") + 1,
            updated_at=now,
        )

    rollback_res: dict[str, Any] = {}
    rollback_rev: PlanRevision | None = None
    if proposal.before_revision_id is not None:
        rollback_res = rollback_plan_revision(user, proposal.before_revision_id)
        if rollback_res.get("revision_id"):
            rollback_rev = PlanRevision.objects.filter(
                pk=UUID(str(rollback_res["revision_id"])), user=user
            ).first()

    # Auto-promote CURRICULUM_BACKLOG items to fill any freed pool slots cleanly!
    promoted = promote_curriculum_backlog(user)

    if proposal.plan_id is not None:
        StudyPlan.objects.filter(pk=proposal.plan_id).update(
            revision=F("revision") + 1, updated_at=now
        )

    proposal.status = PlanPatchProposal.Status.ROLLED_BACK
    proposal.rollback_revision = rollback_rev
    proposal.rolled_back_at = now
    proposal.save(update_fields=["status", "rollback_revision", "rolled_back_at", "updated_at"])
    out = serialize_patch_proposal(proposal)
    out["rollback"] = rollback_res
    out["promoted_from_backlog"] = len(promoted)
    return out


@transaction.atomic
def reconcile_intelligence_plan_tasks_for_user(
    *,
    user: User,
    reason: str = "intelligence_reconcile",
) -> dict[str, int]:
    """Safely reconcile uncompleted, non-locked intelligence plan tasks and proposals for one user.

    Triggered on memory reset, personalization opt-out, or entitlement revocation.
    Preserves ALL user-created, completed, in-progress, locked_by_user, and pinned tasks.
    """
    User.objects.select_for_update().get(pk=user.pk)
    now = timezone.now()

    cancelled_proposals = PlanPatchProposal.objects.filter(
        user=user,
        status=PlanPatchProposal.Status.PROPOSED,
    ).update(
        status=PlanPatchProposal.Status.CANCELLED,
        confirm_token="",
        updated_at=now,
    )

    # Identify uncompleted, non-locked intelligence-originated TaskPoolItems.
    pool_qs = (
        TaskPoolItem.objects.filter(
            user=user,
            locked_by_user=False,
        )
        .filter(
            Q(canonical_key__startswith="intel:")
            | Q(priority_reasons__contains=["intelligence_p2_patch"])
        )
        .exclude(
            state__in=(
                TaskPoolItem.State.COMPLETED,
                TaskPoolItem.State.IN_PROGRESS,
                TaskPoolItem.State.ARCHIVED,
            )
        )
    )
    pool_ids = list(pool_qs.values_list("pk", flat=True))
    archived_tasks = 0
    removed_schedule_items = 0
    if pool_ids:
        archived_tasks = TaskPoolItem.objects.filter(pk__in=pool_ids).update(
            state=TaskPoolItem.State.ARCHIVED,
            revision=F("revision") + 1,
            updated_at=now,
        )
        removed_schedule_items, _ = StudyPlanItem.objects.filter(
            user=user,
            pool_item_id__in=pool_ids,
            locked_by_user=False,
            pinned=False,
            status=StudyPlanItem.Status.PLANNED,
        ).delete()

    promoted = promote_curriculum_backlog(user)
    return {
        "cancelled_proposals": cancelled_proposals,
        "archived_pool_tasks": archived_tasks,
        "removed_schedule_items": removed_schedule_items,
        "promoted_from_backlog": len(promoted),
    }


@transaction.atomic
def reconcile_quarantined_plan_tasks(
    *,
    target_id: str,
    content_version_id: UUID | None = None,
) -> dict[str, int]:
    """Cancel pending proposals and archive uncompleted non-locked quarantined plan tasks."""
    now = timezone.now()
    sheet_uuid: UUID | None = None
    raw_head = str(target_id or "").split(":", 1)[0].strip()
    try:
        sheet_uuid = UUID(raw_head)
    except ValueError:
        sheet_uuid = None

    cancelled_proposals = 0
    for prop in PlanPatchProposal.objects.select_for_update().filter(
        status=PlanPatchProposal.Status.PROPOSED
    ):
        ops = list(prop.proposed_operations or [])
        matches = False
        for op in ops:
            op_sheet = str(op.get("sheet_id") or "")
            if (sheet_uuid and op_sheet == str(sheet_uuid)) or (
                target_id and op_sheet and str(target_id).startswith(op_sheet)
            ):
                matches = True
                break
        if matches:
            prop.status = PlanPatchProposal.Status.CANCELLED
            prop.confirm_token = ""
            prop.save(update_fields=["status", "confirm_token", "updated_at"])
            cancelled_proposals += 1

    archived_tasks = 0
    removed_schedule_items = 0
    affected_user_ids: set[UUID] = set()
    if sheet_uuid is not None:
        pool_qs = (
            TaskPoolItem.objects.filter(
                sheet_id=sheet_uuid,
                locked_by_user=False,
            )
            .filter(
                Q(canonical_key__startswith="intel:")
                | Q(priority_reasons__contains=["intelligence_p2_patch"])
            )
            .exclude(
                state__in=(
                    TaskPoolItem.State.COMPLETED,
                    TaskPoolItem.State.IN_PROGRESS,
                    TaskPoolItem.State.ARCHIVED,
                )
            )
        )
        rows = list(pool_qs.values_list("pk", "user_id"))
        if rows:
            pool_ids = [r[0] for r in rows]
            affected_user_ids = {r[1] for r in rows}
            archived_tasks = TaskPoolItem.objects.filter(pk__in=pool_ids).update(
                state=TaskPoolItem.State.ARCHIVED,
                revision=F("revision") + 1,
                updated_at=now,
            )
            removed_schedule_items, _ = StudyPlanItem.objects.filter(
                pool_item_id__in=pool_ids,
                locked_by_user=False,
                pinned=False,
                status=StudyPlanItem.Status.PLANNED,
            ).delete()

    promoted_total = 0
    for uid in affected_user_ids:
        u = User.objects.filter(pk=uid).first()
        if u is not None:
            promoted_total += len(promote_curriculum_backlog(u))

    return {
        "cancelled_proposals": cancelled_proposals,
        "archived_pool_tasks": archived_tasks,
        "removed_schedule_items": removed_schedule_items,
        "promoted_from_backlog": promoted_total,
    }
