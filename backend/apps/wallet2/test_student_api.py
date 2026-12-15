"""Student API access and data-isolation tests for the disposable pilot."""

from __future__ import annotations

from datetime import datetime
from unittest import skipUnless

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import User

if apps.is_installed("apps.wallet2"):
    from apps.subscriptions.models import SubscriptionAccount

    from .models import TransferTopup, Wallet, WalletEntry


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_STUDENT_API_ENABLED=True)
class WalletPilotApiTests(APITestCase):
    path = "/api/v1/wallet-pilot"

    def setUp(self) -> None:
        now = timezone.now()
        self.user, self.account = self.make_account("pilot-reader@example.test", now)
        self.other, self.other_account = self.make_account("pilot-other@example.test", now)
        self.wallet = Wallet.objects.create(account=self.account, balance_millimes=10000)
        self.own_entry = WalletEntry.objects.create(
            wallet=self.wallet,
            direction="credit",
            source="transfer",
            source_reference="synthetic-own-credit",
            amount_millimes=10000,
            balance_after_millimes=10000,
        )
        other_wallet = Wallet.objects.create(account=self.other_account, balance_millimes=99000)
        self.other_entry = WalletEntry.objects.create(
            wallet=other_wallet,
            direction="credit",
            source="transfer",
            source_reference="synthetic-other-private-reference",
            amount_millimes=99000,
            balance_after_millimes=99000,
        )
        self.client.force_authenticate(user=self.user)

    def make_account(self, email: str, now: datetime) -> tuple[User, SubscriptionAccount]:
        user = get_user_model().objects.create_user(
            email=email,
            full_name="Pilot reader",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": "Pilot reader"},
        )
        return user, account

    def test_own_balance_only(self) -> None:
        result = self.client.get(self.path)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["balance_millimes"], "10000")
        self.assertEqual([e["id"] for e in result.data["entries"]], [str(self.own_entry.pk)])
        self.assertNotContains(result, str(self.other_entry.pk))

    def test_anonymous_denied(self) -> None:
        self.client.force_authenticate(user=None)
        self.assertIn(self.client.get(self.path).status_code, (401, 403))

    @override_settings(WALLET2_STUDENT_API_ENABLED=False)
    def test_disabled(self) -> None:
        self.assertEqual(self.client.get(self.path).status_code, 404)

    @override_settings(ENVIRONMENT="production")
    def test_non_test_environment_denied(self) -> None:
        self.assertEqual(self.client.get(self.path).status_code, 404)

    @override_settings(WALLET2_TRANSFERS_ENABLED=True)
    def test_cannot_cancel_other_account_request(self) -> None:
        topup = TransferTopup.objects.create(
            account=self.other_account,
            channel="libyana",
            amount_millimes=10000,
            idempotency_key="other-test-001",
        )
        result = self.client.post(
            self.path, {"action": "cancel", "topup_id": str(topup.pk)}, format="json"
        )
        self.assertEqual(result.status_code, 400)
        topup.refresh_from_db()
        self.assertEqual(topup.status, "pending")

    def test_no_secret_echo(self) -> None:
        secret = "LK-" + "A" * 26
        result = self.client.post(self.path, {"action": "redeem", "code": secret}, format="json")
        self.assertEqual(result.status_code, 400)
        self.assertNotContains(result, secret, status_code=400)

    def test_checkout_modes_require_explicit_quote_fields(self) -> None:
        for action in ("renewal", "upgrade", "installments", "next_installment"):
            response = self.client.post(self.path, {"action": action}, format="json")
            self.assertEqual(response.status_code, 400)

    def test_refund_requires_explicit_destination_consent(self) -> None:
        response = self.client.post(
            self.path,
            {
                "action": "consent_refund",
                "claim_id": str(self.wallet.pk),
                "approved_amount_minor": "10000",
                "consent_to_wallet": False,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet schema not installed")
@override_settings(
    SETTINGS_MODULE="config.settings.production",
    ENVIRONMENT="production",
    ROOT_URLCONF="config.urls",
    WALLET_PRODUCTION_SCHEMA_ENABLED=True,
    WALLET_PRODUCTION_READ_ENABLED=True,
)
class ProductionWalletSummaryTests(APITestCase):
    path = "/api/v1/wallet/summary"

    def setUp(self) -> None:
        now = timezone.now()
        self.user = get_user_model().objects.create_user(
            email="production-wallet-reader@example.test",
            full_name="Wallet reader",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        self.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": "Wallet reader"},
        )
        self.client.force_authenticate(user=self.user)

    def test_missing_wallet_is_not_a_synthetic_balance(self) -> None:
        response = self.client.get(self.path)
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["balance_millimes"])
        self.assertFalse(response.data["wallet_exists"])
        self.assertTrue(response.data["read_only"])
        self.assertIn("no-store", response["Cache-Control"])
        self.assertFalse(Wallet.objects.filter(account=self.account).exists())

    def test_own_balance_only_and_writes_rejected(self) -> None:
        wallet = Wallet.objects.create(account=self.account, balance_millimes=0)
        other = get_user_model().objects.create_user(
            email="production-wallet-other@example.test", full_name="Other reader"
        )
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=other,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": "Other reader"},
        )
        other_wallet = Wallet.objects.create(account=account, balance_millimes=0)
        response = self.client.get(self.path + "?account=" + str(account.pk))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["balance_millimes"], "0")
        self.assertNotContains(response, str(other_wallet.pk))
        self.assertEqual(self.client.post(self.path, {"amount": 1000}).status_code, 405)
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 0)

    @override_settings(WALLET_PRODUCTION_READ_ENABLED=False)
    def test_flag_disabled(self) -> None:
        self.assertEqual(self.client.get(self.path).data, {"enabled": False})

    def test_anonymous_denied(self) -> None:
        self.client.force_authenticate(user=None)
        self.assertIn(self.client.get(self.path).status_code, (401, 403))
