from typing import Any

from django.core.exceptions import ObjectDoesNotExist
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied, Throttled, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import auth_attempt_fingerprint
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability

from .admin_views import WalletAdminPrivateView, no_store, operator
from .models import WalletRestrictionEvent
from .wallet_restrictions import apply_restriction, wallet_restrictions_enabled


class RestrictionSerializer(serializers.Serializer[Any]):
    action = serializers.ChoiceField(choices=WalletRestrictionEvent.Kind.values)
    wallet_id = serializers.UUIDField()
    revision = serializers.RegexField(r"^(?:0|[1-9][0-9]{0,18})$", max_length=19)
    reason = serializers.CharField(min_length=8, max_length=300)
    current_password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)


class WalletRestrictionView(WalletAdminPrivateView):
    @sensitive_variables("serializer", "data")
    def post(self, request: Request) -> Response:
        if not wallet_restrictions_enabled():
            raise NotFound()
        actor = operator(request)
        if not any(
            has_operational_capability(actor, capability)
            for capability in (
                Capability.WALLET_RESTRICT,
                Capability.WALLET_RELEASE,
            )
        ):
            raise PermissionDenied()
        scope = "wallet_restriction_password"
        fingerprint = auth_attempt_fingerprint(
            scope=scope, identifier=str(actor.pk), remote_address=""
        )
        if reserve_attempts([AttemptBudget(scope, fingerprint, 300, 8)]) is None:
            raise Throttled(wait=300)
        serializer = RestrictionSerializer(data=request.data)
        if not serializer.is_valid():
            raise ValidationError({"detail": "Invalid wallet restriction request."})
        data = serializer.validated_data
        try:
            event = apply_restriction(
                actor_id=actor.pk,
                wallet_id=data["wallet_id"],
                action=data["action"],
                revision=int(data["revision"]),
                reason=data["reason"],
                current_password=data["current_password"],
                key=request.headers.get("Idempotency-Key", ""),
            )
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError(
                {"detail": "Wallet restriction unavailable. Check permission and state."}
            ) from None
        return no_store(
            {"event_id": str(event.pk), "revision": str(event.revision), "status": event.kind}
        )
