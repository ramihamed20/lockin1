"""Privacy-safe structured diagnostics and metrics for Written Exam AI grading."""

from __future__ import annotations

import logging
import os
import re
from typing import Any

from django.conf import settings
from django.db.models import Count
from django.utils import timezone

from platform_core.observability import providers

logger = logging.getLogger("lockin.written_ai")

_MODEL_TAG_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _safe_tag(value: str, *, limit: int = 64) -> str:
    cleaned = _MODEL_TAG_RE.sub("_", value.strip())
    return (cleaned or "unknown")[:limit]


def credential_diagnostics() -> dict[str, Any]:
    """Return privacy-safe Written AI configuration status without exposing secrets."""
    from .written_ai_budget import NEURON_RATES
    from .written_ai_transport import credentials_ready
    from .written_exams import ai_available, feature_enabled

    account_id = getattr(settings, "WRITTEN_AI_ACCOUNT_ID", "")
    token = getattr(settings, "WRITTEN_AI_API_TOKEN", "")
    model = getattr(settings, "WRITTEN_AI_MODEL", "")
    token_file = os.environ.get("WRITTEN_AI_API_TOKEN_FILE", "").strip()
    token_env = os.environ.get("WRITTEN_AI_API_TOKEN", "").strip()
    if token_file:
        credential_source = "file"
    elif token_env:
        credential_source = "env"
    elif token:
        credential_source = "settings"
    else:
        credential_source = "none"

    account_valid = bool(re.fullmatch(r"[a-fA-F0-9]{32}", account_id))
    token_present = bool(token)
    model_valid = bool(
        re.fullmatch(r"@(?:cf|hf)/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+", model) and len(model) <= 100
    )
    model_priced = model in NEURON_RATES
    ready = credentials_ready()
    return {
        "written_exams_enabled": feature_enabled(),
        "environment_ai_enabled": bool(getattr(settings, "WRITTEN_AI_ENABLED", False)),
        "account_id_length": len(account_id),
        "account_id_valid": account_valid,
        "token_present": token_present,
        "token_source": credential_source,
        "model": model,
        "model_valid": model_valid,
        "model_priced": model_priced,
        "credentials_ready": ready,
        "ai_available": ai_available(),
    }


def pending_session_counts() -> dict[str, Any]:
    """Return privacy-safe counts of non-preview WrittenExamSession rows by status and failure."""
    from .models import WrittenExamSession

    base = WrittenExamSession.objects.exclude(snapshot__has_key="preview")
    by_status = {
        row["status"]: row["count"]
        for row in base.values("status").annotate(count=Count("id")).order_by("status")
    }
    pending_failures = {
        row["failure"] or "unspecified": row["count"]
        for row in base.filter(
            status__in=(
                WrittenExamSession.Status.REVIEW,
                WrittenExamSession.Status.FAILED,
                WrittenExamSession.Status.GRADING,
            )
        )
        .values("failure")
        .annotate(count=Count("id"))
        .order_by("failure")
    }
    consent_recoverable = base.filter(
        status=WrittenExamSession.Status.REVIEW,
        allow_ai=False,
        failure="consent_missing",
    ).count()
    return {
        "by_status": by_status,
        "pending_failures": pending_failures,
        "consent_recoverable": consent_recoverable,
    }


def record_availability_check(*, available: bool, reason: str) -> None:
    providers.metric_sink.increment(
        "written_ai.availability",
        attributes={"available": "true" if available else "false", "reason": _safe_tag(reason)},
    )
    if reason == "credentials_missing":
        providers.metric_sink.increment("written_ai.credentials_missing")
        logger.warning("Written AI credentials missing or incomplete", extra={"reason": reason})


def record_neuron_reservation(*, model: str, reserved_neurons: int, payload_bytes: int) -> None:
    providers.metric_sink.increment(
        "written_ai.neuron.reserved",
        value=max(0, reserved_neurons),
        attributes={"model": _safe_tag(model)},
    )
    logger.info(
        "Written AI neurons reserved",
        extra={
            "model": model,
            "reserved_neurons": reserved_neurons,
            "payload_bytes": payload_bytes,
        },
    )


