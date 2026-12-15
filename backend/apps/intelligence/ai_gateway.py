"""Single Authoritative Unified AI Gateway (Google AI Free Tier + Cloudflare Workers AI).

All external Google AI requests in `apps/intelligence/` MUST pass through this module.
Guarantees:
- Reads `GEMINI_API_KEY` exclusively from backend Django settings (sent via `x-goog-api-key`
  header, never in URL query strings, logs, or API responses).
- Strict Free Tier only (`$0.00` additional spend).
- Hard privacy/clinical/prompt-injection guard (`ai_privacy.sanitize_for_free_tier`).
- Atomic PostgreSQL RPM/TPM/Pacific-RPD/Tripoli-user quota enforcement (`ai_quota`).
- Deterministic SHA-256 response cache (`AIResponseCache`) to conserve free-tier quota.
- Bounded connect/response timeouts, bounded retries (max 1 on 5xx, 0 on 429), circuit breaker.
- Guaranteed deterministic fallback when disabled, unconfigured, quota-exhausted, or degraded.
- Existing Cloudflare Workers AI Written Questions transport remains preserved intact.
"""

from __future__ import annotations

import hashlib
import json
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from django.conf import settings
from django.db.models import F
from django.utils import timezone

from .ai_models import AIGatewayAuditLog, AIModelRegistry, AIResponseCache
from .ai_privacy import (
    PRIVACY_PUBLIC_CURRICULUM,
    PrivacyComplianceBlock,
    google_free_tier_compliance_status,
    sanitize_for_free_tier,
    sanitize_student_prompt_text,
)
from .ai_quota import (
    estimate_tokens,
    get_models_quota_snapshots,
    reconcile_quota_usage,
    reserve_quota,
)
from .ai_router import ensure_default_models_seeded, select_candidate_models
from .flags import google_ai_flags_status, is_flag_enabled

if TYPE_CHECKING:
    from apps.accounts.models import User

CIRCUIT_FAILURE_THRESHOLD = 3
MAX_WIRE_BYTES = 131072
DEFAULT_CACHE_TTL_SECONDS = 3600


def invoke_study_plan_ai(
    *,
    user: User,
    message: str,
    facts: dict[str, Any],
    previous_reply: str,
    system_instruction: str,
    cached_reply: str = "",
) -> GatewayResult:
    """Route private planning context exclusively to the approved Study Plan transport."""
    from apps.study_plans.ai_gateway import AIGatewayError, call_google_json, is_ai_permitted
    from apps.study_plans.v3_models import StudentLearningProfile

    def unavailable(reason: str) -> GatewayResult:
        return GatewayResult(False, "deterministic_fallback", "deterministic", "", {}, reason)

    if (
        settings.STUDY_PLAN_CONTEXT_AI_APPROVED is not True
        or settings.STUDY_PLAN_GOOGLE_PAID_APPROVED is not True
    ):
        return unavailable("private_google_approval_required")
    if StudentLearningProfile.objects.filter(user=user, ai_opt_in=False).exists():
        return unavailable("student_opted_out")
    try:
        question, _ = sanitize_student_prompt_text(message, preserve_iso_dates=True)
        history, _ = (
            sanitize_student_prompt_text(previous_reply, preserve_iso_dates=True)
            if previous_reply
            else ("", 0)
        )
    except PrivacyComplianceBlock as exc:
        return unavailable("privacy_blocked:" + exc.reason)
    if cached_reply:
        permitted, reason = is_ai_permitted(user=user, purpose="assistant")
        if not permitted:
            return unavailable(reason)
        return GatewayResult(
            True,
            "cache",
            "google_ai_paid",
            "",
            {"reply": cached_reply, "action": "explain_plan"},
        )
    payload = {"question": question, "facts": facts, "previous_reply": history}
    if len(json.dumps(payload, ensure_ascii=False)) > 16_000:
        return unavailable("private_context_limit")
    try:
        response = call_google_json(
            user=user,
            purpose="assistant",
            system_prompt=system_instruction,
            user_payload=payload,
            max_tokens=480,
        )
        wire = response.text.strip()
        if wire.startswith("```json") and wire.endswith("```"):
            wire = wire[7:-3].strip()
        payload = json.loads(wire)
    except AIGatewayError as exc:
        return unavailable(exc.code)
    except (ValueError, TypeError):
        return unavailable("invalid_provider_json")
    if not isinstance(payload, dict):
        return unavailable("invalid_provider_json")
    return GatewayResult(
        True,
        response.provider,
        response.provider,
        response.model,
        payload,
        latency_ms=response.latency_ms,
        input_tokens=response.prompt_tokens,
        output_tokens=response.completion_tokens,
    )


