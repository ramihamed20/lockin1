"""Regression checks run before the Staging image build."""
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from platform_core.wallet_environment import staging_wallet_environment, wallet_pilot_environment


def config():
    return SimpleNamespace(
        SETTINGS_MODULE="config.settings.staging", DEPLOYMENT_ENVIRONMENT="staging",
        STAGING_FEATURE_PARITY=True, ENVIRONMENT="production", DEBUG=False,
        ALLOWED_HOSTS=["staging.lockin.ly"], PUBLIC_APP_URL="https://staging.lockin.ly",
        DATABASES={"default": {"ENGINE": "django.db.backends.postgresql",
            "NAME": "lockin_staging", "HOST": "db", "USER": "staging_app"}},
        DATABASE_RUNTIME_ROLE="staging_app", PAYMENT_PROVIDER="none",
        EMAIL_HOST="mailpit", STORAGE_BACKEND="filesystem",
    )


class WalletParityTests(unittest.TestCase):
    def test_only_isolated_staging_or_existing_tests(self):
        self.assertTrue(staging_wallet_environment(config()))
        self.assertTrue(wallet_pilot_environment(config()))
        self.assertTrue(wallet_pilot_environment(SimpleNamespace(ENVIRONMENT="testing")))
        for key, value in (
            ("SETTINGS_MODULE", "config.settings.production"),
            ("STAGING_FEATURE_PARITY", False), ("DEBUG", True),
            ("ALLOWED_HOSTS", ["lockin.ly"]), ("PAYMENT_PROVIDER", "fake"),
            ("WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED", True),
            ("WALLET3_GATEWAY_ENABLED", True), ("WALLET3_BANK_STATEMENTS_ENABLED", True),
            ("WALLET3_BANK_REFUNDS_ENABLED", True), ("EMAIL_HOST", "smtp.example.org"),
            ("STORAGE_BACKEND", "s3"), ("TELEGRAM_BOT_TOKEN", "external"),
        ):
            with self.subTest(key=key):
                candidate = config()
                setattr(candidate, key, value)
                self.assertFalse(wallet_pilot_environment(candidate))
        for key, value in (("HOST", "production-db"), ("NAME", "lockin"), ("USER", "lockin_app")):
            candidate = config()
            candidate.DATABASES["default"][key] = value
            self.assertFalse(wallet_pilot_environment(candidate))
        # Narrow Staging Telegram notification opt-in: allowed ONLY when explicitly enabled
        # and webhook callbacks remain disabled.
        opted_in = config()
        opted_in.LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED = True
        opted_in.LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED = False
        opted_in.TELEGRAM_BOT_TOKEN = "shared-bot-token"
        self.assertTrue(wallet_pilot_environment(opted_in))
        opted_in.TELEGRAM_WEBHOOK_SECRET_TOKEN = "webhook-secret-forbidden"
        self.assertFalse(wallet_pilot_environment(opted_in))
        opted_in.TELEGRAM_WEBHOOK_SECRET_TOKEN = ""
        opted_in.LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED = True
        self.assertFalse(wallet_pilot_environment(opted_in))

    def test_build_and_url_contract(self):
        self.assertIn("ARG VITE_WALLET_PILOT=false", (ROOT / "frontend/Dockerfile").read_text())
        self.assertIn("VITE_WALLET_PILOT=true", (ROOT / ".github/workflows/staging-images.yml").read_text())
        self.assertIn("config.settings.production", (ROOT / "compose.production.yaml").read_text())
        routes = (ROOT / "backend/config/urls_wallet_staging.py").read_text()
        self.assertIn("api/v1/wallet-pilot", routes)
        self.assertIn("api/v1/wallet-admin-pilot/trial-balance", routes)
        # Only the signed, synthetic staging transport and its operator monitor
        # are permitted. Real settlement and bank refunds remain forbidden.
        self.assertRegex(routes, r'path\(\s*"api/v1/wallet-gateway-pilot/events",\s*GatewayEventView\.as_view\(\)')
        self.assertRegex(routes, r'path\(\s*"api/v1/wallet-admin-pilot/gateway",\s*WalletGatewayReviewView\.as_view\(\)')
        self.assertEqual(routes.count("wallet-gateway-pilot"), 1)
        self.assertEqual(routes.count("wallet-admin-pilot/gateway"), 1)
        for path in ("backend/config/urls.py", "backend/platform_core/api/urls.py",
                     "backend/config/settings/base.py", "backend/config/settings/production.py"):
            with self.subTest(path=path):
                source = (ROOT / path).read_text()
                self.assertNotIn("urls_wallet_staging", source)
                self.assertNotIn("wallet-gateway-pilot", source)
                self.assertNotIn("wallet-admin-pilot/gateway", source)
                self.assertNotIn("LIBYANA_STAGING_GATEWAY_PROBES_ENABLED", source)
        staging = (ROOT / "backend/config/settings/staging.py").read_text()
        self.assertIn('ROOT_URLCONF = "config.urls_wallet_staging"', staging)
        self.assertRegex(staging, r'LIBYANA_STAGING_GATEWAY_PROBES_ENABLED\s*=\s*env_bool\(\s*"LIBYANA_STAGING_GATEWAY_PROBES_ENABLED",\s*False,?\s*\)')
        self.assertRegex(staging, r'LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED\s*=\s*env_bool\(\s*"LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED",\s*False,?\s*\)')
        self.assertIn("LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED = False", staging)
        self.assertIn("LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = False", staging)
        self.assertIn("WALLET3_GATEWAY_ENABLED = WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED = False", staging)
        self.assertIn("WALLET3_BANK_STATEMENTS_ENABLED = WALLET3_BANK_REFUNDS_ENABLED = False", staging)
        compose = (ROOT / "compose.staging.yaml").read_text()
        self.assertIn("LIBYANA_STAGING_GATEWAY_PROBES_ENABLED: ${LIBYANA_STAGING_GATEWAY_PROBES_ENABLED:-false}", compose)
        self.assertIn("LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED: ${LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED:-false}", compose)
        self.assertIn("LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED: ${LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED:-false}", compose)
        self.assertNotIn("complete-bank", routes)
        self.assertNotIn("bank-consent", routes)


if __name__ == "__main__":
    unittest.main()
