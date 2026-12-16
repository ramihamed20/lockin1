from datetime import timedelta
from unittest import skipUnless
from uuid import uuid4

from django.apps import apps
from django.test import TestCase, override_settings
from django.utils import timezone

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if apps.is_installed("apps.wallet2"):
    from apps.audit.models import AuditRecord
    from apps.payments.models import ManualRechargeSubmission, Payment
    from apps.subscriptions.models import Subscription

    from .models import FundingReference, JournalEntry, PaymentOverpayment, Wallet, WalletEntry
    from .overpayments import approve_overpayment, request_overpayment
    from .services import WalletUnavailable


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(**{**ACCOUNTING_SETTINGS, "WALLET3_OVERPAYMENT_CREDITS_ENABLED": True})
class OverpaymentTests(AccountingFixture, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.create_records()
        now = timezone.now()
        cls.subscription = Subscription.objects.create(
            account=cls.account, plan_version=cls.price.plan_version, status="active",
            current_period_started_at=now, current_period_ends_at=now + timedelta(days=30),
        )
        cls.payment = Payment.objects.create(
            account=cls.account, subscription=cls.subscription, price=cls.price,
            amount_minor=35000, currency="LYD", currency_exponent=3,
            method="libyana", status="succeeded", idempotency_key="synthetic-legacy-1",
            price_snapshot={}, initiated_at=now, succeeded_at=now,
        )
        ManualRechargeSubmission.objects.create(
            payment=cls.payment, user=cls.student, recharge_code_ciphertext="",
            recharge_code_digest="a" * 64, recharge_code_last4="0000",
            status="approved", reviewed_at=now, reviewed_by=cls.operator,
            subscription_period_started_at=now,
            subscription_period_ends_at=now + timedelta(days=30),
        )

    def reserve(self, **overrides):
        return request_overpayment(**{
            "actor_id": self.operator.pk, "payment_id": self.payment.pk,
            "received_millimes": 40000, "reference": "libyana:synthetic-receipt-1",
            "reason": "Verified synthetic receipt", **overrides,
        })

    def test_credit_exact_difference_and_replay(self):
        row = self.reserve()
        self.assertEqual(self.reserve().pk, row.pk)
        self.assertFalse(WalletEntry.objects.exists())
        with self.assertRaises(WalletUnavailable):
            approve_overpayment(actor_id=self.operator.pk, overpayment_id=row.pk)
        entry = approve_overpayment(actor_id=self.approver.pk, overpayment_id=row.pk)
        self.assertEqual(entry.amount_millimes, 5000)
        self.assertEqual(entry.source, "overpayment")
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 5000)
        self.assertEqual(
            approve_overpayment(actor_id=self.approver.pk, overpayment_id=row.pk).pk,
            entry.pk,
        )
        self.assertEqual(WalletEntry.objects.count(), 1)
        self.assertEqual(JournalEntry.objects.filter(kind="overpayment", sealed=True).count(), 1)
        self.assertEqual(self.balances()["paid_wallet"], 5000)
        self.assertEqual(self.balances()["libyana_clearing"], -5000)
        self.assertEqual(AuditRecord.objects.filter(domain="wallet2", target_id=str(row.pk)).count(), 2)
        self.payment.refresh_from_db()
        self.subscription.refresh_from_db()
        self.assertEqual(self.payment.amount_minor, 35000)
        self.assertEqual(self.subscription.status, "active")

    def test_invalid_amount_and_existing_receipt_rejected(self):
        with self.assertRaises(ValueError):
            self.reserve(received_millimes=35000)
        FundingReference.objects.create(reference="libyana:synthetic-receipt-1", purpose="topup")
        with self.assertRaises(WalletUnavailable):
            self.reserve()
        self.assertFalse(PaymentOverpayment.objects.exists())

    def test_wrong_actor_and_frozen_wallet_rejected(self):
        row = self.reserve()
        Wallet.objects.create(account=self.account, frozen=True)
        with self.assertRaises(WalletUnavailable):
            approve_overpayment(actor_id=self.student.pk, overpayment_id=row.pk)
        with self.assertRaises(WalletUnavailable):
            approve_overpayment(actor_id=self.approver.pk, overpayment_id=row.pk)
        self.assertFalse(WalletEntry.objects.exists())

    def test_reject_mismatched_retry_and_missing_payment(self):
        self.reserve()
        with self.assertRaises(WalletUnavailable):
            self.reserve(received_millimes=45000)
        with self.assertRaises(Payment.DoesNotExist):
            self.reserve(payment_id=uuid4())

    @override_settings(WALLET3_OVERPAYMENT_CREDITS_ENABLED=False)
    def test_default_off(self):
        with self.assertRaises(WalletUnavailable):
            self.reserve()
