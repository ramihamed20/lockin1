"""Explicit test-only URL configuration; never a production ROOT_URLCONF."""
from django.urls import path
from config.urls import urlpatterns as existing_patterns
from apps.wallet2.views import WalletPilotView

urlpatterns = [*existing_patterns, path("api/v1/wallet-pilot", WalletPilotView.as_view(), name="wallet-pilot")]
