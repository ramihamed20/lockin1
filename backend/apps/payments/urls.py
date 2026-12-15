from django.urls import path

from .production_wallet import ProductionWalletSummaryView
from .telegram_views import TelegramWebhookView
from .views import (
    LockinCodePreviewView,
    LockinCodeRedeemView,
    ManualInstallmentPaymentView,
    ManualLibyanaPaymentView,
    MyLockinCodeRedemptionsView,
    MyPaymentsView,
    PaymentIntentView,
)

app_name = "payments"

urlpatterns = [
    path("payments", MyPaymentsView.as_view(), name="mine"),
    path("wallet/summary", ProductionWalletSummaryView.as_view(), name="wallet-summary"),
    path("payments/intents", PaymentIntentView.as_view(), name="intent"),
    path("payments/manual-libyana", ManualLibyanaPaymentView.as_view(), name="manual-libyana"),
    path(
        "payments/manual-libyana/installment",
        ManualInstallmentPaymentView.as_view(),
        name="manual-libyana-installment",
    ),
    path(
        "payments/lockin-codes/preview",
        LockinCodePreviewView.as_view(),
        name="lockin-code-preview",
    ),
    path(
        "payments/lockin-codes/redeem",
        LockinCodeRedeemView.as_view(),
        name="lockin-code-redeem",
    ),
    path(
        "payments/lockin-codes/mine",
        MyLockinCodeRedemptionsView.as_view(),
        name="lockin-code-mine",
    ),
    # Public by URL, authenticated by the secret header Telegram echoes. Kept
    # under billing/ alongside the provider webhook it resembles.
    path(
        "billing/webhooks/telegram",
        TelegramWebhookView.as_view(),
        name="telegram-webhook",
    ),
]
