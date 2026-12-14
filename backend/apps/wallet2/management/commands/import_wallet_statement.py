from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import DatabaseError

from apps.wallet2.bank_refund_evidence import import_bank_refund_evidence
from apps.wallet2.settlements import MAX_STATEMENT_BYTES, StatementRejected, import_statement


class Command(BaseCommand):
    help = "Verify and record a provider credit or an already-settled bank refund debit."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--provider", required=True)
        parser.add_argument("--statement", required=True, type=Path)
        parser.add_argument("--signature", required=True, type=Path)
        parser.add_argument("--key-id", required=True)

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            with options["statement"].open("rb") as statement:
                body = statement.read(MAX_STATEMENT_BYTES + 1)
            with options["signature"].open("rb") as detached:
                signature = detached.read(132).removesuffix(b"\n").removesuffix(b"\r")
            if options["provider"] == "bank-refund":
                recorded = import_bank_refund_evidence(
                    body=body,
                    key_id=options["key_id"],
                    signature=signature,
                )
                self.stdout.write(
                    "Recorded bank refund debit." if recorded else "Bank debit replay."
                )
                return
            inserted, replayed = import_statement(
                provider=options["provider"],
                body=body,
                key_id=options["key_id"],
                signature=signature,
            )
        except StatementRejected as exc:
            raise CommandError(str(exc)) from None
        except (OSError, DatabaseError):
            raise CommandError("Statement intake failed. No statement was recorded.") from None
        self.stdout.write(f"Recorded {inserted} provider credits; recognized {replayed} replays.")
