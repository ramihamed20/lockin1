"""Permit financial pilots only in tests or the explicitly isolated staging profile."""

import re
from uuid import UUID


def staging_wallet_environment(config: object | None = None) -> bool:
    if config is None:
        from django.conf import settings

        config = settings
    database = getattr(config, "DATABASES", {}).get("default", {})
    hosts = getattr(config, "ALLOWED_HOSTS", [])
    host = hosts[0] if len(hosts) == 1 else ""
    allowed_host = host == "staging.lockin.ly" or bool(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com", host)
    )
    staging_telegram_notifications = (
        getattr(config, "LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED", False) is True
        and getattr(config, "LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED", False) is False
    )
    forbidden_flags = [
        "WALLET3_GATEWAY_ENABLED",
        "WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED",
        "WALLET3_BANK_STATEMENTS_ENABLED",
        "WALLET3_BANK_REFUNDS_ENABLED",
        "TELEGRAM_WEBHOOK_SECRET_TOKEN",
        "GOOGLE_OAUTH_CLIENT_ID",
        "APPLE_OAUTH_SERVICES_ID",
        "WEB_PUSH_ENABLED",
    ]
    if not staging_telegram_notifications:
        forbidden_flags.append("TELEGRAM_BOT_TOKEN")
    return (
        getattr(config, "SETTINGS_MODULE", "") == "config.settings.staging"
        and getattr(config, "DEPLOYMENT_ENVIRONMENT", "") == "staging"
        and getattr(config, "STAGING_FEATURE_PARITY", False) is True
        and getattr(config, "ENVIRONMENT", "") == "production"
        and getattr(config, "DEBUG", True) is False
        and allowed_host
        and getattr(config, "PUBLIC_APP_URL", "") == f"https://{host}"
        and database.get("ENGINE") == "django.db.backends.postgresql"
        and database.get("NAME") == "lockin_staging"
        and database.get("HOST") == "db"
        and database.get("USER") in {"staging_owner", "staging_app"}
        and getattr(config, "DATABASE_RUNTIME_ROLE", "") == "staging_app"
        and getattr(config, "PAYMENT_PROVIDER", "") == "none"
        and getattr(config, "EMAIL_HOST", "") == "mailpit"
        and getattr(config, "STORAGE_BACKEND", "") == "filesystem"
        and not any(getattr(config, flag, False) for flag in forbidden_flags)
    )


def wallet_pilot_environment(config: object | None = None) -> bool:
    if config is None:
        from django.conf import settings

        config = settings
    return getattr(config, "ENVIRONMENT", "") == "testing" or staging_wallet_environment(config)


def wallet_production_environment(config: object | None = None) -> bool:
    """Real-money profile. Never widen the synthetic pilot predicate."""
    if config is None:
        from django.conf import settings

        config = settings
    database = getattr(config, "DATABASES", {}).get("default", {})
    return (
        getattr(config, "SETTINGS_MODULE", "") == "config.settings.production"
        and getattr(config, "DEPLOYMENT_ENVIRONMENT", "production") == "production"
        and getattr(config, "ENVIRONMENT", "") == "production"
        and getattr(config, "DEBUG", True) is False
        and database.get("ENGINE") == "django.db.backends.postgresql"
        and database.get("NAME") not in (None, "", "lockin_staging")
        and getattr(config, "PAYMENT_PROVIDER", "") == "none"
        and all(
            getattr(config, flag, False) is True
            for flag in (
                "WALLET_PRODUCTION_SCHEMA_ENABLED",
                "WALLET_PRODUCTION_READ_ENABLED",
                "WALLET_PRODUCTION_WRITES_ENABLED",
                "WALLET2_ENABLED",
                "WALLET3_LEDGER_ENABLED",
            )
        )
        and (
            (
                getattr(config, "WALLET3_BANK_STATEMENTS_ENABLED", False) is True
                and bool(getattr(config, "WALLET3_BANK_STATEMENT_KEYS", {}))
            )
            or _carrier_funding_configured(config)
        )
        and (
            not getattr(config, "LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED", False)
            or _carrier_funding_configured(config)
        )
        and not any(
            getattr(config, flag, False)
            for flag in (
                "WALLET2_LIBYANA_DEMO_CARDS_ENABLED",
                "WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED",
                "WALLET3_GATEWAY_ENABLED",
                "LIBYANA_STAGING_GATEWAY_PROBES_ENABLED",
                "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED",
                "LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED",
            )
        )
    )


