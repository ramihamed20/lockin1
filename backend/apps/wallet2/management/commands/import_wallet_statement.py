from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError

from apps.wallet2.settlements import MAX_STATEMENT_BYTES, StatementRejected, import_statement


class Command(BaseCommand):
    help = "Verify and record a signed provider credit statement in the isolated wallet pilot."

    def add_arguments(self, parser):
        parser.add_argument("--provider", required=True)
        parser.add_argument("--statement", required=True, type=Path)
        parser.add_argument("--signature", required=True, type=Path)
        parser.add_argument("--key-id", required=True)

    def handle(self, *args, **options):
        try:
            with options["statement"].open("rb") as statement:
                body = statement.read(MAX_STATEMENT_BYTES + 1)
            with options["signature"].open("rb") as detached:
                signature = detached.read(132).removesuffix(b"\n").removesuffix(b"\r")
            inserted, replayed = import_statement(
                provider=options["provider"],
                body=body,
                key_id=options["key_id"],
                signature=signature,
            )
        except StatementRejected as exc:
            raise CommandError(str(exc)) from None
        except (OSError, DatabaseError):
            raise CommandError("Statement intake failed. No credits were collected.") from None
        self.stdout.write(f"Recorded {inserted} provider credits; recognized {replayed} replays.")
