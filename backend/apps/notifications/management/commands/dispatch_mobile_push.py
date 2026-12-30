from __future__ import annotations

import json
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from apps.notifications.mobile_push import dispatch_mobile_push


class Command(BaseCommand):
    help = "Dispatch queued mobile FCM HTTP v1 push notifications."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--limit", type=int, default=50)

    def handle(self, *args: Any, **options: Any) -> None:
        stats = dispatch_mobile_push(limit=int(options["limit"]))
        self.stdout.write(json.dumps(stats))
