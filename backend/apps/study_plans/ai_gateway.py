"""Private study-plan Google AI transport with explicit paid-project approval and budgets.

The public-curriculum Google free-tier gateway must never receive private plan context.
Cloudflare credentials are reserved for written questions and are never used here.
"""

from __future__ import annotations

import json
import re
import time
from http.client import HTTPException, HTTPSConnection
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision
from apps.intelligence.flags import is_flag_enabled

from .v3_models import StudentLearningProfile, StudyPlanAIBudget
from .v3_services import active_planner_config, is_v3_enabled_for_user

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


def ai_credentials() -> tuple[str, str]:
    """Use only an independently approved, explicitly configured Google paid project."""
    key = str(settings.STUDY_PLAN_GOOGLE_API_KEY or "").strip()
    model = str(settings.STUDY_PLAN_GOOGLE_MODEL or "").strip()
    if key == str(settings.GEMINI_API_KEY or "").strip():
        key = ""
    if not re.fullmatch(r"gemini-[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}", model):
        model = ""
    return key, model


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

    if not settings.STUDY_PLAN_CONTEXT_AI_APPROVED or not settings.STUDY_PLAN_GOOGLE_PAID_APPROVED:
        return False, "private_google_approval_required"
    if not settings.GOOGLE_AI_ENABLED or not settings.GOOGLE_AI_STUDENT_APPROVED:
        return False, "student_approval_required"
    if not is_flag_enabled("google_ai_gateway", fresh=True):
        return False, "google_gateway_disabled"
    if purpose == "assistant" and not is_flag_enabled("google_ai_starmo", fresh=True):
        return False, "google_starmo_disabled"
    if StudentLearningProfile.objects.filter(user=user, ai_opt_in=False).exists():
        return False, "student_opted_out"
    key, model = ai_credentials()
    if not key or not model:
        return False, "google_paid_provider_not_configured"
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


def _send_google_json(
    *, key: str, model: str, body: dict[str, Any], timeout: int
) -> tuple[int, bytes]:
    """Use a fixed HTTPS host, no redirects, and no credentials in URLs or logs."""
    conn = HTTPSConnection("generativelanguage.googleapis.com", timeout=timeout)
    try:
        conn.request(
            "POST",
            f"/v1beta/models/{model}:generateContent",
            body=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"x-goog-api-key": key, "Content-Type": "application/json"},
        )
        response = conn.getresponse()
        return response.status, response.read(MAX_RESPONSE_BYTES + 1)
    finally:
        conn.close()


def call_google_json(
    *,
    user: User,
    purpose: str,
    system_prompt: str,
    user_payload: dict[str, Any],
    max_tokens: int = 420,
) -> AICallResult:
    """Execute bounded private-context JSON requests, never using the free-tier key."""
    permitted, reason = is_ai_permitted(user=user, purpose=purpose)
    if not permitted:
        raise AIGatewayError(reason)

    key, model = ai_credentials()
    if not key or not model:
        raise AIGatewayError("google_paid_provider_not_configured")
    cfg, _ = active_planner_config(user)
    timeout = max(3, min(20, int(cfg.get("ai_timeout_seconds", 12))))
    prompt = json.dumps(user_payload, ensure_ascii=False)
    if len(prompt) > 16_000:
        raise AIGatewayError("private_context_limit")
    body = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0,
            "maxOutputTokens": max(64, min(1024, int(max_tokens))),
            "responseMimeType": "application/json",
        },
    }

    started = time.monotonic()
    last_error = "provider_unavailable"
    for attempt in range(2):
        # Recheck kill switches before every attempt; a retry also consumes quota.
        permitted, reason = is_ai_permitted(user=user, purpose=purpose)
        if not permitted:
            raise AIGatewayError(reason)
        if not reserve_site_ai_budget(purpose=purpose, config=cfg):
            raise AIGatewayError("site_daily_budget_exhausted")
        try:
            status, wire = _send_google_json(key=key, model=model, body=body, timeout=timeout)
            if status == 429:
                _record_circuit_failure()
                raise AIGatewayError("provider_rate_limited")
            if 400 <= status < 500:
                raise AIGatewayError(f"provider_http_{status}")
            if status != 200:
                last_error = f"provider_http_{status}"
            else:
                if len(wire) > MAX_RESPONSE_BYTES:
                    raise AIGatewayError("response_too_large")
                payload = json.loads(wire.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise AIGatewayError("invalid_provider_json")
                usage = payload.get("usageMetadata") or {}
                if not isinstance(usage, dict):
                    raise AIGatewayError("invalid_provider_json")
                candidates = payload.get("candidates") or []
                if not isinstance(candidates, list):
                    raise AIGatewayError("invalid_provider_json")
                if not candidates:
                    raise AIGatewayError("empty_response")
                candidate = candidates[0]
                if not isinstance(candidate, dict):
                    raise AIGatewayError("invalid_provider_json")
                parts = (candidate.get("content") or {}).get("parts") or []
                if not isinstance(parts, list):
                    raise AIGatewayError("invalid_provider_json")
                raw = "".join(
                    p["text"]
                    for p in parts
                    if isinstance(p, dict)
                    and p.get("thought") is not True
                    and isinstance(p.get("text"), str)
                ).strip()
                p_tok = int(usage.get("promptTokenCount") or max(1, len(prompt) // 4))
                c_tok = int(usage.get("candidatesTokenCount") or max(1, len(raw) // 4))
                c_tok += int(usage.get("thoughtsTokenCount") or 0)
                record_site_ai_tokens(prompt_tokens=p_tok, completion_tokens=c_tok)
                if candidate.get("finishReason") != "STOP" or not raw:
                    raise AIGatewayError("empty_or_incomplete_response")
                _record_circuit_success()
                return AICallResult(
                    text=raw,
                    provider="google_ai_paid",
                    model=model,
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    latency_ms=max(1, round((time.monotonic() - started) * 1000)),
                )
        except (HTTPException, TimeoutError, OSError):
            last_error = "provider_timeout"
        except (ValueError, KeyError, TypeError, IndexError, AttributeError) as exc:
            _record_circuit_failure()
            raise AIGatewayError("invalid_provider_json") from exc

        if attempt == 0:
            time.sleep(0.2)

    _record_circuit_failure()
    raise AIGatewayError(last_error)
