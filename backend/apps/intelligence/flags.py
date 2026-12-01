"""Server-authoritative P1 Intelligence feature flags & versioned mastery config cache.

Authoritative storage: `system_configuration.ConfigurationEntry`.
All 4 P1 flags default to False (`OFF`) and fail closed whenever any parent flag is False.

Performance:
- Reads all 4 boolean flags in a single query and caches in-process for 2.0s.
- `apps.intelligence.apps.IntelligenceConfig.ready()` hooks `post_save`/`post_delete`
  on `ConfigurationEntry` to immediately invalidate the cache on any change.
- Result: 0 DB roundtrips on hot write/read paths while remaining strictly consistent.

Dependency DAG (Addendum C-12):
- `intelligence_core` -> parents: ()
- `content_quality_quarantine` -> parents: (`intelligence_core`,)
- `history_backfill` -> parents: (`intelligence_core`, `content_quality_quarantine`)
- `knowledge_map` -> parents: (`intelligence_core`,)

NOTE: Student personal data access, export, and reset rights are intentionally
NEVER gated by these flags or by subscription status.
"""

from __future__ import annotations

import threading
import time
from typing import Any, Final

from django.conf import settings
from django.db import connection, transaction

from apps.system_configuration.models import ConfigurationEntry

from .memory_model import DEFAULT_BETA_V1_CONFIG, BetaV1Config

FLAG_DEPENDENCIES: Final[dict[str, tuple[str, ...]]] = {
    "intelligence_core": (),
    "content_quality_quarantine": ("intelligence_core",),
    "history_backfill": ("intelligence_core", "content_quality_quarantine"),
    "knowledge_map": ("intelligence_core",),
}

P1_FLAG_KEYS: Final[tuple[str, ...]] = tuple(FLAG_DEPENDENCIES.keys())
BETA_V1_CONFIG_KEY: Final[str] = "intelligence_beta_v1_config"
_ALL_CACHED_KEYS: Final[tuple[str, ...]] = (*P1_FLAG_KEYS, BETA_V1_CONFIG_KEY)
_CACHE_TTL_SECONDS: Final[float] = 2.0

_LOCK = threading.Lock()
_CACHE_EXPIRES_AT: float = 0.0
_CACHED_VALUES: dict[str, Any] = {}


def _clear_tx_dirty_flag() -> None:
    connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]
    clear_flag_cache()


def clear_flag_cache(*_args: Any, **_kwargs: Any) -> None:
    """Immediately invalidate the in-process P1 flag and mastery config cache.

    If called from a `ConfigurationEntry` write inside an open transaction,
    mark the current DB connection as having uncommitted flag writes so reads
    inside that transaction never poison the shared cache if the transaction
    later rolls back (including Django transactional test rollbacks).
    """
    global _CACHE_EXPIRES_AT
    with _LOCK:
        _CACHE_EXPIRES_AT = 0.0
        _CACHED_VALUES.clear()
    if _args or _kwargs:
        # Invoked from Django post_save / post_delete signal on ConfigurationEntry
        if connection.in_atomic_block:
            connection._intel_flags_dirty_in_tx = True  # type: ignore[attr-defined]
            transaction.on_commit(_clear_tx_dirty_flag)
        else:
            connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]


def _load_cached_entries() -> dict[str, Any]:
    """Fetch all P1 configuration entries in one query with short TTL caching."""
    global _CACHE_EXPIRES_AT
    dirty_in_tx = bool(getattr(connection, "_intel_flags_dirty_in_tx", False))
    if dirty_in_tx:
        if connection.in_atomic_block:
            # Uncommitted flag write in this transaction: read directly without
            # populating the process-wide cache in case this transaction rolls back.
            return {
                row.key: row.value
                for row in ConfigurationEntry.objects.filter(key__in=_ALL_CACHED_KEYS).only(
                    "key", "value"
                )
            }
        # Previous dirty transaction rolled back (on_commit did not run).
        connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]

    now = time.monotonic()
    with _LOCK:
        if now < _CACHE_EXPIRES_AT:
            return dict(_CACHED_VALUES)

    stored: dict[str, Any] = {}
    for row in ConfigurationEntry.objects.filter(key__in=_ALL_CACHED_KEYS).only("key", "value"):
        stored[row.key] = row.value

    with _LOCK:
        _CACHED_VALUES.clear()
        _CACHED_VALUES.update(stored)
        _CACHE_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
        return dict(_CACHED_VALUES)


def _raw_flag_value(key: str, *, stored: dict[str, Any] | None = None) -> bool:
    """Read raw boolean flag value from ConfigurationEntry (fallback: settings, default False)."""
    if key not in FLAG_DEPENDENCIES:
        return False
    overrides = getattr(settings, "INTELLIGENCE_FLAG_OVERRIDES", None)
    if isinstance(overrides, dict) and key in overrides:
        return bool(overrides[key])
    entries = stored if stored is not None else _load_cached_entries()
    if key not in entries:
        return False
    return bool(entries[key])


def is_flag_enabled(flag_key: str) -> bool:
    """Evaluate flag with strict fail-closed parent dependency resolution (cached)."""
    if flag_key not in FLAG_DEPENDENCIES:
        return False
    stored = _load_cached_entries()

    def _eval(k: str) -> bool:
        if not _raw_flag_value(k, stored=stored):
            return False
        return all(_eval(parent) for parent in FLAG_DEPENDENCIES[k])

    return _eval(flag_key)