def record_quota_exhausted(*, scope: str, model: str = "") -> None:
    attrs = {"scope": _safe_tag(scope)}
    if model:
        attrs["model"] = _safe_tag(model)
    providers.metric_sink.increment("written_ai.quota.exhausted", attributes=attrs)
    logger.warning(
        "Written AI quota exhausted",
        extra={"scope": scope, "model": model},
    )


def record_request_succeeded(
    *,
    model: str,
    duration_ms: int | None,
    input_tokens: int | None,
    output_tokens: int | None,
    reserved_neurons: int,
    provider_neurons: float | None,
    diagnostic: str = "",
) -> None:
    attrs = {"model": _safe_tag(model)}
    providers.metric_sink.increment("written_ai.request.succeeded", attributes=attrs)
    if duration_ms is not None:
        providers.metric_sink.observe(
            "written_ai.request.duration_ms", value=float(duration_ms), attributes=attrs
        )
    if input_tokens is not None:
        providers.metric_sink.increment(
            "written_ai.tokens.input", value=input_tokens, attributes=attrs
        )
    if output_tokens is not None:
        providers.metric_sink.increment(
            "written_ai.tokens.output", value=output_tokens, attributes=attrs
        )
    logger.info(
        "Written AI request succeeded",
        extra={
            "model": model,
            "duration_ms": duration_ms,
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "reserved_neurons": reserved_neurons,
            "provider_neurons": provider_neurons,
            "diagnostic": diagnostic,
        },
    )


def record_request_failed(
    *,
    model: str,
    code: str,
    detail: str = "",
    retryable: bool = False,
    provider_rejected: bool = False,
    duration_ms: int | None = None,
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    reserved_neurons: int = 0,
    provider_neurons: float | None = None,
) -> None:
    attrs = {"model": _safe_tag(model), "code": _safe_tag(code)}
    providers.metric_sink.increment("written_ai.request.failed", attributes=attrs)
    if duration_ms is not None:
        providers.metric_sink.observe(
            "written_ai.request.duration_ms", value=float(duration_ms), attributes=attrs
        )
    logger.warning(
        "Written AI request failed",
        extra={
            "model": model,
            "code": code,
            "detail": detail[:64],
            "retryable": retryable,
            "provider_rejected": provider_rejected,
            "duration_ms": duration_ms,
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "reserved_neurons": reserved_neurons,
            "provider_neurons": provider_neurons,
        },
    )


def record_retry_scheduled(*, code: str, attempt: int, backoff_seconds: int) -> None:
    providers.metric_sink.increment(
        "written_ai.retry.scheduled",
        attributes={"code": _safe_tag(code), "attempt": str(attempt)},
    )
    logger.info(
        "Written AI automatic retry scheduled",
        extra={"code": code, "attempt": attempt, "backoff_seconds": backoff_seconds},
    )


def record_retry_exhausted(*, code: str, attempts: int) -> None:
    providers.metric_sink.increment(
        "written_ai.retry.exhausted",
        attributes={"code": _safe_tag(code)},
    )
    logger.warning(
        "Written AI retries exhausted; falling back to manual review",
        extra={"code": code, "attempts": attempts},
    )


def record_grading_finished(*, final_status: str, duration_ms: int, failure: str = "") -> None:
    attrs = {"status": _safe_tag(final_status)}
    if failure:
        attrs["failure"] = _safe_tag(failure)
    providers.metric_sink.observe(
        "written_ai.grading.duration_ms", value=float(duration_ms), attributes=attrs
    )
    providers.metric_sink.increment("written_ai.grading.completed", attributes=attrs)


def record_recovery_outcome(*, source: str, outcome: str, reason: str = "") -> None:
    attrs = {"source": _safe_tag(source), "outcome": _safe_tag(outcome)}
    if reason:
        attrs["reason"] = _safe_tag(reason)
    providers.metric_sink.increment("written_ai.recovery.outcome", attributes=attrs)
    logger.info(
        "Written exam recovery event",
        extra={
            "source": source,
            "outcome": outcome,
            "reason": reason[:64],
            "timestamp": timezone.now().isoformat(),
        },
    )
