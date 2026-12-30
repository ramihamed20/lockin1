"""Mobile Bearer-token authentication views for Android and future iOS clients.

All endpoints in this module are strictly JSON-only and never rely on browser
cookies for authentication, preserving CsrfEnforcedSessionAuthentication for
every browser/web endpoint without weakening web CSRF guarantees.
"""

from __future__ import annotations

from django.conf import settings
from django.contrib.auth import authenticate
from django.http import HttpRequest
from rest_framework import serializers, status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from platform_core.network import client_ip

from .authentication import CsrfEnforcedSessionAuthentication, MobileBearerTokenAuthentication
from .mobile_auth import (
    MobileAuthError,
    issue_mobile_session_tokens,
    revoke_mobile_session,
    rotate_mobile_session_tokens,
    serialize_mobile_token_payload,
)
from .models import AccountSecurityEvent, AuthAttempt, MobileSessionToken, SocialIdentity, User
from .oauth import (
    OAuthAccountLinkError,
    OAuthConfigurationError,
    OAuthGoogleManagedEmailRequired,
    OAuthProviderError,
    OAuthRegistrationUnavailable,
    OAuthSignupRequired,
    verify_google_onetap_credential,
)
from .passkeys import PasskeyError, finish_mobile_passkey_authentication
from .rate_limits import AttemptBudget, reserve_attempts
from .serializers import (
    GoogleOneTapSerializer,
    LoginSerializer,
    PasskeyLoginVerifySerializer,
    UserSerializer,
)
from .services import (
    AccountStateError,
    auth_attempt_fingerprint,
    clear_login_failures,
    login_fingerprint,
)
from .views import (
    OAuthUnavailable,
    PasskeyLoginOptionsView,
    PasswordResetConfirmView,
    PasswordResetGrantView,
    PasswordResetRequestView,
    PasswordResetVerifyCodeView,
    RegisterView,
    RegistrationUnavailable,
    RequestRejected,
    ResendVerificationView,
    TooManyAccountRequests,
    VerifyEmailView,
    _enforce_sensitive_request_limit,
    _http_request,
    _mark_no_store,
    _user,
)

_MOBILE_META_KEYS = frozenset({"platform", "device_name", "app_version"})


def _strip_mobile_meta(raw_data: object) -> dict[str, object]:
    if not isinstance(raw_data, dict):
        return {}
    return {str(k): v for k, v in raw_data.items() if str(k) not in _MOBILE_META_KEYS}


def _client_device_meta(request: Request) -> tuple[str, str, str]:
    platform = str(
        request.data.get("platform") or request.headers.get("X-Lockin-Platform") or "android"
    )
    device_name = str(
        request.data.get("device_name") or request.headers.get("X-Lockin-Device") or ""
    )
    app_version = str(
        request.data.get("app_version") or request.headers.get("X-Lockin-App-Version") or ""
    )
    return platform, device_name, app_version


class MobileRefreshSerializer(serializers.Serializer):  # type: ignore[type-arg]
    refresh_token = serializers.CharField(min_length=32, max_length=256, trim_whitespace=True)


