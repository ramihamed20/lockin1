from datetime import timedelta
from io import StringIO
from unittest import skipUnless

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if POSTGRES_WALLET:
    from apps.payments.models import ManualRechargeSubmission, Payment

    from .models import Wallet, WalletEntry


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(**ACCOUNTING_SETTINGS)
class LegacyOverpaymentTests(AccountingFixture, TestCase):
    @classmethod
    def setUpTestData(cls) -> None:
        cls.create_records()
        cls.operator.is_superuser = True
        cls.operator.username = "legacy-overpayment-operator"
        cls.operator.save(update_fields=["is_superuser", "username"])
        cls.student.username = "legacy-overpayment-student"
        cls.student.save(update_fields=["username"])

    def test_dry_run_then_credit_exact_difference_once(self) -> None:
        self.fund_from_bank()
        purchase = self.buy()
        now = timezone.now()
        payment = Payment.objects.create(
            account=self.account,
            subscription_id=purchase.subscription_id,
            price=self.price,
            amount_minor=35000,
            currency="LYD",
            currency_exponent=3,
            method=Payment.Method.LIBYANA,
            status=Payment.Status.SUCCEEDED,
            idempotency_key="legacy-overpayment-test",
            price_snapshot={},
            initiated_at=now,
            succeeded_at=now,
        )
        ManualRechargeSubmission.objects.create(
            payment=payment,
            user=self.student,
            status="approved",
            reviewed_at=now,
            reviewed_by=self.operator,
            recharge_code_digest="a" * 64,
            recharge_code_last4="1234",
            recharge_code_ciphertext="synthetic",
            subscription_period_started_at=now,
            subscription_period_ends_at=now + timedelta(days=30),
        )
        args = [
            "--payment",
            str(payment.pk),
            "--username",
            "legacy-overpayment-student",
            "--actor",
            "legacy-overpayment-operator",
            "--received-millimes",
            "40000",
            "--evidence",
            "Synthetic confirmed collection",
        ]
        before = Wallet.objects.get(account=self.account).balance_millimes
        call_command("credit_legacy_overpayment", *args, stdout=StringIO())
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, before)
        for _ in range(2):
            call_command("credit_legacy_overpayment", *args, "--confirm", stdout=StringIO())
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, before + 5000)
        self.assertEqual(WalletEntry.objects.filter(source="overpayment").count(), 1)
        self.assertEqual(self.balances()["libyana_clearing"], -5000)
        payment.refresh_from_db()
        self.assertEqual(payment.amount_minor, 35000)
        self.assertEqual(payment.status, Payment.Status.SUCCEEDED)
        args[args.index("40000")] = "41000"
        with self.assertRaises(CommandError):
            call_command("credit_legacy_overpayment", *args, "--confirm", stdout=StringIO())
