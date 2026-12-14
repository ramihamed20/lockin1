import json
from dataclasses import asdict
from typing import Any

from django.core.management.base import BaseCommand, CommandError

from apps.wallet2.accounting import accounting_snapshot
from apps.wallet2.ledger import LedgerMismatch


class Command(BaseCommand):
    help = "Report LYD trial balance and legacy subledger coverage in isolated wallet settings."

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            snapshot = accounting_snapshot()
        except LedgerMismatch as error:
            raise CommandError(str(error)) from error
        self.stdout.write(json.dumps({**asdict(snapshot), "reconciled": snapshot.reconciled}))
        if not snapshot.reconciled:
            raise CommandError("Accounting differences require investigation.")
