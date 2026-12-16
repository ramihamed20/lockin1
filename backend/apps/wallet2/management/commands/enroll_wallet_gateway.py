from getpass import getpass
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import IntegrityError

from apps.wallet2.gateway import GatewayRejected, enroll_device, gateway_enabled
from platform_core.wallet_environment import production_gateway_environment


class Command(BaseCommand):
    help = "Enroll a signed gateway device for the explicitly enabled environment."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--label", required=True)
        parser.add_argument("--public-key", required=True, help="Uncompressed P-256 point in hex")

    def handle(self, *args: Any, **options: Any) -> None:
        if not gateway_enabled():
            raise CommandError("The isolated wallet gateway is disabled.")
        try:
            recipient = (
                getpass("Recipient number (09XXXXXXXX): ")
                if production_gateway_environment() or settings.ENVIRONMENT == "testing"
                else ""
            )
            device = enroll_device(
                label=options["label"],
                public_key=options["public_key"],
                recipient=recipient,
            )
        except (GatewayRejected, IntegrityError):
            raise CommandError("Gateway enrollment refused.") from None
        self.stdout.write(str(device.pk))
