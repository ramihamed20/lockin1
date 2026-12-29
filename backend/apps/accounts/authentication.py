from typing import Any

from django.contrib.auth.backends import ModelBackend
from rest_framework.authentication import SessionAuthentication

from apps.accounts.models import User


class CsrfEnforcedSessionAuthentication(SessionAuthentication):
    """Require CSRF for every unsafe browser request, including login and registration."""

    def authenticate(self, request):  # type: ignore[no-untyped-def]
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
