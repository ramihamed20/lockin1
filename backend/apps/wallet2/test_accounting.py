from __future__ import annotations

from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from typing import TYPE_CHECKING, Any, TypeVar
from unittest import skipUnless
from unittest.mock import patch
from uuid import UUID, uuid4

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
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.accounts.policies import USER_POLICY_VERSION

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.audit.models import AuditRecord
    from apps.education.models import StudentCohort
    from apps.entitlements.services import entitlement_decision
    from apps.invoices.models import Invoice
    from apps.invoices.services import apply_invoice_refund
    from apps.notifications.models import Notification
    from apps.payments.installments import installment_snapshot
    from apps.payments.models import Payment
    from apps.product_catalog.models import Plan, PlanVersion, Price, Product
    from apps.refunds.claim_services import create_claim, review_claim
    from apps.refunds.models import RefundClaim
    from apps.refunds.policy import activation_at
    from apps.subscriptions.models import Subscription, SubscriptionAccount
    from platform_core.production.database import apply_runtime_grants

    from .accounting import accounting_snapshot, post_event
    from .checkout import CheckoutResult, purchase_subscription
    from .installment_checkout import pay_next_installment
    from .issuance import approve_funding, issue_voucher, request_funding
    from .models import (
        JournalEntry,
        JournalLine,
        LedgerAccount,
        TransferTopup,
        Wallet,
        WalletEntry,
    )
    from .refunds import (
        complete_wallet_refund,
        consent_to_wallet_refund,
        withdraw_wallet_refund_consent,
    )
    from .services import InvalidCode, WalletUnavailable, redeem_prepaid_code
    from .transfers import approve_transfer, request_topup, review_transfer

if TYPE_CHECKING:
    from unittest import TestCase as _FixtureBase
else:
    _FixtureBase = object

_T = TypeVar("_T")
_R = TypeVar("_R")

