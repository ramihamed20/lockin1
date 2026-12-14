from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import IntegrityError

from apps.wallet2.gateway import GatewayRejected, rotate_device


class Command(BaseCommand):
    help = "Replace a gateway key and revoke its predecessor atomically."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--device", type=UUID, required=True)
        parser.add_argument(
            "--public-key", required=True, help="New uncompressed P-256 point in hex"
        )
        parser.add_argument("--reason", required=True, help="Operational reason without PII.")

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            device = rotate_device(
                device_id=options["device"],
                public_key=options["public_key"],
                reason=options["reason"],
            )
        except (GatewayRejected, IntegrityError):
            raise CommandError("Gateway rotation refused.") from None
        self.stdout.write(str(device.pk))
