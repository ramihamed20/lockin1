"""Web and Mobile authentication endpoints for the isolated Lock-in Demo track.

- ``GET  /api/v1/auth/demo/status`` — reports whether demo login is enabled.
- ``POST /api/v1/auth/demo`` — provisions/restores an isolated demo student and
  opens a standard Django HttpOnly cookie session (Web/Staging browser).
- ``POST /api/v1/auth/mobile/demo`` — JSON-only endpoint (no cookies/CSRF) that
  provisions/restores an isolated demo student and issues an ``AccountSession``
  + opaque Bearer access/refresh token pair for Capacitor Android/iOS.
"""

from __future__ import annotations

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import APIException
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from platform_core.network import client_ip

from .demo_auth import (
    DemoCatalogNotReadyError,
    DemoRateLimitedError,
    DemoUnavailableError,
    is_demo_login_ready,
    provision_or_restore_demo_user,
)
from .mobile_auth import issue_mobile_session_tokens, serialize_mobile_token_payload
from .mobile_views import _client_device_meta, _strip_mobile_meta
from .models import AccountSecurityEvent, User
from .serializers import UserSerializer
from .services import AccountStateError, establish_account_session
from .views import RequestRejected, TooManyAccountRequests, _http_request, _mark_no_store


class DemoServiceUnavailable(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_code = "demo_unavailable"
    default_detail = "Demo access is currently unavailable."


class DemoLoginSerializer(serializers.Serializer):  # type: ignore[type-arg]
    preferred_language = serializers.ChoiceField(
        choices=User.Language.choices,
        required=False,
        default=User.Language.ENGLISH,
    )
    restore_token = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=256,
        trim_whitespace=True,
    )


class DemoStatusView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        response = Response({"enabled": is_demo_login_ready()})
        _mark_no_store(response)
        return response


class WebDemoLoginView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(request=DemoLoginSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = DemoLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            result = provision_or_restore_demo_user(
                preferred_language=str(data.get("preferred_language") or User.Language.ENGLISH),
                restore_token=str(data.get("restore_token") or ""),
                remote_address=client_ip(request),
            )
        except DemoUnavailableError as error:
            raise RequestRejected(str(error), code=error.code) from error
        except DemoCatalogNotReadyError as error:
            raise DemoServiceUnavailable(str(error), code=error.code) from error
        except DemoRateLimitedError as error:
            raise TooManyAccountRequests(str(error)) from error

        http_req = _http_request(request)
        establish_account_session(request=http_req, user=result.user, remember_me=True)
        response = Response(
            {
                "user": UserSerializer(result.user).data,
                "demo_restore_token": result.restore_token,
                "restored": result.restored,
            },
            status=status.HTTP_200_OK,
        )
        _mark_no_store(response)
        return response


class MobileDemoLoginView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    def get_authenticate_header(self, request: Request) -> str:
        return 'Bearer realm="lockin"'

    @extend_schema(request=DemoLoginSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = DemoLoginSerializer(data=_strip_mobile_meta(request.data))
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            result = provision_or_restore_demo_user(
                preferred_language=str(data.get("preferred_language") or User.Language.ENGLISH),
                restore_token=str(data.get("restore_token") or ""),
                remote_address=client_ip(request),
            )
        except DemoUnavailableError as error:
            raise RequestRejected(str(error), code=error.code) from error
        except DemoCatalogNotReadyError as error:
            raise DemoServiceUnavailable(str(error), code=error.code) from error
        except DemoRateLimitedError as error:
            raise TooManyAccountRequests(str(error)) from error

        platform, device_name, app_version = _client_device_meta(request)
        try:
            issued = issue_mobile_session_tokens(
                user=result.user,
                platform=platform,
                device_name=device_name or "Lock-in Demo Device",
                app_version=app_version,
                remember_me=True,
                event_type=AccountSecurityEvent.EventType.LOGIN_SUCCEEDED,
                metadata={"method": "mobile_demo", "restored": str(result.restored).lower()},
            )
        except AccountStateError as error:
            raise RequestRejected(
                "This demo account cannot sign in.", code="account_inactive"
            ) from error

        response = Response(
            {
                "user": UserSerializer(result.user).data,
                **serialize_mobile_token_payload(issued),
                "demo_restore_token": result.restore_token,
                "restored": result.restored,
            },
            status=status.HTTP_200_OK,
        )
        _mark_no_store(response)
        return response
