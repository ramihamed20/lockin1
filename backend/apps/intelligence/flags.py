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

import os
import threading
import time
import uuid
from pathlib import Path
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
    "smart_recovery_v1": (
        "intelligence_core",
        "content_quality_quarantine",
        "knowledge_map",
    ),
    "personal_bundle_deterministic": ("smart_recovery_v1",),
    "starmo_proactive": ("smart_recovery_v1",),
}

GOOGLE_AI_FLAG_DEPENDENCIES: Final[dict[str, tuple[str, ...]]] = {
    "google_ai_gateway": ("intelligence_core",),
    "google_ai_starmo": ("google_ai_gateway",),
    "google_ai_generation": ("google_ai_gateway", "personal_bundle_deterministic"),
    "google_ai_decisions": ("google_ai_gateway", "knowledge_map"),
    "google_ai_embeddings": ("google_ai_gateway", "knowledge_map"),
}

_ALL_FLAG_DEPENDENCIES: Final[dict[str, tuple[str, ...]]] = {
    **FLAG_DEPENDENCIES,
    **GOOGLE_AI_FLAG_DEPENDENCIES,
}

FLAG_PHASES: Final[dict[str, str]] = {
    "intelligence_core": "P1",
    "content_quality_quarantine": "P1",
    "history_backfill": "P1",
    "knowledge_map": "P1",
    "smart_recovery_v1": "P2",
    "personal_bundle_deterministic": "P2",
    "starmo_proactive": "P2",
    "google_ai_gateway": "AI",
    "google_ai_starmo": "AI",
    "google_ai_generation": "AI",
    "google_ai_decisions": "AI",
    "google_ai_embeddings": "AI",
}

P1_FLAG_KEYS: Final[tuple[str, ...]] = (
    "intelligence_core",
    "content_quality_quarantine",
    "history_backfill",
    "knowledge_map",
)
P2_FLAG_KEYS: Final[tuple[str, ...]] = (
    "smart_recovery_v1",
    "personal_bundle_deterministic",
    "starmo_proactive",
)
GOOGLE_AI_FLAG_KEYS: Final[tuple[str, ...]] = (
    "google_ai_gateway",
    "google_ai_starmo",
    "google_ai_generation",
    "google_ai_decisions",
    "google_ai_embeddings",
)
ALL_FLAG_KEYS: Final[tuple[str, ...]] = (*P1_FLAG_KEYS, *P2_FLAG_KEYS)
ALL_INTELLIGENCE_AND_AI_FLAG_KEYS: Final[tuple[str, ...]] = (
    *ALL_FLAG_KEYS,
    *GOOGLE_AI_FLAG_KEYS,
)
BETA_V1_CONFIG_KEY: Final[str] = "intelligence_beta_v1_config"
_ALL_CACHED_KEYS: Final[tuple[str, ...]] = (
    *ALL_INTELLIGENCE_AND_AI_FLAG_KEYS,
    BETA_V1_CONFIG_KEY,
)
_CACHE_TTL_SECONDS: Final[float] = 1.0

_LOCK = threading.Lock()
_CACHE_EXPIRES_AT: float = 0.0
_CACHED_VALUES: dict[str, Any] = {}
_CACHED_EPOCH_TOKEN: str = ""


def get_flag_epoch_path() -> Path:
    """Shared cross-process invalidation marker visible to all Gunicorn & scheduler workers."""
    configured = getattr(settings, "INTELLIGENCE_FLAG_EPOCH_PATH", None)
    if configured:
        return Path(configured)
    env_path = os.environ.get("LOCKIN_INTELLIGENCE_FLAG_EPOCH_PATH", "").strip()
    if env_path:
        return Path(env_path)
    default_media = Path(getattr(settings, "BASE_DIR", Path.cwd())) / "media"
    media_root = Path(getattr(settings, "MEDIA_ROOT", default_media))
    return media_root / "_runtime_state" / "intelligence_flags.epoch"


def _read_shared_epoch_token() -> str:
    """Fast (~2us, 0 DB queries) cross-process cache-invalidation check."""
    path = get_flag_epoch_path()
    try:
        st = path.stat()
        return f"{st.st_mtime_ns}:{st.st_ino}:{st.st_size}"
    except OSError:
        return ""


def bump_shared_flag_epoch() -> str:
    """Atomically bump shared cross-process epoch marker so sibling workers reload fast."""
    path = get_flag_epoch_path()
    token = f"{time.time_ns()}:{uuid.uuid4().hex}"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = path.with_suffix(f".{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
        tmp_path.write_text(token, encoding="utf-8")
        os.replace(tmp_path, path)
    except OSError:
        # Never break flag writes if runtime dir is read-only; TTL fallback still refreshes.
        pass
    return token


def _clear_tx_dirty_flag() -> None:
    connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]
    bump_shared_flag_epoch()
    clear_flag_cache()


