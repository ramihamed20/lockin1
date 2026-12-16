"""Production-only financial routes; never register the synthetic gateway."""

from django.urls import path

from .admin_views import WalletAccountingView, WalletAdminPilotView, WalletGatewayReviewView
from .refund_views import WalletRefundCompletionView, WalletRefundConsentView
from .restriction_views import WalletRestrictionView
from .views import WalletOperationView, WalletPilotView

urlpatterns = [
    path("wallet/live", WalletPilotView.as_view(), name="wallet-live"),
    path("wallet/live/operation", WalletOperationView.as_view(), name="wallet-live-operation"),
    path("wallet/live/admin", WalletAdminPilotView.as_view(), name="wallet-live-admin"),
    path(
        "wallet/live/admin/gateway", WalletGatewayReviewView.as_view(), name="wallet-live-gateway"
    ),
    path(
        "wallet/live/admin/trial-balance",
        WalletAccountingView.as_view(),
        name="wallet-live-trial-balance",
    ),
    path(
        "wallet/live/admin/restrictions",
        WalletRestrictionView.as_view(),
        name="wallet-live-restrictions",
    ),
    path(
        "wallet/live/refunds/<uuid:claim_id>/consent",
        WalletRefundConsentView.as_view(),
        name="wallet-live-refund-consent",
    ),
    path(
        "wallet/live/admin/refunds/<uuid:claim_id>/complete",
        WalletRefundCompletionView.as_view(),
        name="wallet-live-refund-complete",
    ),
]
