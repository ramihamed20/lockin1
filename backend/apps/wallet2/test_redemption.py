"""Opt-in database tests; run only with config.settings.wallet2_test."""

from __future__ import annotations

from datetime import timedelta
from unittest import skipUnless

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import User

if apps.is_installed("apps.wallet2"):
    from apps.subscriptions.models import SubscriptionAccount

    from .models import PrepaidCode, VoucherFunding, Wallet, WalletEntry
    from .services import InvalidCode, WalletUnavailable, code_digest, redeem_prepaid_code
    from .vouchers import generate_code


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot is not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_CODE_HMAC_KEY="isolated-tests-only-key-0123456789")
class WalletRedemptionTests(TestCase):
    def setUp(self) -> None:
        user_model = get_user_model()
        self.owner = user_model.objects.create_user(
            email="wallet-owner@example.test", full_name="Owner"
        )
        self.other = user_model.objects.create_user(
            email="wallet-other@example.test", full_name="Other"
        )
        self.account = self.account_for(self.owner)
        self.other_account = self.account_for(self.other)
        self.raw = generate_code()
        self.voucher = PrepaidCode.objects.create(
            digest=code_digest(self.raw),
            amount_millimes=25000,
            funding_reference="synthetic-test-funding",
        )

        requester = user_model.objects.create_user(
            email="funding-request@example.test", full_name="Requester"
        )
        reviewer = user_model.objects.create_user(
            email="funding-review@example.test", full_name="Reviewer"
        )
        VoucherFunding.objects.create(
            reference=self.voucher.funding_reference,
            amount_millimes=25000,
            requested_by=requester,
            approved_by=reviewer,
            approved_at=timezone.now(),
            voucher=self.voucher,
        )

    def test_unfunded_code(self) -> None:
        VoucherFunding.objects.filter(voucher=self.voucher).delete()
        with self.assertRaises(InvalidCode):
            self.redeem()
        self.assertFalse(WalletEntry.objects.exists())

    def account_for(self, user: User) -> SubscriptionAccount:
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": user.full_name, "status": SubscriptionAccount.Status.ACTIVE},
        )
        return account

    def redeem(
        self,
        account: SubscriptionAccount | None = None,
        user: User | None = None,
    ) -> WalletEntry:
        return redeem_prepaid_code(
            account_id=(account or self.account).pk,
            authenticated_user_id=(user or self.owner).pk,
            code=self.raw,
        )

    def test_redeem_and_replay(self) -> None:
        entry = self.redeem()
        self.assertEqual(self.redeem().pk, entry.pk)
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 25000)
        self.assertEqual(WalletEntry.objects.count(), 1)

    def test_other_account_cannot_redeem_consumed_code(self) -> None:
        self.redeem()
        with self.assertRaises(InvalidCode):
            self.redeem(self.other_account, self.other)
        self.assertEqual(WalletEntry.objects.count(), 1)

    def test_wrong_account_owner(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.redeem(self.account, self.other)
        self.assertFalse(WalletEntry.objects.exists())

    def test_expired(self) -> None:
        self.voucher.expires_at = timezone.now() - timedelta(seconds=1)
        self.voucher.save(update_fields=["expires_at"])
        with self.assertRaises(InvalidCode):
            self.redeem()
        self.assertFalse(WalletEntry.objects.exists())

    def test_revoked(self) -> None:
        self.voucher.revoked_at = timezone.now()
        self.voucher.save(update_fields=["revoked_at"])
        with self.assertRaises(InvalidCode):
            self.redeem()
        self.assertFalse(WalletEntry.objects.exists())

    def test_frozen(self) -> None:
        Wallet.objects.create(account=self.account, frozen=True)
        with self.assertRaises(WalletUnavailable):
            self.redeem()
        self.assertFalse(WalletEntry.objects.exists())

    @override_settings(WALLET2_ENABLED=False)
    def test_flag_off(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.redeem()
        self.assertFalse(WalletEntry.objects.exists())
