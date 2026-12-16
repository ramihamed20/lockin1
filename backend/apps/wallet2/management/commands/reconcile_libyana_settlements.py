from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from apps.wallet2.libyana_autopay import (
    AUTO_VERIFY_WINDOW,
    auto_credit_effective_enabled,
    process_gateway_observation,
)
from apps.wallet2.models import GatewayObservation, ProviderSettlement, TransferTopup
from platform_core.wallet_environment import production_libyana_funding_environment


class Command(BaseCommand):
    help = "Retry recent matched carrier observations after independent evidence arrives."

    def handle(self, *args: Any, **options: Any) -> None:
        if not production_libyana_funding_environment() or not auto_credit_effective_enabled():
            return
        now = timezone.now()
        intents = ProviderSettlement.objects.filter(
            provider="libyana",
            purpose="topup",
            intent_reference__in=TransferTopup.objects.filter(
                carrier_evidence_required=True,
                status=TransferTopup.Status.PENDING,
                auto_verify_expires_at__gte=now,
            ).values("pk"),
        ).values("intent_reference")
        targets = TransferTopup.objects.filter(pk__in=intents)
        ids = list(
            GatewayObservation.objects.filter(
                state=GatewayObservation.State.MATCHED,
                observation_at__gte=now - AUTO_VERIFY_WINDOW,
                sender_digest__in=targets.values("sender_digest"),
                device__revoked_at=None,
            )
            .order_by("received_at", "id")
            .values_list("pk", flat=True)[:25]
        )
        for observation_id in ids:
            with transaction.atomic():
                observation = (
                    GatewayObservation.objects.select_for_update(skip_locked=True)
                    .filter(pk=observation_id, state=GatewayObservation.State.MATCHED)
                    .first()
                )
                if observation is not None:
                    process_gateway_observation(observation=observation, now=timezone.now())