ACCOUNTING_SETTINGS: dict[str, Any] = {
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


class AccountingFixture(_FixtureBase):
    student: User
    account: SubscriptionAccount
    operator: User
    approver: User
    plan: Plan
    price: Price

    @classmethod
    def create_records(cls) -> None:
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

    def fund_from_bank(self) -> TransferTopup:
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

    def buy(self, key: str = "synthetic-purchase-123") -> CheckoutResult:
        return purchase_subscription(
            authenticated_user_id=self.student.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=25000,
            idempotency_key=key,
        )

    def balances(self) -> dict[str, int]:
        snapshot = accounting_snapshot()
        self.assertTrue(snapshot.reconciled)
        return {
            row.code: row.credit_millimes - row.debit_millimes for row in snapshot.trial_balance
        }

    def approve_wallet_claim(self, payment_id: UUID) -> RefundClaim:
        claim, _ = create_claim(
            payment_id=payment_id,
            user=self.student,
            actor=self.student,
            kind="voluntary",
            remedy="refund",
            reason="Synthetic claim",
            receiver_phone="",
            idempotency_key="synthetic-claim-123",
        )
        return review_claim(
            claim_id=claim.pk,
            actor=self.operator,
            action="approve",
            reason="Synthetic review",
        )

    def settle_wallet_claim(self, claim: RefundClaim) -> WalletEntry:
        if claim.approved_amount_minor is None:
            self.fail("Expected approved_amount_minor to be set.")
        consent_to_wallet_refund(
            claim_id=claim.pk,
            authenticated_user_id=self.student.pk,
            approved_amount_minor=claim.approved_amount_minor,
        )
        return complete_wallet_refund(
            claim_id=claim.pk,
            actor_id=self.approver.pk,
            reason="Synthetic settlement",
        )


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(**ACCOUNTING_SETTINGS)
class AccountingTests(AccountingFixture, TestCase):
    @classmethod
    def setUpTestData(cls) -> None:
        cls.create_records()

    @override_settings(
        WALLET2_STUDENT_API_ENABLED=True,
        WALLET2_LIBYANA_DEMO_CARDS_ENABLED=False,
    )
    def test_checkout_offers_visible_without_wallet(self) -> None:
        self.assertFalse(Wallet.objects.filter(account=self.account).exists())
        client = APIClient()
        client.force_authenticate(self.student)
        response = client.get("/api/v1/wallet-pilot")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["can_purchase"])
        self.assertEqual(payload["balance_millimes"], "0")
        self.assertTrue(
            any(quote["price_id"] == str(self.price.pk) for quote in payload["checkout_quotes"])
        )
        self.assertFalse(Wallet.objects.filter(account=self.account).exists())
        with override_settings(WALLET2_CHECKOUT_ENABLED=False):
            disabled = client.get("/api/v1/wallet-pilot").json()
        self.assertFalse(disabled["can_purchase"])
        self.assertEqual(disabled["checkout_quotes"], [])

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_renewal_refund_removes_only_new_period_at_settlement(self) -> None:
        self.fund_from_bank()
        original = self.buy()
        sub = Subscription.objects.get(pk=original.subscription_id)
        original_end = sub.current_period_ends_at
        if original_end is None:
            self.fail("Expected subscription current_period_ends_at to be set.")
        original_start = sub.current_period_started_at
        with patch("django.utils.timezone.now", return_value=original_end - timedelta(days=3)):
            renewal = purchase_subscription(
                authenticated_user_id=self.student.pk,
                plan_id=self.plan.pk,
                quoted_price_id=self.price.pk,
                quoted_millimes=25000,
                idempotency_key="synthetic-renewal-123",
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
            )
            renewal_payment = Payment.objects.get(pk=renewal.payment_id)
            self.assertEqual(activation_at(renewal_payment), original_end)
            prior_access = renewal_payment.price_snapshot.pop("wallet2_previous_access")
            self.assertEqual(prior_access["ends_at"], original_end.isoformat())
            # A renewal recorded before this release still has its paid segment and invoice.
            renewal_payment.save(update_fields=["price_snapshot"])
            sub.refresh_from_db()
            extended_end = sub.current_period_ends_at
            claim = self.approve_wallet_claim(renewal.payment_id)
            sub.refresh_from_db()
            self.assertEqual(sub.current_period_ends_at, extended_end)
            with (
                patch("apps.wallet2.refunds.apply_invoice_refund", side_effect=RuntimeError),
                self.assertRaises(RuntimeError),
            ):
                self.settle_wallet_claim(claim)
            sub.refresh_from_db()
            self.assertEqual(sub.current_period_ends_at, extended_end)
            self.assertEqual(self.balances()["paid_wallet"], 0)
            credit = self.settle_wallet_claim(claim)
            self.assertEqual(self.settle_wallet_claim(claim).pk, credit.pk)
        sub.refresh_from_db()
        self.assertEqual(sub.status, Subscription.Status.ACTIVE)
        self.assertEqual(
            (sub.current_period_started_at, sub.current_period_ends_at),
            (original_start, original_end),
        )
        self.assertEqual(Invoice.objects.get(pk=original.invoice_id).amount_refunded_minor, 0)
        self.assertEqual(Invoice.objects.get(pk=renewal.invoice_id).amount_refunded_minor, 25000)
        self.assertEqual(self.balances()["deferred_subscription"], 25000)

    @override_settings(WALLET2_UPGRADES_ENABLED=True)
    def test_upgrade_refund_restores_questions_entitlements(self) -> None:
        from apps.payments.questions_upgrades import UPGRADE_BY_SOURCE

        rule = UPGRADE_BY_SOURCE["tripoli_y2_questions_pre"]
        moment = rule.period_ends_at - timedelta(days=30)
        self.student.cohort = StudentCohort.objects.get(
            program__code="dentistry-tripoli", code="year-2"
        )
        self.student.save(update_fields=["cohort"])
        source_plan = Plan.objects.get(code=rule.source_plan_code)
        source_price = Price.objects.get(plan_version=source_plan.current_version, status="active")
        upgrade_price = Price.objects.select_related("plan_version").get(
            eligibility=rule.price_eligibility,
            status="active",
        )
        with patch("django.utils.timezone.now", return_value=moment):
            self.fund_from_bank()
            original = purchase_subscription(
                authenticated_user_id=self.student.pk,
                plan_id=source_plan.pk,
                quoted_price_id=source_price.pk,
                quoted_millimes=rule.already_paid_minor,
                idempotency_key="synthetic-questions-base",
            )
        sub = Subscription.objects.get(pk=original.subscription_id)
        with patch("django.utils.timezone.now", return_value=moment + timedelta(days=1)):
            upgrade = purchase_subscription(
                authenticated_user_id=self.student.pk,
                plan_id=upgrade_price.plan_version.plan_id,
                quoted_price_id=upgrade_price.pk,
                quoted_millimes=rule.difference_minor,
                idempotency_key="synthetic-upgrade-123",
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
                upgrade=True,
            )
            claim = self.approve_wallet_claim(upgrade.payment_id)
            self.assertTrue(
                entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
            )
            self.settle_wallet_claim(claim)
            self.assertFalse(
                entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
            )
            self.assertTrue(
                entitlement_decision(user=self.student, entitlement_code="questions.access").allowed
            )
        sub.refresh_from_db()
        self.assertEqual(sub.plan_version_id, source_plan.current_version_id)
        self.assertEqual(sub.current_period_ends_at, rule.period_ends_at)
        self.assertEqual(Invoice.objects.get(pk=original.invoice_id).amount_refunded_minor, 0)
        self.assertEqual(self.balances()["deferred_subscription"], rule.already_paid_minor)

    @override_settings(WALLET2_STUDENT_API_ENABLED=True, WALLET2_ADMIN_API_ENABLED=True)
    def test_owner_can_withdraw_and_grant_refund_consent_again(self) -> None:
        self.fund_from_bank()
        purchase = self.buy()
        claim = self.approve_wallet_claim(purchase.payment_id)
        received_at = claim.received_at
        student_client = APIClient()
        student_client.force_authenticate(self.student)
        admin_client = APIClient()
        admin_client.force_authenticate(self.approver)
        OperationalCapabilityAssignment.objects.create(
            user=self.approver,
            capability_id="payments.view",
        )
        path = "/api/v1/wallet-pilot"
        consent_body = {
            "action": "consent_refund",
            "claim_id": str(claim.pk),
            "approved_amount_minor": "25000",
            "consent_to_wallet": True,
        }
        self.assertEqual(student_client.post(path, consent_body, format="json").status_code, 200)
        self.assertTrue(student_client.get(path).json()["refund_claims"][0]["consented"])
        self.assertEqual(
            len(admin_client.get("/api/v1/wallet-admin-pilot").json()["refund_claims"]),
            1,
        )
        withdrawal = {"action": "withdraw_refund_consent", "claim_id": str(claim.pk)}
        for _ in range(2):
            response = student_client.post(path, withdrawal, format="json")
            self.assertEqual(response.status_code, 200)
            self.assertIs(response.json()["accepted"], False)
        self.assertFalse(student_client.get(path).json()["refund_claims"][0]["consented"])
        self.assertEqual(admin_client.get("/api/v1/wallet-admin-pilot").json()["refund_claims"], [])
        with self.assertRaises(WalletUnavailable):
            complete_wallet_refund(
                claim_id=claim.pk,
                actor_id=self.approver.pk,
                reason="Synthetic settlement",
            )
        claim.refresh_from_db()
        self.assertEqual(claim.received_at, received_at)
        self.assertEqual(claim.status, "approved")
        self.assertEqual(self.balances()["paid_wallet"], 25000)

        self.settle_wallet_claim(claim)
        self.assertEqual(
            student_client.post(path, withdrawal, format="json").status_code,
            400,
        )
        self.assertEqual(self.balances()["paid_wallet"], 50000)
        self.assertCountEqual(
            AuditRecord.objects.filter(
                target_id=str(claim.pk),
                action__startswith="wallet2.refund_consent_",
            ).values_list("action", flat=True),
            [
                "wallet2.refund_consent_granted",
                "wallet2.refund_consent_withdrawn",
                "wallet2.refund_consent_granted",
            ],
        )

    @override_settings(
        WALLET2_INSTALLMENTS_ENABLED=True,
        ACCOUNT_POLICY_VERSION=USER_POLICY_VERSION,
        USER_POLICY_EFFECTIVE_AT="2026-01-01T00:00:00Z",
    )
    def test_partial_installment_refund_is_atomic_and_ends_remaining_schedule(self) -> None:
        self.student.policy_version = USER_POLICY_VERSION
        self.student.save(update_fields=["policy_version"])
        now = timezone.now()
        version = self.price.plan_version
        version.terms = {"fixed_period_ends_at": (now + timedelta(days=120)).isoformat()}
        version.save(update_fields=["terms"])
        self.price.installment_amounts_minor = [10000, 10000, 5000]
        self.price.save(update_fields=["installment_amounts_minor"])
        self.fund_from_bank()
        first = purchase_subscription(
            authenticated_user_id=self.student.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=10000,
            idempotency_key="synthetic-installment-first",
            pay_in_installments=True,
            expected_schedule_millimes=["10000", "10000", "5000"],
        )
        agreement = Payment.objects.get(pk=first.payment_id).installment_agreement
        if agreement is None:
            self.fail("Expected installment agreement to be created.")
        second = pay_next_installment(
            authenticated_user_id=self.student.pk,
            agreement_id=agreement.pk,
            expected_number=2,
            quoted_millimes=10000,
            idempotency_key="synthetic-installment-next",
        )

        calls = 0

        def fail_second_invoice(**kwargs: Any) -> Invoice:
            nonlocal calls
            if calls:
                raise RuntimeError("Second invoice failure")
            calls += 1
            return apply_invoice_refund(**kwargs)

        with patch("django.utils.timezone.now", return_value=now + timedelta(days=12)):
            claim = self.approve_wallet_claim(first.payment_id)
            self.assertEqual(claim.approved_amount_minor, 10000)
            self.assertEqual(installment_snapshot(agreement).next_amount_minor, 5000)
            with (
                patch("apps.wallet2.refunds.apply_invoice_refund", side_effect=fail_second_invoice),
                self.assertRaises(RuntimeError),
            ):
                self.settle_wallet_claim(claim)
            self.assertEqual(self.balances()["paid_wallet"], 30000)
            self.assertEqual(installment_snapshot(agreement).next_amount_minor, 5000)
            self.assertFalse(JournalEntry.objects.filter(kind="refund").exists())
            entry = self.settle_wallet_claim(claim)
            self.assertEqual(self.settle_wallet_claim(claim).pk, entry.pk)
            agreement.refresh_from_db()
            self.assertIsNone(installment_snapshot(agreement).next_amount_minor)
        self.assertEqual(agreement.status, "cancelled")
        self.assertEqual(agreement.installment_amounts_minor, [10000, 10000, 5000])
        self.assertEqual(Subscription.objects.get(pk=first.subscription_id).status, "cancelled")
        self.assertEqual(Invoice.objects.get(pk=first.invoice_id).amount_refunded_minor, 5000)
        self.assertEqual(Invoice.objects.get(pk=second.invoice_id).amount_refunded_minor, 5000)
        self.assertEqual(JournalEntry.objects.filter(kind="refund").count(), 2)
        self.assertEqual(self.balances()["paid_wallet"], 40000)

    def test_reviewed_transfer_purchase_replay_and_consented_reversal(self) -> None:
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
        args: dict[str, Any] = {
            "claim_id": claim.pk,
            "actor_id": self.approver.pk,
            "reason": "Synthetic settlement",
        }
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

    def test_voucher_liability_moves_to_wallet_on_redemption(self) -> None:
        funding = request_funding(
            actor_id=self.operator.pk,
            reference="synthetic:voucher:1",
            amount_millimes=10000,
        )
        approve_funding(actor_id=self.approver.pk, funding_id=funding.pk)
        issued = issue_voucher(actor_id=self.operator.pk, funding_id=funding.pk)
        self.assertEqual(self.balances()["vouchers"], 10000)
        args: dict[str, Any] = {
            "account_id": self.account.pk,
            "authenticated_user_id": self.student.pk,
            "code": issued.code,
        }
        self.assertEqual(redeem_prepaid_code(**args).pk, redeem_prepaid_code(**args).pk)
        self.assertEqual(JournalEntry.objects.count(), 2)
        self.assertEqual(self.balances()["paid_wallet"], 10000)
        self.assertEqual(self.balances()["vouchers"], 0)

    def test_journal_guards_enforce_balanced_immutable_entries(self) -> None:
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

    def test_missing_source_or_legacy_history_rolls_back_checkout(self) -> None:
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

    def test_runtime_cannot_append_unpaired_entry_or_write_journal_tables(self) -> None:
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
            with connection.cursor() as cursor:
                cursor.execute("""SELECT
                    NOT has_table_privilege(current_user, 'wallet2_bankrefundevidence', 'INSERT'),
                    NOT has_table_privilege(current_user, 'wallet2_bankrefundevidence', 'UPDATE'),
                    has_function_privilege(
                        current_user, 'wallet3_post_bank_refund(uuid)', 'EXECUTE'
                    )
                """)
                self.assertEqual(cursor.fetchone(), (True, True, True))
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

    def test_invoice_and_access_failures_rollback_checkout(self) -> None:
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
    def setUp(self) -> None:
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

    def race(self, attempt: Callable[[_T], _R], values: Iterable[_T]) -> list[_R]:
        barrier = Barrier(2)

        def worker(value: _T) -> _R:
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

    def test_competing_checkouts_and_cross_account_redemptions(self) -> None:
        self.fund_from_bank()

        def purchase(key: str) -> CheckoutResult | None:
            try:
                return self.buy(key)
            except WalletUnavailable:
                return None

        keys = ("account-race-first", "account-race-second")
        payments = self.race(purchase, keys)
        self.assertEqual(sum(result is not None for result in payments), 1)
        winner = next(index for index, result in enumerate(payments) if result is not None)
        winner_result = payments[winner]
        if winner_result is None:
            self.fail("Expected a winning checkout result.")
        self.assertEqual(self.buy(keys[winner]).payment_id, winner_result.payment_id)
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

        def redemption(account: SubscriptionAccount) -> WalletEntry | None:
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

    def test_withdrawal_and_settlement_cannot_both_commit(self) -> None:
        self.fund_from_bank()
        purchase = self.buy()
        claim = self.approve_wallet_claim(purchase.payment_id)
        consent_to_wallet_refund(
            claim_id=claim.pk,
            authenticated_user_id=self.student.pk,
            approved_amount_minor=25000,
        )

        def attempt(operation: str) -> bool:
            try:
                if operation == "withdraw":
                    withdraw_wallet_refund_consent(
                        claim_id=claim.pk,
                        authenticated_user_id=self.student.pk,
                    )
                else:
                    complete_wallet_refund(
                        claim_id=claim.pk,
                        actor_id=self.approver.pk,
                        reason="Synthetic concurrent settlement",
                    )
            except WalletUnavailable:
                return False
            return True

        results = self.race(attempt, ("withdraw", "settle"))
        self.assertEqual(sum(results), 1)
        claim.refresh_from_db()
        self.assertEqual(claim.status, "approved" if results[0] else "completed")
        self.assertEqual(JournalEntry.objects.filter(kind="refund").count(), int(results[1]))
        self.assertEqual(self.balances()["paid_wallet"], 25000 if results[0] else 50000)
