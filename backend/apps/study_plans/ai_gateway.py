"""Study-plan local quota gates; public guidance uses the unified Google free-tier gateway."""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision
from apps.intelligence.flags import is_flag_enabled

from .v3_models import StudentLearningProfile, StudyPlanAIBudget
from .v3_services import active_planner_config, is_v3_enabled_for_user


def is_ai_permitted(*, user: User, purpose: str) -> tuple[bool, str]:
    """Allow optional public guidance only; private analysis is always local."""
    cfg, _ = active_planner_config(user)
    if not bool(cfg.get("ai_monthly_budget_approved", False)):
        return False, "ai_budget_not_approved"
    if purpose != "assistant":
        return False, "private_analysis_local_only"
    enabled, rule = is_v3_enabled_for_user(user)
    if (
        not enabled
        or not entitlement_decision(user=user, entitlement_code="content.premium").allowed
    ):
        return False, "planner_not_eligible"
    if user.cohort_id is not None and (rule is None or not rule.assistant_enabled):
        return False, "cohort_assistant_disabled"
    if StudentLearningProfile.objects.filter(user=user, ai_opt_in=False).exists():
        return False, "student_opted_out"
    if not settings.GOOGLE_AI_STUDENT_APPROVED:
        return False, "student_approval_required"
    if not settings.GOOGLE_AI_ENABLED or not is_flag_enabled("google_ai_starmo", fresh=True):
        return False, "google_starmo_disabled"
    return True, "ok"


@transaction.atomic
def reserve_site_ai_budget(*, purpose: str, config: dict[str, Any], attempts: int = 1) -> bool:
    """Atomically reserve site-wide daily AI calls (including retries) BEFORE network I/O."""
    reserved_calls = max(1, min(5, int(attempts)))
    today = timezone.localdate()
    budget, _ = StudyPlanAIBudget.objects.select_for_update().get_or_create(day=today)

    token_cap = int(config.get("ai_site_daily_token_cap", 2_000_000))
    if budget.total_tokens >= token_cap:
        return False

    if purpose == "analysis":
        cap = int(config.get("ai_site_daily_analysis_cap", 500))
        if budget.analysis_calls + reserved_calls > cap:
            return False
        budget.analysis_calls += reserved_calls
        budget.save(update_fields=["analysis_calls", "updated_at"])
        return True

    cap = int(config.get("ai_site_daily_assistant_cap", 1000))
    if budget.assistant_calls + reserved_calls > cap:
        return False
    budget.assistant_calls += reserved_calls
    budget.save(update_fields=["assistant_calls", "updated_at"])
    return True


@transaction.atomic
def record_site_ai_tokens(*, prompt_tokens: int, completion_tokens: int) -> None:
    today = timezone.localdate()
    budget, _ = StudyPlanAIBudget.objects.select_for_update().get_or_create(day=today)
    budget.total_tokens += max(0, int(prompt_tokens)) + max(0, int(completion_tokens))
    budget.save(update_fields=["total_tokens", "updated_at"])