class MobileLoginView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    def get_authenticate_header(self, request: Request) -> str:
        return 'Bearer realm="lockin"'

    def post(self, request: Request) -> Response:
        serializer = LoginSerializer(data=_strip_mobile_meta(request.data))
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        email = str(data["email"])
        remote_address = client_ip(request)
        fingerprint = login_fingerprint(email=email, remote_address=remote_address)
        source_fingerprint = auth_attempt_fingerprint(
            scope="login_source", identifier="*", remote_address=remote_address
        )
        account_fingerprint = auth_attempt_fingerprint(
            scope="login_account", identifier=email, remote_address="*"
        )
        window = int(settings.ACCOUNT_LOGIN_WINDOW_SECONDS)
        attempts = reserve_attempts(
            [
                AttemptBudget(
                    "login", fingerprint, window, int(settings.ACCOUNT_LOGIN_ATTEMPT_LIMIT)
                ),
                AttemptBudget(
                    "login_source",
                    source_fingerprint,
                    window,
                    int(settings.ACCOUNT_LOGIN_SOURCE_ATTEMPT_LIMIT),
                ),
                AttemptBudget(
                    "login_account",
                    account_fingerprint,
                    window,
                    int(settings.ACCOUNT_LOGIN_ACCOUNT_ATTEMPT_LIMIT),
                ),
            ]
        )
        if attempts is None:
            raise TooManyAccountRequests()

        http_req: HttpRequest = _http_request(request)
        user = authenticate(http_req, username=email, password=str(data["password"]))
        if not isinstance(user, User) or not user.is_email_verified:
            raise AuthenticationFailed(
                "The email or password is incorrect.", code="invalid_credentials"
            )

        platform, device_name, app_version = _client_device_meta(request)
        try:
            issued = issue_mobile_session_tokens(
                user=user,
                platform=platform,
                device_name=device_name,
                app_version=app_version,
                remember_me=bool(data.get("remember_me", True)),
            )
        except AccountStateError as error:
            raise AuthenticationFailed(
                "The email or password is incorrect.", code="invalid_credentials"
            ) from error

        clear_login_failures(key_hash=fingerprint)
        AuthAttempt.objects.filter(pk__in=attempts).delete()
        response = Response(
            {
                "user": UserSerializer(user).data,
                **serialize_mobile_token_payload(issued),
            }
        )
        _mark_no_store(response)
        return response


class MobileGoogleAuthView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = GoogleOneTapSerializer(data=_strip_mobile_meta(request.data))
        serializer.is_valid(raise_exception=True)
        _enforce_sensitive_request_limit(
            request=request,
            scope="oauth_start",
            identifier="mobile_google",
        )
        data = serializer.validated_data
        try:
            user = verify_google_onetap_credential(
                request=_http_request(request),
                credential=str(data["credential"]),
                preferred_language=str(data["preferred_language"]),
                remember_me=bool(data["remember_me"]),
                policy_accepted=bool(data["accept_policies"]),
                open_web_session=False,
            )
        except OAuthConfigurationError as error:
            raise OAuthUnavailable() from error
        except OAuthRegistrationUnavailable as error:
            raise RegistrationUnavailable() from error
        except OAuthSignupRequired as error:
            raise RequestRejected(str(error), code="signup_required") from error
        except OAuthGoogleManagedEmailRequired as error:
            raise RequestRejected(str(error), code="google_managed_email_required") from error
        except OAuthAccountLinkError as error:
            raise RequestRejected(str(error), code="account_link_required") from error
        except OAuthProviderError as error:
            raise RequestRejected(str(error), code="provider_error") from error

        platform, device_name, app_version = _client_device_meta(request)
        try:
            issued = issue_mobile_session_tokens(
                user=user,
                platform=platform,
                device_name=device_name,
                app_version=app_version,
                remember_me=bool(data["remember_me"]),
                event_type=AccountSecurityEvent.EventType.SOCIAL_LOGIN_SUCCEEDED,
                metadata={
                    "provider": SocialIdentity.Provider.GOOGLE,
                    "method": "credential_manager",
                },
            )
        except AccountStateError as error:
            raise RequestRejected(
                "This account cannot sign in.", code="account_inactive"
            ) from error

        response = Response(
            {
                "user": UserSerializer(user).data,
                **serialize_mobile_token_payload(issued),
            }
        )
        _mark_no_store(response)
        return response


class MobilePasskeyOptionsView(PasskeyLoginOptionsView):
    authentication_classes: list[type] = []


