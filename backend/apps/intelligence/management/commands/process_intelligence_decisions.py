"""Drain DirtyConceptQueue through the deterministic WP-04 DecisionEngine."""

from __future__ import annotations

import json
from typing import Any

from django.core.management.base import BaseCommand

from apps.intelligence.decision_engine import process_dirty_concepts_batch


class Command(BaseCommand):
    help = "Evaluate dirty `(user, concept)` pairs through the deterministic P2 DecisionEngine."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument("--batch-size", type=int, default=50)
        parser.add_argument("--max-seconds", type=float, default=2.5)
        parser.add_argument("--force", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        res = process_dirty_concepts_batch(
            batch_size=int(options["batch_size"]),
            max_seconds=float(options["max_seconds"]),
            force=bool(options["force"]),
        )
        self.stdout.write(json.dumps(res, indent=2))
