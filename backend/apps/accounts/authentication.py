from typing import Any

from apps.accounts.models import MobileSessionToken, User
from django.contrib.auth.backends import ModelBackend
from rest_framework.authentication import BaseAuthentication, SessionAuthentication
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied

from apps.accounts.mobile_auth import authenticate_mobile_access_token
from apps.accounts.play_distribution import is_play_version, play_financial_request_blocked


class MobileBearerTokenAuthentication(BaseAuthentication):
    """Authenticate native Android/iOS clients via opaque AccountSession-bound Bearer tokens."""

    keyword = "Bearer"

    def _extract_raw_token(self, request) -> str:  # type: ignore[no-untyped-def]
        raw_header = str(request.META.get("HTTP_AUTHORIZATION") or "").strip()
        if raw_header:
            parts = raw_header.split(None, 1)
            if len(parts) == 2 and parts[0].lower() == self.keyword.lower():
                token = parts[1].strip()
                if token:
                    return token
        return str(request.META.get("HTTP_X_LOCKIN_MOBILE_TOKEN") or "").strip()

    def authenticate(self, request):  # type: ignore[no-untyped-def]
        raw_token = self._extract_raw_token(request)
        if not raw_token:
            return None
        result = authenticate_mobile_access_token(raw_token)
        if result is None:
            raise AuthenticationFailed(
                "Invalid or expired mobile session token.", code="invalid_token"
            )
        user, token_record = result
        reported = str(request.headers.get("X-Lockin-App-Version") or "")[:32]
        if is_play_version(reported) and not is_play_version(token_record.app_version):
            # Upgrade an existing native session when it first uses the Play build.
            MobileSessionToken.objects.filter(pk=token_record.pk).update(app_version=reported)
            token_record.app_version = reported
        if is_play_version(token_record.app_version) and play_financial_request_blocked(
            request.path, request.method
        ):
            raise PermissionDenied(
                "Purchases and wallet services are unavailable in this distribution.",
                code="consumption_only",
            )
        raw_request = getattr(request, "_request", request)
        raw_request.lockin_mobile_token = token_record
        raw_request.lockin_mobile_session_key = token_record.account_session.session_key
        return (user, token_record)

    def authenticate_header(self, request) -> str | None:  # type: ignore[no-untyped-def]
        if self._extract_raw_token(request):
            return self.keyword
        return None


class CsrfEnforcedSessionAuthentication(SessionAuthentication):
    """Require CSRF for every unsafe browser request, including login and registration."""

    def authenticate(self, request):  # type: ignore[no-untyped-def]
        raw_request = getattr(request, "_request", request)
        if isinstance(getattr(raw_request, "lockin_mobile_token", None), MobileSessionToken):
            return None
        authentication = super().authenticate(request)
        if authentication is None and request.method not in {"GET", "HEAD", "OPTIONS", "TRACE"}:
            self.enforce_csrf(request)
        return authentication


class LockinModelBackend(ModelBackend):
    """Preload ``cohort__program`` when hydrating ``request.user`` from session.

    Every protected endpoint checks entitlements and/or serializes the reader's
    cohort and program. Loading those two small FK relations in the session user
    query avoids 2 extra round-trips on every authenticated API request.
    """

    def get_user(self, user_id: Any) -> User | None:
        try:
            user = User._default_manager.select_related("cohort__program").get(pk=user_id)
        except User.DoesNotExist:
            return None
        return user if self.user_can_authenticate(user) else None
