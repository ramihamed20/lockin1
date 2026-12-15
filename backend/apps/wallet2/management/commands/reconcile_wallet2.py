"""Read-only diagnostic; never repair balances automatically."""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.wallet2.ledger import LedgerMismatch, assert_wallet_reconciled
from apps.wallet2.models import Wallet


class Command(BaseCommand):
    help = "Check test wallet balances against the journal without changing data."

    def handle(self, *args: Any, **options: Any) -> None:
        if getattr(settings, "ENVIRONMENT", "") != "testing":
            raise CommandError("This command is limited to the wallet test environment.")
        checked = mismatched = 0
        for wallet_id in Wallet.objects.order_by("id").values_list("pk", flat=True).iterator():
            with transaction.atomic():
                wallet = Wallet.objects.select_for_update().get(pk=wallet_id)
                checked += 1
                try:
                    assert_wallet_reconciled(wallet)
                except LedgerMismatch:
                    mismatched += 1
                    self.stderr.write(f"Mismatch: {wallet.pk}")
        self.stdout.write(f"Checked={checked} mismatched={mismatched}")
        if mismatched:
            raise CommandError("Reconciliation failed. No data was changed.")
