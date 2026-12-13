"""WP-06 Unified Starmo & Starsea Deterministic Companion Backend ($0 AI in P2).

Unifies the existing Focus Workspace Study Companion (`StudyCompanion` / Starmo & Starsea)
with the Study Plan Assistant (`apps.study_plans.assistant_v3`), eliminating competing
assistants while preserving all existing `StudyAssistanceIdea` cards and saved cards.

Guarantees:
- Compact Context Packet strictly `<= 800` tokens (zero raw student free-text/PII).
- Three autonomy modes:
  * `quiet`: 0 proactive interruptions; purely student-initiated.
  * `balanced` (default): only surfaces suggestions with priority >= 0.72, max 2/day.
  * `proactive`: surfaces suggestions with priority >= 0.45, max 4/day, strictly respecting
    `StudyReminder` quiet hours and active distraction-free sessions (quiz/video/focus).
- 8 typed deterministic actions routed through existing audited domain services ($0 AI).
"""

from __future__ import annotations

import json
from datetime import date, datetime
from datetime import time as wall_time
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import SavedStudyAssistanceIdea, StudyAssistanceIdea
from apps.entitlements.services import entitlement_decision
from apps.notifications.models import StudyReminder
from apps.study_plans.assistant_v3 import (
    _execute_typed_action as sp3_execute_action,
)
from apps.study_plans.assistant_v3 import (
    _parse_deterministic_intent as sp3_parse_intent,
)
from apps.study_plans.intelligence_adapter import propose_plan_patch
from apps.study_plans.v3_models import PlanPatchProposal, TaskPoolItem

from .bundles import assemble_personal_bundle
from .decision_engine import (
    compute_adaptive_strategy_profile,
    get_active_decision_policy,
    respond_to_intervention,
)
from .flags import all_intelligence_flags_status, is_flag_enabled
from .models import (
    Intervention,
    LearnerConceptState,
    LearnerMemoryProfile,
    PersonalBundle,
    StarmoNudgeDelivery,
)
from .privacy import get_or_create_memory_profile

STARMO_CONTEXT_TOKEN_BUDGET = 800
DEFAULT_STARMO_TIMEZONE = "Africa/Tripoli"

TYPED_STARMO_ACTIONS = frozenset(
    {
        "explain_recommendation",
        "start_recovery_bundle",
        "propose_study_plan_patch",
        "respond_recommendation",
        "explain_today_plan",
        "pull_next_task",
        "defer_today_task",
        "review_companion_cards",
    }
)


def _require_premium_entitlement(user: User) -> None:
    if not entitlement_decision(user=user, entitlement_code="content.premium").allowed:
        raise PermissionError(
            "Full subscription (`content.premium`) is required for Starmo Intelligence features."
        )


