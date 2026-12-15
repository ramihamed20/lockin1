"""Run resumable, idempotent historical backfill into LearningEvent & LearningOutboxEvent."""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand

from apps.intelligence.backfill import ALL_BACKFILL_SOURCES, run_historical_backfill


class Command(BaseCommand):
    help = "Resumable, idempotent historical backfill for Lock-in Intelligence P1."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--sources",
            nargs="+",
            choices=ALL_BACKFILL_SOURCES,
            default=None,
            help="Specific historical sources to scan (defaults to all registered sources).",
        )
        parser.add_argument("--batch-size", type=int, default=200)
        parser.add_argument("--max-batches", type=int, default=None)
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Compute exact reconciliation counts without writing events or advancing cursors.",
        )
        parser.add_argument(
            "--reset-cursor",
            action="store_true",
            help="Restart scanning from the beginning (still strictly idempotent).",
        )
        parser.add_argument(
            "--user-id",
            type=str,
            default=None,
            help="Replay one account from the start without reading or moving shared cursors.",
        )
        parser.add_argument(
            "--force",
            action="store_true",
            help="Bypass history_backfill feature flag check (controlled testing only).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        user_uuid = UUID(options["user_id"]) if options["user_id"] else None
        result = run_historical_backfill(
            sources=options["sources"],
            batch_size=int(options["batch_size"]),
            max_batches=options["max_batches"],
            dry_run=bool(options["dry_run"]),
            reset_cursor=bool(options["reset_cursor"]),
            user_id=user_uuid,
            bypass_flag_check=bool(options["force"]),
        )
        self.stdout.write(json.dumps(result, indent=2))
