"""Permit financial pilots only in tests or the explicitly isolated staging profile."""

import re


def staging_wallet_environment(config=None):
    if config is None:
        from django.conf import settings
        config = settings
    database = getattr(config, "DATABASES", {}).get("default", {})
    hosts = getattr(config, "ALLOWED_HOSTS", [])
    host = hosts[0] if len(hosts) == 1 else ""
    allowed_host = host == "staging.lockin.ly" or bool(re.fullmatch(
        r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com", host
    ))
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
        and not any(getattr(config, flag, False) for flag in (
            "WALLET3_GATEWAY_ENABLED", "WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED",
            "WALLET3_BANK_STATEMENTS_ENABLED", "WALLET3_BANK_REFUNDS_ENABLED",
            "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET_TOKEN",
            "GOOGLE_OAUTH_CLIENT_ID", "APPLE_OAUTH_SERVICES_ID", "WEB_PUSH_ENABLED",
        ))
    )


def wallet_pilot_environment(config=None):
    if config is None:
        from django.conf import settings
        config = settings
    return getattr(config, "ENVIRONMENT", "") == "testing" or staging_wallet_environment(config)
