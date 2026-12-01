"""Export or re-apply backup-gap-resilient Privacy Suppression Manifests."""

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


class Command(BaseCommand):
    help = (
        "Export or replay external Privacy Suppression Manifests (post-restore anti-resurrection)."
    )

    def add_arguments(self, parser: Any) -> None:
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
        if not any((options["export"], options["apply"], options["apply_db"])):
            raise CommandError(
                "Specify at least one of --export <path>, --apply <path>, or --apply-db."
            )

        out: dict[str, Any] = {}
        if options["export"]:
            out["export"] = export_privacy_suppression_manifest(destination=Path(options["export"]))
        if options["apply"]:
            out["apply_manifest"] = apply_privacy_suppression_manifest(
                source=Path(options["apply"])
            )
        if options["apply_db"]:
            out["apply_db"] = apply_privacy_suppression_records()
        self.stdout.write(json.dumps(out, indent=2))
