"""Server-authoritative P1 Intelligence feature flags with fail-closed dependency DAG.

Authoritative storage: `system_configuration.ConfigurationEntry`.
All 4 P1 flags default to False (`OFF`) and fail closed whenever any parent flag is False.

Dependency DAG (Addendum C-12):
- `intelligence_core` -> parents: ()
- `content_quality_quarantine` -> parents: (`intelligence_core`,)
- `history_backfill` -> parents: (`intelligence_core`, `content_quality_quarantine`)
- `knowledge_map` -> parents: (`intelligence_core`,)

NOTE: Student privacy controls (memory export & memory reset) are intentionally
NEVER gated by these flags.
"""

from __future__ import annotations

from typing import Final

from django.conf import settings

from apps.system_configuration.models import ConfigurationEntry

FLAG_DEPENDENCIES: Final[dict[str, tuple[str, ...]]] = {
    "intelligence_core": (),
    "content_quality_quarantine": ("intelligence_core",),
    "history_backfill": ("intelligence_core", "content_quality_quarantine"),
    "knowledge_map": ("intelligence_core",),
}

P1_FLAG_KEYS: Final[tuple[str, ...]] = tuple(FLAG_DEPENDENCIES.keys())


def _raw_flag_value(key: str) -> bool:
    """Read raw boolean flag value from ConfigurationEntry (fallback: settings, default False)."""
    if key not in FLAG_DEPENDENCIES:
        return False
    overrides = getattr(settings, "INTELLIGENCE_FLAG_OVERRIDES", None)
    if isinstance(overrides, dict) and key in overrides:
        return bool(overrides[key])
    entry = ConfigurationEntry.objects.filter(key=key).only("value").first()
    if entry is None:
        return False
    return bool(entry.value)


def is_flag_enabled(flag_key: str) -> bool:
    """Evaluate flag with strict fail-closed parent dependency resolution."""
    if flag_key not in FLAG_DEPENDENCIES:
        return False
    if not _raw_flag_value(flag_key):
        return False
    return all(is_flag_enabled(parent) for parent in FLAG_DEPENDENCIES[flag_key])


def all_p1_flags_status() -> dict[str, dict[str, object]]:
    """Return raw, effective (dependency-enforced), and parent metadata for all 4 P1 flags."""
    stored = {
        row.key: bool(row.value)
        for row in ConfigurationEntry.objects.filter(key__in=P1_FLAG_KEYS).only("key", "value")
    }
    overrides = getattr(settings, "INTELLIGENCE_FLAG_OVERRIDES", None)
    raw_map: dict[str, bool] = {}
    for key in P1_FLAG_KEYS:
        if isinstance(overrides, dict) and key in overrides:
            raw_map[key] = bool(overrides[key])
        else:
            raw_map[key] = stored.get(key, False)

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
