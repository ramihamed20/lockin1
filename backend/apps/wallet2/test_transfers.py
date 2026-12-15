"""Opt-in transfer tests; no actual provider or payment is contacted."""

from __future__ import annotations

from unittest import skipUnless
from unittest.mock import patch

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import User

if apps.is_installed("apps.wallet2"):
    from apps.subscriptions.models import SubscriptionAccount

    from .models import FundingReference, TransferTopup, Wallet, WalletEntry
    from .services import WalletUnavailable
    from .transfers import approve_transfer, cancel_topup, request_topup, review_transfer


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_TRANSFERS_ENABLED=True)
class TransferTests(TestCase):
    def setUp(self) -> None:
        users = get_user_model().objects
        now = timezone.now()
        self.owner = users.create_user(
            email="transfer-owner@example.test",
            full_name="Owner",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        self.a = users.create_user(email="transfer-reviewer@example.test", full_name="Reviewer")
        self.b = users.create_user(email="transfer-approver@example.test", full_name="Approver")
        self.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.owner,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": self.owner.full_name},
        )
        guard = patch("apps.wallet2.transfers.has_operational_capability", return_value=True)
        guard.start()
        self.addCleanup(guard.stop)

    def request(
        self,
        key: str = "transfer-test-001",
        amount: int = 10000,
        user: User | None = None,
    ) -> TransferTopup:
        return request_topup(
            account_id=self.account.pk,
            authenticated_user_id=(user or self.owner).pk,
            channel="libyana",
            amount_millimes=amount,
            idempotency_key=key,
        )

    def review(
        self,
        topup: TransferTopup,
        reference: str = "libyana:test:1",
        amount: int = 10000,
    ) -> TransferTopup:
        return review_transfer(
            actor_id=self.a.pk,
            topup_id=topup.pk,
            reference=reference,
            confirmed_amount_millimes=amount,
        )

    def test_request_and_replay(self) -> None:
        self.assertEqual(self.request().pk, self.request().pk)
        self.assertFalse(WalletEntry.objects.exists())
        with self.assertRaises(ValueError):
            self.request(amount=20000)

    def test_owner_required(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.request(user=self.a)

    def test_exact_amount_and_channel_required(self) -> None:
        topup = self.request()
        for reference, amount in [("bank:test:1", 10000), ("libyana:test:1", 20000)]:
            with self.assertRaises(ValueError):
                self.review(topup, reference, amount)
        self.assertFalse(FundingReference.objects.exists())

    def test_credit_and_retry(self) -> None:
        topup = self.request()
        self.review(topup)
        self.assertFalse(WalletEntry.objects.exists())
        entry = approve_transfer(actor_id=self.b.pk, topup_id=topup.pk)
        self.assertEqual(entry.pk, approve_transfer(actor_id=self.b.pk, topup_id=topup.pk).pk)
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 10000)
        self.assertEqual(WalletEntry.objects.count(), 1)
        topup.refresh_from_db()
        self.assertEqual(topup.status, TransferTopup.Status.CREDITED)

    def test_no_self_approval(self) -> None:
        topup = self.request()
        self.review(topup)
        with self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.a.pk, topup_id=topup.pk)
        self.assertFalse(WalletEntry.objects.exists())

    def test_duplicate_reference(self) -> None:
        self.review(self.request())
        with self.assertRaises(WalletUnavailable):
            self.review(self.request(key="transfer-test-002"))

    def test_voucher_reference_collision(self) -> None:
        FundingReference.objects.create(reference="libyana:test:1", purpose="voucher")
        with self.assertRaises(WalletUnavailable):
            self.review(self.request())
        self.assertFalse(WalletEntry.objects.exists())

    def test_frozen_wallet(self) -> None:
        topup = self.request()
        self.review(topup)
        Wallet.objects.create(account=self.account, frozen=True)
        with self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.b.pk, topup_id=topup.pk)
        self.assertFalse(WalletEntry.objects.exists())

    def test_cancel_pending(self) -> None:
        topup = self.request()
        result = cancel_topup(
            account_id=self.account.pk, authenticated_user_id=self.owner.pk, topup_id=topup.pk
        )
        self.assertEqual(result.status, TransferTopup.Status.CANCELLED)
        with self.assertRaises(WalletUnavailable):
            self.review(topup)

    @override_settings(WALLET2_TRANSFERS_ENABLED=False)
    def test_disabled(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.request()
