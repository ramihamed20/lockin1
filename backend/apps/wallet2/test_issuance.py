"""Opt-in database tests; permission boundary mocked explicitly."""
from unittest import skipUnless
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

if apps.is_installed("apps.wallet2"):
    from .issuance import approve_funding, issue_voucher, request_funding
    from .models import PrepaidCode, VoucherFunding
    from .services import WalletUnavailable, code_digest


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot is not installed")
@override_settings(
    WALLET2_ENABLED=True,
    WALLET2_ISSUANCE_ENABLED=True,
    WALLET2_CODE_HMAC_KEY="isolated-tests-only-key-0123456789",
)
class VoucherIssuanceTests(TestCase):
    def setUp(self):
        users = get_user_model().objects
        self.a = users.create_user(email="issuer-a@example.test", full_name="Issuer")
        self.b = users.create_user(email="issuer-b@example.test", full_name="Reviewer")
        self.permission = patch("apps.wallet2.issuance.has_operational_capability", return_value=True)
        self.permission.start()
        self.addCleanup(self.permission.stop)

    def request(self, amount=25000):
        return request_funding(actor_id=self.a.pk, reference="test:funding:1", amount_millimes=amount)

    def approve(self, funding):
        return approve_funding(actor_id=self.b.pk, funding_id=funding.pk)

    def issue(self, funding):
        return issue_voucher(actor_id=self.a.pk, funding_id=funding.pk)

    def test_happy_path_and_one_time_secret(self):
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

    def test_self_approval_rejected(self):
        funding = self.request()
        with self.assertRaises(WalletUnavailable):
            approve_funding(actor_id=self.a.pk, funding_id=funding.pk)

    def test_unapproved_issuance_rejected(self):
        with self.assertRaises(WalletUnavailable):
            self.issue(self.request())
        self.assertFalse(PrepaidCode.objects.exists())

    def test_funding_reference_replay(self):
        funding = self.request()
        self.assertEqual(self.request().pk, funding.pk)
        with self.assertRaises(ValueError):
            self.request(50000)
        self.assertEqual(VoucherFunding.objects.count(), 1)

    def test_invalid_denomination(self):
        with self.assertRaises(ValueError):
            self.request(1234)

    def test_permission_denied(self):
        with patch("apps.wallet2.issuance.has_operational_capability", return_value=False):
            with self.assertRaises(WalletUnavailable):
                self.request()
        self.assertFalse(VoucherFunding.objects.exists())

    @override_settings(WALLET2_ISSUANCE_ENABLED=False)
    def test_issuance_flag_off(self):
        with self.assertRaises(WalletUnavailable):
            self.request()
