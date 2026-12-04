"""Export, verify, reconcile, or re-apply backup-gap-resilient Privacy Suppression Ledgers."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError

from apps.accounts.privacy_suppression import apply_privacy_suppression_records
from apps.intelligence.privacy import (
    apply_privacy_suppression_manifest,
    export_privacy_suppression_manifest,
)
from apps.intelligence.suppression_ledger import (
    SuppressionLedgerIntegrityError,
    reconcile_external_suppression_ledger,
    suppression_ledger_health,
    verify_external_ledger,
)


class Command(BaseCommand):
    help = (
        "Reconcile, verify, export, or replay durable external Privacy Suppression Ledgers "
        "(post-restore anti-resurrection)."
    )

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--reconcile-auto",
            action="store_true",
            help="Sync un-acked DB suppressions to external ledger and replay backup-gap entries.",
        )
        parser.add_argument(
            "--fail-closed",
            action="store_true",
            default=False,
            help="Fail with non-zero exit code if ledger hash chain integrity is broken.",
        )
        parser.add_argument(
            "--health",
            action="store_true",
            help="Report crash-safe suppression ledger health and pending intent backlog.",
        )
        parser.add_argument(
            "--verify-ledger",
            action="store_true",
            help="Verify SHA-256 hash-chain integrity of the external suppression ledger.",
        )
        parser.add_argument(
            "--ledger-path",
            type=str,
            default=None,
            help="Optional override path for the automatic external suppression ledger NDJSON.",
        )
        parser.add_argument("--export", type=str, default=None, help="Write manifest JSON to path.")
        parser.add_argument(
            "--apply",
            type=str,
            default=None,
            help="Load manifest JSON from path and enforce all suppressions.",
        )
        parser.add_argument(
            "--apply-db",
            action="store_true",
            help="Re-apply all PrivacySuppressionRecord rows currently in PostgreSQL.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        if not any(
            (
                options["reconcile_auto"],
                options["verify_ledger"],
                options["health"],
                options["export"],
                options["apply"],
                options["apply_db"],
            )
        ):
            raise CommandError(
                "Specify at least one of --reconcile-auto, --verify-ledger, --health, "
                "--export <path>, --apply <path>, or --apply-db."
            )

        ledger_override = Path(options["ledger_path"]) if options["ledger_path"] else None
        out: dict[str, Any] = {}
        try:
            if options["verify_ledger"]:
                out["verify_ledger"] = verify_external_ledger(ledger_path=ledger_override)
            if options["reconcile_auto"]:
                out["reconcile_auto"] = reconcile_external_suppression_ledger(
                    ledger_path=ledger_override,
                    fail_closed=bool(options["fail_closed"]),
                )
            if options["health"]:
                out["health"] = suppression_ledger_health(ledger_path=ledger_override)
            if options["export"]:
                out["export"] = export_privacy_suppression_manifest(
                    destination=Path(options["export"])
                )
            if options["apply"]:
                out["apply_manifest"] = apply_privacy_suppression_manifest(
                    source=Path(options["apply"])
                )
            if options["apply_db"]:
                out["apply_db"] = apply_privacy_suppression_records()
        except SuppressionLedgerIntegrityError as exc:
            raise CommandError(
                f"Suppression ledger integrity failure (fail-closed): {exc}"
            ) from exc
        self.stdout.write(json.dumps(out, indent=2))
