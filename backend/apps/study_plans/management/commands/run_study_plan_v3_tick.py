"""Management command for staggered 24h Study Plan 3.0 auto-replan tick."""

from __future__ import annotations

from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from apps.study_plans.runner_v3 import run_replan_tick


class Command(BaseCommand):
    help = "Run a bounded staggered 24h Study Plan 3.0 auto-replan tick."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--batch-size", type=int, default=25)
        parser.add_argument("--max-seconds", type=float, default=20.0)

    def handle(self, *args: Any, **options: Any) -> None:
        stats = run_replan_tick(
            batch_size=max(1, int(options["batch_size"])),
            max_seconds=max(1.0, float(options["max_seconds"])),
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"study_plan_replan_tick processed={stats['processed_users']} "
                f"errors={stats['errors']} elapsed_ms={stats['elapsed_ms']}"
            )
        )
