from django.urls import path

from .views import (
    AdminManualEntitlementView,
    MyEntitlementDecisionView,
    MyEntitlementsView,
    PaywallOpenedEventView,
)

app_name = "entitlements"

urlpatterns = [
    path("entitlements/me", MyEntitlementsView.as_view(), name="mine"),
    path(
        "entitlements/me/<path:entitlement_code>",
        MyEntitlementDecisionView.as_view(),
        name="decision",
    ),
    path("entitlements/admin/grants", AdminManualEntitlementView.as_view(), name="admin-grant"),
    path(
        "entitlements/free-access/paywall-event",
        PaywallOpenedEventView.as_view(),
        name="free-access-paywall-event",
    ),
]
