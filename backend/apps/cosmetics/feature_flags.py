"""Server-authoritative feature flags for Store 1.0, Lock Coin, and Curriculum Discovery."""

from django.conf import settings
from django.db import OperationalError, ProgrammingError

from apps.system_configuration.models import ConfigurationEntry


def _resolve_flag(setting_name: str, config_key: str) -> bool:
    """Resolve a feature flag from settings, allowing an explicit ConfigurationEntry override.

    Fails closed (False) when settings default is False and no active database override enables it.
    """
    if getattr(settings, "STAGING_FINANCIAL_PREVIEW_ONLY", False) and setting_name in {
        "LOCK_COIN_REWARDS_ENABLED",
        "PAID_THEMES_ENABLED",
    }:
        return False
    setting_value = bool(getattr(settings, setting_name, False))
    try:
        entry = ConfigurationEntry.objects.filter(key=config_key).only("value").first()
    except (OperationalError, ProgrammingError):
        return setting_value
    if entry is not None and isinstance(entry.value, bool):
        return entry.value
    return setting_value


def is_store_v1_enabled() -> bool:
    return _resolve_flag("STORE_V1_ENABLED", "feature.store_v1_enabled")


def is_lock_coin_rewards_enabled() -> bool:
    return _resolve_flag("LOCK_COIN_REWARDS_ENABLED", "feature.lock_coin_rewards_enabled")


def is_paid_themes_enabled() -> bool:
    return _resolve_flag("PAID_THEMES_ENABLED", "feature.paid_themes_enabled")


def is_curriculum_discovery_enabled() -> bool:
    return _resolve_flag("CURRICULUM_DISCOVERY_ENABLED", "feature.curriculum_discovery_enabled")
