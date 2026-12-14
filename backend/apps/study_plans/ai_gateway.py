"""Reusable Cloudflare Workers AI gateway with atomic daily budgets and circuit breaker (SP25).

Follows Lock-in's stdlib `urllib.request` pattern (`written_grading.py`): zero heavy AI SDKs,
12s hard timeout, short atomic DB budget reservation BEFORE any network I/O, and kill switches.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision

from .v3_models import StudyPlanAIBudget
from .v3_services import active_planner_config, is_v3_enabled_for_user

DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it"
MAX_RESPONSE_BYTES = 32768
CIRCUIT_FAILURE_THRESHOLD = 5
CIRCUIT_OPEN_SECONDS = 120.0

_circuit_state: dict[str, float | int] = {"failures": 0, "open_until": 0.0}


class AIGatewayError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class AICallResult:
    text: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int


def reset_circuit_breaker() -> None:
    """Reset in-process circuit breaker state (used in tests and admin diagnostics)."""
    _circuit_state["failures"] = 0
    _circuit_state["open_until"] = 0.0


def _circuit_is_open() -> bool:
    open_until = float(_circuit_state.get("open_until", 0.0))
    if open_until > 0.0 and time.monotonic() < open_until:
        return True
    if open_until > 0.0 and time.monotonic() >= open_until:
        reset_circuit_breaker()
    return False


def _record_circuit_failure() -> None:
    failures = int(_circuit_state.get("failures", 0)) + 1
    _circuit_state["failures"] = failures
    if failures >= CIRCUIT_FAILURE_THRESHOLD:
        _circuit_state["open_until"] = time.monotonic() + CIRCUIT_OPEN_SECONDS


def _record_circuit_success() -> None:
    _circuit_state["failures"] = 0
    _circuit_state["open_until"] = 0.0


def ai_credentials() -> tuple[str, str, str]:
    account_id = str(
        getattr(settings, "STUDY_PLAN_AI_ACCOUNT_ID", "")
        or getattr(settings, "WRITTEN_AI_ACCOUNT_ID", "")
        or ""
    ).strip()
    token = str(
        getattr(settings, "STUDY_PLAN_AI_API_TOKEN", "")
        or getattr(settings, "WRITTEN_AI_API_TOKEN", "")
        or ""
    ).strip()
    model = str(
        getattr(settings, "STUDY_PLAN_AI_MODEL", "")
        or getattr(settings, "WRITTEN_AI_MODEL", "")
        or DEFAULT_MODEL
    ).strip()
    return account_id, token, model


def is_ai_permitted(*, user: User, purpose: str) -> tuple[bool, str]:
    """Check independent kill switches: monthly budget approval, cohort toggle, and credentials."""
    cfg, _ = active_planner_config(user)
    if not bool(cfg.get("ai_monthly_budget_approved", False)):
        return False, "ai_budget_not_approved"

    enabled, rule = is_v3_enabled_for_user(user)
    if (
        not enabled
        or not entitlement_decision(user=user, entitlement_code="content.premium").allowed
    ):
        return False, "planner_not_eligible"
    if user.cohort_id is not None:
        if rule is not None:
            if purpose == "assistant" and not rule.assistant_enabled:
                return False, "cohort_assistant_disabled"
            if purpose == "analysis" and not rule.ai_enabled:
                return False, "cohort_ai_disabled"
        else:
            return False, "cohort_rule_missing"

    account_id, token, _ = ai_credentials()
    if not account_id or not token:
        return False, "provider_not_configured"
    if _circuit_is_open():
        return False, "circuit_breaker_open"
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


def call_cloudflare_json(
    *,
    user: User,
    purpose: str,
    system_prompt: str,
    user_payload: dict[str, Any],
    max_tokens: int = 420,
) -> AICallResult:
    """Execute a bounded Cloudflare Workers AI JSON request with budget + circuit protection."""
    permitted, reason = is_ai_permitted(user=user, purpose=purpose)
    if not permitted:
        raise AIGatewayError(reason)

    cfg, _ = active_planner_config(user)
    if not reserve_site_ai_budget(purpose=purpose, config=cfg):
        raise AIGatewayError("site_daily_budget_exhausted")

    account_id, token, env_model = ai_credentials()
    model = str(cfg.get("ai_model") or env_model or DEFAULT_MODEL)
    timeout = max(3, min(20, int(cfg.get("ai_timeout_seconds", 12))))

    body = {
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
        "temperature": 0,
        "max_completion_tokens": max(64, min(1024, int(max_tokens))),
        "stream": False,
        "store": False,
    }
    url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"
    req = urllib.request.Request(  # noqa: S310
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    started = time.monotonic()
    last_error = "provider_unavailable"
    for attempt in range(2):
        if attempt and not reserve_site_ai_budget(purpose=purpose, config=cfg):
            raise AIGatewayError("site_daily_budget_exhausted")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
                wire = resp.read(MAX_RESPONSE_BYTES + 1)
            if len(wire) > MAX_RESPONSE_BYTES:
                raise AIGatewayError("response_too_large")
            payload = json.loads(wire.decode("utf-8"))
            if not isinstance(payload, dict) or not payload.get("success"):
                raise AIGatewayError("provider_unsuccessful")
            result = payload.get("result") or {}
            if not isinstance(result, dict):
                raise AIGatewayError("invalid_provider_json")
            raw = result.get("response")
            if not isinstance(raw, str):
                choices = result.get("choices") or []
                raw = choices[0]["message"]["content"] if choices else ""
            if not isinstance(raw, str) or not raw.strip():
                raise AIGatewayError("empty_response")

            usage = result.get("usage") or {}
            if not isinstance(usage, dict):
                raise AIGatewayError("invalid_provider_json")
            p_tok = int(usage.get("prompt_tokens") or max(1, len(json.dumps(body)) // 4))
            c_tok = int(usage.get("completion_tokens") or max(1, len(raw) // 4))
            latency_ms = max(1, round((time.monotonic() - started) * 1000))
            _record_circuit_success()
            record_site_ai_tokens(prompt_tokens=p_tok, completion_tokens=c_tok)
            return AICallResult(
                text=raw.strip(),
                provider="cloudflare_workers_ai",
                model=model,
                prompt_tokens=p_tok,
                completion_tokens=c_tok,
                latency_ms=latency_ms,
            )
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                _record_circuit_failure()
                raise AIGatewayError("provider_rate_limited") from exc
            if 400 <= exc.code < 500:
                raise AIGatewayError(f"provider_http_{exc.code}") from exc
            last_error = f"provider_http_{exc.code}"
        except (TimeoutError, OSError):
            last_error = "provider_timeout"
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            _record_circuit_failure()
            raise AIGatewayError("invalid_provider_json") from exc

        if attempt == 0:
            time.sleep(0.2)

    _record_circuit_failure()
    raise AIGatewayError(last_error)
