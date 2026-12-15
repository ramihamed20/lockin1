"""Opt-in synthetic MVP preview. The production settings do not import this module."""

import os
import re
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

from .wallet2_test import *  # noqa: F403

database_name = os.environ.get("LOCKIN_MVP_DB", "")
preview_root = os.environ.get("LOCKIN_MVP_DATA_DIR", "")
SECRET_KEY = os.environ.get("LOCKIN_MVP_SECRET", "")
WALLET2_CODE_HMAC_KEY = os.environ.get("LOCKIN_MVP_CODE_KEY", "")
if (
    not re.fullmatch(r"lockin_mvp_[a-z0-9_]{1,35}", database_name)
    or not preview_root
    or not Path(preview_root).is_absolute()
    or min(len(SECRET_KEY), len(WALLET2_CODE_HMAC_KEY)) < 32
    or SECRET_KEY == WALLET2_CODE_HMAC_KEY
):
    raise ImproperlyConfigured("Configure the isolated MVP database, data directory and keys.")

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": "127.0.0.1",
        "PORT": os.environ.get("LOCKIN_MVP_DB_PORT", "55438"),
        "NAME": database_name,
        "USER": os.environ.get("LOCKIN_MVP_DB_USER", "lockin_finance"),
        "PASSWORD": os.environ.get("LOCKIN_MVP_DB_PASSWORD", ""),
        "OPTIONS": {"sslmode": "disable"},
    }
}
DEBUG = False
PASSWORD_HASHERS = ["django.contrib.auth.hashers.PBKDF2PasswordHasher"]
ACCOUNT_POLICY_VERSION = "2026.10"
USER_POLICY_EFFECTIVE_AT = "2026-01-01T00:00:00+00:00"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
CSRF_TRUSTED_ORIGINS = []
PUBLIC_APP_URL = "http://127.0.0.1:55055"
if hostname := os.environ.get("LOCKIN_MVP_TUNNEL_HOST", ""):
    if not re.fullmatch(r"[a-z0-9-]+\.trycloudflare\.com", hostname):
        raise ImproperlyConfigured("Supply the exact Cloudflare Quick Tunnel hostname.")
    ALLOWED_HOSTS.append(hostname)
    PUBLIC_APP_URL = f"https://{hostname}"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True

MEDIA_ROOT = Path(preview_root) / "media"
STORAGE_BACKEND = "local"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
PAYMENT_PROVIDER = "none"
PAYMENT_FAKE_WEBHOOK_SECRET = ""
GOOGLE_OAUTH_CLIENT_ID = ""
GOOGLE_OAUTH_CLIENT_SECRET = ""
TELEGRAM_BOT_TOKEN = ""
TELEGRAM_WEBHOOK_SECRET_TOKEN = ""
WEB_PUSH_ENABLED = False
COMMUNITY_ENABLED = False

WALLET2_ENABLED = True
WALLET2_STUDENT_API_ENABLED = True
WALLET2_ADMIN_API_ENABLED = True
WALLET2_TRANSFERS_ENABLED = True
WALLET2_ISSUANCE_ENABLED = True
WALLET2_CHECKOUT_ENABLED = True
WALLET3_LEDGER_ENABLED = True
