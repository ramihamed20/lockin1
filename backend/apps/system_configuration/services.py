import re
from typing import Any

from django.core.cache import cache
from django.db import transaction
from django.db.models.signals import post_delete, post_save

from apps.accounts.models import User
from apps.audit.services import record_audit

from .catalog import DEFINITIONS, ConfigurationDefinition
from .models import ConfigurationEntry

_CONFIG_CACHE_TTL_SECONDS = 5
_CONFIG_CACHE_PREFIX = "lockin:sysconfig:v1:"
_CACHE_MISS = object()


class ConfigurationError(ValueError):
    pass


def _config_cache_key(key: str) -> str:
    return f"{_CONFIG_CACHE_PREFIX}{key}"


def invalidate_configuration_cache(key: str) -> None:
    cache.delete(_config_cache_key(key))


def _on_configuration_entry_changed(
    sender: object, instance: ConfigurationEntry, **kwargs: object
) -> None:
    del sender, kwargs
    invalidate_configuration_cache(instance.key)


post_save.connect(_on_configuration_entry_changed, sender=ConfigurationEntry, weak=False)
post_delete.connect(_on_configuration_entry_changed, sender=ConfigurationEntry, weak=False)


def validate_configuration_value(*, definition: ConfigurationDefinition, value: Any) -> Any:
    if definition.value_type == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            raise ConfigurationError("This configuration requires an integer value.")
        if definition.minimum is not None and value < definition.minimum:
            raise ConfigurationError(f"The value must be at least {definition.minimum}.")
        if definition.maximum is not None and value > definition.maximum:
            raise ConfigurationError(f"The value must be at most {definition.maximum}.")
        return value
    if definition.value_type == "boolean":
        if not isinstance(value, bool):
            raise ConfigurationError("This configuration requires a boolean value.")
        return value
    if definition.value_type == "string":
        if not isinstance(value, str) or len(value) > 500:
            raise ConfigurationError("This configuration requires a string up to 500 characters.")
        value = value.strip()
        if (
            definition.key == "wallet.libyana_receiving_phone"
            and value
            and not re.fullmatch(r"09[24][0-9]{7}", value)
        ):
            raise ConfigurationError("Enter a local Libyana number (092/094, 10 digits).")
        return value
    raise ConfigurationError("The configuration type is unsupported.")


def get_configuration_value(key: str) -> Any:
    from django.db import connection

    definition = DEFINITIONS.get(key)
    if definition is None:
        raise ConfigurationError("Unknown configuration key.")
    use_cache = not connection.in_atomic_block
    cache_key = _config_cache_key(key)
    if use_cache:
        cached = cache.get(cache_key, _CACHE_MISS)
        if cached is not _CACHE_MISS:
            return cached
    try:
        value = ConfigurationEntry.objects.only("value").get(key=key).value
    except ConfigurationEntry.DoesNotExist:
        value = definition.default
    if use_cache:
        cache.set(cache_key, value, _CONFIG_CACHE_TTL_SECONDS)
    return value


@transaction.atomic
def update_configuration(
    *, key: str, value: Any, expected_version: int, actor: User, reason: str, source: str
) -> ConfigurationEntry:
    definition = DEFINITIONS.get(key)
    if definition is None:
        raise ConfigurationError("Unknown configuration key.")
    reason = reason.strip()
    if len(reason) < 8:
        raise ConfigurationError("A reason of at least 8 characters is required.")
    validated = validate_configuration_value(definition=definition, value=value)
    entry, _ = ConfigurationEntry.objects.select_for_update().get_or_create(
        key=key,
        defaults={"value_type": definition.value_type, "value": definition.default},
    )
    if entry.version != expected_version:
        raise ConfigurationError("Configuration changed since it was loaded.")
    previous = entry.value
    if key == "wallet.libyana_receiving_phone" and previous and previous != validated:
        from django.apps import apps

        if apps.is_installed("apps.wallet2"):
            topups = apps.get_model("wallet2", "TransferTopup")
            if topups.objects.filter(
                channel="libyana", card_digest__isnull=True, status__in=("pending", "review")
            ).exists():
                raise ConfigurationError(
                    "Resolve pending Libyana requests before changing the receiving number."
                )
    entry.value = validated
    entry.value_type = definition.value_type
    entry.version += 1
    entry.updated_by = actor
    entry.save(update_fields=("value", "value_type", "version", "updated_by", "updated_at"))
    transaction.on_commit(lambda: invalidate_configuration_cache(key))
    record_audit(
        actor=actor,
        action="system_configuration.updated",
        domain="system_configuration",
        target_type="system_configuration.entry",
        target_id=key,
        reason=reason,
        source=source,
        previous_state={"value": previous, "version": expected_version},
        new_state={"value": validated, "version": entry.version},
    )
    return entry
