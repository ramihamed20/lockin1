"""Bounded, quota-reserved Cloudflare REST transport for written grading."""

from __future__ import annotations

import json
import math
import re
import socket
import ssl
import time
from decimal import Decimal
from http.client import HTTPException, HTTPSConnection
from typing import Any

from django.conf import settings

from .written_ai_budget import (
    NEURON_RATES,
    estimate_neurons,
    mark_provider_exhaustion,
    reserve_neurons,
)
from .written_ai_observability import (
    record_availability_check,
    record_request_failed,
    record_request_succeeded,
)

GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it"
CONNECT_TIMEOUT_SECONDS = 12
RESPONSE_TIMEOUT_SECONDS = 45
MAX_RESPONSE_BYTES = 65_536

_FENCED_JSON_RE = re.compile(
    r"^```(?:json)?[ \t]*\r?\n(?P<body>.*?)\r?\n[ \t]*```$",
    re.DOTALL | re.IGNORECASE,
)


class InferenceError(Exception):
    def __init__(
        self,
        code: str,
        *,
        retryable: bool = False,
        provider_rejected: bool = False,
        auto_retry: bool = False,
        detail: str = "",
        usage: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(code)
        self.code = code
        self.retryable = retryable
        self.provider_rejected = provider_rejected
        self.auto_retry = auto_retry
        self.detail = detail[:64]
        self.usage = dict(usage) if usage else {}


def credentials_ready() -> bool:
    return bool(
        re.fullmatch(r"[a-fA-F0-9]{32}", settings.WRITTEN_AI_ACCOUNT_ID)
        and settings.WRITTEN_AI_API_TOKEN
        and re.fullmatch(r"@(?:cf|hf)/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+", settings.WRITTEN_AI_MODEL)
        and len(settings.WRITTEN_AI_MODEL) <= 100
    )


def _reject_json_constant(token: str) -> Any:
    raise ValueError(f"Unsupported JSON constant: {token}")


def _extract_usage(
    envelope: dict[str, Any],
    root: dict[str, Any],
    *,
    duration_ms: int,
    reserved_neurons: int,
) -> dict[str, Any]:
    raw_usage = envelope.get("usage")
    if not isinstance(raw_usage, dict):
        raw_usage = root.get("usage")
    usage = raw_usage if isinstance(raw_usage, dict) else {}

    def tokens(key: str) -> int | None:
        count = usage.get(key)
        return count if type(count) is int and 0 <= count <= 1_000_000 else None

    provider_neurons: Decimal | None = None
    raw_neurons = usage.get("neurons")
    if (
        isinstance(raw_neurons, (int, float))
        and not isinstance(raw_neurons, bool)
        and math.isfinite(raw_neurons)
        and 0 <= raw_neurons <= 100_000
    ):
        provider_neurons = Decimal(str(raw_neurons)).quantize(Decimal("0.000001"))

    return {
        "input_tokens": tokens("prompt_tokens"),
        "output_tokens": tokens("completion_tokens"),
        "duration_ms": duration_ms,
        "reserved_neurons": reserved_neurons,
        "provider_neurons": provider_neurons,
        "diagnostic": "",
    }


def _parse_model_json(text: str, *, usage: dict[str, Any]) -> tuple[dict[str, Any], str]:
    cleaned = text.lstrip("\ufeff").strip()
    if not cleaned:
        raise InferenceError(
            "missing_content",
            retryable=True,
            auto_retry=True,
            detail="content_empty",
            usage=usage,
        )
    try:
        parsed = json.loads(cleaned, parse_constant=_reject_json_constant)
    except ValueError:
        match = _FENCED_JSON_RE.match(cleaned)
        if match is None:
            raise InferenceError(
                "invalid_json",
                retryable=True,
                auto_retry=True,
                detail="content_not_json",
                usage=usage,
            ) from None
        body = match.group("body")
        if "```" in body:
            raise InferenceError(
                "invalid_json",
                retryable=True,
                auto_retry=True,
                detail="ambiguous_multiple_fences",
                usage=usage,
            ) from None
        try:
            parsed = json.loads(body.strip(), parse_constant=_reject_json_constant)
        except ValueError:
            raise InferenceError(
                "invalid_json",
                retryable=True,
                auto_retry=True,
                detail="fenced_json_malformed",
                usage=usage,
            ) from None
        if not isinstance(parsed, dict):
            raise InferenceError(
                "unsupported_response",
                retryable=True,
                auto_retry=True,
                detail="fenced_root_not_object",
                usage=usage,
            ) from None
        return parsed, "fence_unwrapped"

    if not isinstance(parsed, dict):
        raise InferenceError(
            "unsupported_response",
            retryable=True,
            auto_retry=True,
            detail="json_root_not_object",
            usage=usage,
        )
    return parsed, ""


def _extract_content_blocks(blocks: list[Any], *, usage: dict[str, Any]) -> str:
    if not blocks:
        raise InferenceError(
            "missing_content",
            retryable=True,
            auto_retry=True,
            detail="content_blocks_empty",
            usage=usage,
        )
    parts: list[str] = []
    saw_unsupported = False
    for block in blocks:
        if not isinstance(block, dict):
            raise InferenceError(
                "unsupported_response",
                retryable=True,
                auto_retry=True,
                detail="content_block_not_object",
                usage=usage,
            )
        block_type = block.get("type")
        if block_type in ("thinking", "reasoning"):
            continue
        if block_type in ("text", "output_text") and isinstance(block.get("text"), str):
            parts.append(block["text"])
        else:
            saw_unsupported = True
    text = "\n".join(part for part in parts if part.strip()).strip()
    if text:
        return text
    if saw_unsupported:
        raise InferenceError(
            "unsupported_response",
            retryable=True,
            auto_retry=True,
            detail="content_blocks_unsupported",
            usage=usage,
        )
    raise InferenceError(
        "missing_content",
        retryable=True,
        auto_retry=True,
        detail="content_blocks_no_text",
        usage=usage,
    )


def parse_provider_response(
    wire: bytes,
    *,
    duration_ms: int = 0,
    reserved_neurons: int = 0,
) -> tuple[dict[str, Any], dict[str, Any]]:
    base_usage: dict[str, Any] = {
        "input_tokens": None,
        "output_tokens": None,
        "duration_ms": duration_ms,
        "reserved_neurons": reserved_neurons,
        "provider_neurons": None,
        "diagnostic": "",
    }
    if len(wire) > MAX_RESPONSE_BYTES:
        raise InferenceError(
            "response_too_large",
            retryable=False,
            detail="wire_limit_exceeded",
            usage=base_usage,
        )
    try:
        root = json.loads(wire.decode("utf-8"), parse_constant=_reject_json_constant)
    except (UnicodeDecodeError, ValueError):
        raise InferenceError(
            "invalid_envelope",
            retryable=True,
            auto_retry=True,
            detail="envelope_not_json",
            usage=base_usage,
        ) from None
    if not isinstance(root, dict):
        raise InferenceError(
            "invalid_envelope",
            retryable=True,
            auto_retry=True,
            detail="envelope_not_object",
            usage=base_usage,
        )

    envelope = root
    envelope_tag = ""
    if "choices" not in root and "response" not in root and "result" in root:
        if root.get("success") is False:
            raise InferenceError(
                "invalid_envelope",
                retryable=True,
                auto_retry=True,
                detail="provider_success_false",
                usage=base_usage,
            )
        wrapped = root.get("result")
        if not isinstance(wrapped, dict):
            raise InferenceError(
                "invalid_envelope",
                retryable=True,
                auto_retry=True,
                detail="result_not_object",
                usage=base_usage,
            )
        envelope = wrapped
        envelope_tag = "envelope_result"

    usage = _extract_usage(
        envelope,
        root,
        duration_ms=duration_ms,
        reserved_neurons=reserved_neurons,
    )

    if "choices" in envelope:
        choices = envelope.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise InferenceError(
                "invalid_envelope",
                retryable=True,
                auto_retry=True,
                detail="missing_choice",
                usage=usage,
            )
        choice = choices[0]
        finish_reason = choice.get("finish_reason")
        if not isinstance(finish_reason, str) or not finish_reason.strip():
            raise InferenceError(
                "invalid_envelope",
                retryable=True,
                auto_retry=True,
                detail="missing_finish_reason",
                usage=usage,
            )
        if finish_reason != "stop":
            raise InferenceError(
                "incomplete_output",
                retryable=True,
                auto_retry=True,
                detail=f"finish_reason_{finish_reason[:24]}",
                usage=usage,
            )
        message = choice.get("message")
        if not isinstance(message, dict):
            raise InferenceError(
                "invalid_envelope",
                retryable=True,
                auto_retry=True,
                detail="missing_message",
                usage=usage,
            )
        raw_content = message.get("content")
        if raw_content is None:
            raise InferenceError(
                "missing_content",
                retryable=True,
                auto_retry=True,
                detail="content_null",
                usage=usage,
            )
        if isinstance(raw_content, dict):
            content = raw_content
            parse_tag = "dict_content"
        elif isinstance(raw_content, list):
            extracted = _extract_content_blocks(raw_content, usage=usage)
            content, sub_tag = _parse_model_json(extracted, usage=usage)
            parse_tag = f"content_blocks:{sub_tag}" if sub_tag else "content_blocks"
        elif isinstance(raw_content, str):
            content, parse_tag = _parse_model_json(raw_content, usage=usage)
        else:
            raise InferenceError(
                "unsupported_response",
                retryable=True,
                auto_retry=True,
                detail="content_unsupported_type",
                usage=usage,
            )
    elif "response" in envelope:
        raw_response = envelope.get("response")
        if raw_response is None:
            raise InferenceError(
                "missing_content",
                retryable=True,
                auto_retry=True,
                detail="response_null",
                usage=usage,
            )
        if isinstance(raw_response, dict):
            content = raw_response
            parse_tag = "native_dict_response"
        elif isinstance(raw_response, str):
            content, sub_tag = _parse_model_json(raw_response, usage=usage)
            parse_tag = f"native_response:{sub_tag}" if sub_tag else "native_response"
        else:
            raise InferenceError(
                "unsupported_response",
                retryable=True,
                auto_retry=True,
                detail="response_unsupported_type",
                usage=usage,
            )
    else:
        raise InferenceError(
            "invalid_envelope",
            retryable=True,
            auto_retry=True,
            detail="missing_choices",
            usage=usage,
        )

    tags = [tag for tag in (envelope_tag, parse_tag) if tag]
    usage["diagnostic"] = ",".join(tags)[:64]
    return content, usage


def request_completion(
    payload: bytes,
    *,
    record_success: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    model = settings.WRITTEN_AI_MODEL
    if not credentials_ready():
        record_availability_check(available=False, reason="credentials_missing")
        raise InferenceError("credentials_missing", provider_rejected=True)
    if model not in NEURON_RATES:
        raise InferenceError("neuron_model_unpriced", provider_rejected=True)
    try:
        request = json.loads(payload)
    except ValueError:
        raise InferenceError("invalid_request", provider_rejected=True) from None
    if not isinstance(request, dict):
        raise InferenceError("invalid_request", provider_rejected=True)
    output_limit = request.get("max_completion_tokens")
    if request.get("model") != model or type(output_limit) is not int or output_limit <= 0:
        raise InferenceError("invalid_request", provider_rejected=True)
    reserved_neurons = estimate_neurons(model, len(payload), output_limit)
    request_day = reserve_neurons(model, len(payload), output_limit)
    if request_day is None:
        raise InferenceError("daily_limit", retryable=True, provider_rejected=True)
    path = f"/client/v4/accounts/{settings.WRITTEN_AI_ACCOUNT_ID}/ai/v1/chat/completions"
    connection = HTTPSConnection("api.cloudflare.com", timeout=CONNECT_TIMEOUT_SECONDS)
    started = time.monotonic()
    try:
        try:
            connection.connect()
        except TimeoutError:
            raise InferenceError("connect_timeout", detail="connect_timeout") from None
        if connection.sock is not None:
            connection.sock.settimeout(RESPONSE_TIMEOUT_SECONDS)
        connection.request(
            "POST",
            path,
            body=payload,
            headers={
                "Authorization": f"Bearer {settings.WRITTEN_AI_API_TOKEN}",
                "Content-Type": "application/json",
            },
        )
        response = connection.getresponse()
        duration_ms = round((time.monotonic() - started) * 1000)
        if response.status != 200:
            body = response.read(4096)
            if response.status == 429 and mark_provider_exhaustion(request_day, body):
                raise InferenceError(
                    "daily_limit",
                    retryable=True,
                    provider_rejected=True,
                    detail="provider_quota_3036",
                    usage={"duration_ms": duration_ms, "reserved_neurons": reserved_neurons},
                )
            # 429 rejects admission. Timeouts and 5xx may already be billed.
            is_rate_limit = response.status == 429
            is_client_reject = 400 <= response.status < 500
            raise InferenceError(
                f"provider_{response.status}",
                retryable=is_rate_limit,
                provider_rejected=is_client_reject,
                detail=f"http_{response.status}",
                usage={"duration_ms": duration_ms, "reserved_neurons": reserved_neurons},
            )
        wire = response.read(MAX_RESPONSE_BYTES + 1)
        content, usage = parse_provider_response(
            wire,
            duration_ms=duration_ms,
            reserved_neurons=reserved_neurons,
        )
        if record_success:
            record_request_succeeded(
                model=model,
                duration_ms=usage["duration_ms"],
                input_tokens=usage["input_tokens"],
                output_tokens=usage["output_tokens"],
                reserved_neurons=usage["reserved_neurons"],
                provider_neurons=(
                    float(usage["provider_neurons"])
                    if usage["provider_neurons"] is not None
                    else None
                ),
                diagnostic=usage["diagnostic"],
            )
        return content, usage
    except InferenceError as error:
        if not error.usage:
            error.usage = {
                "duration_ms": round((time.monotonic() - started) * 1000),
                "reserved_neurons": reserved_neurons,
            }
        elif "reserved_neurons" not in error.usage:
            error.usage["reserved_neurons"] = reserved_neurons
        record_request_failed(
            model=model,
            code=error.code,
            detail=error.detail,
            retryable=error.retryable,
            provider_rejected=error.provider_rejected,
            duration_ms=error.usage.get("duration_ms"),
            input_tokens=error.usage.get("input_tokens"),
            output_tokens=error.usage.get("output_tokens"),
            reserved_neurons=int(error.usage.get("reserved_neurons") or 0),
            provider_neurons=(
                float(error.usage["provider_neurons"])
                if error.usage.get("provider_neurons") is not None
                else None
            ),
        )
        raise
    except TimeoutError:
        err = InferenceError(
            "connection_unknown_timeout",
            detail="socket_timeout",
            usage={
                "duration_ms": round((time.monotonic() - started) * 1000),
                "reserved_neurons": reserved_neurons,
            },
        )
        record_request_failed(
            model=model,
            code=err.code,
            detail=err.detail,
            duration_ms=err.usage["duration_ms"],
            reserved_neurons=reserved_neurons,
        )
        raise err from None
    except socket.gaierror:
        err = InferenceError(
            "connection_unknown_dns",
            detail="dns_error",
            usage={
                "duration_ms": round((time.monotonic() - started) * 1000),
                "reserved_neurons": reserved_neurons,
            },
        )
        record_request_failed(
            model=model,
            code=err.code,
            detail=err.detail,
            duration_ms=err.usage["duration_ms"],
            reserved_neurons=reserved_neurons,
        )
        raise err from None
    except ssl.SSLError:
        err = InferenceError(
            "connection_unknown_tls",
            detail="tls_error",
            usage={
                "duration_ms": round((time.monotonic() - started) * 1000),
                "reserved_neurons": reserved_neurons,
            },
        )
        record_request_failed(
            model=model,
            code=err.code,
            detail=err.detail,
            duration_ms=err.usage["duration_ms"],
            reserved_neurons=reserved_neurons,
        )
        raise err from None
    except (OSError, HTTPException):
        err = InferenceError(
            "connection_unknown",
            detail="http_os_error",
            usage={
                "duration_ms": round((time.monotonic() - started) * 1000),
                "reserved_neurons": reserved_neurons,
            },
        )
        record_request_failed(
            model=model,
            code=err.code,
            detail=err.detail,
            duration_ms=err.usage["duration_ms"],
            reserved_neurons=reserved_neurons,
        )
        raise err from None
    finally:
        connection.close()
