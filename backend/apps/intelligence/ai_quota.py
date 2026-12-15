"""Atomic PostgreSQL Quota Reservation & Strict $0 Free-Tier Cost Control.

Enforces:
- Model-level RPM & TPM (UTC minute bucket)
- Model-level RPD (midnight America/Los_Angeles Pacific Time reset — Google standard)
- Optional shared quota group bucket (for models sharing an upstream pool)
- Per-user fair usage daily cap (midnight Africa/Tripoli reset — Lock-in standard)
- Configurable safety reserve percentage (default 15%) so requests fall back deterministically
  before hitting hard provider 429 walls.
- Atomic `SELECT FOR UPDATE` concurrency safety via PostgreSQL.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from .ai_models import AIModelRegistry, AIQuotaLedger

PACIFIC_TZ = ZoneInfo("America/Los_Angeles")
TRIPOLI_TZ = ZoneInfo("Africa/Tripoli")


@dataclass(frozen=True)
class QuotaReservation:
    allowed: bool
    reason: str
    minute_bucket_id: str | None = None
    pacific_bucket_id: str | None = None
    shared_bucket_id: str | None = None
    user_bucket_id: str | None = None
    estimated_input_tokens: int = 0


def estimate_tokens(text: str) -> int:
    """Conservative ~4 chars/token estimator for pre-flight TPM reservation."""
    return max(1, (len(str(text or "")) + 3) // 4)


def _window_keys(now: datetime | None = None) -> tuple[str, str, str]:
    ref = now or timezone.now()
    minute_key = ref.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M")
    pacific_day_key = ref.astimezone(PACIFIC_TZ).strftime("%Y-%m-%d")
    tripoli_day_key = ref.astimezone(TRIPOLI_TZ).strftime("%Y-%m-%d")
    return minute_key, pacific_day_key, tripoli_day_key


def _effective_cap(raw_limit: int, safety_reserve_pct: int) -> int:
    if raw_limit <= 0:
        return 0
    pct = max(0, min(80, int(safety_reserve_pct)))
    effective = int(raw_limit * (100 - pct) / 100)
    return max(1, effective)


def _get_or_create_locked_bucket(
    *,
    provider: str,
    quota_scope_key: str,
    window_type: str,
    window_key: str,
) -> AIQuotaLedger:
    try:
        return AIQuotaLedger.objects.select_for_update().get(
            provider=provider,
            quota_scope_key=quota_scope_key,
            window_type=window_type,
            window_key=window_key,
        )
    except AIQuotaLedger.DoesNotExist:
        try:
            with transaction.atomic():
                AIQuotaLedger.objects.create(
                    provider=provider,
                    quota_scope_key=quota_scope_key,
                    window_type=window_type,
                    window_key=window_key,
                )
        except IntegrityError:
            pass
        return AIQuotaLedger.objects.select_for_update().get(
            provider=provider,
            quota_scope_key=quota_scope_key,
            window_type=window_type,
            window_key=window_key,
        )


def reserve_quota(
    *,
    model: AIModelRegistry,
    estimated_input_tokens: int,
    user_id: str | None = None,
    user_daily_limit: int | None = None,
    now: datetime | None = None,
) -> QuotaReservation:
    """Atomically reserve RPM, TPM, Pacific RPD, shared pool, and Tripoli per-user quota."""
    minute_key, pacific_day_key, tripoli_day_key = _window_keys(now)
    reserve_pct = model.safety_reserve_pct
    eff_rpm = _effective_cap(model.rpm_limit, reserve_pct)
    eff_tpm = _effective_cap(model.tpm_limit, reserve_pct)
    eff_rpd = _effective_cap(model.rpd_limit, reserve_pct)
    tokens = max(1, int(estimated_input_tokens))

    if tokens > model.max_input_tokens:
        return QuotaReservation(
            allowed=False,
            reason="input_tokens_exceed_model_context",
            estimated_input_tokens=tokens,
        )

    u_limit = (
        int(user_daily_limit)
        if user_daily_limit is not None
        else int(getattr(settings, "GOOGLE_AI_USER_DAILY_LIMIT", 20))
    )

    with transaction.atomic():
        # Deterministic lock ordering prevents deadlocks across concurrent workers
        minute_bucket = _get_or_create_locked_bucket(
            provider=model.provider,
            quota_scope_key=f"model:{model.model_id}",
            window_type=AIQuotaLedger.WindowType.MINUTE,
            window_key=minute_key,
        )
        pacific_bucket = _get_or_create_locked_bucket(
            provider=model.provider,
            quota_scope_key=f"model:{model.model_id}",
            window_type=AIQuotaLedger.WindowType.DAY_PACIFIC,
            window_key=pacific_day_key,
        )
        shared_bucket = None
        if model.shared_quota_group:
            shared_bucket = _get_or_create_locked_bucket(
                provider=model.provider,
                quota_scope_key=f"shared:{model.shared_quota_group}",
                window_type=AIQuotaLedger.WindowType.DAY_PACIFIC,
                window_key=pacific_day_key,
            )
        user_bucket = None
        if user_id:
            user_bucket = _get_or_create_locked_bucket(
                provider=model.provider,
                quota_scope_key=f"user:{user_id}",
                window_type=AIQuotaLedger.WindowType.DAY_TRIPOLI_USER,
                window_key=tripoli_day_key,
            )

        if minute_bucket.requests_reserved + 1 > eff_rpm:
            return QuotaReservation(allowed=False, reason="rpm_limit_reached")
        if minute_bucket.input_tokens_reserved + tokens > eff_tpm:
            return QuotaReservation(allowed=False, reason="tpm_limit_reached")
        if pacific_bucket.requests_reserved + 1 > eff_rpd:
            return QuotaReservation(allowed=False, reason="rpd_pacific_limit_reached")
        if shared_bucket is not None and shared_bucket.requests_reserved + 1 > eff_rpd:
            return QuotaReservation(allowed=False, reason="shared_quota_group_limit_reached")
        if user_bucket is not None and user_bucket.requests_reserved + 1 > u_limit:
            return QuotaReservation(allowed=False, reason="user_tripoli_daily_limit_reached")

        minute_bucket.requests_reserved += 1
        minute_bucket.input_tokens_reserved += tokens
        minute_bucket.save(
            update_fields=["requests_reserved", "input_tokens_reserved", "updated_at"]
        )

        pacific_bucket.requests_reserved += 1
        pacific_bucket.input_tokens_reserved += tokens
        pacific_bucket.save(
            update_fields=["requests_reserved", "input_tokens_reserved", "updated_at"]
        )

        if shared_bucket is not None:
            shared_bucket.requests_reserved += 1
            shared_bucket.input_tokens_reserved += tokens
            shared_bucket.save(
                update_fields=["requests_reserved", "input_tokens_reserved", "updated_at"]
            )

        if user_bucket is not None:
            user_bucket.requests_reserved += 1
            user_bucket.input_tokens_reserved += tokens
            user_bucket.save(
                update_fields=["requests_reserved", "input_tokens_reserved", "updated_at"]
            )

        return QuotaReservation(
            allowed=True,
            reason="reserved",
            minute_bucket_id=str(minute_bucket.pk),
            pacific_bucket_id=str(pacific_bucket.pk),
            shared_bucket_id=str(shared_bucket.pk) if shared_bucket else None,
            user_bucket_id=str(user_bucket.pk) if user_bucket else None,
            estimated_input_tokens=tokens,
        )


def reconcile_quota_usage(
    *,
    reservation: QuotaReservation,
    actual_input_tokens: int,
    actual_output_tokens: int,
    retry_count: int = 0,
    hit_429: bool = False,
) -> None:
    """Reconcile actual provider token usage, retries, and HTTP 429 events atomically."""
    bucket_ids = [
        bid
        for bid in (
            reservation.minute_bucket_id,
            reservation.pacific_bucket_id,
            reservation.shared_bucket_id,
            reservation.user_bucket_id,
        )
        if bid
    ]
    if not bucket_ids:
        return
    AIQuotaLedger.objects.filter(pk__in=bucket_ids).update(
        requests_completed=F("requests_completed") + (0 if hit_429 else 1),
        input_tokens_actual=F("input_tokens_actual") + max(0, int(actual_input_tokens)),
        output_tokens_actual=F("output_tokens_actual") + max(0, int(actual_output_tokens)),
        retries_count=F("retries_count") + max(0, int(retry_count)),
        provider_429_count=F("provider_429_count") + (1 if hit_429 else 0),
    )


def _build_quota_snapshot(
    model: AIModelRegistry,
    *,
    pacific_day_key: str,
    min_b: AIQuotaLedger | None,
    day_b: AIQuotaLedger | None,
) -> dict[str, Any]:
    eff_rpm = _effective_cap(model.rpm_limit, model.safety_reserve_pct)
    eff_tpm = _effective_cap(model.tpm_limit, model.safety_reserve_pct)
    eff_rpd = _effective_cap(model.rpd_limit, model.safety_reserve_pct)

    rpm_used = min_b.requests_reserved if min_b else 0
    tpm_used = min_b.input_tokens_reserved if min_b else 0
    rpd_used = day_b.requests_reserved if day_b else 0

    return {
        "quota_source": AIQuotaLedger.QuotaSource.LOCAL_ESTIMATE,
        "pacific_day_key": pacific_day_key,
        "rpm_limit": model.rpm_limit,
        "rpm_effective_cap": eff_rpm,
        "rpm_used_local": rpm_used,
        "rpm_remaining_local": max(0, eff_rpm - rpm_used),
        "tpm_limit": model.tpm_limit,
        "tpm_effective_cap": eff_tpm,
        "tpm_used_local": tpm_used,
        "tpm_remaining_local": max(0, eff_tpm - tpm_used),
        "rpd_limit": model.rpd_limit,
        "rpd_effective_cap": eff_rpd,
        "rpd_used_local": rpd_used,
        "rpd_remaining_local": max(0, eff_rpd - rpd_used),
        "provider_429_today": day_b.provider_429_count if day_b else 0,
        "retries_today": day_b.retries_count if day_b else 0,
        "estimated_cost_usd": 0.0,
    }


def get_model_quota_snapshot(model: AIModelRegistry, now: datetime | None = None) -> dict[str, Any]:
    """Return clearly labeled local estimated quota usage and remaining headroom."""
    return get_models_quota_snapshots([model], now=now)[model.model_id]


def get_models_quota_snapshots(
    models: list[AIModelRegistry], now: datetime | None = None
) -> dict[str, dict[str, Any]]:
    """Batch-fetch local estimated quota snapshots for multiple models in a single query."""
    if not models:
        return {}
    from django.db.models import Q

    minute_key, pacific_day_key, _ = _window_keys(now)
    scope_keys = [f"model:{m.model_id}" for m in models]
    ledgers = AIQuotaLedger.objects.filter(
        quota_scope_key__in=scope_keys,
    ).filter(
        Q(window_type=AIQuotaLedger.WindowType.MINUTE, window_key=minute_key)
        | Q(window_type=AIQuotaLedger.WindowType.DAY_PACIFIC, window_key=pacific_day_key)
    )
    by_key: dict[tuple[str, str, str], AIQuotaLedger] = {}
    for row in ledgers:
        by_key[(row.provider, row.quota_scope_key, row.window_type)] = row

    snapshots: dict[str, dict[str, Any]] = {}
    for model in models:
        scope = f"model:{model.model_id}"
        snapshots[model.model_id] = _build_quota_snapshot(
            model,
            pacific_day_key=pacific_day_key,
            min_b=by_key.get((model.provider, scope, AIQuotaLedger.WindowType.MINUTE)),
            day_b=by_key.get((model.provider, scope, AIQuotaLedger.WindowType.DAY_PACIFIC)),
        )
    return snapshots