@dataclass(frozen=True)
class GatewayResult:
    ok: bool
    source: str  # "google_ai" | "cache" | "deterministic_fallback"
    provider: str
    model_id: str
    data: dict[str, Any]
    fallback_reason: str = ""
    latency_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0


def _google_enabled() -> bool:
    return (
        settings.GOOGLE_AI_ENABLED is True
        and settings.GOOGLE_AI_BILLING_TIER == "free_only"
        and is_flag_enabled("google_ai_gateway", fresh=True)
    )


def _google_api_key() -> str:
    return str(getattr(settings, "GEMINI_API_KEY", "") or "").strip()


def google_credentials_configured() -> bool:
    return bool(_google_api_key())


def masked_google_key_status() -> dict[str, Any]:
    """Never expose raw API key; return masked presence & suffix indicator only."""
    key = _google_api_key()
    return {
        "configured": bool(key),
        "project_id": getattr(settings, "GOOGLE_AI_PROJECT_ID", "lookin-yt"),
        "billing_tier": getattr(settings, "GOOGLE_AI_BILLING_TIER", "free_only"),
        "key_hint": f"***{key[-4:]}" if len(key) >= 8 else ("configured" if key else "missing"),
        "env_var": "GEMINI_API_KEY",
        "gateway_enabled": _google_enabled(),
        "student_approved": settings.GOOGLE_AI_STUDENT_APPROVED is True,
        "approved_free_models": sorted(settings.GOOGLE_AI_FREE_MODELS),
    }


def _cache_key(
    *,
    provider: str,
    model_id: str,
    task_type: str,
    prompt_version: str,
    payload_text: str,
) -> str:
    h = hashlib.sha256()
    h.update(f"{provider}|{model_id}|{task_type}|{prompt_version}|".encode())
    h.update(payload_text.encode("utf-8"))
    return h.hexdigest()


def _record_circuit_success(model: AIModelRegistry, latency_ms: int) -> None:
    prev = float(model.avg_latency_ms or 0.0)
    new_avg = round(latency_ms if prev <= 0 else (prev * 0.7 + latency_ms * 0.3), 1)
    model.circuit_state = AIModelRegistry.CircuitState.CLOSED
    model.consecutive_failures = 0
    model.last_error = ""
    model.avg_latency_ms = new_avg
    model.save(
        update_fields=[
            "circuit_state",
            "consecutive_failures",
            "last_error",
            "avg_latency_ms",
            "updated_at",
        ]
    )


def _record_circuit_failure(
    model: AIModelRegistry, error_code: str, *, force_open: bool = False
) -> None:
    fails = int(model.consecutive_failures or 0) + 1
    model.consecutive_failures = fails
    model.last_error = error_code[:250]
    if force_open or fails >= CIRCUIT_FAILURE_THRESHOLD:
        model.circuit_state = AIModelRegistry.CircuitState.OPEN
        model.circuit_opened_at = timezone.now()
    model.save(
        update_fields=[
            "consecutive_failures",
            "last_error",
            "circuit_state",
            "circuit_opened_at",
            "updated_at",
        ]
    )


def _log_audit(
    *,
    provider: str,
    model_id: str,
    task_type: str,
    feature_key: str,
    status: str,
    cache_hit: bool = False,
    input_tokens_est: int = 0,
    input_tokens_actual: int = 0,
    output_tokens_actual: int = 0,
    latency_ms: int = 0,
    retry_count: int = 0,
    fallback_reason: str = "",
) -> None:
    AIGatewayAuditLog.objects.create(
        request_id=uuid4(),
        provider=provider,
        model_id=model_id,
        task_type=task_type,
        feature_key=feature_key,
        cache_hit=cache_hit,
        status=status,
        input_tokens_est=max(0, input_tokens_est),
        input_tokens_actual=max(0, input_tokens_actual),
        output_tokens_actual=max(0, output_tokens_actual),
        latency_ms=max(0, latency_ms),
        retry_count=max(0, retry_count),
        fallback_reason=fallback_reason[:120],
        cost_usd=0,
    )


