"""Account-owned production wallet reads, independent of the test pilot."""

from typing import Any

from django.apps import apps
from django.conf import settings
from rest_framework.exceptions import APIException, NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.subscriptions.models import SubscriptionAccount
from platform_core.wallet_environment import wallet_production_environment


class WalletReconciliationRequired(APIException):
    status_code = 503
    default_detail = "Wallet balance requires reconciliation."


class ProductionWalletSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response

    def get(self, request: Request) -> Response:
        if (
            settings.SETTINGS_MODULE != "config.settings.production"
            or getattr(settings, "ENVIRONMENT", "") != "production"
            or getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging"
            or getattr(settings, "WALLET_PRODUCTION_READ_ENABLED", False) is not True
            or getattr(settings, "WALLET_PRODUCTION_SCHEMA_ENABLED", False) is not True
            or not apps.is_installed("apps.wallet2")
        ):
            return Response({"enabled": False})
        user = request.user
        if (
            not isinstance(user, User)
            or not user.is_active
            or user.status != User.Status.ACTIVE
            or not user.is_email_verified
            or user.policy_version != settings.ACCOUNT_POLICY_VERSION
            or user.policy_accepted_at is None
        ):
            raise NotFound()
        from apps.wallet2.ledger import LedgerMismatch, assert_wallet_reconciled
        from apps.wallet2.models import Wallet, WalletEntry

        wallet = Wallet.objects.filter(
            account__primary_user=user,
            account__kind=SubscriptionAccount.Kind.INDIVIDUAL,
            account__status=SubscriptionAccount.Status.ACTIVE,
        ).first()
        balance = None
        entries: list[dict[str, str]] = []
        if wallet is not None:
            try:
                balance = str(assert_wallet_reconciled(wallet))
            except LedgerMismatch as error:
                raise WalletReconciliationRequired() from error
            entries = [
                {
                    "id": str(entry.pk),
                    "direction": entry.direction,
                    "source": entry.source,
                    "amount_millimes": str(entry.amount_millimes),
                    "created_at": entry.created_at.isoformat(),
                }
                for entry in WalletEntry.objects.filter(wallet=wallet).order_by(
                    "-created_at", "-id"
                )[:50]
            ]
        return Response(
            {
                "enabled": True,
                "read_only": not wallet_production_environment(),
                "transactions_enabled": wallet_production_environment(),
                "wallet_exists": wallet is not None,
                "balance_millimes": balance,
                "frozen": bool(wallet and wallet.frozen),
                "entries": entries,
            }
        )
