from __future__ import annotations

import json
from datetime import timedelta
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest import skipUnless
from unittest.mock import patch
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.core.management import call_command
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if POSTGRES_WALLET:
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.invoices.models import Invoice
    from apps.payments.models import Payment
    from apps.refunds.claim_services import create_claim, review_claim
    from apps.refunds.models import Refund, RefundClaim
    from apps.subscriptions.models import Subscription

    from .bank_refund_evidence import import_bank_refund_evidence
    from .bank_refunds import complete_bank_refund, select_bank_refund
    from .checkout import CheckoutResult, purchase_subscription
    from .models import BankRefundEvidence, JournalEntry, Wallet, WalletEntry, WalletRefundConsent
    from .refunds import complete_wallet_refund, consent_to_wallet_refund
    from .services import WalletUnavailable
    from .settlements import StatementRejected


FIXTURE_PASSWORD = "synthetic-bank-only-password"  # noqa: S105


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL wallet migrations")
@override_settings(
    **ACCOUNTING_SETTINGS,
    WALLET2_ADMIN_API_ENABLED=True,
    WALLET2_STUDENT_API_ENABLED=True,
    WALLET3_BANK_REFUNDS_ENABLED=True,
)
class BankRefundTests(AccountingFixture, TestCase):
    signer: Ed25519PrivateKey
    destination: UUID
    key_id: str
    payment: CheckoutResult
    claim: RefundClaim
    refund: Refund

    @classmethod
    def setUpTestData(cls) -> None:
        cls.create_records()
        cls.approver.set_password(FIXTURE_PASSWORD)
        cls.approver.save(update_fields=["password"])
        view, _ = OperationalCapability.objects.get_or_create(
            pk="payments.view",
            defaults={"name": "View payments", "description": ""},
        )
        OperationalCapabilityAssignment.objects.create(user=cls.approver, capability=view)

    def setUp(self) -> None:
        self.signer = Ed25519PrivateKey.generate()
        self.destination = uuid4()
        self.key_id = "synthetic-refunds"
        keys = self.settings(
            WALLET3_BANK_REFUND_KEYS={
                self.key_id: self.signer.public_key().public_bytes_raw().hex(),
            }
        )
        keys.enable()
        self.addCleanup(keys.disable)
        self.fund_from_bank()
        self.payment = self.buy()

    def approve_purchase(self) -> None:
        self.claim = self.approve_wallet_claim(self.payment.payment_id)
        self.refund = Refund.objects.get(payment_id=self.payment.payment_id)

    def select_destination(self) -> WalletRefundConsent:
        if self.claim.approved_amount_minor is None:
            self.fail("Expected approved_amount_minor to be set.")
        return select_bank_refund(
            claim_id=self.claim.pk,
            user_id=self.student.pk,
            approved_amount_minor=self.claim.approved_amount_minor,
            destination=self.destination,
        )

    def evidence(self, **changes: Any) -> dict[str, Any]:
        debit = {
            "claim_id": str(self.claim.pk),
            "refund_id": str(self.refund.pk),
            "destination": str(self.destination),
            "reference": "isolated-debit-1",
            "amount_millimes": self.refund.amount_minor,
            "occurred_at": int(timezone.now().timestamp()) + 1,
            "currency": "LYD",
            "direction": "debit",
            "status": "settled",
            **changes,
        }
        body = json.dumps(debit).encode("utf-8")
        signature = self.signer.sign(
            f"lockin-settlement/bank-refund/v1\n{self.key_id}\n".encode() + body
        )
        return {"body": body, "signature": signature.hex().encode(), "key_id": self.key_id}

    def settle(self, **changes: Any) -> RefundClaim:
        return complete_bank_refund(
            **{
                "claim_id": self.claim.pk,
                "actor_id": self.approver.pk,
                "reason": "Reconcile signed synthetic debit",
                "current_password": FIXTURE_PASSWORD,
                **changes,
            }
        )

    def test_signed_debit_closes_refund_without_a_wallet_credit_and_replays(self) -> None:
        self.approve_purchase()
        self.select_destination()
        evidence = self.evidence()
        self.assertTrue(import_bank_refund_evidence(**evidence))
        self.assertEqual(self.settle().pk, self.claim.pk)
        self.assertFalse(import_bank_refund_evidence(**evidence))
        self.assertEqual(self.settle().pk, self.claim.pk)
        journal = JournalEntry.objects.get(kind="bank_refund", source_id=self.refund.pk)
        self.assertTrue(journal.sealed)
        self.assertIsNone(journal.wallet_entry_id)
        if journal.reverses is None:
            self.fail("Expected bank refund journal entry to reverse a purchase entry.")
        self.assertEqual(journal.reverses.source_id, self.payment.payment_id)
        self.assertEqual(
            set(journal.lines.values_list("account_id", "side", "amount_millimes")),
            {("deferred_subscription", "D", 25000), ("bank_clearing", "C", 25000)},
        )
        self.assertFalse(WalletEntry.objects.filter(source="reversal").exists())
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 25000)
        self.assertEqual(
            Invoice.objects.get(payment_id=self.payment.payment_id).amount_refunded_minor, 25000
        )
        self.assertEqual(
            Payment.objects.get(pk=self.payment.payment_id).status, Payment.Status.REFUNDED
        )
        self.assertEqual(
            Subscription.objects.get(pk=self.payment.subscription_id).status, "cancelled"
        )
        self.assertEqual(self.balances()["deferred_subscription"], 0)

    def test_unsigned_incoming_mismatched_or_reused_evidence_is_rejected(self) -> None:
        self.approve_purchase()
        with self.assertRaises(StatementRejected):
            import_bank_refund_evidence(**self.evidence())
        self.select_destination()
        invalid_cases: tuple[dict[str, Any], ...] = (
            {"direction": "credit"},
            {"status": "pending"},
            {"amount_millimes": 1},
            {"destination": str(uuid4())},
            {"occurred_at": 1_700_000_000},
        )
        for invalid in invalid_cases:
            with self.subTest(invalid=invalid), self.assertRaises(StatementRejected):
                import_bank_refund_evidence(**self.evidence(**invalid))
        with self.assertRaises(StatementRejected):
            import_bank_refund_evidence(**{**self.evidence(), "signature": b"0" * 128})
        self.assertFalse(BankRefundEvidence.objects.exists())
        evidence = self.evidence()
        self.assertTrue(import_bank_refund_evidence(**evidence))
        with self.assertRaises(StatementRejected):
            import_bank_refund_evidence(**self.evidence(reference="conflicting-new-debit"))

    def test_actions_require_distinct_reviewer_reauthentication_and_selected_rail(self) -> None:
        self.approve_purchase()
        with self.assertRaises(WalletUnavailable):
            self.settle()
        self.select_destination()
        if self.claim.approved_amount_minor is None:
            self.fail("Expected approved_amount_minor to be set.")
        with self.assertRaises(WalletUnavailable):
            consent_to_wallet_refund(
                claim_id=self.claim.pk,
                authenticated_user_id=self.student.pk,
                approved_amount_minor=self.claim.approved_amount_minor,
            )
        with self.assertRaises(WalletUnavailable):
            complete_wallet_refund(
                claim_id=self.claim.pk, actor_id=self.approver.pk, reason="Wrong rail"
            )
        self.assertTrue(import_bank_refund_evidence(**self.evidence()))
        with self.assertRaises(WalletUnavailable):
            self.settle(current_password="wrong")  # noqa: S106
        self.operator.set_password(FIXTURE_PASSWORD)
        self.operator.save(update_fields=["password"])
        with self.assertRaises(WalletUnavailable):
            self.settle(actor_id=self.operator.pk)
        self.claim.refresh_from_db()
        self.assertEqual(self.claim.status, RefundClaim.Status.APPROVED)

    def test_invoice_failure_rolls_back_internal_state_and_proof_can_retry(self) -> None:
        self.approve_purchase()
        self.select_destination()
        import_bank_refund_evidence(**self.evidence())
        with (
            patch(
                "apps.wallet2.refunds.apply_invoice_refund",
                side_effect=RuntimeError("Invoice failure"),
            ),
            self.assertRaisesRegex(RuntimeError, "Invoice failure"),
        ):
            self.settle()
        self.refund.refresh_from_db()
        self.claim.refresh_from_db()
        self.assertEqual(self.refund.status, Refund.Status.REQUESTED)
        self.assertEqual(self.claim.status, RefundClaim.Status.APPROVED)
        self.assertTrue(BankRefundEvidence.objects.filter(pk=self.refund.pk).exists())
        self.assertFalse(JournalEntry.objects.filter(source_id=self.refund.pk).exists())
        self.assertEqual(self.settle().status, RefundClaim.Status.COMPLETED)

    def test_evidence_and_designation_cannot_change_and_sql_cannot_post_early(self) -> None:
        self.approve_purchase()
        self.select_destination()
        import_bank_refund_evidence(**self.evidence())
        updates: tuple[tuple[Any, dict[str, Any]], ...] = (
            (BankRefundEvidence, {"amount_millimes": 1}),
            (WalletRefundConsent, {"bank_destination": None}),
        )
        for table, statement in updates:
            with self.subTest(table=table), self.assertRaises(IntegrityError), transaction.atomic():
                table.objects.update(**statement)
        with self.assertRaises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
            cursor.execute("SELECT public.wallet3_post_bank_refund(%s)", [self.refund.pk])

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_bank_renewal_refund_keeps_the_original_paid_period(self) -> None:
        sub = Subscription.objects.get(pk=self.payment.subscription_id)
        old_invoice = self.payment.invoice_id
        period_ends_at = sub.current_period_ends_at
        if period_ends_at is None:
            self.fail("Expected subscription current_period_ends_at to be set.")
        dates = (sub.current_period_started_at, period_ends_at)
        with patch("django.utils.timezone.now", return_value=period_ends_at - timedelta(days=3)):
            renewal = purchase_subscription(
                authenticated_user_id=self.student.pk,
                plan_id=self.plan.pk,
                quoted_price_id=self.price.pk,
                quoted_millimes=25000,
                idempotency_key="synthetic-bank-refund-renewal",
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
            )
            claim, _ = create_claim(
                payment_id=renewal.payment_id,
                user=self.student,
                actor=self.student,
                kind="voluntary",
                remedy="refund",
                reason="Synthetic renewal claim",
                receiver_phone="",
                idempotency_key="synthetic-claim-bank-renewal",
            )
            self.claim = review_claim(
                claim_id=claim.pk,
                actor=self.operator,
                action="approve",
                reason="Synthetic renewal review",
            )
            self.refund = Refund.objects.get(payment_id=renewal.payment_id)
            self.select_destination()
            import_bank_refund_evidence(**self.evidence())
            self.settle()
        sub.refresh_from_db()
        self.assertEqual((sub.current_period_started_at, sub.current_period_ends_at), dates)
        self.assertEqual(sub.status, Subscription.Status.ACTIVE)
        self.assertEqual(Invoice.objects.get(pk=old_invoice).amount_refunded_minor, 0)
        self.assertEqual(Invoice.objects.get(pk=renewal.invoice_id).amount_refunded_minor, 25000)
        self.assertEqual(self.balances()["deferred_subscription"], 25000)

    def test_private_api_and_statement_command(self) -> None:
        self.approve_purchase()
        selection_url = f"/api/v1/wallet-pilot/refunds/{self.claim.pk}/bank-consent"
        completion_url = f"/api/v1/wallet-admin-pilot/refunds/{self.claim.pk}/complete-bank"
        choice = {
            "destination": str(self.destination),
            "confirmed": True,
            "approved_amount_minor": str(self.claim.approved_amount_minor),
        }
        completion = {
            "current_password": FIXTURE_PASSWORD,
            "confirmed": True,
            "reason": "Verified bank debit",
        }
        client = APIClient()
        self.assertIn(client.post(selection_url, choice, format="json").status_code, (401, 403))
        client.force_authenticate(user=self.approver)
        self.assertIn(client.post(selection_url, choice, format="json").status_code, (400, 404))
        with self.settings(WALLET3_BANK_REFUNDS_ENABLED=False):
            self.assertEqual(
                client.post(completion_url, completion, format="json").status_code, 404
            )
        client.force_authenticate(user=self.student)
        self.assertEqual(client.post(completion_url, completion, format="json").status_code, 403)
        response = client.post(selection_url, choice, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store, private")
        evidence = self.evidence()
        with TemporaryDirectory() as folder:
            body = Path(folder) / "debit.json"
            sig = Path(folder) / "debit.sig"
            body.write_bytes(evidence["body"])
            sig.write_bytes(evidence["signature"])
            output = StringIO()
            call_command(
                "import_wallet_statement",
                provider="bank-refund",
                statement=body,
                signature=sig,
                key_id=self.key_id,
                stdout=output,
            )
            self.assertIn("Recorded bank refund debit", output.getvalue())
        client.force_authenticate(user=self.approver)
        response = client.post(completion_url, completion, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response["Cache-Control"], "no-store, private")
        self.assertEqual(response.data, {"claim_id": str(self.claim.pk), "status": "completed"})