def _google_http_json(
    *,
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
) -> tuple[int, dict[str, Any]]:
    """Bounded HTTPS request to Google AI Studio REST API using x-goog-api-key header."""
    from http.client import HTTPException, HTTPSConnection

    api_key = _google_api_key()
    if not api_key:
        return 0, {"error": "gemini_api_key_missing"}
    base = str(
        getattr(settings, "GOOGLE_AI_BASE_URL", "https://generativelanguage.googleapis.com")
    ).rstrip("/")
    parsed = urllib.parse.urlparse(base)
    if parsed.scheme != "https" or not parsed.netloc:
        return 0, {"error": "https_required"}

    body_bytes = (
        json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    )
    timeout = int(getattr(settings, "GOOGLE_AI_RESPONSE_TIMEOUT_SECONDS", 25))
    conn = HTTPSConnection(parsed.netloc, timeout=timeout)
    try:
        conn.request(
            method,
            path,
            body=body_bytes,
            headers={
                "x-goog-api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        resp = conn.getresponse()
        wire = resp.read(MAX_WIRE_BYTES + 1)
        if len(wire) > MAX_WIRE_BYTES:
            return 502, {"error": "response_too_large"}
        if resp.status != 200:
            return resp.status, {
                "error": f"http_{resp.status}",
                "detail": wire.decode("utf-8", errors="replace")[:300],
            }
        return resp.status, json.loads(wire.decode("utf-8"))
    except (TimeoutError, socket.gaierror, ssl.SSLError, HTTPException, OSError) as exc:
        return 503, {"error": f"network_error:{type(exc).__name__}"}
    except ValueError:
        return 502, {"error": "invalid_json"}
    finally:
        conn.close()


def discover_google_models(*, auto_verify: bool = True) -> dict[str, Any]:
    """Authenticated model discovery against `GET /v1beta/models` (zero invented model IDs)."""
    if not _google_enabled():
        return {"ok": False, "reason": "gateway_disabled", "verified_models": []}
    ensure_default_models_seeded()
    if not google_credentials_configured():
        return {
            "ok": False,
            "reason": "gemini_api_key_missing",
            "discovered_count": 0,
            "verified_models": [],
        }
    remote_by_id: dict[str, dict[str, Any]] = {}
    seen_tokens: set[str] = set()
    params = {"pageSize": "200"}
    for _ in range(20):
        if not _google_enabled():
            return {"ok": False, "reason": "gateway_disabled", "verified_models": []}
        path = "/v1beta/models?" + urllib.parse.urlencode(params)
        status_code, data = _google_http_json(method="GET", path=path)
        models = data.get("models") if isinstance(data, dict) else None
        if status_code != 200 or not isinstance(models, list):
            return {
                "ok": False,
                "reason": f"discovery_failed:{status_code}",
                "discovered_count": len(remote_by_id),
                "verified_models": [],
            }
        for item in models:
            name = item.get("name") if isinstance(item, dict) else None
            if isinstance(name, str) and name.startswith("models/") and len(name) > 7:
                remote_by_id[name.removeprefix("models/")] = item
        page_token = data.get("nextPageToken")
        if not page_token:
            break
        if not isinstance(page_token, str) or page_token in seen_tokens:
            return {"ok": False, "reason": "invalid_page_token", "verified_models": []}
        seen_tokens.add(page_token)
        params["pageToken"] = page_token
    else:
        return {"ok": False, "reason": "discovery_page_limit", "verified_models": []}

    now = timezone.now()
    verified: list[str] = []
    for reg in AIModelRegistry.objects.filter(provider=AIModelRegistry.Provider.GOOGLE_AI):
        meta = remote_by_id.get(reg.model_id)
        if not auto_verify:
            continue
        methods = meta.get("supportedGenerationMethods") if meta else None
        expected_method = "embedContent" if "embeddings" in reg.capabilities else "generateContent"
        if "decisions" in reg.capabilities:
            expected_method = "decisions"
        if not meta or not isinstance(methods, list) or expected_method not in methods:
            reg.is_enabled = reg.free_tier_verified = False
            reg.last_error = "unconfirmed_model_or_capability"
            reg.save(update_fields=["is_enabled", "free_tier_verified", "last_error", "updated_at"])
            continue
        if meta is not None:
            # A model listing proves visibility only, never price or project billing.
            reg.free_tier_verified = reg.model_id in settings.GOOGLE_AI_FREE_MODELS
            if not reg.free_tier_verified:
                reg.is_enabled = False
            reg.last_verified_at = now
            reg.last_error = ""
            if isinstance(meta.get("inputTokenLimit"), int) and meta["inputTokenLimit"] > 0:
                reg.max_input_tokens = meta["inputTokenLimit"]
            if isinstance(meta.get("outputTokenLimit"), int) and meta["outputTokenLimit"] >= 0:
                reg.max_output_tokens = meta["outputTokenLimit"]
            reg.save(
                update_fields=[
                    "free_tier_verified",
                    "is_enabled",
                    "last_verified_at",
                    "last_error",
                    "max_input_tokens",
                    "max_output_tokens",
                    "updated_at",
                ]
            )
            if reg.free_tier_verified:
                verified.append(reg.model_id)

    return {
        "ok": True,
        "discovered_count": len(remote_by_id),
        "verified_models": verified,
        "remote_sample": sorted(remote_by_id.keys())[:30],
    }


def _build_thinking_config(model_id: str) -> dict[str, Any] | None:
    """Return officially supported model-specific thinkingConfig to prevent thought-token bloat.

    - Gemma 4 (`gemma-4-*`): supports ONLY `thinkingLevel` in {"MINIMAL", "HIGH"}; never send
      `thinkingBudget` or LOW/MEDIUM (returns HTTP 400). MINIMAL yields 0 thought tokens.
    - Gemini 3.5/3.1 Flash Lite & 3.6/3 Flash: supports `thinkingLevel: "MINIMAL"`.
    - Gemini 3.8 Flash & Gemini 4 (`gemini-4-*`): lowest supported level is `"LOW"`.
    - Legacy 2.5 models: omit thinkingConfig.
    """
    mid = model_id.lower()
    if mid.startswith("gemma-4"):
        return {"thinkingLevel": "MINIMAL"}
    if mid.startswith(
        ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3-flash")
    ):
        return {"thinkingLevel": "MINIMAL"}
    if mid.startswith(("gemini-3.8-flash", "gemini-4-")):
        return {"thinkingLevel": "LOW"}
    return None


def _mark_model_deprecated(model: AIModelRegistry, reason: str) -> None:
    model.is_deprecated = True
    model.is_enabled = False
    model.last_error = reason[:250]
    model.save(update_fields=["is_deprecated", "is_enabled", "last_error", "updated_at"])


def _normalize_decision_questions(
    questions: dict[str, dict[str, Any]] | list[Any] | None,
) -> dict[str, dict[str, Any]]:
    """Normalize Decisions API questions into Google's official map schema.

    Official `POST /v1beta/decisions` requires:
    - `questions`: object map keyed by `[A-Za-z0-9_-]{1,64}`
    - binary type: `"noul"` with `"instructions"`
    - choice type: `"choice"` with `"instructions"` and `"criteria": {option_key: description}`
    - score type: `"score"` with `"instructions"` and `"criteria": [level0, level1, ...]`
    """
    if isinstance(questions, dict):
        return questions
    normalized: dict[str, dict[str, Any]] = {}
    for idx, item in enumerate(questions or []):
        if not isinstance(item, dict):
            continue
        qid = str(item.get("id") or f"q_{idx + 1}")[:64]
        qtype = str(item.get("type") or "noul")
        if qtype == "yes_no":
            qtype = "noul"
        instructions = str(item.get("instructions") or item.get("prompt") or "").strip()
        spec: dict[str, Any] = {"type": qtype, "instructions": instructions}
        if qtype == "choice":
            if isinstance(item.get("criteria"), dict):
                spec["criteria"] = item["criteria"]
            else:
                opts = item.get("options") or []
                spec["criteria"] = {str(o)[:64]: str(o) for o in opts if str(o).strip()}
        elif qtype == "score" and isinstance(item.get("criteria"), list):
            spec["criteria"] = [str(c) for c in item["criteria"]]
        normalized[qid] = spec
    return normalized


def _call_google_operation(
    *,
    model: AIModelRegistry,
    operation: str,
    prompt: str,
    system_instruction: str = "",
    json_schema: dict[str, Any] | None = None,
    decision_questions: dict[str, dict[str, Any]] | list[dict[str, Any]] | None = None,
) -> tuple[int, dict[str, Any], int, int]:
    """Execute one Google REST operation (generateContent, decisions, embedContent)."""
    if operation == "embeddings":
        path = f"/v1beta/models/{model.model_id}:embedContent"
        body: dict[str, Any] = {
            "model": f"models/{model.model_id}",
            "content": {"parts": [{"text": prompt}]},
        }
        target_dim = int(getattr(settings, "GOOGLE_AI_EMBEDDING_DIMENSIONS", 0) or 0)
        if target_dim > 0:
            body["outputDimensionality"] = target_dim
        code, resp = _google_http_json(method="POST", path=path, payload=body)
        if code != 200:
            return code, resp, 0, 0
        values = ((resp.get("embedding") or {}).get("values")) or []
        if not values:
            return 502, {"error": "empty_embedding_vector"}, estimate_tokens(prompt), 0
        return 200, {"vector": values, "dimensions": len(values)}, estimate_tokens(prompt), 0

    if operation == "decisions":
        path = "/v1beta/decisions"
        body = {
            "model": model.model_id,
            "input": prompt,
            "questions": _normalize_decision_questions(decision_questions),
        }
        code, resp = _google_http_json(method="POST", path=path, payload=body)
        if code != 200:
            return code, resp, 0, 0
        usage = resp.get("usage") or {}
        in_tok = int(
            usage.get("total_input_tokens")
            or usage.get("inputTokenCount")
            or estimate_tokens(prompt)
        )
        return 200, {"answers": resp.get("answers", resp)}, in_tok, 0

    # Default: generateContent (text or structured JSON output)
    path = f"/v1beta/models/{model.model_id}:generateContent"
    mid_lower = model.model_id.lower()
    # Reasoning models (gemini-4-*, gemini-3.8-*) need higher output budget so LOW thinking
    # does not starve visible output tokens (observed on gemini-4-hydrogen at 512 cap).
    max_out_cap = 4096 if mid_lower.startswith(("gemini-4-", "gemini-3.8-")) else 2048
    gen_cfg: dict[str, Any] = {
        "temperature": 0.2,
        "maxOutputTokens": min(int(model.max_output_tokens or 1024), max_out_cap),
    }
    thinking_cfg = _build_thinking_config(model.model_id)
    if thinking_cfg is not None:
        gen_cfg["thinkingConfig"] = thinking_cfg
    if json_schema is not None:
        gen_cfg["responseMimeType"] = "application/json"
        gen_cfg["responseJsonSchema"] = json_schema
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": gen_cfg,
    }
    if system_instruction:
        body["systemInstruction"] = {"parts": [{"text": system_instruction}]}

    code, resp = _google_http_json(method="POST", path=path, payload=body)
    if code != 200:
        return code, resp, 0, 0

    candidates = resp.get("candidates") or []
    parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
    # Filter out internal thought parts so thinking text never leaks into visible output or JSON
    visible_parts = [
        str(p.get("text", "")) for p in parts if isinstance(p, dict) and not p.get("thought", False)
    ]
    text_out = "".join(visible_parts).strip()
    usage_meta = resp.get("usageMetadata") or {}
    in_tok = int(usage_meta.get("promptTokenCount") or estimate_tokens(prompt))
    out_tok = int(usage_meta.get("candidatesTokenCount") or estimate_tokens(text_out))
    thought_tok = int(usage_meta.get("thoughtsTokenCount") or 0)

    if not text_out:
        return 502, {"error": "empty_visible_output", "thoughts_tokens": thought_tok}, in_tok, 0

    if json_schema is not None:
        try:
            parsed_json = json.loads(text_out)
        except ValueError:
            return 502, {"error": "invalid_structured_json"}, in_tok, out_tok
        if not isinstance(parsed_json, dict | list):
            return 502, {"error": "invalid_structured_json"}, in_tok, out_tok
        return (
            200,
            {"structured": parsed_json, "raw_text": text_out, "thoughts_tokens": thought_tok},
            in_tok,
            out_tok,
        )

    return 200, {"text": text_out, "thoughts_tokens": thought_tok}, in_tok, out_tok


def probe_quarantined_model(model: AIModelRegistry) -> dict[str, Any]:
    """Controlled zero-PII recovery probe for quarantined/circuit-open Google AI models."""
    if not _google_enabled() or model.model_id not in settings.GOOGLE_AI_FREE_MODELS:
        return {"ok": False, "model_id": model.model_id, "reason": "probe_not_approved"}
    if not google_credentials_configured():
        return {"ok": False, "model_id": model.model_id, "reason": "gemini_api_key_missing"}
    if model.provider != AIModelRegistry.Provider.GOOGLE_AI:
        return {"ok": False, "model_id": model.model_id, "reason": "not_google_ai_model"}

    reservation = reserve_quota(model=model, estimated_input_tokens=64)
    if not reservation.allowed:
        return {"ok": False, "model_id": model.model_id, "reason": reservation.reason}
    t0 = time.perf_counter()
    caps = set(model.capabilities or [])
    if "embeddings" in caps:
        code, resp, in_tok, out_tok = _call_google_operation(
            model=model, operation="embeddings", prompt="enamel histology probe"
        )
    elif "decisions" in caps:
        code, resp, in_tok, out_tok = _call_google_operation(
            model=model,
            operation="decisions",
            prompt="Ameloblasts secrete enamel matrix.",
            decision_questions={
                "is_academic": {
                    "type": "noul",
                    "instructions": "Is this text academic dentistry?",
                }
            },
        )
    else:
        code, resp, in_tok, out_tok = _call_google_operation(
            model=model,
            operation="generate",
            prompt="Reply with OK.",
        )
    reconcile_quota_usage(
        reservation=reservation,
        actual_input_tokens=in_tok,
        actual_output_tokens=out_tok,
        hit_429=code == 429,
    )
    latency = round((time.perf_counter() - t0) * 1000)

    if code == 200:
        _record_circuit_success(model, latency)
        return {
            "ok": True,
            "model_id": model.model_id,
            "circuit_state": model.circuit_state,
            "latency_ms": latency,
        }
    if code == 404:
        _mark_model_deprecated(model, "http_404_unsupported_model")
        return {
            "ok": False,
            "model_id": model.model_id,
            "circuit_state": model.circuit_state,
            "is_deprecated": True,
            "reason": "http_404_unsupported_model",
            "latency_ms": latency,
        }
    err_tag = f"quarantined_probe_failed:{resp.get('error', f'http_{code}')}"
    _record_circuit_failure(model, err_tag, force_open=True)
    return {
        "ok": False,
        "model_id": model.model_id,
        "circuit_state": model.circuit_state,
        "reason": err_tag,
        "latency_ms": latency,
    }


def invoke_ai(
    *,
    task_type: str,
    feature_key: str,
    prompt: str,
    fallback_fn: Callable[[], dict[str, Any]],
    operation: str = "generate",  # "generate" | "structured" | "decisions" | "embeddings"
    system_instruction: str = "",
    json_schema: dict[str, Any] | None = None,
    decision_questions: dict[str, dict[str, Any]] | list[dict[str, Any]] | None = None,
    privacy_class: str = PRIVACY_PUBLIC_CURRICULUM,
    privacy_metadata: dict[str, Any] | None = None,
    user_id: str | None = None,
    prompt_version: str = "v1",
    preferred_model_id: str | None = None,
    execution_mode: str = "interactive",  # "interactive" | "async_background"
    use_cache: bool = True,
    cache_ttl_seconds: int = DEFAULT_CACHE_TTL_SECONDS,
    required_flag: str = "google_ai_gateway",
) -> GatewayResult:
    """Authoritative entry point for all Google AI invocations with multi-model failover."""
    t0 = time.perf_counter()

    def _fallback(reason: str, *, status: str, model_id: str = "") -> GatewayResult:
        latency = round((time.perf_counter() - t0) * 1000)
        _log_audit(
            provider=AIModelRegistry.Provider.GOOGLE_AI,
            model_id=model_id,
            task_type=task_type,
            feature_key=feature_key,
            status=status,
            latency_ms=latency,
            fallback_reason=reason,
        )
        return GatewayResult(
            ok=True,
            source="deterministic_fallback",
            provider="deterministic",
            model_id=model_id or "deterministic",
            data=fallback_fn(),
            fallback_reason=reason,
            latency_ms=latency,
            cost_usd=0.0,
        )

    # 1) Feature flag + credentials gate
    if user_id is not None and settings.GOOGLE_AI_STUDENT_APPROVED is not True:
        return _fallback(
            "student_approval_required", status=AIGatewayAuditLog.Status.PRIVACY_BLOCKED
        )
    if not _google_enabled() or not is_flag_enabled(required_flag, fresh=True):
        return _fallback(
            f"flag_disabled:{required_flag}",
            status=AIGatewayAuditLog.Status.FALLBACK_DETERMINISTIC,
        )
    if not google_credentials_configured():
        return _fallback(
            "gemini_api_key_missing",
            status=AIGatewayAuditLog.Status.FALLBACK_DETERMINISTIC,
        )

    # 2) Hard zero-PII / anti-clinical / anti-injection privacy guard
    try:
        sanitized = sanitize_for_free_tier(
            text=prompt,
            privacy_class=privacy_class,
            metadata=privacy_metadata,
        )
    except PrivacyComplianceBlock as exc:
        return _fallback(
            f"privacy_blocked:{exc.reason}",
            status=AIGatewayAuditLog.Status.PRIVACY_BLOCKED,
        )

    est_tokens = estimate_tokens(sanitized.text) + estimate_tokens(system_instruction)

    # 3) Smart Model Router selection (verified + enabled + healthy + quota-available)
    candidates = select_candidate_models(
        task_type=task_type,
        estimated_input_tokens=est_tokens,
        provider=AIModelRegistry.Provider.GOOGLE_AI,
        preferred_model_id=preferred_model_id,
        execution_mode=execution_mode,
    )
    candidates = [m for m in candidates if m.model_id in settings.GOOGLE_AI_FREE_MODELS]
    if not candidates:
        return _fallback(
            "no_eligible_verified_model_or_quota_exhausted",
            status=AIGatewayAuditLog.Status.QUOTA_DENIED,
        )

    normalized_decisions = (
        _normalize_decision_questions(decision_questions) if operation == "decisions" else None
    )
    cache_payload = (
        f"{user_id or ''}\n{operation}\n{json.dumps(json_schema, sort_keys=True)}\n"
        f"{system_instruction}\n{sanitized.text}\n"
        f"{json.dumps(normalized_decisions or {}, sort_keys=True)}"
    )

    last_reason = "no_eligible_verified_model_or_quota_exhausted"
    last_status = AIGatewayAuditLog.Status.PROVIDER_ERROR
    last_model_id = candidates[0].model_id

    # 4) Multi-candidate failover across up to top 3 verified free-tier models
    for idx, model in enumerate(candidates[:3]):
        last_model_id = model.model_id
        cache_k = _cache_key(
            provider=model.provider,
            model_id=model.model_id,
            task_type=task_type,
            prompt_version=prompt_version,
            payload_text=cache_payload,
        )
        if use_cache:
            cached = AIResponseCache.objects.filter(
                cache_key=cache_k, expires_at__gt=timezone.now()
            ).first()
            if cached is not None:
                AIResponseCache.objects.filter(pk=cached.pk).update(hit_count=F("hit_count") + 1)
                latency = round((time.perf_counter() - t0) * 1000)
                _log_audit(
                    provider=model.provider,
                    model_id=model.model_id,
                    task_type=task_type,
                    feature_key=feature_key,
                    status=AIGatewayAuditLog.Status.OK,
                    cache_hit=True,
                    input_tokens_est=est_tokens,
                    latency_ms=latency,
                )
                return GatewayResult(
                    ok=True,
                    source="cache",
                    provider=model.provider,
                    model_id=model.model_id,
                    data=dict(cached.response_json),
                    latency_ms=latency,
                    cost_usd=0.0,
                )

        # 5) Atomic PostgreSQL quota reservation (RPM + TPM + Pacific RPD + Tripoli per-user)
        reservation = reserve_quota(
            model=model,
            estimated_input_tokens=est_tokens,
            user_id=user_id,
        )
        if not reservation.allowed:
            last_reason = f"quota_denied:{reservation.reason}"
            last_status = AIGatewayAuditLog.Status.QUOTA_DENIED
            continue

        # 6) Execute Google REST call with bounded retry (max 1 on 503/504, 0 on 4xx/429/502)
        retries = 0
        code = 503
        resp_data: dict[str, Any] = {}
        in_tok = est_tokens
        out_tok = 0
        for attempt in range(2):
            if not is_flag_enabled(required_flag, fresh=True):
                return _fallback(
                    "flag_disabled", status=AIGatewayAuditLog.Status.FALLBACK_DETERMINISTIC
                )
            if attempt:
                retry = reserve_quota(
                    model=model, estimated_input_tokens=est_tokens, user_id=user_id
                )
                if not retry.allowed:
                    break
                reconcile_quota_usage(
                    reservation=reservation,
                    actual_input_tokens=in_tok,
                    actual_output_tokens=out_tok,
                )
                reservation = retry
                retries += 1
            code, resp_data, in_tok, out_tok = _call_google_operation(
                model=model,
                operation=operation,
                prompt=sanitized.text,
                system_instruction=system_instruction,
                json_schema=json_schema if operation == "structured" else None,
                decision_questions=normalized_decisions,
            )
            if code not in (503, 504):
                break

        latency = round((time.perf_counter() - t0) * 1000)

        if code == 200:
            reconcile_quota_usage(
                reservation=reservation,
                actual_input_tokens=in_tok,
                actual_output_tokens=out_tok,
                retry_count=retries,
                hit_429=False,
            )
            _record_circuit_success(model, latency)
            if use_cache:
                AIResponseCache.objects.update_or_create(
                    cache_key=cache_k,
                    defaults={
                        "provider": model.provider,
                        "model_id": model.model_id,
                        "task_type": task_type,
                        "prompt_version": prompt_version,
                        "response_json": resp_data,
                        "expires_at": timezone.now()
                        + timedelta(seconds=max(60, cache_ttl_seconds)),
                    },
                )
            _log_audit(
                provider=model.provider,
                model_id=model.model_id,
                task_type=task_type,
                feature_key=feature_key,
                status=AIGatewayAuditLog.Status.OK,
                cache_hit=False,
                input_tokens_est=est_tokens,
                input_tokens_actual=in_tok,
                output_tokens_actual=out_tok,
                latency_ms=latency,
                retry_count=retries,
            )
            return GatewayResult(
                ok=True,
                source="google_ai",
                provider=model.provider,
                model_id=model.model_id,
                data=resp_data,
                latency_ms=latency,
                input_tokens=in_tok,
                output_tokens=out_tok,
                cost_usd=0.0,
            )

        # Non-200 failure handling: update circuit/deprecation, audit if failing over, try next
        if code == 404:
            reconcile_quota_usage(
                reservation=reservation,
                actual_input_tokens=0,
                actual_output_tokens=0,
                retry_count=retries,
                hit_429=False,
            )
            _mark_model_deprecated(model, "http_404_unsupported_model")
            last_reason = "provider_error:http_404_unsupported_model"
            last_status = AIGatewayAuditLog.Status.PROVIDER_ERROR
        elif code == 429:
            reconcile_quota_usage(
                reservation=reservation,
                actual_input_tokens=0,
                actual_output_tokens=0,
                retry_count=retries,
                hit_429=True,
            )
            _record_circuit_failure(model, "http_429_rate_limited", force_open=True)
            last_reason = "provider_429_rate_limited"
            last_status = AIGatewayAuditLog.Status.RATE_LIMITED_429
        else:
            err_tag = str(resp_data.get("error", f"http_{code}"))
            reconcile_quota_usage(
                reservation=reservation,
                actual_input_tokens=in_tok,
                actual_output_tokens=out_tok,
                retry_count=retries,
                hit_429=False,
            )
            _record_circuit_failure(model, err_tag)
            last_reason = f"provider_error:{err_tag}"
            last_status = AIGatewayAuditLog.Status.PROVIDER_ERROR

        # If more candidates remain, audit this failed hop and fail over cleanly
        if idx + 1 < len(candidates[:3]):
            _log_audit(
                provider=model.provider,
                model_id=model.model_id,
                task_type=task_type,
                feature_key=feature_key,
                status=last_status,
                latency_ms=latency,
                retry_count=retries,
                fallback_reason=f"failover_from:{model.model_id}:{last_reason}"[:120],
            )

    return _fallback(last_reason, status=last_status, model_id=last_model_id)


def gateway_health_snapshot() -> dict[str, Any]:
    """Complete Admin 3.0 AI Management status snapshot (zero secrets, zero PII)."""
    from django.db.models import Count, Q

    from apps.questions.written_ai_transport import credentials_ready as cf_credentials_ready
    from apps.study_plans.ai_gateway import ai_credentials as plan_google_credentials

    plan_key, plan_model = plan_google_credentials()
    models = ensure_default_models_seeded()
    quota_snapshots = get_models_quota_snapshots(models)
    model_rows = []
    for m in models:
        model_rows.append(
            {
                "id": str(m.pk),
                "provider": m.provider,
                "model_id": m.model_id,
                "display_name": m.display_name,
                "capabilities": list(m.capabilities or []),
                "task_roles": list(m.task_roles or []),
                "free_tier_verified": m.free_tier_verified,
                "is_enabled": m.is_enabled,
                "is_deprecated": m.is_deprecated,
                "circuit_state": m.circuit_state,
                "consecutive_failures": m.consecutive_failures,
                "avg_latency_ms": m.avg_latency_ms,
                "quality_score": m.quality_score,
                "last_verified_at": m.last_verified_at.isoformat() if m.last_verified_at else None,
                "last_error": m.last_error,
                "safety_reserve_pct": m.safety_reserve_pct,
                "quota": quota_snapshots[m.model_id],
            }
        )

    audit_stats = AIGatewayAuditLog.objects.aggregate(
        total_calls=Count("id"),
        cache_hits=Count("id", filter=Q(cache_hit=True)),
        errors_429=Count("id", filter=Q(status=AIGatewayAuditLog.Status.RATE_LIMITED_429)),
        provider_errors=Count("id", filter=Q(status=AIGatewayAuditLog.Status.PROVIDER_ERROR)),
        fallbacks=Count("id", filter=Q(status=AIGatewayAuditLog.Status.FALLBACK_DETERMINISTIC)),
    )
    total_calls = audit_stats["total_calls"]
    cache_hits = audit_stats["cache_hits"]
    errors_429 = audit_stats["errors_429"]
    provider_errors = audit_stats["provider_errors"]
    fallbacks = audit_stats["fallbacks"]

    return {
        "providers": {
            "google_ai": masked_google_key_status(),
            "google_ai_private_plan": {
                "configured": bool(plan_key and plan_model),
                "model_id": plan_model,
                "context_approved": settings.STUDY_PLAN_CONTEXT_AI_APPROVED,
                "paid_project_approved": settings.STUDY_PLAN_GOOGLE_PAID_APPROVED,
                "student_approved": settings.GOOGLE_AI_STUDENT_APPROVED,
                "gateway_flag": is_flag_enabled("google_ai_gateway"),
                "assistant_flag": is_flag_enabled("google_ai_starmo"),
                "cost_policy": "SEPARATE_PAID_PROJECT",
            },
            "cloudflare_workers_ai": {
                "configured": cf_credentials_ready(),
                "purpose": "Written Questions 2.0 (preserved intact)",
                "model_id": getattr(settings, "WRITTEN_AI_MODEL", "@cf/google/gemma-4-26b-a4b-it"),
            },
        },
        "compliance": google_free_tier_compliance_status(),
        "flags": google_ai_flags_status(),
        "models": model_rows,
        "telemetry": {
            "total_calls": total_calls,
            "cache_hits": cache_hits,
            "cache_hit_rate": round(cache_hits / total_calls, 4) if total_calls else 0.0,
            "rate_limited_429": errors_429,
            "provider_errors": provider_errors,
            "deterministic_fallbacks": fallbacks,
            "total_cost_usd": 0.0,
            "cost_policy": "STRICT_ZERO_COST_FREE_TIER_ONLY",
        },
    }
