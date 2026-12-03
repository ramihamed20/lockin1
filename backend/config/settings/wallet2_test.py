"""Opt-in test configuration, never use for serving traffic or real balances."""
from .test import *  # noqa: F403

INSTALLED_APPS = [*INSTALLED_APPS, "apps.wallet2.apps.Wallet2Config"]  # noqa: F405
WALLET2_ENABLED = False
WALLET2_CODE_HMAC_KEY = ""

WALLET2_ISSUANCE_ENABLED = False

WALLET2_CHECKOUT_ENABLED = False

WALLET2_TRANSFERS_ENABLED = False

ROOT_URLCONF = "config.urls_wallet2_test"
WALLET2_STUDENT_API_ENABLED = False

WALLET2_ADMIN_API_ENABLED = False

WALLET2_REFUNDS_ENABLED = False

WALLET2_RENEWALS_ENABLED = False

WALLET2_UPGRADES_ENABLED = False
WALLET2_INSTALLMENTS_ENABLED = False
