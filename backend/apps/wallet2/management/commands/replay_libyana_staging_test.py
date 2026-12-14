"""Explicit one-request synthetic replay; never a real provider settlement."""

from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import connection, transaction
from django.utils import timezone

from apps.audit.models import AuditRecord
from apps.subscriptions.models import SubscriptionAccount
from apps.wallet2.gateway import gateway_enabled
from apps.wallet2.libyana_autopay import (
    AUTO_VERIFY_WINDOW,
    CLOCK_SKEW_TOLERANCE,
    auto_credit_server_enabled,
)
from apps.wallet2.models import (
    FundingReference,
    GatewayDevice,
    GatewayObservation,
    TransferTopup,
    Wallet,
)
from apps.wallet2.transfers import settle_topup_credit
from platform_core.wallet_environment import staging_wallet_environment


class Command(BaseCommand):
    help = "Replay one matched 1 LYD observation as synthetic staging credit. Dry-run by default."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--topup", required=True, type=UUID)
        parser.add_argument("--observation", required=True, type=UUID)
        parser.add_argument("--device", required=True, type=UUID)
        parser.add_argument("--apply-test-credit", action="store_true")

    @transaction.atomic
    def handle(self, *args: Any, **options: Any) -> None:
        if (
            not staging_wallet_environment()
            or connection.vendor != "postgresql"
            or not gateway_enabled()
            or not getattr(settings, "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False)
            or auto_credit_server_enabled()
        ):
            raise CommandError("Requires isolated staging with real auto-credit disabled.")

        device = (
            GatewayDevice.objects.select_for_update()
            .filter(
                pk=options["device"],
                revoked_at__isnull=True,
            )
            .first()
        )
        if device is None:
            raise CommandError("Enrolled device unavailable.")
        observation = GatewayObservation.objects.filter(
            device=device,
            event_id=options["observation"],
        ).first()
        if observation is None:
            raise CommandError("Observation unavailable.")
        # Same lock order as signed gateway reception.
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                [observation.transfer_digest],
            )
        observation = GatewayObservation.objects.select_for_update().get(pk=observation.pk)
        candidate = TransferTopup.objects.filter(pk=options["topup"]).first()
        if candidate is None:
            raise CommandError("Request unavailable.")
        account = SubscriptionAccount.objects.select_for_update().get(pk=candidate.account_id)
        topup = TransferTopup.objects.select_for_update().get(pk=candidate.pk, account=account)
        reference = f"staging:libyana-sms-test:{observation.transfer_digest}"
        if (
            topup.status == TransferTopup.Status.CREDITED
            and topup.settlement_id == reference
            and topup.matched_observation_id == observation.pk
            and observation.state == GatewayObservation.State.AUTO_APPROVED
        ):
            self.stdout.write("ALREADY_CREDITED_TEST_ONLY: no additional credit")
            return

        if (
            observation.state != GatewayObservation.State.MATCHED
            or topup.status != TransferTopup.Status.PENDING
            or topup.channel != TransferTopup.Channel.LIBYANA
            or topup.card_digest
            or topup.evidence_required
            or topup.matched_observation_id is not None
            or observation.amount_millimes != 1000
            or topup.amount_millimes != 1000
            or not observation.sender_digest
            or observation.sender_digest != topup.sender_digest
            or not observation.transfer_digest
            or topup.auto_verify_expires_at is None
            or not (
                topup.created_at - CLOCK_SKEW_TOLERANCE
                <= observation.observation_at
                <= observation.received_at
                <= topup.auto_verify_expires_at
            )
            or observation.received_at - observation.observation_at > AUTO_VERIFY_WINDOW
            or not timezone.now() - AUTO_VERIFY_WINDOW * 48
            <= observation.received_at
            <= timezone.now()
        ):
            raise CommandError("Request is not eligible for this synthetic replay.")

        # Consider competing historical requests as well, including credited ones.
        matches = TransferTopup.objects.filter(
            channel=TransferTopup.Channel.LIBYANA,
            sender_digest=observation.sender_digest,
            amount_millimes=1000,
            created_at__lte=observation.observation_at + CLOCK_SKEW_TOLERANCE,
            auto_verify_expires_at__gte=observation.received_at,
        )
        if list(matches.values_list("pk", flat=True)[:2]) != [topup.pk]:
            raise CommandError("Ambiguous request.")
        if (
            GatewayObservation.objects.filter(
                transfer_digest=observation.transfer_digest,
            )
            .exclude(pk=observation.pk)
            .exists()
        ):
            raise CommandError("Duplicate observation requires review.")
        if TransferTopup.objects.filter(matched_observation=observation).exists():
            raise CommandError("Observation has already been used.")
        if FundingReference.objects.filter(pk=reference).exists():
            raise CommandError("Synthetic reference already reserved.")
        if Wallet.objects.filter(account=account, frozen=True).exists():
            raise CommandError("Wallet frozen.")

        self.stdout.write(f"TEST_ONLY: request={topup.pk}, amount=1000 millimes")
        if not options["apply_test_credit"]:
            self.stdout.write("DRY_RUN_OK: no changes. No independent settlement verified.")
            return

        reservation = FundingReference.objects.create(
            reference=reference,
            purpose=FundingReference.Purpose.TOPUP,
        )
        topup.settlement = reservation
        entry = settle_topup_credit(
            account=account,
            topup=topup,
            approval_mode=TransferTopup.ApprovalMode.AUTOMATIC,
            actor=None,
            observation=observation,
        )
        observation.state = GatewayObservation.State.AUTO_APPROVED
        observation.save(update_fields=("state",))
        AuditRecord.objects.create(
            action="wallet3.libyana_staging_test_credit",
            domain="wallet2",
            target_type="transfer_topup",
            target_id=str(topup.pk),
            reason="Synthetic staging replay; no independent provider settlement verified.",
            source="wallet2.management.replay_libyana_staging_test",
            new_state={
                "test_only": True,
                "amount_millimes": 1000,
                "event_id": str(observation.event_id),
                "reference": reference,
                "status": topup.status,
            },
        )
        transaction.on_commit(
            lambda: self.stdout.write(
                f"TEST_CREDITED: balance_millimes={entry.balance_after_millimes}"
            )
        )
