"""API views for secure cross-device QR login."""

from __future__ import annotations

from typing import cast
from uuid import UUID

from django.conf import settings
from django.http import HttpRequest
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from platform_core.network import client_ip

from .models import User
from .qr_login import (
    QR_REQUESTER_COOKIE_PATH,
    QrLoginError,
    approve_qr_challenge,
    cancel_qr_challenge,
    complete_qr_challenge,
    create_qr_challenge,
    deny_qr_challenge,
    get_qr_challenge_status,
    inspect_qr_challenge,
    qr_requester_cookie_name,
)
from .rate_limits import AttemptBudget, reserve_attempts
from .serializers import (
    QrLoginChallengeIdSerializer,
    QrLoginStartSerializer,
    QrLoginTokenSerializer,
    UserSerializer,
)
from .services import auth_attempt_fingerprint
from .views import RequestRejected, TooManyAccountRequests


def _http_request(request: Request) -> HttpRequest:
    return request._request


def _user(request: Request) -> User:
    if not isinstance(request.user, User):
        raise AuthenticationFailed()
    return request.user


def _mark_qr_response(response: Response) -> Response:
    response["Cache-Control"] = "no-store, private"
    response["Pragma"] = "no-cache"
    response["Referrer-Policy"] = "no-referrer"
    existing_vary = response.get("Vary", "")
    vary_tokens = [tok.strip() for tok in existing_vary.split(",") if tok.strip()]
    if not any(tok.lower() == "cookie" for tok in vary_tokens):
        vary_tokens.append("Cookie")
    response["Vary"] = ", ".join(vary_tokens)
    return response


def _clear_requester_cookie(response: Response) -> None:
    response.delete_cookie(
        qr_requester_cookie_name(),
        path=QR_REQUESTER_COOKIE_PATH,
        samesite="Lax",
    )


def _enforce_qr_rate_limit(
    *,
    request: Request,
    scope: str,
    window_seconds: int,
    limit: int,
    identifier: str = "*",
) -> None:
    remote_address = client_ip(request)
    fingerprint = auth_attempt_fingerprint(
        scope=scope,
        identifier=identifier,
        remote_address=remote_address,
    )
    if (
        reserve_attempts(
            [
                AttemptBudget(
                    scope=scope,
                    key_hash=fingerprint,
                    window_seconds=window_seconds,
                    limit=limit,
                )
            ]
        )
        is None
    ):
        raise TooManyAccountRequests()


class QrLoginStartView(APIView):
    """Create a new QR login challenge and bind its private secret to an HttpOnly cookie."""

    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = QrLoginStartSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_start_source",
            window_seconds=int(settings.ACCOUNT_QR_START_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_START_SOURCE_LIMIT),
        )
        created = create_qr_challenge(
            request=_http_request(request),
            remember_me=bool(serializer.validated_data.get("remember_me", True)),
        )
        response = Response(
            {
                "challenge_id": str(created.challenge.id),
                "qr_url": created.qr_url,
                "status": created.challenge.status,
                "expires_at": created.challenge.expires_at.isoformat(),
                "expires_in": created.expires_in,
                "poll_interval_ms": created.poll_interval_ms,
            },
            status=status.HTTP_201_CREATED,
        )
        production_cookie = bool(
            getattr(settings, "SESSION_COOKIE_SECURE", False) or not settings.DEBUG
        )
        response.set_cookie(
            qr_requester_cookie_name(),
            created.requester_secret,
            max_age=created.expires_in + 30,
            httponly=True,
            secure=production_cookie,
            samesite="Lax",
            path=QR_REQUESTER_COOKIE_PATH,
        )
        return _mark_qr_response(response)


class QrLoginStatusView(APIView):
    """Poll the status of a QR login challenge from its originating browser."""

    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = QrLoginChallengeIdSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = cast(UUID, serializer.validated_data["challenge_id"])
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_poll_source",
            window_seconds=int(settings.ACCOUNT_QR_POLL_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_POLL_SOURCE_LIMIT),
            identifier=str(challenge_id),
        )
        requester_secret = str(request.COOKIES.get(qr_requester_cookie_name()) or "")
        try:
            payload = get_qr_challenge_status(
                challenge_id=challenge_id,
                requester_secret=requester_secret,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        return _mark_qr_response(Response(payload))


class QrLoginInspectView(APIView):
    """Inspect a scanned QR token on an authenticated device and mark it scanned."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        user = _user(request)
        serializer = QrLoginTokenSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_action",
            window_seconds=int(settings.ACCOUNT_QR_ACTION_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_ACTION_LIMIT),
            identifier=str(user.id),
        )
        try:
            payload = inspect_qr_challenge(
                token=str(serializer.validated_data["token"]),
                user=user,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        return _mark_qr_response(Response(payload))


class QrLoginApproveView(APIView):
    """Explicitly approve a scanned QR login challenge from an authenticated device."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        user = _user(request)
        serializer = QrLoginTokenSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_action",
            window_seconds=int(settings.ACCOUNT_QR_ACTION_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_ACTION_LIMIT),
            identifier=str(user.id),
        )
        try:
            payload = approve_qr_challenge(
                token=str(serializer.validated_data["token"]),
                user=user,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        return _mark_qr_response(Response(payload))


class QrLoginDenyView(APIView):
    """Explicitly deny a scanned QR login challenge from an authenticated device."""

    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        user = _user(request)
        serializer = QrLoginTokenSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_action",
            window_seconds=int(settings.ACCOUNT_QR_ACTION_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_ACTION_LIMIT),
            identifier=str(user.id),
        )
        try:
            payload = deny_qr_challenge(
                token=str(serializer.validated_data["token"]),
                user=user,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        return _mark_qr_response(Response(payload))


class QrLoginCompleteView(APIView):
    """Complete an approved QR login challenge on the originating requesting device."""

    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = QrLoginChallengeIdSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = cast(UUID, serializer.validated_data["challenge_id"])
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_complete_source",
            window_seconds=int(settings.ACCOUNT_QR_ACTION_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_ACTION_LIMIT),
            identifier=str(challenge_id),
        )
        requester_secret = str(request.COOKIES.get(qr_requester_cookie_name()) or "")
        try:
            user = complete_qr_challenge(
                request=_http_request(request),
                challenge_id=challenge_id,
                requester_secret=requester_secret,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        response = Response({"user": UserSerializer(user).data})
        _clear_requester_cookie(response)
        return _mark_qr_response(response)


class QrLoginCancelView(APIView):
    """Cancel an active QR login challenge from its originating device."""

    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = QrLoginChallengeIdSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        challenge_id = cast(UUID, serializer.validated_data["challenge_id"])
        _enforce_qr_rate_limit(
            request=request,
            scope="qr_action_source",
            window_seconds=int(settings.ACCOUNT_QR_ACTION_WINDOW_SECONDS),
            limit=int(settings.ACCOUNT_QR_ACTION_LIMIT),
            identifier=str(challenge_id),
        )
        requester_secret = str(request.COOKIES.get(qr_requester_cookie_name()) or "")
        try:
            payload = cancel_qr_challenge(
                challenge_id=challenge_id,
                requester_secret=requester_secret,
            )
        except QrLoginError as error:
            raise RequestRejected(str(error), code=error.code) from error
        response = Response(payload)
        _clear_requester_cookie(response)
        return _mark_qr_response(response)
