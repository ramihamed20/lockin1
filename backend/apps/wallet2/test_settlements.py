from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Any
from unittest import skipUnless
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.apps import apps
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

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from platform_core.production.database import apply_runtime_grants

    from .models import (
        FundingReference,
        JournalEntry,
        LedgerAccount,
        ProviderSettlement,
        TransferTopup,
        Wallet,
        WalletEntry,
    )
    from .services import WalletUnavailable
    from .settlements import StatementRejected, import_statement
    from .transfers import approve_transfer, request_topup, review_transfer

SETTINGS: dict[str, Any] = {
    **ACCOUNTING_SETTINGS,
    "WALLET3_BANK_STATEMENTS_ENABLED": True,
    "WALLET2_STUDENT_API_ENABLED": True,
    "WALLET2_ADMIN_API_ENABLED": True,
}


class BankFixture(AccountingFixture):
    signer: Ed25519PrivateKey

    def setUp(self) -> None:
        self.create_records()
        for code, kind in (("bank_clearing", "asset"), ("paid_wallet", "liability")):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})
        self.signer = Ed25519PrivateKey.generate()
        self.enterContext(
            override_settings(
                WALLET3_BANK_STATEMENT_KEYS={
                    "test-key": (
                        "synthetic-bank",
                        self.signer.public_key().public_bytes_raw().hex(),
                    ),
                }
            )
        )

    def request(self) -> TransferTopup:
        return request_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            channel="bank",
            amount_millimes=25000,
            idempotency_key=f"bank-test-{uuid4()}",
        )

    def row(self, topup: TransferTopup, **overrides: Any) -> dict[str, Any]:
        return {
            "reference": "provider-001",
            "intent_reference": str(topup.pk),
            "amount_millimes": 25000,
            "occurred_at": int(topup.created_at.timestamp()),
            "currency": "LYD",
            "direction": "credit",
            **overrides,
        }

    def signed(self, *rows: dict[str, Any], recipient: str = "synthetic-bank") -> dict[str, Any]:
        body = json.dumps({"recipient": recipient, "credits": rows}).encode()
        signature = self.signer.sign(b"lockin-settlement/bank/v1\ntest-key\n" + body).hex().encode()
        return {"provider": "bank", "body": body, "signature": signature, "key_id": "test-key"}

    def review(
        self,
        topup: TransferTopup,
        reference: str = "bank:statement:synthetic-bank:provider-001",
    ) -> TransferTopup:
        return review_transfer(
            actor_id=self.operator.pk,
            topup_id=topup.pk,
            reference=reference,
            confirmed_amount_millimes=25000,
        )


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL with isolated wallet application")
@override_settings(**SETTINGS)
class BankStatementTests(BankFixture, TestCase):
    def test_statement_matches_request_and_requires_independent_approval(self) -> None:
        topup = self.request()
        self.assertTrue(topup.evidence_required)
        with self.assertRaises(WalletUnavailable):
            self.review(topup, "bank:manual:unproven")
        signed = self.signed(self.row(topup))
        self.assertEqual(import_statement(**signed), (1, 0))
        self.assertEqual(import_statement(**signed), (0, 1))
        self.assertFalse(
            Wallet.objects.filter(account=self.account, balance_millimes__gt=0).exists()
        )
        reviewed = self.review(topup)
        with self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.operator.pk, topup_id=topup.pk)
        with override_settings(WALLET3_LEDGER_ENABLED=False), self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        entry = approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        self.assertEqual(
            approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk).pk, entry.pk
        )
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 25000)
        journal = JournalEntry.objects.get(source_id=topup.pk, wallet_entry=entry, sealed=True)
        self.assertEqual(
            set(journal.lines.values_list("account__code", flat=True)),
            {"bank_clearing", "paid_wallet"},
        )
        self.assertEqual(reviewed.settlement_id, "bank:statement:synthetic-bank:provider-001")

    def test_statement_validation_and_conflicts_are_atomic(self) -> None:
        topup = self.request()
        signed = self.signed(self.row(topup))
        with self.assertRaises(StatementRejected):
            import_statement(**{**signed, "body": signed["body"] + b" "})
        with self.assertRaises(StatementRejected):
            import_statement(**self.signed(self.row(topup), recipient="unknown"))
        with self.assertRaises(StatementRejected):
            import_statement(**self.signed(self.row(topup, direction="debit")))
        self.assertEqual(ProviderSettlement.objects.count(), 0)
        import_statement(**signed)
        with self.assertRaises(StatementRejected):
            import_statement(
                **self.signed(
                    self.row(topup, reference="added-first"),
                    self.row(topup, amount_millimes=24999),
                )
            )
        self.assertEqual(ProviderSettlement.objects.count(), 1)

    def test_unmatched_wrong_amount_late_and_ambiguous_credits_stop_settlement(self) -> None:
        topup = self.request()
        import_statement(
            **self.signed(
                self.row(topup, reference="other-intent", intent_reference=str(uuid4())),
                self.row(topup, reference="wrong-amount", amount_millimes=24000),
                self.row(
                    topup, reference="too-old", occurred_at=int(topup.created_at.timestamp()) - 10
                ),
                self.row(topup, reference="no-intent", intent_reference=None),
            )
        )
        with self.assertRaises(WalletUnavailable):
            self.review(topup, "bank:statement:synthetic-bank:wrong-amount")
        import_statement(**self.signed(self.row(topup)))
        self.review(topup)
        import_statement(**self.signed(self.row(topup, reference="provider-copy")))
        with self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        self.assertFalse(JournalEntry.objects.filter(source_id=topup.pk).exists())

    def test_persisted_intent_cannot_fall_back_and_requires_evidence_in_postgresql(self) -> None:
        topup = self.request()
        with (
            override_settings(WALLET3_BANK_STATEMENTS_ENABLED=False),
            self.assertRaises(WalletUnavailable),
        ):
            self.review(topup, "bank:manual:disabled")
        reference = FundingReference.objects.create(reference="bank:manual:fake", purpose="topup")
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferTopup.objects.filter(pk=topup.pk).update(
                status="review",
                reviewed_by=self.operator,
                settlement=reference,
            )
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferTopup.objects.filter(pk=topup.pk).update(evidence_required=False)
        import_statement(**self.signed(self.row(topup)))
        with self.assertRaises(IntegrityError), transaction.atomic():
            ProviderSettlement.objects.all().update(amount_millimes=99999)
        reviewed = self.review(topup)
        if reviewed.settlement_id is None:
            self.fail("Expected settlement_id to be set.")
        with (
            self.assertRaisesRegex(IntegrityError, "Bank credit requires a sealed journal"),
            transaction.atomic(),
        ):
            wallet, _ = Wallet.objects.get_or_create(account=self.account)
            entry = WalletEntry.objects.create(
                wallet=wallet,
                direction="credit",
                source="transfer",
                source_reference=reviewed.settlement_id,
                amount_millimes=25000,
                balance_after_millimes=25000,
            )
            Wallet.objects.filter(pk=wallet.pk).update(balance_millimes=25000)
            TransferTopup.objects.filter(pk=topup.pk).update(
                status="credited",
                approved_by=self.approver,
                entry=entry,
            )
            with connection.cursor() as cursor:
                cursor.execute("SET CONSTRAINTS wallet3_bank_intent_journal IMMEDIATE")

    def test_queue_exposes_match_and_unclaimed_evidence_only_to_managers(self) -> None:
        topup = self.request()
        import_statement(
            **self.signed(
                self.row(topup), self.row(topup, reference="unmatched", intent_reference=None)
            )
        )
        student = APIClient()
        student.force_authenticate(self.student)
        reply = student.get("/api/v1/wallet-pilot")
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json()["topups"][0]["bank_intent_reference"], str(topup.pk))
        self.assertEqual(student.get("/api/v1/wallet-admin-pilot").status_code, 403)
        view, _ = OperationalCapability.objects.get_or_create(pk="payments.view")
        for actor in (self.operator, self.approver):
            OperationalCapabilityAssignment.objects.create(user=actor, capability=view)
        client = APIClient()
        client.force_authenticate(self.operator)
        result = client.get("/api/v1/wallet-admin-pilot")
        self.assertEqual(result.status_code, 200)
        self.assertIn("no-store", result["Cache-Control"])
        payload = result.json()
        reference = payload["topups"][0]["statement_reference"]
        self.assertEqual(reference, "bank:statement:synthetic-bank:provider-001")
        self.assertEqual(len(payload["unclaimed_bank_credits"]), 2)
        import_statement(**self.signed(self.row(topup, reference="second-match")))
        topup_payload = client.get("/api/v1/wallet-admin-pilot").json()["topups"][0]
        self.assertIs(topup_payload["statement_ambiguous"], True)
        self.assertIsNone(topup_payload["statement_reference"])
        with self.assertRaises(WalletUnavailable):
            self.review(topup)
        self.assertEqual(
            Wallet.objects.filter(account=self.account, balance_millimes__gt=0).count(), 0
        )

    def test_previously_reviewed_manual_reference_can_be_replaced_with_signed_evidence(
        self,
    ) -> None:
        with override_settings(WALLET3_BANK_STATEMENTS_ENABLED=False):
            topup = self.request()
            self.review(topup, "bank:manual:legacy")
        import_statement(**self.signed(self.row(topup)))
        with self.assertRaises(WalletUnavailable):
            approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        self.review(topup)
        self.assertEqual(
            approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk).amount_millimes, 25000
        )
        self.assertTrue(FundingReference.objects.filter(pk="bank:manual:legacy").exists())


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL with isolated wallet application")
@override_settings(**SETTINGS)
class BankStatementTransactionTests(BankFixture, TransactionTestCase):
    def test_concurrent_intake_records_exactly_one_credit(self) -> None:
        topup = self.request()
        signed = self.signed(self.row(topup))

        def ingest() -> tuple[int, int]:
            close_old_connections()
            try:
                return import_statement(**signed)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(ingest) for _ in range(2)]
            self.assertCountEqual([call.result(timeout=10) for call in calls], [(1, 0), (0, 1)])
        self.review(topup)
        approve_transfer(actor_id=self.approver.pk, topup_id=topup.pk)
        self.assertEqual(ProviderSettlement.objects.count(), 1)

    def test_runtime_role_cannot_insert_independent_statement(self) -> None:
        topup = self.request()
        signed = self.signed(self.row(topup))
        runtime = "wallet_bank_runtime_" + uuid4().hex[:10]
        role_sql = connection.ops.quote_name(runtime)
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute(f"CREATE ROLE {role_sql} NOLOGIN")
            apply_runtime_grants(connection=connection, runtime_role=runtime)
            cursor.execute(f"SET LOCAL ROLE {role_sql}")
            with self.assertRaises(ProgrammingError):
                import_statement(**signed)
            cursor.execute("RESET ROLE")
            transaction.set_rollback(True)
        self.assertEqual(ProviderSettlement.objects.count(), 0)

    def test_statement_import_role_can_record_only_evidence(self) -> None:
        topup = self.request()
        signed = self.signed(self.row(topup))
        role = connection.ops.quote_name("wallet_bank_import_" + uuid4().hex[:10])
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute(f"CREATE ROLE {role} NOLOGIN")
            cursor.execute(f"GRANT USAGE ON SCHEMA public TO {role}")
            cursor.execute(f"GRANT SELECT, INSERT ON wallet2_providersettlement TO {role}")
            cursor.execute(f"SET LOCAL ROLE {role}")
            self.assertEqual(import_statement(**signed), (1, 0))
            with self.assertRaises(ProgrammingError), transaction.atomic():
                cursor.execute("SELECT id FROM wallet2_transfertopup LIMIT 1")
            cursor.execute("RESET ROLE")
            self.assertEqual(ProviderSettlement.objects.count(), 1)
            transaction.set_rollback(True)

    def test_late_credit_is_retained_for_review_and_does_not_change_history(self) -> None:
        topup = self.request()
        with connection.cursor() as cursor:
            # Build an old request without rewriting the identity of any existing verified intent.
            cursor.execute(
                "INSERT INTO wallet2_transfertopup "
                "(id, channel, amount_millimes, idempotency_key, status, created_at, "
                "account_id, evidence_required, approval_mode, sender_digest, "
                "card_ciphertext, telegram_chat_id, telegram_message_text) "
                "VALUES (%s, 'bank', 25000, %s, 'pending', %s, %s, true, '', '', '', '', '')",
                [uuid4(), "bank-test-old", timezone.now() - timedelta(days=5), self.account.pk],
            )
        old = TransferTopup.objects.get(idempotency_key="bank-test-old")
        import_statement(**self.signed(self.row(old, occurred_at=int(timezone.now().timestamp()))))
        with self.assertRaises(WalletUnavailable):
            self.review(old)
        self.assertTrue(ProviderSettlement.objects.filter(intent_reference=old.pk).exists())
        self.assertFalse(JournalEntry.objects.filter(source_id__in=(topup.pk, old.pk)).exists())
