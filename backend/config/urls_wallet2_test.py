"""Explicit test-only URL configuration; never a production ROOT_URLCONF."""
from django.urls import path
from config.urls import urlpatterns as existing_patterns
from apps.wallet2.admin_views import WalletAdminPilotView
from apps.wallet2.views import WalletPilotView
from apps.wallet2.refund_views import WalletRefundConsentView, WalletRefundCompletionView

urlpatterns = [*existing_patterns, path("api/v1/wallet-pilot", WalletPilotView.as_view(), name="wallet-pilot"),
    path("api/v1/wallet-admin-pilot", WalletAdminPilotView.as_view(), name="wallet-admin-pilot"),
    path("api/v1/wallet-pilot/refunds/<uuid:claim_id>/consent", WalletRefundConsentView.as_view(), name="wallet-refund-consent"),
    path("api/v1/wallet-admin-pilot/refunds/<uuid:claim_id>/complete", WalletRefundCompletionView.as_view(), name="wallet-refund-complete"),
]
