from pathlib import Path

from .base import *  # noqa: F403
from .env import env, env_bool

SECRET_KEY = "test-only-key"
ENVIRONMENT = "testing"
ALLOWED_HOSTS = ["testserver", "localhost", "127.0.0.1"]
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
ACCOUNT_POLICY_VERSION = "test-policy-v1"
# Verification must be able to use fresh media without touching local/student uploads.
if test_media_root := env("LOCKIN_TEST_MEDIA_ROOT", ""):
    MEDIA_ROOT = Path(test_media_root)
PUBLIC_APP_URL = "http://testserver"
ACCOUNT_LOGIN_ATTEMPT_LIMIT = 5
PAYMENT_PROVIDER = "fake"
# The Community implementation is still tested even though production closes it.
COMMUNITY_ENABLED = True
PAYMENT_FAKE_WEBHOOK_SECRET = "test-only-fake-webhook-secret"

# A convenience for running the suite without a PostgreSQL service. It is not
# equivalent, and one difference is worth stating plainly:
#
# SQLite reports has_select_for_update = False, so Django silently discards
# every select_for_update() rather than emitting it. A green run here is
# therefore NO evidence about row locking, and it cannot detect a query that
# PostgreSQL rejects outright -- such as FOR UPDATE against the nullable side of
# an outer join, which SQLite executes happily and PostgreSQL refuses.
#
# PostgreSQL CI is the authoritative test for database locking behaviour. Treat
# a SQLite run as a fast syntax and business-logic check only.
if env_bool("LOCKIN_TEST_USE_SQLITE", False):
    DATABASES = {  # noqa: F405
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": env("LOCKIN_TEST_SQLITE_PATH", ":memory:"),
        }
    }

LOCKIN_MODE_ENABLED = True
LOCKIN_MODE_ALLOW_LEGACY_STARTS = True
FREE_ACCESS_V1_ENABLED = env_bool("FREE_ACCESS_V1_ENABLED", True)
# Tests explicitly seed legacy trials to cover expiry, billing and existing access.
FREE_TRIAL_CREATION_ENABLED = True

# Cosmetics and Store 1.0 schema are exercised in tests before production enablement.
INSTALLED_APPS = [*INSTALLED_APPS, "apps.cosmetics.apps.CosmeticsConfig"]  # noqa: F405
COSMETICS_API_ENABLED = True
STORE_V1_ENABLED = env_bool("STORE_V1_ENABLED", True)
LOCK_COIN_REWARDS_ENABLED = env_bool("LOCK_COIN_REWARDS_ENABLED", True)
PAID_THEMES_ENABLED = env_bool("PAID_THEMES_ENABLED", True)
CURRICULUM_DISCOVERY_ENABLED = env_bool("CURRICULUM_DISCOVERY_ENABLED", True)
DEMO_ACCOUNTS_ENABLED = env_bool("DEMO_ACCOUNTS_ENABLED", True)
