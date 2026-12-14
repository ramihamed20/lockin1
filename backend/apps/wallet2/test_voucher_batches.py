from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from typing import Any
from unittest import skipUnless
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.db import IntegrityError, close_old_connections, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .test_accounting import POSTGRES_WALLET
from .test_settlements import SETTINGS, BankFixture

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.audit.models import AuditRecord

    from .issuance import IssuedVoucher, issue_funded_voucher, request_funding
    from .models import (
        FundingReference,
        JournalEntry,
        LedgerAccount,
        PrepaidCode,
        VoucherBatch,
        VoucherFunding,
        Wallet,
        WalletEntry,
    )
    from .services import WalletUnavailable, redeem_prepaid_code
    from .settlements import StatementRejected, import_statement
    from .voucher_batches import BatchIssueResult, approve_batch, issue_batch, request_batch

BATCH_SETTINGS: dict[str, Any] = {**SETTINGS, "WALLET3_VOUCHER_BATCHES_ENABLED": True}


class BatchFixture(BankFixture):
    def setUp(self) -> None:
        super().setUp()
        for code, kind in (
            ("voucher_clearing", "asset"),
            ("vouchers", "liability"),
            ("paid_wallet", "liability"),
        ):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})

    def credit_row(self, **overrides: Any) -> dict[str, Any]:
        return {
            "reference": "batch-payment-001",
            "intent_reference": None,
            "amount_millimes": 50000,
            "occurred_at": int(timezone.now().timestamp()),
            "currency": "LYD",
            "direction": "credit",
            "purpose": "voucher_batch",
            **overrides,
        }

    def deposit(self, **overrides: Any) -> str:
        row = self.credit_row(**overrides)
        self.assertEqual(import_statement(**self.signed(row)), (1, 0))
        return "bank:statement:synthetic-bank:" + str(row["reference"])

    def reserve(self, reference: str, **overrides: Any) -> VoucherBatch:
        return request_batch(
            **{
                "actor_id": self.operator.pk,
                "reference": reference,
                "amount_millimes": 25000,
                "quantity": 2,
                **overrides,
            }
        )

    def approved(self) -> VoucherBatch:
        batch = self.reserve(self.deposit())
        return approve_batch(actor_id=self.approver.pk, batch_id=batch.pk)


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL with isolated wallet application")
@override_settings(**BATCH_SETTINGS)
class VoucherBatchTests(BatchFixture, TestCase):
    def test_atomically_issues_and_redeems_using_existing_ledger(self) -> None:
        reference = self.deposit()
        batch = self.reserve(reference)
        self.assertEqual(self.reserve(reference).pk, batch.pk)
        approve_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        result = issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        self.assertEqual(len(result.vouchers), 2)
        self.assertEqual(len({voucher.code for voucher in result.vouchers}), 2)
        replay = issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        self.assertEqual((replay.batch_id, replay.quantity, replay.vouchers), (batch.pk, 2, ()))
        self.assertEqual(self.balances()["vouchers"], 50000)
        self.assertEqual(self.balances()["voucher_clearing"], -50000)
        self.assertEqual(JournalEntry.objects.filter(kind="voucher_issue", sealed=True).count(), 2)
        raw = result.vouchers[0].code
        self.assertNotIn(raw, repr(result))
        self.assertFalse(PrepaidCode.objects.filter(digest=raw).exists())
        self.assertFalse(AuditRecord.objects.filter(new_state__icontains=raw).exists())
        with override_settings(WALLET3_VOUCHER_BATCHES_ENABLED=False):
            redemption = redeem_prepaid_code(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                code=raw,
            )
        self.assertEqual(
            redeem_prepaid_code(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                code=raw,
            ).pk,
            redemption.pk,
        )
        self.assertEqual(self.balances()["vouchers"], 25000)
        self.assertEqual(self.balances()["paid_wallet"], 25000)

    def test_requires_exact_dedicated_source_and_independent_actors(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.reserve("bank:statement:synthetic-bank:missing")
        generic = self.deposit(reference="student-unmatched", purpose="topup")
        with self.assertRaises(WalletUnavailable):
            self.reserve(generic)
        known = self.deposit()
        with self.assertRaises(WalletUnavailable):
            self.reserve(known, quantity=3)
        with self.assertRaises(ValueError):
            request_funding(actor_id=self.operator.pk, reference=known, amount_millimes=50000)
        batch = self.reserve(known)
        with self.assertRaises(WalletUnavailable):
            self.reserve(known, amount_millimes=50000, quantity=1)
        with self.assertRaises(WalletUnavailable):
            approve_batch(actor_id=self.operator.pk, batch_id=batch.pk)
        with self.assertRaises(WalletUnavailable):
            issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        approve_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        with self.assertRaises(WalletUnavailable):
            issue_batch(actor_id=self.operator.pk, batch_id=batch.pk)
        with override_settings(WALLET3_LEDGER_ENABLED=False), self.assertRaises(WalletUnavailable):
            issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        self.assertFalse(PrepaidCode.objects.exists())

    def test_signed_purpose_is_stable_and_batch_receipts_cannot_target_wallets(self) -> None:
        self.deposit()
        with self.assertRaises(StatementRejected):
            import_statement(**self.signed(self.credit_row(purpose="topup")))
        topup = self.request()
        with self.assertRaises(StatementRejected):
            import_statement(
                **self.signed(
                    self.credit_row(
                        reference="batch-wrong-route",
                        intent_reference=str(topup.pk),
                    )
                )
            )
        with self.assertRaises(IntegrityError), transaction.atomic():
            FundingReference.objects.create(
                reference="bank:statement:synthetic-bank:fake", purpose="batch"
            )

    def test_db_requires_every_issuance_journal_and_rejects_code_rewrites(self) -> None:
        batch = self.approved()
        with (
            self.assertRaisesRegex(
                IntegrityError, "Every batch code needs a sealed issuance journal"
            ),
            transaction.atomic(),
        ):
            VoucherBatch.objects.filter(pk=batch.pk).update(
                issued_at=timezone.now(), issued_by=self.approver
            )
            with connection.cursor() as cursor:
                cursor.execute("SET CONSTRAINTS wallet3_voucher_batch_complete IMMEDIATE")
        issued = issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        voucher_id = issued.vouchers[0].voucher_id
        with self.assertRaises(IntegrityError), transaction.atomic():
            PrepaidCode.objects.filter(pk=voucher_id).update(amount_millimes=50000)
        with self.assertRaises(IntegrityError), transaction.atomic():
            VoucherFunding.objects.filter(batch=batch).delete()
        raw = issued.vouchers[0].code
        with override_settings(WALLET3_LEDGER_ENABLED=False), self.assertRaises(WalletUnavailable):
            redeem_prepaid_code(
                account_id=self.account.pk, authenticated_user_id=self.student.pk, code=raw
            )
        with (
            self.assertRaisesRegex(IntegrityError, "Batch redemption requires a sealed journal"),
            transaction.atomic(),
        ):
            wallet = Wallet.objects.create(account=self.account)
            entry = WalletEntry.objects.create(
                wallet=wallet,
                direction="credit",
                source="prepaid_code",
                source_reference=str(voucher_id),
                amount_millimes=25000,
                balance_after_millimes=25000,
            )
            Wallet.objects.filter(pk=wallet.pk).update(balance_millimes=25000)
            PrepaidCode.objects.filter(pk=voucher_id).update(redeemed_entry=entry)
            with connection.cursor() as cursor:
                cursor.execute("SET CONSTRAINTS wallet3_batch_code_redeemed IMMEDIATE")

    def test_failure_after_first_code_rolls_back_entire_batch(self) -> None:
        batch = self.approved()
        calls = 0

        def issue_then_fail(funding: VoucherFunding) -> IssuedVoucher:
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("Interruption during the second code")
            return issue_funded_voucher(funding)

        with (
            patch("apps.wallet2.voucher_batches.issue_funded_voucher", issue_then_fail),
            self.assertRaises(RuntimeError),
        ):
            issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
        batch.refresh_from_db()
        self.assertIsNone(batch.issued_at)
        self.assertEqual(batch.fundings.count(), 0)
        self.assertFalse(PrepaidCode.objects.exists())
        self.assertFalse(JournalEntry.objects.filter(kind="voucher_issue").exists())
        self.assertEqual(len(issue_batch(actor_id=self.approver.pk, batch_id=batch.pk).vouchers), 2)

    def test_admin_batches_are_additive_no_store_and_never_reveal_codes_on_retry(self) -> None:
        reference = self.deposit()
        view, _ = OperationalCapability.objects.get_or_create(pk="payments.view")
        observer = get_user_model().objects.create_user(
            email="batch-observer@example.test", full_name="Observer"
        )
        for user in (self.operator, self.approver, observer):
            OperationalCapabilityAssignment.objects.create(user=user, capability=view)
        client = APIClient()
        path = "/api/v1/wallet-admin-pilot"
        client.force_authenticate(observer)
        self.assertEqual(client.get(path).json()["batch_funding_receipts"], [])
        requested = {
            "action": "request_batch",
            "reference": reference,
            "quantity": 2,
            "amount_millimes": "25000",
            "attested": True,
        }
        self.assertEqual(client.post(path, requested, format="json").status_code, 403)
        client.force_authenticate(self.operator)
        eid = client.post(path, requested, format="json").json()["id"]
        client.force_authenticate(self.approver)
        self.assertEqual(
            client.post(
                path, {"action": "approve_batch", "batch_id": eid, "attested": True}, format="json"
            ).status_code,
            200,
        )
        request = {"action": "issue_batch", "batch_id": eid, "attested": True}
        response = client.post(path, request, format="json")
        self.assertIn("no-store", response["Cache-Control"])
        codes = response.json()["codes"]
        self.assertEqual(len(codes), 2)
        self.assertEqual(client.post(path, request, format="json").json()["codes"], [])
        history = client.get(path)
        self.assertTrue(history.json()["voucher_batches"][0]["issued"])
        self.assertNotContains(history, codes[0])
        with override_settings(WALLET3_VOUCHER_BATCHES_ENABLED=False):
            paused = client.get(path).json()
            self.assertFalse(paused["voucher_batches_enabled"])
            self.assertEqual(paused["voucher_batches"][0]["id"], eid)
            self.assertEqual(client.post(path, request, format="json").status_code, 400)
        client.force_authenticate(observer)
        self.assertIsNone(client.get(path).json()["voucher_batches"][0]["reference"])


@skipUnless(POSTGRES_WALLET, "Requires PostgreSQL with isolated wallet application")
@override_settings(**BATCH_SETTINGS)
class VoucherBatchTransactionTests(BatchFixture, TransactionTestCase):
    def test_concurrent_issuance_returns_one_disclosure_and_one_set_of_codes(self) -> None:
        batch = self.approved()
        both = Barrier(2)

        def issue() -> BatchIssueResult:
            close_old_connections()
            try:
                both.wait(timeout=8)
                return issue_batch(actor_id=self.approver.pk, batch_id=batch.pk)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as workers:
            requests = [workers.submit(issue) for _ in range(2)]
            results = [request.result(timeout=12) for request in requests]
        self.assertCountEqual([len(result.vouchers) for result in results], [2, 0])
        self.assertEqual(VoucherFunding.objects.filter(batch=batch).count(), 2)
        self.assertEqual(JournalEntry.objects.filter(kind="voucher_issue", sealed=True).count(), 2)
