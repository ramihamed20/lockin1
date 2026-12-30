from __future__ import annotations

from typing import cast

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import AccountSession, User

from .mobile_push import (
    mobile_push_configured,
    mobile_push_enabled,
    register_mobile_push_device,
    unregister_mobile_push_device,
)
from .models import MobilePushDevice


class MobilePushRegisterSerializer(serializers.Serializer):  # type: ignore[type-arg]
    device_token = serializers.CharField(min_length=20, max_length=4096, trim_whitespace=True)
    platform = serializers.ChoiceField(
        choices=MobilePushDevice.Platform.choices,
        default=MobilePushDevice.Platform.ANDROID,
    )
    app_version = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    locale = serializers.ChoiceField(choices=("ar", "en"), required=False, default="ar")


class MobilePushDeleteSerializer(serializers.Serializer):  # type: ignore[type-arg]
    device_token = serializers.CharField(
        max_length=4096, required=False, allow_blank=True, default=""
    )


def _active_account_session(request: Request) -> AccountSession | None:
    user = cast(User, request.user)
    raw = request._request
    session_key = getattr(raw, "lockin_mobile_session_key", None) or raw.session.session_key
    if not session_key:
        return None
    return AccountSession.objects.filter(
        user=user,
        session_key=session_key,
        expires_at__gt=timezone.now(),
    ).first()


class MobilePushDeviceView(APIView):
    def get(self, request: Request) -> Response:
        session = _active_account_session(request)
        active_count = (
            MobilePushDevice.objects.filter(account_session=session, active=True).count()
            if session is not None
            else 0
        )
        return Response(
            {
                "enabled": mobile_push_enabled(),
                "configured": mobile_push_configured(),
                "registered": active_count > 0,
            }
        )

    def post(self, request: Request) -> Response:
        session = _active_account_session(request)
        if session is None:
            raise PermissionDenied("An active session is required to register push notifications.")
        serializer = MobilePushRegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            device = register_mobile_push_device(
                account_session=session,
                device_token=str(data["device_token"]),
                platform=str(data["platform"]),
                app_version=str(data.get("app_version") or ""),
                locale=str(data.get("locale") or "ar"),
            )
        except ValueError as error:
            raise ValidationError({"device_token": [str(error)]}) from error
        return Response(
            {
                "id": str(device.id),
                "platform": device.platform,
                "active": device.active,
                "configured": mobile_push_configured(),
            },
            status=201,
        )

    def delete(self, request: Request) -> Response:
        session = _active_account_session(request)
        if session is None:
            return Response(status=204)
        serializer = MobilePushDeleteSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        unregister_mobile_push_device(
            account_session=session,
            device_token=str(serializer.validated_data.get("device_token") or ""),
        )
        return Response(status=204)
