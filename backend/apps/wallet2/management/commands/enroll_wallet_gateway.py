from getpass import getpass

from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError

from apps.wallet2.gateway import GatewayRejected, enroll_device, gateway_enabled


class Command(BaseCommand):
    help = "Enroll a dedicated synthetic gateway. Enter its test recipient at the prompt."

    def add_arguments(self, parser):
        parser.add_argument("--label", required=True)
        parser.add_argument("--public-key", required=True, help="Uncompressed P-256 point in hex")

    def handle(self, *args, **options):
        if not gateway_enabled():
            raise CommandError("The isolated wallet gateway is disabled.")
        try:
            device = enroll_device(
                label=options["label"], public_key=options["public_key"],
                recipient=getpass("Synthetic recipient number: "),
            )
        except (GatewayRejected, IntegrityError):
            raise CommandError("Gateway enrollment refused.") from None
        self.stdout.write(str(device.pk))
