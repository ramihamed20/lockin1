"""Production-grade security settings for the isolated, synthetic staging deployment.

Keep ENVIRONMENT=production for the existing deploy checks and release command.
DEPLOYMENT_ENVIRONMENT identifies the actual deployment without bypassing them.
"""

import hmac
import os
from types import SimpleNamespace

from django.core.exceptions import ImproperlyConfigured

from platform_core.wallet_environment import staging_wallet_environment

from . import production
from .env import env_bool, secret_env
from .production import *  # noqa: F403

DEPLOYMENT_ENVIRONMENT = "staging"
STAGING_FEATURE_PARITY = True
DEMO_ACCOUNTS_ENABLED = env_bool("DEMO_ACCOUNTS_ENABLED", True)
if WALLET_PRODUCTION_WRITES_ENABLED:  # noqa: F405
    raise ImproperlyConfigured("Real wallet writes cannot be configured in staging.")

WALLET3_GATEWAY_ENABLED = WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED = False
WALLET3_BANK_STATEMENTS_ENABLED = WALLET3_BANK_REFUNDS_ENABLED = False
WALLET3_BANK_STATEMENT_KEYS = {}
WALLET3_BANK_REFUND_KEYS: dict[str, str] = {}
WALLET3_GATEWAY_PRIVACY_KEY = ""
WALLET3_VOUCHER_HMAC_KEYS: dict[str, str] = {}
WALLET3_VOUCHER_PRIMARY_KEY_ID = "legacy"
WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = 300
LIBYANA_STAGING_GATEWAY_PROBES_ENABLED = env_bool("LIBYANA_STAGING_GATEWAY_PROBES_ENABLED", False)
LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED = env_bool(
    "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False
)
LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED = env_bool(
    "LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED", False
)
LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID = os.environ.get(
    "LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID", ""
).strip()
LIBYANA_STAGING_SMS_TEST_DEVICE_ID = os.environ.get(
    "LIBYANA_STAGING_SMS_TEST_DEVICE_ID", ""
).strip()
LIBYANA_STAGING_GATEWAY_PRIVACY_KEY = secret_env("LIBYANA_STAGING_GATEWAY_PRIVACY_KEY")
LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED = env_bool(
    "LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED", False
)
# One Telegram bot supports only one active webhook (Production). Keep Staging
# inline callbacks OFF so approvals remain isolated in Staging Admin Panel.
LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED = False
# Automatic financial credit remains disabled until real-device testing,
# independent settlement verification, and final owner approval.
LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = False
if LIBYANA_STAGING_GATEWAY_PROBES_ENABLED:
    WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = 2700

# Validate the resolved database and security profile before loading wallet apps.
if not staging_wallet_environment(SimpleNamespace(**{**globals(), "SETTINGS_MODULE": __name__})):
    raise ImproperlyConfigured("Wallet staging requires the isolated staging deployment.")

# Domain-separated stable HMAC key; existing staging hosts need no new secret.
# Do not rotate the Django secret without planning voucher-key migration.
WALLET2_CODE_HMAC_KEY = hmac.digest(
    SECRET_KEY.encode("utf-8"),  # noqa: F405
    b"lockin/staging/wallet-voucher/v1",
    "sha256",
).hex()

INSTALLED_APPS = list(production.INSTALLED_APPS)
if "apps.wallet2.apps.Wallet2Config" not in INSTALLED_APPS:
    INSTALLED_APPS.append("apps.wallet2.apps.Wallet2Config")
