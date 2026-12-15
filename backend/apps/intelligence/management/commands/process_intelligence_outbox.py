"""Process Lock-in Intelligence transactional outbox events in bounded batches."""

from __future__ import annotations

import json
from typing import Any

from django.core.management.base import BaseCommand

from apps.intelligence.flags import is_flag_enabled
from apps.intelligence.outbox import outbox_observability_snapshot, process_outbox_batch


class Command(BaseCommand):
    help = "Process pending LearningOutboxEvent batches with SKIP LOCKED idempotency."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument("--batch-size", type=int, default=250)
        parser.add_argument("--max-seconds", type=float, default=4.0)
        parser.add_argument("--max-batches", type=int, default=10)
        parser.add_argument("--max-per-user", type=int, default=25)
        parser.add_argument(
            "--force",
            action="store_true",
            help="Process even if intelligence_core flag is OFF (for controlled testing/draining).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        if not options["force"] and not is_flag_enabled("intelligence_core"):
            self.stdout.write(
                json.dumps(
                    {
                        "enabled": False,
                        "message": "intelligence_core flag is OFF; outbox processing skipped.",
                    }
                )
            )
            return

        total = {
            "claimed": 0,
            "processed": 0,
            "skipped_duplicate": 0,
            "cancelled": 0,
            "retried": 0,
            "dead_lettered": 0,
            "evidences_created": 0,
            "states_recomputed": 0,
        }
        for _ in range(max(1, int(options["max_batches"]))):
            res = process_outbox_batch(
                batch_size=int(options["batch_size"]),
                max_seconds=float(options["max_seconds"]),
                max_per_user_in_batch=int(options["max_per_user"]),
            )
            for key in total:
                total[key] += int(res.get(key, 0))
            if int(res.get("claimed", 0)) < int(options["batch_size"]):
                break

        self.stdout.write(
            json.dumps(
                {
                    "enabled": True,
                    "summary": total,
                    "observability": outbox_observability_snapshot(),
                },
                indent=2,
            )
        )
