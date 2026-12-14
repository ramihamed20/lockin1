from typing import Any
from uuid import UUID

from rest_framework.exceptions import NotFound, PermissionDenied, Throttled, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import auth_attempt_fingerprint
from platform_core.network import client_ip

from .gateway import MAX_BODY_BYTES, gateway_enabled, receive_event, record_gateway_error
from .libyana_autopay import auto_credit_effective_enabled


class GatewayEventView(APIView):
    authentication_classes = ()
    permission_classes = ()

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response

    def post(self, request: Request) -> Response:
        if not gateway_enabled():
            raise NotFound()
        if not request.is_secure():
            raise PermissionDenied()
        size = request.headers.get("Content-Length", "")
        if not 1 <= len(size) <= 3 or not size.isascii() or not size.isdigit():
            raise ValidationError({"detail": "Invalid gateway event length."})
        if not 0 < int(size) <= MAX_BODY_BYTES:
            raise ValidationError({"detail": "Invalid gateway event length."})
        if request.content_type != "application/json":
            raise ValidationError({"detail": "Gateway events require application/json."})
        try:
            device = UUID(request.headers.get("X-Wallet-Gateway-Device", ""))
        except ValueError:
            raise PermissionDenied("Gateway event refused.") from None
        # Budget the network before key lookup, so a stream of invented device IDs
        # cannot bypass the limit or force an unbounded number of device lookups.
        scope = "wallet_gateway"
        address = auth_attempt_fingerprint(
            scope=scope, identifier="", remote_address=client_ip(request)
        )
        if reserve_attempts([AttemptBudget(scope, address, 60, 60)]) is None:
            raise Throttled(wait=60)
        try:
            state, created = receive_event(
                device_id=device,
                issued_at=request.headers.get("X-Wallet-Gateway-Issued-At", ""),
                signature=request.headers.get("X-Wallet-Gateway-Signature", ""),
                body=request.body,
            )
        except ValueError as error:
            record_gateway_error(
                device_id=device,
                code=str(error).lower().replace(" ", "_")[:48],
            )
            raise PermissionDenied("Gateway event refused.") from None
        response = Response({"state": state, "created": created}, status=201 if created else 200)
        response["X-Wallet-Gateway-Auto-Credit"] = (
            "on" if auto_credit_effective_enabled() else "off"
        )
        return response
