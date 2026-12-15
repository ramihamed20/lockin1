"""PostgreSQL-only ledger constraint and concurrent posting tests."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from typing import Any
from unittest import skipUnless

from django.apps import apps
from django.contrib.auth import get_user_model
from django.db import IntegrityError, close_old_connections, connection, transaction
from django.test import SimpleTestCase, TransactionTestCase

if apps.is_installed("apps.wallet2"):
    from apps.subscriptions.models import SubscriptionAccount

    from .ledger import LedgerMismatch, assert_wallet_reconciled, reconcile_amount
    from .models import Wallet, WalletEntry
    from .services import next_balance


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
class LedgerArithmeticTests(SimpleTestCase):
    def test_reconciled(self) -> None:
        self.assertEqual(reconcile_amount(25000, 50000, 25000), 25000)

    def test_mismatch(self) -> None:
        with self.assertRaises(LedgerMismatch):
            reconcile_amount(25001, 50000, 25000)

    def test_invalid_amounts(self) -> None:
        invalid_args: list[tuple[Any, Any, Any]] = [
            (0, 0, 1),
            (-1, 1, 0),
            (True, 1, 0),
            (1.0, 1, 0),
        ]
        for args in invalid_args:
            with self.assertRaises(LedgerMismatch):
                reconcile_amount(*args)


@skipUnless(
    apps.is_installed("apps.wallet2") and connection.vendor == "postgresql",
    "Requires PostgreSQL wallet migrations",
)
class PostgresLedgerTests(TransactionTestCase):
    def setUp(self) -> None:
        user = get_user_model().objects.create_user(
            email="ledger-fixture@example.test",
            full_name="Ledger test",
        )
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": "Ledger test"},
        )
        self.wallet = Wallet.objects.create(account=account)
        with transaction.atomic():
            self.entry = WalletEntry.objects.create(
                wallet=self.wallet,
                direction="credit",
                source="transfer",
                source_reference="synthetic:test:opening",
                amount_millimes=10000,
                balance_after_millimes=10000,
            )
            self.wallet.balance_millimes = 10000
            self.wallet.save(update_fields=["balance_millimes"])

    def test_update_and_delete_denied(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            WalletEntry.objects.filter(pk=self.entry.pk).update(amount_millimes=1)
        with self.assertRaises(IntegrityError), transaction.atomic():
            WalletEntry.objects.filter(pk=self.entry.pk).delete()
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.amount_millimes, 10000)

    def test_unbacked_balance_change_rejected(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            Wallet.objects.filter(pk=self.wallet.pk).update(balance_millimes=99999)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 10000)

    def test_unpaired_entry_rejected(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            WalletEntry.objects.create(
                wallet=self.wallet,
                direction="credit",
                source="transfer",
                source_reference="synthetic:test:unpaired",
                amount_millimes=1000,
                balance_after_millimes=11000,
            )
        self.assertEqual(WalletEntry.objects.filter(wallet=self.wallet).count(), 1)

    def test_concurrent_debits_cannot_overdraw(self) -> None:
        barrier = Barrier(2)
        wallet_id = self.wallet.pk

        def debit(reference: str) -> bool:
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                with transaction.atomic():
                    with connection.cursor() as cursor:
                        cursor.execute("SET LOCAL lock_timeout = '5s'")
                    wallet = Wallet.objects.select_for_update().get(pk=wallet_id)
                    try:
                        balance = next_balance(assert_wallet_reconciled(wallet), 7000, "debit")
                    except ValueError:
                        return False
                    WalletEntry.objects.create(
                        wallet=wallet,
                        direction="debit",
                        source="purchase",
                        source_reference=reference,
                        amount_millimes=7000,
                        balance_after_millimes=balance,
                    )
                    wallet.balance_millimes = balance
                    wallet.save(update_fields=["balance_millimes"])
                return True
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(debit, ["synthetic:test:debit-a", "synthetic:test:debit-b"]))
        self.assertEqual(sorted(results), [False, True])
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 3000)
        self.assertEqual(
            WalletEntry.objects.filter(wallet=self.wallet, direction="debit").count(), 1
        )