# Store 1.0, Lock Coin rewards, paid themes, and curriculum discovery in staging.
COSMETICS_API_ENABLED = True
STORE_V1_ENABLED = env_bool("STORE_V1_ENABLED", True)
LOCK_COIN_REWARDS_ENABLED = env_bool("LOCK_COIN_REWARDS_ENABLED", True)
PAID_THEMES_ENABLED = env_bool("PAID_THEMES_ENABLED", True)
CURRICULUM_DISCOVERY_ENABLED = env_bool("CURRICULUM_DISCOVERY_ENABLED", True)
ROOT_URLCONF = "config.urls_wallet_staging"
WALLET2_ENABLED = WALLET2_STUDENT_API_ENABLED = WALLET2_ADMIN_API_ENABLED = True
WALLET2_ISSUANCE_ENABLED = WALLET2_TRANSFERS_ENABLED = WALLET2_CHECKOUT_ENABLED = True
WALLET2_RENEWALS_ENABLED = WALLET2_UPGRADES_ENABLED = WALLET2_INSTALLMENTS_ENABLED = True
WALLET2_TRIAL_CONVERSION_ENABLED = WALLET2_REFUNDS_ENABLED = WALLET3_LEDGER_ENABLED = True
WALLET2_LIBYANA_DEMO_CARDS_ENABLED = WALLET2_PEER_TRANSFERS_ENABLED = True
WALLET3_RESTRICTIONS_ENABLED = True
# Batches rely on signed bank funding; defer pending a separate synthetic fixture.
WALLET3_VOUCHER_BATCHES_ENABLED = False
WALLET3_NOTIFICATIONS_ENABLED = False

# Match local preview's non-external feature set. Written AI and its worker
# retain their existing explicitly configured opt-in and separate credentials.
COHORT_CONTENT_ENFORCEMENT = FREE_ACCESS_V1_ENABLED = True
STUDY_PLAN_V2_ENABLED = STUDY_PLAN_V3_ENABLED = True
STUDY_PLAN_V2_USER_IDS = STUDY_PLAN_V3_USER_IDS = []
KNOWLEDGE_ENABLED = True
LOCKIN_MODE_ENABLED = START_RESCUE_ENABLED = False
_STAGING_P2 = os.environ.get("STAGING_INTELLIGENCE_P2_ENABLED", "false").strip().lower() in (
    "1",
    "true",
    "yes",
    "on",
)
_STAGING_GOOGLE_AI = os.environ.get("STAGING_GOOGLE_AI_ENABLED", "false").strip().lower() in (
    "1",
    "true",
    "yes",
    "on",
)
# An environment opt-in permits P2 but must never defeat an Admin shutdown.
_P2_KEYS = ("smart_recovery_v1", "personal_bundle_deterministic", "starmo_proactive")
INTELLIGENCE_FLAG_OVERRIDES = {"history_backfill": False}
if not _STAGING_P2:
    INTELLIGENCE_FLAG_OVERRIDES.update(dict.fromkeys(_P2_KEYS, False))

INTELLIGENCE_FLAG_DEFAULTS = {
    "intelligence_core": True,
    "content_quality_quarantine": True,
    "knowledge_map": True,
    **dict.fromkeys(_P2_KEYS, _STAGING_P2),
    "google_ai_gateway": _STAGING_GOOGLE_AI,
    "google_ai_starmo": _STAGING_GOOGLE_AI,
}

# Closed-testing Staging is an immutable financial preview, not a settlement
# environment. No database feature override may re-enable reward redemption.
STAGING_FINANCIAL_PREVIEW_ONLY = True
MIDDLEWARE = [
    *production.MIDDLEWARE,
    "platform_core.staging_finance.StagingFinancePreviewMiddleware",
]
LIBYANA_STAGING_GATEWAY_PROBES_ENABLED = False
LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED = False
LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED = False
LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED = False
LOCK_COIN_REWARDS_ENABLED = PAID_THEMES_ENABLED = False
WALLET2_ISSUANCE_ENABLED = WALLET2_TRANSFERS_ENABLED = WALLET2_CHECKOUT_ENABLED = False
WALLET2_RENEWALS_ENABLED = WALLET2_UPGRADES_ENABLED = WALLET2_INSTALLMENTS_ENABLED = False
WALLET2_TRIAL_CONVERSION_ENABLED = WALLET2_REFUNDS_ENABLED = False
WALLET2_LIBYANA_DEMO_CARDS_ENABLED = WALLET2_PEER_TRANSFERS_ENABLED = False
