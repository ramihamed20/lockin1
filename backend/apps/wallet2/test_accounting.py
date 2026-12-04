from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import (
    IntegrityError,
    ProgrammingError,
    close_old_connections,
    connection,
    transaction,
)
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.invoices.models import Invoice
    from apps.notifications.models import Notification
    from apps.payments.models import Payment
    from apps.product_catalog.models import Plan, PlanVersion, Price, Product
    from apps.refunds.claim_services import create_claim, review_claim
    from apps.subscriptions.models import SubscriptionAccount
    from platform_core.production.database import apply_runtime_grants

    from .accounting import accounting_snapshot, post_event
    from .checkout import purchase_subscription
    from .issuance import approve_funding, issue_voucher, request_funding
    from .models import JournalEntry, JournalLine, LedgerAccount, Wallet, WalletEntry
    from .refunds import complete_wallet_refund, consent_to_wallet_refund
    from .services import InvalidCode, WalletUnavailable, redeem_prepaid_code
    from .transfers import approve_transfer, request_topup, review_transfer


ACCOUNTING_SETTINGS = {
    "WALLET2_ENABLED": True,
    "WALLET2_CHECKOUT_ENABLED": True,
    "WALLET2_TRANSFERS_ENABLED": True,
    "WALLET2_ISSUANCE_ENABLED": True,
    "WALLET2_REFUNDS_ENABLED": True,
    "WALLET2_CODE_HMAC_KEY": "isolated-accounting-tests-only-0123456789",  # noqa: S105
    "WALLET3_LEDGER_ENABLED": True,
    "WALLET3_NOTIFICATIONS_ENABLED": True,
}
POSTGRES_WALLET = apps.is_installed("apps.wallet2") and connection.vendor == "postgresql"


