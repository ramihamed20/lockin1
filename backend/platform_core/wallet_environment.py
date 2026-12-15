"""Permit financial pilots only in tests or the explicitly isolated staging profile."""

import re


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