class MobilePasskeyVerifyView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        serializer = PasskeyLoginVerifySerializer(data=_strip_mobile_meta(request.data))
        serializer.is_valid(raise_exception=True)
        _enforce_sensitive_request_limit(
            request=request,
            scope="oauth_start",
            identifier="mobile_passkey_verify",
        )
        data = serializer.validated_data
        try:
            user, remember_me = finish_mobile_passkey_authentication(
                request=_http_request(request),
                challenge_id=str(data["challenge_id"]),
                credential=dict(data["credential"]),
            )
        except PasskeyError as error:
            raise RequestRejected(str(error), code=error.code) from error

        platform, device_name, app_version = _client_device_meta(request)
        try:
            issued = issue_mobile_session_tokens(
                user=user,
                platform=platform,
                device_name=device_name,
                app_version=app_version,
                remember_me=bool(remember_me),
                event_type=AccountSecurityEvent.EventType.PASSKEY_LOGIN_SUCCEEDED,
                metadata={"method": "mobile_passkey"},
            )
        except AccountStateError as error:
            raise RequestRejected(
                "This account cannot sign in.", code="account_inactive"
            ) from error

        response = Response(
            {
                "user": UserSerializer(user).data,
                **serialize_mobile_token_payload(issued),
            }
        )
        _mark_no_store(response)
        return response


class MobileRefreshView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    def get_authenticate_header(self, request: Request) -> str:
        return 'Bearer realm="lockin"'

    def post(self, request: Request) -> Response:
        serializer = MobileRefreshSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _enforce_sensitive_request_limit(
            request=request,
            scope="mobile_refresh",
            identifier=client_ip(request),
        )
        _, _, app_version = _client_device_meta(request)
        try:
            issued = rotate_mobile_session_tokens(
                raw_refresh_token=str(serializer.validated_data["refresh_token"]),
                app_version=app_version,
            )
        except MobileAuthError as error:
            raise AuthenticationFailed(str(error), code=error.code) from error

        response = Response(
            {
                "user": UserSerializer(issued.token_record.user).data,
                **serialize_mobile_token_payload(issued),
            }
        )
        _mark_no_store(response)
        return response


class MobileLogoutView(APIView):
    authentication_classes = [MobileBearerTokenAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        token_record = request.auth
        if isinstance(token_record, MobileSessionToken):
            revoke_mobile_session(token_record=token_record)
        response = Response(status=status.HTTP_204_NO_CONTENT)
        _mark_no_store(response)
        return response


class MobileSessionExchangeView(APIView):
    """Exchange an already-authenticated session (web/QR/Telegram) for mobile Bearer tokens."""

    authentication_classes = [
        MobileBearerTokenAuthentication,
        CsrfEnforcedSessionAuthentication,
    ]
    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        user = _user(request)
        platform, device_name, app_version = _client_device_meta(request)
        try:
            issued = issue_mobile_session_tokens(
                user=user,
                platform=platform,
                device_name=device_name,
                app_version=app_version,
                remember_me=bool(request.data.get("remember_me", True)),
                metadata={"method": "session_exchange"},
            )
        except AccountStateError as error:
            raise RequestRejected(
                "This account cannot sign in.", code="account_inactive"
            ) from error

        response = Response(
            {
                "user": UserSerializer(user).data,
                **serialize_mobile_token_payload(issued),
            }
        )
        _mark_no_store(response)
        return response


class MobileRegisterView(RegisterView):
    authentication_classes: list[type] = []


class MobileVerifyEmailView(VerifyEmailView):
    authentication_classes: list[type] = []


class MobileResendVerificationView(ResendVerificationView):
    authentication_classes: list[type] = []


class MobilePasswordResetRequestView(PasswordResetRequestView):
    authentication_classes: list[type] = []


class MobilePasswordResetVerifyCodeView(PasswordResetVerifyCodeView):
    authentication_classes: list[type] = []


class MobilePasswordResetGrantView(PasswordResetGrantView):
    authentication_classes: list[type] = []


class MobilePasswordResetConfirmView(PasswordResetConfirmView):
    authentication_classes: list[type] = []