class AccountingFixture:
    @classmethod
    def create_records(cls):
        now = timezone.now()
        users = get_user_model().objects
        cls.student = users.create_user(
            email="accounting-student@example.test",
            full_name="Student",
            email_verified_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
            policy_accepted_at=now,
        )
        cls.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=cls.student,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": cls.student.full_name},
        )
        cls.operator = users.create_user(email="accounting-op@example.test", full_name="Operator")
        cls.approver = users.create_user(
            email="accounting-review@example.test",
            full_name="Reviewer",
        )
        capability, _ = OperationalCapability.objects.get_or_create(
            pk="payments.manage",
            defaults={"name": "Manage payments", "description": ""},
        )
        for actor in (cls.operator, cls.approver):
            OperationalCapabilityAssignment.objects.create(user=actor, capability=capability)
        product = Product.objects.create(code="accounting-test", title="Test", status="active")
        cls.plan = Plan.objects.create(product=product, code="accounting-plan", status="active")
        version = PlanVersion.objects.create(
            plan=cls.plan,
            version=1,
            title="Test",
            published_at=now - timedelta(seconds=1),
        )
        cls.plan.current_version = version
        cls.plan.save(update_fields=["current_version"])
        cls.price = Price.objects.create(
            plan_version=version,
            code="accounting-price",
            amount_minor=25000,
            currency="LYD",
            currency_exponent=3,
            interval=Price.Interval.MONTH,
            status="active",
            published_at=now - timedelta(seconds=1),
        )

    def fund_from_bank(self):
        topup = request_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            channel="bank",
            amount_millimes=50000,
            idempotency_key="synthetic-bank-123",
        )
        review_transfer(
            actor_id=self.operator.pk,
            topup_id=topup.pk,
            reference="bank:synthetic:1",
            confirmed_amount_millimes=50000,
        )
        approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        return topup

    def buy(self, key="synthetic-purchase-123"):
        return purchase_subscription(
            authenticated_user_id=self.student.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=25000,
            idempotency_key=key,
        )

    def balances(self):
        snapshot = accounting_snapshot()
        self.assertTrue(snapshot.reconciled)
        return {
            row.code: row.credit_millimes - row.debit_millimes for row in snapshot.trial_balance
        }


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(**ACCOUNTING_SETTINGS)
class AccountingTests(AccountingFixture, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.create_records()

    def test_reviewed_transfer_purchase_replay_and_consented_reversal(self):
        topup = self.fund_from_bank()
        post_event(JournalEntry.Kind.TRANSFER, topup.pk)
        result = self.buy()
        self.assertEqual(self.buy().payment_id, result.payment_id)
        self.assertEqual(JournalEntry.objects.count(), 2)
        purchase = JournalEntry.objects.get(kind="purchase")
        totals = self.balances()
        self.assertEqual(totals["paid_wallet"], 25000)
        self.assertEqual(totals["deferred_subscription"], 25000)
        self.assertEqual(totals["subscription_revenue"], 0)
        self.assertEqual(totals["bank_clearing"], -50000)

        claim, _ = create_claim(
            payment_id=result.payment_id,
            user=self.student,
            actor=self.student,
            kind="voluntary",
            remedy="refund",
            reason="Synthetic claim",
            receiver_phone="",
            idempotency_key="synthetic-claim-123",
        )
        review_claim(
            claim_id=claim.pk,
            actor=self.operator,
            action="approve",
            reason="Synthetic review",
        )
        consent_to_wallet_refund(
            claim_id=claim.pk,
            authenticated_user_id=self.student.pk,
            approved_amount_minor=25000,
        )
        args = dict(claim_id=claim.pk, actor_id=self.approver.pk, reason="Synthetic settlement")
        credit = complete_wallet_refund(**args)
        self.assertEqual(complete_wallet_refund(**args).pk, credit.pk)
        refund = JournalEntry.objects.get(kind="refund")
        self.assertEqual(refund.reverses_id, purchase.pk)
        self.assertEqual(refund.wallet_entry_id, credit.pk)
        self.assertEqual(self.balances()["deferred_subscription"], 0)
        self.assertEqual(self.balances()["paid_wallet"], 50000)
        self.assertEqual(Invoice.objects.get(pk=result.invoice_id).amount_refunded_minor, 25000)
        self.assertCountEqual(
            Notification.objects.filter(
                recipient=self.student, template_key__startswith="wallet3."
            ).values_list("template_key", flat=True),
            (
                "wallet3.topup_requested",
                "wallet3.topup_credited",
                "wallet3.purchase",
                "wallet3.refund",
            ),
        )

    def test_voucher_liability_moves_to_wallet_on_redemption(self):
        funding = request_funding(
            actor_id=self.operator.pk,
            reference="synthetic:voucher:1",
            amount_millimes=10000,
        )
        approve_funding(actor_id=self.approver.pk, funding_id=funding.pk)
        issued = issue_voucher(actor_id=self.operator.pk, funding_id=funding.pk)
        self.assertEqual(self.balances()["vouchers"], 10000)
        args = dict(
            account_id=self.account.pk, authenticated_user_id=self.student.pk, code=issued.code
        )
        self.assertEqual(redeem_prepaid_code(**args).pk, redeem_prepaid_code(**args).pk)
        self.assertEqual(JournalEntry.objects.count(), 2)
        self.assertEqual(self.balances()["paid_wallet"], 10000)
        self.assertEqual(self.balances()["vouchers"], 0)

    def test_journal_guards_enforce_balanced_immutable_entries(self):
        self.fund_from_bank()
        journal = JournalEntry.objects.get()
        with self.assertRaises(IntegrityError), transaction.atomic():
            JournalEntry.objects.filter(pk=journal.pk).update(sealed=False)
        with self.assertRaises(IntegrityError), transaction.atomic():
            JournalLine.objects.filter(entry=journal, side="D").update(amount_millimes=1)
        with self.assertRaises(IntegrityError), transaction.atomic():
            JournalLine.objects.filter(entry=journal, side="D").delete()
        with self.assertRaises(IntegrityError), transaction.atomic():
            JournalLine.objects.create(
                entry=journal,
                account_id="vouchers",
                side="C",
                amount_millimes=1,
            )
        with self.assertRaises(IntegrityError), transaction.atomic():
            draft = JournalEntry.objects.create(kind="voucher_issue", source_id=uuid4())
            JournalLine.objects.create(
                entry=draft, account_id="vouchers", side="C", amount_millimes=10
            )
            JournalLine.objects.create(
                entry=draft, account_id="bank_clearing", side="D", amount_millimes=9
            )
            JournalEntry.objects.filter(pk=draft.pk).update(sealed=True)
        with self.assertRaises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
            JournalEntry.objects.create(kind="voucher_issue", source_id=uuid4())
            cursor.execute("SET CONSTRAINTS wallet3_journal_sealed IMMEDIATE")
        self.assertEqual(JournalEntry.objects.count(), 1)
        self.assertEqual(JournalLine.objects.count(), 2)

    def test_missing_source_or_legacy_history_rolls_back_checkout(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            post_event(JournalEntry.Kind.TRANSFER, uuid4())
        wallet = Wallet.objects.create(account=self.account, balance_millimes=50000)
        WalletEntry.objects.create(
            wallet=wallet,
            direction="credit",
            source="transfer",
            source_reference="legacy-synthetic",
            amount_millimes=50000,
            balance_after_millimes=50000,
        )
        with self.assertRaises(IntegrityError):
            self.buy()
        self.assertFalse(Payment.objects.exists())
        self.assertFalse(JournalEntry.objects.exists())
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 50000)
        self.assertEqual(accounting_snapshot().unaccounted_wallet_entries, 1)

    def test_runtime_cannot_append_unpaired_entry_or_write_journal_tables(self):
        self.fund_from_bank()
        wallet = Wallet.objects.get(account=self.account)
        role = f"test_wallet3_{uuid4().hex}"
        quoted_role = connection.ops.quote_name(role)
        with connection.cursor() as cursor:
            cursor.execute(f"CREATE ROLE {quoted_role} NOLOGIN")
        apply_runtime_grants(connection=connection, runtime_role=role)
        with connection.cursor() as cursor:
            cursor.execute(f"SET LOCAL ROLE {quoted_role}")
        try:
            with self.assertRaises(ProgrammingError), transaction.atomic():
                JournalEntry.objects.create(kind="voucher_issue", source_id=uuid4())
            with (
                self.assertRaises(IntegrityError),
                transaction.atomic(),
                connection.cursor() as cursor,
            ):
                WalletEntry.objects.create(
                    wallet=wallet,
                    direction="credit",
                    source="transfer",
                    source_reference="unpaired-synthetic",
                    amount_millimes=1000,
                    balance_after_millimes=51000,
                )
                Wallet.objects.filter(pk=wallet.pk).update(balance_millimes=51000)
                cursor.execute("SET CONSTRAINTS wallet3_wallet_entry_paired IMMEDIATE")
        finally:
            with connection.cursor() as cursor:
                cursor.execute("RESET ROLE")
        self.assertEqual(self.balances()["paid_wallet"], 50000)

    def test_invoice_and_access_failures_rollback_checkout(self):
        self.fund_from_bank()
        for operation in ("issue_paid_invoice", "transition_subscription"):
            with self.subTest(operation=operation):
                with (
                    patch(
                        f"apps.wallet2.checkout.{operation}", side_effect=RuntimeError("failure")
                    ),
                    self.assertRaises(RuntimeError),
                ):
                    self.buy()
                self.assertFalse(Payment.objects.exists())
                self.assertFalse(JournalEntry.objects.filter(kind="purchase").exists())
                self.assertEqual(self.balances()["paid_wallet"], 50000)


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(**ACCOUNTING_SETTINGS)
class AccountingRaceTests(AccountingFixture, TransactionTestCase):
    def setUp(self):
        self.create_records()
        # TransactionTestCase flushes seed data from preceding test cases.
        for code, kind in (
            ("paid_wallet", "liability"),
            ("vouchers", "liability"),
            ("deferred_subscription", "liability"),
            ("bank_clearing", "asset"),
            ("voucher_clearing", "asset"),
        ):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})

    def race(self, attempt, values):
        barrier = Barrier(2)

        def worker(value):
            close_old_connections()
            try:
                with connection.cursor() as cursor:
                    cursor.execute("SET lock_timeout = '5s'")
                barrier.wait(timeout=10)
                return attempt(value)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(worker, values))

    def test_competing_checkouts_and_cross_account_redemptions(self):
        self.fund_from_bank()

        def purchase(key):
            try:
                return self.buy(key)
            except WalletUnavailable:
                return None

        keys = ("account-race-first", "account-race-second")
        payments = self.race(purchase, keys)
        self.assertEqual(sum(result is not None for result in payments), 1)
        winner = next(index for index, result in enumerate(payments) if result is not None)
        self.assertEqual(self.buy(keys[winner]).payment_id, payments[winner].payment_id)
        self.assertEqual(Invoice.objects.count(), 1)
        self.assertEqual(self.balances()["paid_wallet"], 25000)

        other = get_user_model().objects.create_user(
            email="accounting-second@example.test",
            full_name="Second student",
        )
        other_account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=other,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": other.full_name},
        )
        funding = request_funding(
            actor_id=self.operator.pk,
            reference="synthetic:voucher:race",
            amount_millimes=10000,
        )
        approve_funding(actor_id=self.approver.pk, funding_id=funding.pk)
        issued = issue_voucher(actor_id=self.operator.pk, funding_id=funding.pk)

        def redemption(account):
            try:
                return redeem_prepaid_code(
                    account_id=account.pk,
                    authenticated_user_id=account.primary_user_id,
                    code=issued.code,
                )
            except InvalidCode:
                return None

        redemptions = self.race(redemption, (self.account, other_account))
        self.assertEqual(sum(entry is not None for entry in redemptions), 1)
        self.assertEqual(JournalEntry.objects.filter(kind="voucher_redeem").count(), 1)
        self.assertEqual(self.balances()["paid_wallet"], 35000)
