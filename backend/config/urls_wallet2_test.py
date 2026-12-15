"""Explicit test-only URL configuration; never a production ROOT_URLCONF."""

from django.urls import path

from apps.wallet2.admin_views import (
    WalletAccountingView,
    WalletAdminPilotView,
    WalletGatewayReviewView,
)
from apps.wallet2.gateway_views import GatewayEventView
from apps.wallet2.refund_views import (
    BankRefundCompletionView,
    BankRefundConsentView,
    WalletRefundCompletionView,
    WalletRefundConsentView,
)
from apps.wallet2.restriction_views import WalletRestrictionView
from apps.wallet2.views import WalletOperationView, WalletPilotView
from config.urls import urlpatterns as existing_patterns

urlpatterns = [
    *existing_patterns,
    path("api/v1/wallet-pilot", WalletPilotView.as_view(), name="wallet-pilot"),
    path("api/v1/wallet-pilot/operation", WalletOperationView.as_view(), name="wallet-operation"),
    path(
        "api/v1/wallet-gateway-pilot/events",
        GatewayEventView.as_view(),
        name="wallet-gateway-events",
    ),
    path("api/v1/wallet-admin-pilot", WalletAdminPilotView.as_view(), name="wallet-admin-pilot"),
    path(
        "api/v1/wallet-admin-pilot/trial-balance",
        WalletAccountingView.as_view(),
        name="wallet-trial-balance",
    ),
    path(
        "api/v1/wallet-admin-pilot/gateway",
        WalletGatewayReviewView.as_view(),
        name="wallet-gateway-review",
    ),
    path(
        "api/v1/wallet-admin-pilot/restrictions",
        WalletRestrictionView.as_view(),
        name="wallet-restrictions",
    ),
    path(
        "api/v1/wallet-pilot/refunds/<uuid:claim_id>/consent",
        WalletRefundConsentView.as_view(),
        name="wallet-refund-consent",
    ),
    path(
        "api/v1/wallet-admin-pilot/refunds/<uuid:claim_id>/complete",
        WalletRefundCompletionView.as_view(),
        name="wallet-refund-complete",
    ),
    path(
        "api/v1/wallet-pilot/refunds/<uuid:claim_id>/bank-consent",
        BankRefundConsentView.as_view(),
        name="bank-refund-consent",
    ),
    path(
        "api/v1/wallet-admin-pilot/refunds/<uuid:claim_id>/complete-bank",
        BankRefundCompletionView.as_view(),
        name="bank-refund-complete",
    ),
]
