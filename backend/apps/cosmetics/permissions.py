from django.conf import settings
from rest_framework.permissions import BasePermission
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.accounts.models import User
from platform_core.wallet_environment import staging_wallet_environment


class CosmeticsAccountPermission(BasePermission):
    """Fail closed outside the explicitly enabled, isolated test or staging environment."""

    message = "Cosmetics are not available for this account."

    def has_permission(self, request: Request, view: APIView) -> bool:
        user = request.user
        return (
            getattr(settings, "COSMETICS_API_ENABLED", False) is True
            and (
                getattr(settings, "ENVIRONMENT", "") == "testing"
                or staging_wallet_environment(settings)
            )
            and isinstance(user, User)
            and user.is_authenticated
            and user.is_active
            and user.status == User.Status.ACTIVE
        )