def _estimate_tokens(payload: Any) -> int:
    """Conservative token estimator (~4 chars/token) ensuring <= 800 tokens hard cap."""
    serialized = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    return max(1, (len(serialized) + 3) // 4)


def _student_timezone(user: User) -> ZoneInfo:
    reminder = StudyReminder.objects.filter(user=user).only("timezone").first()
    tz_name = reminder.timezone if reminder and reminder.timezone else DEFAULT_STARMO_TIMEZONE
    try:
        return ZoneInfo(tz_name)
    except Exception:  # noqa: BLE001
        return ZoneInfo(DEFAULT_STARMO_TIMEZONE)


def _local_day_for_user(user: User, eval_now: datetime) -> date:
    """Compute student's local calendar date (defaulting to Africa/Tripoli) for daily caps."""
    return timezone.localtime(eval_now, _student_timezone(user)).date()


def is_in_quiet_hours(*, user: User, now: datetime | None = None) -> bool:
    """Respect the student's `StudyReminder` quiet-hours window in local (Tripoli) time."""
    reminder = (
        StudyReminder.objects.filter(user=user)
        .only("quiet_enabled", "quiet_start", "quiet_end", "timezone")
        .first()
    )
    if reminder is None or not reminder.quiet_enabled:
        return False
    eval_now = now or timezone.now()
    try:
        tz = ZoneInfo(reminder.timezone or DEFAULT_STARMO_TIMEZONE)
    except Exception:  # noqa: BLE001
        tz = ZoneInfo(DEFAULT_STARMO_TIMEZONE)
    local_t: wall_time = timezone.localtime(eval_now, tz).time()
    start = reminder.quiet_start
    end = reminder.quiet_end
    if start < end:
        return start <= local_t < end
    # Wraps across midnight (e.g. 22:00 -> 08:00)
    return local_t >= start or local_t < end


def _daily_cap_and_threshold(
    *,
    profile: LearnerMemoryProfile,
    policy: dict[str, Any],
    proactive_flag: bool,
) -> tuple[str, int, float]:
    mode = profile.starmo_mode or LearnerMemoryProfile.StarmoMode.BALANCED
    caps = dict(policy.get("starmo_daily_caps") or {"quiet": 0, "balanced": 2, "proactive": 4})
    daily_cap = int(caps.get(mode, 2))
    if mode == LearnerMemoryProfile.StarmoMode.QUIET or not profile.personalization_enabled:
        return mode, 0, 1.01
    if mode == LearnerMemoryProfile.StarmoMode.PROACTIVE and proactive_flag:
        return mode, min(4, max(0, daily_cap)), float(policy.get("proactive_min_priority", 0.45))
    # Balanced default (also fallback when `starmo_proactive` flag is OFF!)
    return mode, min(2, max(0, daily_cap)), float(policy.get("balanced_min_priority", 0.72))


@transaction.atomic
def record_proactive_nudge_surfaced(
    *,
    user: User,
    intervention_id: UUID | None = None,
    surface: str = "study_companion",
    active_activity: str = "idle",
    now: datetime | None = None,
) -> dict[str, Any]:
    """Atomically enforce & record one proactive Starmo nudge under User row lock.

    Prevents concurrent multi-worker / multi-device races from exceeding the student's
    `Africa/Tripoli` daily nudge cap (`quiet=0`, `balanced<=2`, `proactive<=4`).
    """
    eval_now = now or timezone.now()
    locked_user = User.objects.select_for_update().get(pk=user.pk)
    _require_premium_entitlement(locked_user)

    profile = get_or_create_memory_profile(locked_user)
    policy, _ = get_active_decision_policy()
    proactive_flag = is_flag_enabled("starmo_proactive")
    smart_recovery_flag = is_flag_enabled("smart_recovery_v1")
    mode, daily_cap, _ = _daily_cap_and_threshold(
        profile=profile,
        policy=policy,
        proactive_flag=proactive_flag,
    )
    local_day = _local_day_for_user(locked_user, eval_now)
    surfaced_today = StarmoNudgeDelivery.objects.filter(
        user=locked_user, local_day=local_day
    ).count()

    if not smart_recovery_flag:
        return {
            "allowed": False,
            "reason": "feature_flag_disabled",
            "surfaced_today": surfaced_today,
            "daily_cap": daily_cap,
            "local_date": local_day.isoformat(),
        }
    if not profile.personalization_enabled:
        return {
            "allowed": False,
            "reason": "personalization_disabled",
            "surfaced_today": surfaced_today,
            "daily_cap": 0,
            "local_date": local_day.isoformat(),
        }
    if mode == LearnerMemoryProfile.StarmoMode.QUIET:
        return {
            "allowed": False,
            "reason": "quiet_mode",
            "surfaced_today": surfaced_today,
            "daily_cap": 0,
            "local_date": local_day.isoformat(),
        }
    if is_in_quiet_hours(user=locked_user, now=eval_now):
        return {
            "allowed": False,
            "reason": "quiet_hours",
            "surfaced_today": surfaced_today,
            "daily_cap": daily_cap,
            "local_date": local_day.isoformat(),
        }
    if active_activity in ("quiz", "video", "exam", "focus_lockin"):
        return {
            "allowed": False,
            "reason": "distraction_free_session",
            "surfaced_today": surfaced_today,
            "daily_cap": daily_cap,
            "local_date": local_day.isoformat(),
        }
    if surfaced_today >= daily_cap:
        return {
            "allowed": False,
            "reason": "daily_cap_reached",
            "surfaced_today": surfaced_today,
            "daily_cap": daily_cap,
            "local_date": local_day.isoformat(),
        }

    iv = (
        Intervention.objects.filter(pk=intervention_id, user=locked_user).first()
        if intervention_id is not None
        else None
    )
    delivery = StarmoNudgeDelivery.objects.create(
        user=locked_user,
        intervention=iv,
        local_day=local_day,
        mode=mode,
        surface=str(surface or "study_companion")[:32],
        delivered_at=eval_now,
    )
    return {
        "allowed": True,
        "delivery_id": str(delivery.pk),
        "surfaced_today": surfaced_today + 1,
        "daily_cap": daily_cap,
        "local_date": local_day.isoformat(),
        "mode": mode,
    }


def build_starmo_context_packet(
    *,
    user: User,
    active_activity: str = "idle",
    document_id: UUID | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Assemble compact (`<= 800` tokens), PII-free Starmo/Starsea context packet."""
    _require_premium_entitlement(user)
    eval_now = now or timezone.now()
    profile = get_or_create_memory_profile(user)
    policy, _ = get_active_decision_policy()

    proactive_flag = is_flag_enabled("starmo_proactive")
    smart_recovery_flag = is_flag_enabled("smart_recovery_v1")
    bundle_flag = is_flag_enabled("personal_bundle_deterministic")

    quiet_hours_active = is_in_quiet_hours(user=user, now=eval_now)
    distraction_free = active_activity in ("quiz", "video", "exam", "focus_lockin")

    mode, daily_cap, min_priority = _daily_cap_and_threshold(
        profile=profile,
        policy=policy,
        proactive_flag=proactive_flag,
    )

    # Count surfaced nudges for the student's current Africa/Tripoli (or configured) local day.
    local_day = _local_day_for_user(user, eval_now)
    surfaced_today = StarmoNudgeDelivery.objects.filter(user=user, local_day=local_day).count()

    can_surface_proactively = bool(
        smart_recovery_flag
        and profile.personalization_enabled
        and mode != LearnerMemoryProfile.StarmoMode.QUIET
        and not quiet_hours_active
        and not distraction_free
        and surfaced_today < daily_cap
    )

    # Top active recommendations respecting personalization opt-out, mode priority & daily cap.
    visible_recs: list[dict[str, Any]] = []
    if profile.personalization_enabled and smart_recovery_flag:
        raw_interventions = list(
            Intervention.objects.select_related("concept")
            .filter(
                user=user,
                memory_epoch=int(user.memory_epoch),
                status=Intervention.Status.PROPOSED,
            )
            .order_by("-priority_score", "-created_at")[:5]
        )
        for iv in raw_interventions:
            if iv.snoozed_until is not None and iv.snoozed_until > eval_now:
                continue
            eligible_proactive = (
                can_surface_proactively and float(iv.priority_score) >= min_priority
            )
            visible_recs.append(
                {
                    "id": str(iv.pk),
                    "concept_id": str(iv.concept_id),
                    "concept_key": iv.concept.canonical_key,
                    "type": iv.intervention_type,
                    "priority": round(float(iv.priority_score), 3),
                    "title_en": iv.title_en[:90],
                    "title_ar": iv.title_ar[:90],
                    "est_min": int((iv.payload or {}).get("estimated_minutes", 10)),
                    "proactive_eligible": eligible_proactive,
                }
            )
            if len(visible_recs) >= 3:
                break

    # Compact mastery summary counts (no raw evidence lists -> stays well under 800 tokens!).
    status_counts: dict[str, int] = {}
    for row in LearnerConceptState.objects.filter(user=user).values_list("status", flat=True):
        status_counts[row] = status_counts.get(row, 0) + 1

    saved_cards_count = SavedStudyAssistanceIdea.objects.filter(user=user).count()
    active_bundles_count = PersonalBundle.objects.filter(
        user=user, status=PersonalBundle.Status.ACTIVE
    ).count()
    pending_patches_count = PlanPatchProposal.objects.filter(
        user=user, status=PlanPatchProposal.Status.PROPOSED
    ).count()

    from django.conf import settings

    plan_patch_mutations_enabled = bool(
        getattr(settings, "INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED", False)
    )
    available_actions = sorted(
        a
        for a in TYPED_STARMO_ACTIONS
        if plan_patch_mutations_enabled or a != "propose_study_plan_patch"
    )
    packet: dict[str, Any] = {
        "schema_version": 1,
        "mode": mode,
        "personalization_enabled": profile.personalization_enabled,
        "on_demand_assistance_available": True,
        "quiet_hours_active": quiet_hours_active,
        "distraction_free": distraction_free,
        "can_surface_proactively": can_surface_proactively,
        "daily_cap": daily_cap,
        "surfaced_today": surfaced_today,
        "local_date": local_day.isoformat(),
        "min_priority_threshold": min_priority,
        "plan_patch_mutations_enabled": plan_patch_mutations_enabled,
        "flags": {
            "smart_recovery_v1": smart_recovery_flag,
            "personal_bundle_deterministic": bundle_flag,
            "starmo_proactive": proactive_flag,
            "plan_patch_mutations_enabled": plan_patch_mutations_enabled,
        },
        "memory_counts": status_counts,
        "saved_companion_cards": saved_cards_count,
        "active_bundles": active_bundles_count,
        "pending_plan_patches": pending_patches_count if plan_patch_mutations_enabled else 0,
        "recommendations": visible_recs,
        "available_actions": available_actions,
        "ai_cost_usd": 0.0,
    }
    if document_id is not None:
        packet["document_id"] = str(document_id)

    # Hard token cap enforcement (<= 800 tokens).
    est_tokens = _estimate_tokens(packet)
    while est_tokens > STARMO_CONTEXT_TOKEN_BUDGET and packet["recommendations"]:
        packet["recommendations"].pop()
        est_tokens = _estimate_tokens(packet)
    packet["estimated_tokens"] = est_tokens
    return packet


def execute_starmo_typed_action(
    *,
    user: User,
    action: str,
    args: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Execute one of the 8 allowlisted deterministic Starmo/Starsea typed actions ($0 AI).

    Explicit on-demand actions remain available in `quiet` mode (which only suppresses
    proactive nudges). Strictly requires `content.premium`.
    """
    _require_premium_entitlement(user)
    clean_action = str(action).strip().lower()
    if clean_action not in TYPED_STARMO_ACTIONS:
        raise ValueError(
            f"Unsupported Starmo action '{clean_action}'. Allowed: {sorted(TYPED_STARMO_ACTIONS)}"
        )
    params = dict(args or {})
    eval_now = now or timezone.now()

    if clean_action == "explain_recommendation":
        iv_id = params.get("intervention_id")
        iv = (
            Intervention.objects.select_related("concept", "decision", "decision__hypothesis")
            .filter(pk=UUID(str(iv_id)), user=user)
            .first()
            if iv_id
            else Intervention.objects.select_related("concept", "decision", "decision__hypothesis")
            .filter(user=user, status=Intervention.Status.PROPOSED)
            .order_by("-priority_score", "-created_at")
            .first()
        )
        if iv is None:
            return {
                "action": clean_action,
                "found": False,
                "reply_en": "You have no pending recovery recommendations right now. Keep going!",
                "reply_ar": "لا توجد توصيات تعويض معلّقة حالياً. واصل دراستك بثبات!",
                "ai_cost_usd": 0.0,
            }
        return {
            "action": clean_action,
            "found": True,
            "intervention_id": str(iv.pk),
            "concept_title_en": iv.concept.title_en,
            "concept_title_ar": iv.concept.title_ar,
            "priority_score": iv.priority_score,
            "score_breakdown": iv.decision.score_breakdown,
            "reply_en": iv.body_en,
            "reply_ar": iv.body_ar,
            "ai_cost_usd": 0.0,
        }

    if clean_action == "start_recovery_bundle":
        concept_id_raw = params.get("concept_id")
        iv_id_raw = params.get("intervention_id")
        if not concept_id_raw and iv_id_raw:
            iv = Intervention.objects.filter(pk=UUID(str(iv_id_raw)), user=user).first()
            if iv is not None:
                concept_id_raw = str(iv.concept_id)
        if not concept_id_raw:
            raise ValueError(
                "concept_id or intervention_id is required to start a recovery bundle."
            )
        bundle = assemble_personal_bundle(
            user=user,
            concept_id=UUID(str(concept_id_raw)),
            intervention_id=UUID(str(iv_id_raw)) if iv_id_raw else None,
            trigger=PersonalBundle.AssemblyTrigger.STARMO_ACTION,
            now=eval_now,
        )
        return {
            "action": clean_action,
            "bundle": bundle,
            "reply_en": f"Prepared your deterministic recovery bundle: {bundle['title_en']}.",
            "reply_ar": f"تم تجهيز حزمة التعويض الحتمية: {bundle['title_ar']}.",
            "ai_cost_usd": 0.0,
        }

    if clean_action == "propose_study_plan_patch":
        from django.conf import settings

        if not getattr(settings, "INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED", False):
            raise PermissionError(
                "Study Plan patch mutations are disabled in recommendation-only mode."
            )
        iv_id_raw = params.get("intervention_id")
        iv = (
            Intervention.objects.select_related("concept")
            .filter(pk=UUID(str(iv_id_raw)), user=user)
            .first()
            if iv_id_raw
            else None
        )
        title = str(
            params.get("title") or (iv.title_en if iv is not None else "Targeted recovery practice")
        )
        est_m = int(
            params.get("estimated_minutes")
            or ((iv.payload or {}).get("estimated_minutes", 15) if iv is not None else 15)
        )
        patch_type = str(
            params.get("patch_type") or PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK
        )
        proposal = propose_plan_patch(
            user=user,
            patch_type=patch_type,
            title=title,
            estimated_minutes=est_m,
            plan_id=UUID(str(params["plan_id"])) if params.get("plan_id") else None,
            source_intervention_id=iv.pk if iv is not None else None,
            activity=str(params.get("activity") or TaskPoolItem.Activity.REVIEW),
        )
        return {
            "action": clean_action,
            "proposal": proposal,
            "reply_en": proposal["summary_en"],
            "reply_ar": proposal["summary_ar"],
            "ai_cost_usd": 0.0,
        }

    if clean_action == "respond_recommendation":
        iv_id_raw = params.get("intervention_id")
        if not iv_id_raw:
            raise ValueError("intervention_id is required.")
        resp_action = str(params.get("decision") or params.get("response") or "accept")
        snooze_h = int(params.get("snooze_hours", 24))
        updated = respond_to_intervention(
            user=user,
            intervention_id=UUID(str(iv_id_raw)),
            action=resp_action,
            snooze_hours=snooze_h,
            now=eval_now,
        )
        return {
            "action": clean_action,
            "intervention_id": str(updated.pk),
            "status": updated.status,
            "cooldown_until": updated.cooldown_until.isoformat()
            if updated.cooldown_until
            else None,
            "reply_en": f"Recommendation marked as {updated.status}.",
            "reply_ar": f"تم تحديث حالة التوصية إلى {updated.status}.",
            "ai_cost_usd": 0.0,
        }

    if clean_action == "explain_today_plan":
        res = sp3_execute_action(user, action="explain_plan", args={})
        return {
            "action": clean_action,
            "result": res,
            "reply_en": "Here is your current Study Plan summary for today.",
            "reply_ar": "إليك ملخص خطة دراستك لهذا اليوم.",
            "ai_cost_usd": 0.0,
        }

    if clean_action == "pull_next_task":
        res = sp3_execute_action(user, action="pull_next_task", args={})
        return {
            "action": clean_action,
            "result": res,
            "reply_en": "Pulled your next upcoming study task into today's schedule.",
            "reply_ar": "تم سحب المهمة القادمة إلى جدول اليوم.",
            "ai_cost_usd": 0.0,
        }

    if clean_action == "defer_today_task":
        days = max(1, min(14, int(params.get("days", 1))))
        res = sp3_execute_action(
            user,
            action="defer_today_task",
            args={
                "days": days,
                **({"task_id": params["task_id"]} if params.get("task_id") else {}),
            },
        )
        return {
            "action": clean_action,
            "result": res,
            "reply_en": f"Deferred your open task for today by {days} day(s).",
            "reply_ar": f"تم تأجيل المهمة المفتوحة اليوم بمقدار {days} يوم.",
            "ai_cost_usd": 0.0,
        }

    # review_companion_cards -> preserves existing StudyAssistanceIdea & SavedStudyAssistanceIdea!
    saved_rows = list(
        SavedStudyAssistanceIdea.objects.select_related("idea")
        .filter(user=user)
        .order_by("-created_at")[:5]
    )
    cards = [
        {
            "id": str(row.idea_id),
            "question": row.idea.question[:160],
            "kind": row.idea.kind,
            "page": row.idea.page,
            "saved": True,
        }
        for row in saved_rows
    ]
    if not cards and params.get("version_id"):
        doc_ideas = StudyAssistanceIdea.objects.filter(
            source_version_id=UUID(str(params["version_id"])),
            is_published=True,
        ).order_by("page", "position")[:3]
        cards = [
            {
                "id": str(idea.pk),
                "question": idea.question[:160],
                "kind": idea.kind,
                "page": idea.page,
                "saved": False,
            }
            for idea in doc_ideas
        ]
    return {
        "action": clean_action,
        "cards": cards,
        "count": len(cards),
        "reply_en": (
            f"Found {len(cards)} Study Companion card(s) ready for review."
            if cards
            else ("No saved Study Companion cards yet—save a card in Focus Workspace to review it.")
        ),
        "reply_ar": (
            f"لديك {len(cards)} بطاقة من رفيق الدراسة جاهزة للمراجعة."
            if cards
            else (
                "لا توجد بطاقات محفوظة بعد—احفظ بطاقة من رفيق الدراسة في مساحة التركيز لمراجعتها."
            )
        ),
        "ai_cost_usd": 0.0,
    }


def route_starmo_deterministic_message(
    *,
    user: User,
    message: str,
    now: datetime | None = None,
    document_id: UUID | None = None,
    page: int | None = None,
    companion: str = "starmo",
    language: str | None = None,
    history: list[dict[str, str]] | None = None,
    surface: str = "",
) -> dict[str, Any]:
    """Bilingual message router for unified Starmo/Starsea (sheet AI chat + deterministic tools)."""
    _require_premium_entitlement(user)
    clean = str(message or "").strip()
    if not clean:
        raise ValueError("Message is required.")

    companion_key = (
        "starsea" if str(companion or "").strip().lower() in ("starsea", "girl") else "starmo"
    )
    companion_name = "Starsea" if companion_key == "starsea" else "Starmo"
    has_ar = any("\u0600" <= ch <= "\u06ff" for ch in clean)
    resolved_lang = (
        "ar"
        if has_ar
        else ("ar" if str(language or "").strip().lower() == "ar" else "en")
    )

    if surface == "sheet_chat" or document_id is not None:
        from .ai_features import (
            enhance_starmo_educational_reply,
            resolve_authorized_sheet_grounding,
        )

        grounding = resolve_authorized_sheet_grounding(
            user=user, document_id=document_id, page=page
        )
        sheet_title = grounding["title"] if grounding else ""
        sheet_page = grounding["page"] if grounding else (page if page and page > 0 else None)
        cards = grounding["cards"] if grounding else []
        sheet_context = "\n".join(
            f"- (p.{c['page'] or 'all'}) {c['question']}: {str(c['explanation'])[:220]}"
            for c in cards
        )
        if cards:
            lead = cards[0]
            fallback_text = (
                f"{lead['question']}\n{str(lead['explanation'])[:320]}"
                if resolved_lang == "ar"
                else f"{lead['question']}\n{str(lead['explanation'])[:320]}"
            )
        elif resolved_lang == "ar":
            title_part = f" في «{sheet_title}»" if sheet_title else ""
            page_part = f" (صفحة {sheet_page})" if sheet_page else ""
            fallback_text = (
                f"أنا {companion_name}. سؤالك{title_part}{page_part} وصل، "
                "لكن الذكاء الاصطناعي غير مفعّل حالياً—راجع بطاقات رفيق الدراسة "
                "لهذه الصفحة أو أعد المحاولة بعد قليل."
            )
        else:
            title_part = f' in "{sheet_title}"' if sheet_title else ""
            page_part = f" (page {sheet_page})" if sheet_page else ""
            fallback_text = (
                f"I'm {companion_name}. Your question{title_part}{page_part} was received, "
                "but AI chat is currently unavailable—review this page's Study Companion "
                "cards or try again shortly."
            )
        enriched = enhance_starmo_educational_reply(
            user=user,
            question_text=clean,
            language=resolved_lang,
            deterministic_fallback_text=fallback_text,
            companion_name=companion_name,
            sheet_title=sheet_title,
            page_number=sheet_page,
            sheet_context=sheet_context,
            history=history,
        )
        reply_text = enriched["reply"]
        reason = str(enriched.get("fallback_reason") or "")
        if not enriched["is_ai_generated"] and not cards and reason:
            if reason == "no_eligible_verified_model_or_quota_exhausted":
                reply_text = (
                    f"أنا {companion_name}. لم يتم تفعيل نموذج AI أو تم الوصول للحد اليومي مؤقتاً—"
                    "جرّب مجدداً بعد قليل أو فعّل النماذج من لوحة إدارة الذكاء الاصطناعي."
                    if resolved_lang == "ar"
                    else f"I'm {companion_name}. No AI model is currently enabled or the daily "
                    "quota was reached—please try again shortly."
                )
            elif reason.startswith("privacy_blocked:"):
                reply_text = (
                    f"أنا {companion_name}. أستطيع مساعدتك فقط في الأسئلة الدراسية الأكاديمية "
                    "(بدون معلومات شخصية أو تشخيص طبي)."
                    if resolved_lang == "ar"
                    else f"I'm {companion_name}. I can only help with academic study questions "
                    "(without personal info or clinical diagnosis)."
                )
        return {
            "action": "sheet_chat",
            "companion": companion_key,
            "reply": reply_text,
            "reply_en": reply_text,
            "reply_ar": reply_text,
            "source": enriched["source"],
            "model_id": enriched["model_id"],
            "is_ai_generated": enriched["is_ai_generated"],
            "fallback_reason": reason,
            "grounded_sheet": (
                {"document_id": grounding["document_id"], "title": sheet_title, "page": sheet_page}
                if grounding
                else None
            ),
            "flags": all_intelligence_flags_status(),
            "ai_cost_usd": 0.0,
        }

    lower = clean.lower()

    # Check intelligence-specific intents first.
    if any(tok in lower for tok in ("bundle", "حزمة", "recovery", "تعويض", "weak", "ضعف")):
        top_iv = (
            Intervention.objects.select_related("concept")
            .filter(user=user, status=Intervention.Status.PROPOSED)
            .order_by("-priority_score", "-created_at")
            .first()
        )
        if top_iv is not None and is_flag_enabled("personal_bundle_deterministic"):
            return execute_starmo_typed_action(
                user=user,
                action="start_recovery_bundle",
                args={"intervention_id": str(top_iv.pk), "concept_id": str(top_iv.concept_id)},
                now=now,
            )
        return execute_starmo_typed_action(user=user, action="explain_recommendation", now=now)

    if any(tok in lower for tok in ("card", "بطاقة", "companion", "رفيق", "saved", "محفوظة")):
        return execute_starmo_typed_action(user=user, action="review_companion_cards", now=now)

    if any(tok in lower for tok in ("strategy", "استراتيجية", "كيف أذاكر", "how should i study")):
        strat = compute_adaptive_strategy_profile(user=user)
        return {
            "action": "strategy_summary",
            "strategy": strat,
            "reply_en": strat["disclaimer_en"],
            "reply_ar": strat["disclaimer_ar"],
            "ai_cost_usd": 0.0,
        }

    # Unify Study Plan deterministic intent routing (pull/defer/explain/patch).
    sp_action, sp_args, sp_reply = sp3_parse_intent(clean)
    mentions_plan = any(
        tok in lower for tok in ("plan", "today", "task", "خطة", "خطتي", "جدول", "اليوم", "مهمة")
    )
    if sp_action in ("pull_next_task", "defer_today_task") or (
        sp_action == "explain_plan" and (mentions_plan or not is_flag_enabled("google_ai_starmo"))
    ):
        mapped = "explain_today_plan" if sp_action == "explain_plan" else sp_action
        return execute_starmo_typed_action(user=user, action=mapped, args=sp_args, now=now)

    if is_flag_enabled("google_ai_starmo") and sp_action not in (
        "reschedule",
        "replan",
        "lock_task",
    ):
        from .ai_features import enhance_starmo_educational_reply

        enriched = enhance_starmo_educational_reply(
            user=user,
            question_text=clean,
            language="ar" if has_ar else "en",
            deterministic_fallback_text=sp_reply,
            companion_name=companion_name,
        )
        return {
            "action": "educational_chat",
            "companion": companion_key,
            "reply": enriched["reply"],
            "reply_en": enriched["reply"] if not has_ar else sp_reply,
            "reply_ar": (
                enriched["reply"]
                if has_ar
                else "يمكنني مساعدتك بشرح دراسي مبسط لهذا المفهوم."
            ),
            "source": enriched["source"],
            "model_id": enriched["model_id"],
            "is_ai_generated": enriched["is_ai_generated"],
            "flags": all_intelligence_flags_status(),
            "ai_cost_usd": 0.0,
        }

    return {
        "action": sp_action,
        "args": sp_args,
        "requires_confirmation": True,
        "reply_en": sp_reply,
        "reply_ar": "يتطلب هذا التعديل على خطتك الدراسية تأكيداً صريحاً قبل التنفيذ.",
        "flags": all_intelligence_flags_status(),
        "ai_cost_usd": 0.0,
    }