def all_p1_flags_status() -> dict[str, dict[str, object]]:
    """Return raw, effective (dependency-enforced), and parent metadata for all 4 P1 flags."""
    stored = _load_cached_entries()
    raw_map: dict[str, bool] = {key: _raw_flag_value(key, stored=stored) for key in P1_FLAG_KEYS}

    effective: dict[str, bool] = {}
    for key in P1_FLAG_KEYS:
        parents = FLAG_DEPENDENCIES[key]
        effective[key] = raw_map[key] and all(effective.get(p, False) for p in parents)

    return {
        key: {
            "raw": raw_map[key],
            "effective": effective[key],
            "parents": list(FLAG_DEPENDENCIES[key]),
            "blocked_by": [p for p in FLAG_DEPENDENCIES[key] if not effective[p]],
        }
        for key in P1_FLAG_KEYS
    }


def get_active_beta_v1_config() -> BetaV1Config:
    """Return the active versioned, configurable BetaV1Config (cached, safe fallback)."""
    import json

    stored = _load_cached_entries()
    raw = stored.get(BETA_V1_CONFIG_KEY)
    if isinstance(raw, str) and raw.strip():
        try:
            raw = json.loads(raw)
        except ValueError:
            return DEFAULT_BETA_V1_CONFIG
    if not isinstance(raw, dict):
        return DEFAULT_BETA_V1_CONFIG

    def _float_dict(key: str, default: dict[str, float]) -> dict[str, float]:
        val = raw.get(key)
        if not isinstance(val, dict):
            return dict(default)
        merged = dict(default)
        for k, v in val.items():
            if k in merged and isinstance(v, (int, float)) and float(v) > 0:
                merged[k] = float(v)
        return merged

    def _pos_float(key: str, default: float) -> float:
        v = raw.get(key)
        return float(v) if isinstance(v, (int, float)) and float(v) > 0 else default

    def _pos_int(key: str, default: int) -> int:
        v = raw.get(key)
        return int(v) if isinstance(v, int) and v > 0 else default

    version = str(raw.get("model_version") or DEFAULT_BETA_V1_CONFIG.model_version).strip()[:32]
    return BetaV1Config(
        model_version=version or DEFAULT_BETA_V1_CONFIG.model_version,
        tau_days=_float_dict("tau_days", DEFAULT_BETA_V1_CONFIG.tau_days),
        difficulty_mult=_float_dict("difficulty_mult", DEFAULT_BETA_V1_CONFIG.difficulty_mult),
        item_type_mult=_float_dict("item_type_mult", DEFAULT_BETA_V1_CONFIG.item_type_mult),
        prior_alpha=_pos_float("prior_alpha", DEFAULT_BETA_V1_CONFIG.prior_alpha),
        prior_beta=_pos_float("prior_beta", DEFAULT_BETA_V1_CONFIG.prior_beta),
        min_evidence_count=_pos_int(
            "min_evidence_count", DEFAULT_BETA_V1_CONFIG.min_evidence_count
        ),
        min_distinct_items=_pos_int(
            "min_distinct_items", DEFAULT_BETA_V1_CONFIG.min_distinct_items
        ),
        verification_gap_days=_pos_float(
            "verification_gap_days", DEFAULT_BETA_V1_CONFIG.verification_gap_days
        ),
        confidence_decay_tau_days=_pos_float(
            "confidence_decay_tau_days", DEFAULT_BETA_V1_CONFIG.confidence_decay_tau_days
        ),
        good_evidence_score=_pos_float(
            "good_evidence_score", DEFAULT_BETA_V1_CONFIG.good_evidence_score
        ),
        good_evidence_confidence=_pos_float(
            "good_evidence_confidence", DEFAULT_BETA_V1_CONFIG.good_evidence_confidence
        ),
        good_evidence_min_sessions=_pos_int(
            "good_evidence_min_sessions", DEFAULT_BETA_V1_CONFIG.good_evidence_min_sessions
        ),
        needs_practice_score=_pos_float(
            "needs_practice_score", DEFAULT_BETA_V1_CONFIG.needs_practice_score
        ),
    )


def serialize_beta_v1_config(cfg: BetaV1Config | None = None) -> dict[str, Any]:
    """Serialize versioned mastery thresholds for transparent API inspection."""
    active = cfg or get_active_beta_v1_config()
    return {
        "model_version": active.model_version,
        "tau_days": dict(active.tau_days),
        "difficulty_mult": dict(active.difficulty_mult),
        "item_type_mult": dict(active.item_type_mult),
        "prior_alpha": active.prior_alpha,
        "prior_beta": active.prior_beta,
        "min_evidence_count": active.min_evidence_count,
        "min_distinct_items": active.min_distinct_items,
        "verification_gap_days": active.verification_gap_days,
        "confidence_decay_tau_days": active.confidence_decay_tau_days,
        "good_evidence_score": active.good_evidence_score,
        "good_evidence_confidence": active.good_evidence_confidence,
        "good_evidence_min_sessions": active.good_evidence_min_sessions,
        "needs_practice_score": active.needs_practice_score,
    }
