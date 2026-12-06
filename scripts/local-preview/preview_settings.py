"""Settings used exclusively by the isolated Windows Cloudflare preview."""

import os
import re
from pathlib import Path
from urllib.parse import urlparse

from config.settings.local import *  # noqa: F403

state = Path(os.environ["LOCKIN_PREVIEW_STATE"])
database = os.environ["LOCKIN_PREVIEW_DB"]
origin = os.environ["LOCKIN_PREVIEW_ORIGIN"]
public_host = urlparse(origin).hostname or ""
if not re.fullmatch(r"lockin_preview_[a-z0-9_]+", database) or not re.fullmatch(
    r"[a-z0-9-]+\.trycloudflare\.com", public_host
):
    raise RuntimeError("Expected an isolated PostgreSQL database and a Quick Tunnel origin.")

DEBUG = False
ENVIRONMENT = "testing"  # The branch restricts the wallet pilot to this environment.
SECRET_KEY = (state / "django.key").read_text().strip()
ALLOWED_HOSTS = ["127.0.0.1", "localhost", public_host]
CSRF_TRUSTED_ORIGINS = [origin]
PUBLIC_APP_URL = origin
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
EXPOSE_API_DOCS = False
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": "127.0.0.1",
        "PORT": 55432,
        "NAME": database,
        "USER": "lockin",
        "OPTIONS": {"sslmode": "disable"},
    }
}
MEDIA_ROOT = state / "media"
STATIC_ROOT = Path(os.environ["LOCKIN_PREVIEW_STATIC"])
STORAGE_BACKEND = "filesystem"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
MANAGED_OBJECT_CACHE_DIR = str(MEDIA_ROOT / "object-cache")
EMAIL_BACKEND = "django.core.mail.backends.dummy.EmailBackend"
PAYMENT_PROVIDER = "none"
GOOGLE_OAUTH_CLIENT_ID = GOOGLE_OAUTH_CLIENT_SECRET = ""
TELEGRAM_BOT_TOKEN = TELEGRAM_WEBHOOK_SECRET_TOKEN = ""
WEB_PUSH_ENABLED = COMMUNITY_ENABLED = False
WRITTEN_AI_ENABLED = KNOWLEDGE_AI_ENABLED = False
WRITTEN_AI_ACCOUNT_ID = WRITTEN_AI_API_TOKEN = ""
KNOWLEDGE_AI_ACCOUNT_ID = KNOWLEDGE_AI_API_TOKEN = ""

COHORT_CONTENT_ENFORCEMENT = FREE_ACCESS_V1_ENABLED = True
STUDY_PLAN_V2_ENABLED = STUDY_PLAN_V3_ENABLED = WRITTEN_EXAMS_ENABLED = True
STUDY_PLAN_V2_USER_IDS = STUDY_PLAN_V3_USER_IDS = []
KNOWLEDGE_ENABLED = True
LOCKIN_MODE_ENABLED = START_RESCUE_ENABLED = False
WRITTEN_EXAM_INTERVAL_SECONDS = 15
USER_POLICY_EFFECTIVE_AT = "2026-01-01T00:00:00+00:00"
INTELLIGENCE_FLAG_OVERRIDES = {
    "intelligence_core": True,
    "content_quality_quarantine": True,
    "knowledge_map": True,
    "history_backfill": False,
    "smart_recovery_v1": False,
    "personal_bundle_deterministic": False,
    "starmo_proactive": False,
}

INSTALLED_APPS = [*INSTALLED_APPS, "apps.wallet2.apps.Wallet2Config"]  # noqa: F405
ROOT_URLCONF = "config.urls_wallet2_test"
WALLET2_CODE_HMAC_KEY = (state / "wallet-hmac.key").read_text().strip()
WALLET2_ENABLED = WALLET2_STUDENT_API_ENABLED = WALLET2_ADMIN_API_ENABLED = True
WALLET2_ISSUANCE_ENABLED = WALLET2_TRANSFERS_ENABLED = WALLET2_CHECKOUT_ENABLED = True
WALLET2_RENEWALS_ENABLED = WALLET2_UPGRADES_ENABLED = WALLET2_INSTALLMENTS_ENABLED = True
WALLET2_TRIAL_CONVERSION_ENABLED = WALLET2_REFUNDS_ENABLED = WALLET3_LEDGER_ENABLED = True
WALLET2_LIBYANA_DEMO_CARDS_ENABLED = WALLET2_PEER_TRANSFERS_ENABLED = True
WALLET3_RESTRICTIONS_ENABLED = WALLET3_VOUCHER_BATCHES_ENABLED = True
WALLET3_GATEWAY_ENABLED = WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED = False
WALLET3_BANK_STATEMENTS_ENABLED = WALLET3_BANK_REFUNDS_ENABLED = False
