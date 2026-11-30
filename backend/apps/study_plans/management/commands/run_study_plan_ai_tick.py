"""Management command for bounded 48h Study Plan 3.0 AI/deterministic analysis tick."""

from __future__ import annotations

from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from apps.study_plans.analysis_v3 import run_ai_analysis_tick


class Command(BaseCommand):
    help = "Run a bounded 48h Study Plan 3.0 AI/deterministic analysis tick."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--batch-size", type=int, default=15)
        parser.add_argument("--max-seconds", type=float, default=20.0)

    def handle(self, *args: Any, **options: Any) -> None:
        stats = run_ai_analysis_tick(
            batch_size=max(1, int(options["batch_size"])),
            max_seconds=max(1.0, float(options["max_seconds"])),
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"study_plan_ai_tick processed={stats['processed_users']} "
                f"errors={stats['errors']} elapsed_ms={stats['elapsed_ms']}"
            )
        )