def clear_flag_cache(*_args: Any, **_kwargs: Any) -> None:
    """Immediately invalidate the in-process and cross-process P1/P2 flag cache.

    If called from a `ConfigurationEntry` write inside an open transaction,
    mark the current DB connection as having uncommitted flag writes so reads
    inside that transaction never poison the shared cache if the transaction
    later rolls back (including Django transactional test rollbacks).
    """
    global _CACHE_EXPIRES_AT, _CACHED_EPOCH_TOKEN
    with _LOCK:
        _CACHE_EXPIRES_AT = 0.0
        _CACHED_VALUES.clear()
        _CACHED_EPOCH_TOKEN = ""
    if _args or _kwargs:
        # Invoked from Django post_save / post_delete signal on ConfigurationEntry
        if connection.in_atomic_block:
            connection._intel_flags_dirty_in_tx = True  # type: ignore[attr-defined]
            transaction.on_commit(_clear_tx_dirty_flag)
        else:
            connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]
            bump_shared_flag_epoch()


def _load_cached_entries() -> dict[str, Any]:
    """Fetch all P1/P2 configuration entries in one query with cross-process invalidation."""
    global _CACHE_EXPIRES_AT, _CACHED_EPOCH_TOKEN
    dirty_in_tx = bool(getattr(connection, "_intel_flags_dirty_in_tx", False))
    if dirty_in_tx:
        if connection.in_atomic_block:
            return {
                row.key: row.value
                for row in ConfigurationEntry.objects.filter(key__in=_ALL_CACHED_KEYS).only(
                    "key", "value"
                )
            }
        connection._intel_flags_dirty_in_tx = False  # type: ignore[attr-defined]

    now = time.monotonic()
    shared_token = _read_shared_epoch_token()
    with _LOCK:
        if now < _CACHE_EXPIRES_AT and shared_token == _CACHED_EPOCH_TOKEN:
            return dict(_CACHED_VALUES)

    stored: dict[str, Any] = {}
    for row in ConfigurationEntry.objects.filter(key__in=_ALL_CACHED_KEYS).only("key", "value"):
        stored[row.key] = row.value

    refreshed_token = _read_shared_epoch_token()
    with _LOCK:
        _CACHED_VALUES.clear()
        _CACHED_VALUES.update(stored)
        _CACHED_EPOCH_TOKEN = refreshed_token
        _CACHE_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
        return dict(_CACHED_VALUES)


def _raw_flag_value(key: str, *, stored: dict[str, Any] | None = None) -> bool:
    """Read hard overrides, explicit database values, then optional defaults."""
    if key not in _ALL_FLAG_DEPENDENCIES:
        return False
    overrides = getattr(settings, "INTELLIGENCE_FLAG_OVERRIDES", None)
    if isinstance(overrides, dict) and key in overrides:
        return overrides[key] is True
    entries = stored if stored is not None else _load_cached_entries()
    if key in entries:
        return entries[key] is True
    defaults = getattr(settings, "INTELLIGENCE_FLAG_DEFAULTS", None)
    if isinstance(defaults, dict):
        return defaults.get(key) is True
    return False


def is_flag_enabled(flag_key: str, *, fresh: bool = False) -> bool:
    """Evaluate flag with strict fail-closed parent dependency resolution (cached)."""
    if flag_key not in _ALL_FLAG_DEPENDENCIES:
        return False
    stored = (
        dict(
            ConfigurationEntry.objects.filter(key__in=_ALL_CACHED_KEYS).values_list("key", "value")
        )
        if fresh
        else _load_cached_entries()
    )

    def _eval(k: str) -> bool:
        if not _raw_flag_value(k, stored=stored):
            return False
        return all(_eval(parent) for parent in _ALL_FLAG_DEPENDENCIES[k])

    return _eval(flag_key)


def _flags_status_for_keys(keys: tuple[str, ...]) -> dict[str, dict[str, object]]:
    stored = _load_cached_entries()
    raw_map: dict[str, bool] = {
        key: _raw_flag_value(key, stored=stored) for key in ALL_INTELLIGENCE_AND_AI_FLAG_KEYS
    }

    effective: dict[str, bool] = {}
    for key in ALL_INTELLIGENCE_AND_AI_FLAG_KEYS:
        parents = _ALL_FLAG_DEPENDENCIES[key]
        effective[key] = raw_map[key] and all(effective.get(p, False) for p in parents)

    return {
        key: {
            "phase": FLAG_PHASES[key],
            "raw": raw_map[key],
            "effective": effective[key],
            "parents": list(_ALL_FLAG_DEPENDENCIES[key]),
            "blocked_by": [p for p in _ALL_FLAG_DEPENDENCIES[key] if not effective[p]],
        }
        for key in keys
    }


def all_p1_flags_status() -> dict[str, dict[str, object]]:
    """Return raw, effective (dependency-enforced), and parent metadata for all 4 P1 flags."""
    return _flags_status_for_keys(P1_FLAG_KEYS)


def all_intelligence_flags_status() -> dict[str, dict[str, object]]:
    """Return raw, effective (DAG-enforced), phase, and parent metadata for all P1+P2 flags."""
    return _flags_status_for_keys(ALL_FLAG_KEYS)


def google_ai_flags_status() -> dict[str, dict[str, object]]:
    """Return raw, effective (DAG-enforced), phase, and parent metadata for Google AI flags."""
    return _flags_status_for_keys(GOOGLE_AI_FLAG_KEYS)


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
