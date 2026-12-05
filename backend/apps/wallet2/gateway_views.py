from uuid import UUID

from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .gateway import MAX_BODY_BYTES, gateway_enabled, receive_event


class GatewayEventView(APIView):
    authentication_classes = ()
    permission_classes = ()

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response

    def post(self, request):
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
            state, created = receive_event(
                device_id=device,
                issued_at=request.headers.get("X-Wallet-Gateway-Issued-At", ""),
                signature=request.headers.get("X-Wallet-Gateway-Signature", ""),
                body=request.body,
            )
        except ValueError:
            raise PermissionDenied("Gateway event refused.") from None
        return Response({"state": state, "created": created}, status=201 if created else 200)
