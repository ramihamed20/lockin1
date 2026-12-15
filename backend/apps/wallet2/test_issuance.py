"""Opt-in database tests; permission boundary mocked explicitly."""

from __future__ import annotations

from unittest import skipUnless
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

if apps.is_installed("apps.wallet2"):
    from apps.subscriptions.models import SubscriptionAccount

    from .issuance import IssuedVoucher, approve_funding, issue_voucher, request_funding
    from .models import PrepaidCode, VoucherFunding
    from .services import WalletUnavailable, code_digest, redeem_prepaid_code


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot is not installed")
@override_settings(
    WALLET2_ENABLED=True,
    WALLET2_ISSUANCE_ENABLED=True,
    WALLET2_CODE_HMAC_KEY="isolated-tests-only-key-0123456789",
)
class VoucherIssuanceTests(TestCase):
    def setUp(self) -> None:
        users = get_user_model().objects
        self.a = users.create_user(email="issuer-a@example.test", full_name="Issuer")
        self.b = users.create_user(email="issuer-b@example.test", full_name="Reviewer")
        self.permission = patch(
            "apps.wallet2.issuance.has_operational_capability", return_value=True
        )
        self.permission.start()
        self.addCleanup(self.permission.stop)

    def request(self, amount: int = 25000) -> VoucherFunding:
        return request_funding(
            actor_id=self.a.pk, reference="test:funding:1", amount_millimes=amount
        )

    def approve(self, funding: VoucherFunding) -> VoucherFunding:
        return approve_funding(actor_id=self.b.pk, funding_id=funding.pk)

    def issue(self, funding: VoucherFunding) -> IssuedVoucher:
        return issue_voucher(actor_id=self.a.pk, funding_id=funding.pk)

    def test_happy_path_and_one_time_secret(self) -> None:
        funding = self.request()
        self.approve(funding)
        issued = self.issue(funding)
        voucher = PrepaidCode.objects.get(pk=issued.voucher_id)
        self.assertEqual(voucher.digest, code_digest(issued.code))
        self.assertEqual(voucher.amount_millimes, 25000)
        self.assertNotIn(issued.code, repr(issued))
        with self.assertRaises(WalletUnavailable):
            self.issue(funding)
        self.assertEqual(PrepaidCode.objects.count(), 1)

    def test_self_approval_rejected(self) -> None:
        funding = self.request()
        with self.assertRaises(WalletUnavailable):
            approve_funding(actor_id=self.a.pk, funding_id=funding.pk)

    def test_unapproved_issuance_rejected(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.issue(self.request())
        self.assertFalse(PrepaidCode.objects.exists())

    def test_funding_reference_replay(self) -> None:
        funding = self.request()
        self.assertEqual(self.request().pk, funding.pk)
        with self.assertRaises(ValueError):
            self.request(50000)
        self.assertEqual(VoucherFunding.objects.count(), 1)

    def test_active_previous_key_still_redeems_during_rotation(self) -> None:
        funding = self.request()
        self.approve(funding)
        old = self.issue(funding)
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.a,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": self.a.full_name},
        )
        with override_settings(
            WALLET3_VOUCHER_PRIMARY_KEY_ID="next",
            WALLET3_VOUCHER_HMAC_KEYS={"next": "synthetic-rotation-key-one-0123456789"},
        ):
            funding = request_funding(
                actor_id=self.a.pk, reference="test:funding:next", amount_millimes=5000
            )
            self.approve(funding)
            current = self.issue(funding)
            self.assertEqual(PrepaidCode.objects.get(pk=current.voucher_id).hmac_key_id, "next")
            for issued in (old, current):
                received = redeem_prepaid_code(
                    account_id=account.pk,
                    authenticated_user_id=self.a.pk,
                    code=issued.code,
                )
                self.assertEqual(received.source_reference, str(issued.voucher_id))

    def test_invalid_denomination(self) -> None:
        with self.assertRaises(ValueError):
            self.request(1234)

    def test_permission_denied(self) -> None:
        with (
            patch("apps.wallet2.issuance.has_operational_capability", return_value=False),
            self.assertRaises(WalletUnavailable),
        ):
            self.request()
        self.assertFalse(VoucherFunding.objects.exists())

    @override_settings(WALLET2_ISSUANCE_ENABLED=False)
    def test_issuance_flag_off(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.request()
