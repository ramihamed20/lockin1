from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError, CommandParser

from apps.wallet2.gateway import GatewayRejected, revoke_device


class Command(BaseCommand):
    help = "Revoke an enrolled gateway device in the isolated wallet pilot."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--device", type=UUID, required=True)
        parser.add_argument(
            "--reason", required=True, help="Use an operational reason without PII."
        )

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            changed = revoke_device(device_id=options["device"], reason=options["reason"])
        except GatewayRejected as exc:
            raise CommandError(str(exc)) from None
        self.stdout.write("Device revoked." if changed else "Device was already revoked.")