def production_libyana_sms_configured(config: object) -> bool:
    """Explicit SMS-based risk acceptance, not independent carrier evidence."""
    if getattr(config, "WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED", False) is not True:
        return False
    device = getattr(config, "WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID", "")
    try:
        valid_device = str(UUID(device)) == device
    except (ValueError, TypeError, AttributeError):
        return False
    return (
        valid_device
        and getattr(config, "WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED", False) is False
        and not getattr(config, "WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS", {})
    )


def _carrier_funding_configured(config: object) -> bool:
    key = getattr(config, "WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY", "")
    return (
        getattr(config, "WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED", False) is True
        and getattr(config, "WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED", False) is True
        and (
            production_libyana_sms_configured(config)
            or (
                not getattr(config, "WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED", False)
                and getattr(config, "WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED", False) is True
                and bool(getattr(config, "WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS", {}))
            )
        )
        and getattr(config, "PUBLIC_APP_URL", "") == "https://lockin.ly"
        and isinstance(key, str)
        and len(key.encode()) >= 32
    )


def production_libyana_funding_environment(config: object | None = None) -> bool:
    if config is None:
        from django.conf import settings

        config = settings
    return wallet_production_environment(config) and _carrier_funding_configured(config)


def production_libyana_sms_environment(config: object | None = None) -> bool:
    if config is None:
        from django.conf import settings

        config = settings
    return (
        production_libyana_funding_environment(config)
        and production_libyana_sms_configured(config)
    )


def production_gateway_environment(config: object | None = None) -> bool:
    """Signed production transport; observation-only unless verified funding is enabled."""
    if config is None:
        from django.conf import settings

        config = settings
    database = getattr(config, "DATABASES", {}).get("default", {})
    key = getattr(config, "WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY", "")
    return (
        getattr(config, "SETTINGS_MODULE", "") == "config.settings.production"
        and getattr(config, "DEPLOYMENT_ENVIRONMENT", "production") == "production"
        and getattr(config, "ENVIRONMENT", "") == "production"
        and getattr(config, "DEBUG", True) is False
        and getattr(config, "PUBLIC_APP_URL", "") == "https://lockin.ly"
        and database.get("ENGINE") == "django.db.backends.postgresql"
        and database.get("NAME") not in (None, "", "lockin_staging")
        and getattr(config, "PAYMENT_PROVIDER", "") == "none"
        and all(
            getattr(config, flag, False) is True
            for flag in (
                "WALLET_PRODUCTION_SCHEMA_ENABLED",
                "WALLET_PRODUCTION_READ_ENABLED",
                "WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED",
            )
        )
        and isinstance(key, str)
        and len(key.encode()) >= 32
        and (
            production_libyana_funding_environment(config)
            or not any(
                getattr(config, flag, False)
                for flag in (
                    "WALLET_PRODUCTION_WRITES_ENABLED",
                    "WALLET2_ENABLED",
                    "WALLET3_LEDGER_ENABLED",
                    "LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED",
                    "WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED",
                )
            )
        )
        and not any(
            getattr(config, flag, False)
            for flag in (
                "WALLET3_GATEWAY_ENABLED",
                "WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED",
                "LIBYANA_STAGING_GATEWAY_PROBES_ENABLED",
                "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED",
                "LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED",
            )
        )
    )


def wallet_financial_environment(config: object | None = None) -> bool:
    return wallet_pilot_environment(config) or wallet_production_environment(config)
