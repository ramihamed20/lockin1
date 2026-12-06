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

    def test_build_and_url_contract(self):
        self.assertIn("ARG VITE_WALLET_PILOT=false", (ROOT / "frontend/Dockerfile").read_text())
        self.assertIn("VITE_WALLET_PILOT=true", (ROOT / ".github/workflows/staging-images.yml").read_text())
        self.assertIn("config.settings.production", (ROOT / "compose.production.yaml").read_text())
        routes = (ROOT / "backend/config/urls_wallet_staging.py").read_text()
        self.assertIn("api/v1/wallet-pilot", routes)
        self.assertIn("api/v1/wallet-admin-pilot/trial-balance", routes)
        self.assertNotIn("wallet-gateway-pilot", routes)
        self.assertNotIn("complete-bank", routes)
        self.assertNotIn("bank-consent", routes)


if __name__ == "__main__":
    unittest.main()
