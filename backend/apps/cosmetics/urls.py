from django.urls import path

from .admin_views import AdminCosmeticGrantView, AdminThemeDraftView
from .store_views import (
    AdminLockCoinPolicyView,
    StoreLedgerView,
    StoreRulesView,
    StoreSummaryView,
    StoreThemeApplyView,
    StoreThemePurchaseView,
    StoreThemesView,
)
from .theme_views import PublishedThemeView, ThemePublishView
from .views import (
    CosmeticCatalogView,
    CosmeticEquipmentView,
    CosmeticInventoryView,
    CosmeticProductView,
)

app_name = "cosmetics"

urlpatterns = [
    path("cosmetics/admin/theme-drafts", AdminThemeDraftView.as_view(), name="admin-theme-drafts"),
    path("cosmetics/admin/grants", AdminCosmeticGrantView.as_view(), name="admin-grants"),
    path("cosmetics/themes", PublishedThemeView.as_view(), name="themes"),
    path(
        "cosmetics/admin/themes/<uuid:product_id>/publish",
        ThemePublishView.as_view(),
        name="theme-publish",
    ),
    path("cosmetics/catalog", CosmeticCatalogView.as_view(), name="catalog"),
    path("cosmetics/products/<uuid:pk>", CosmeticProductView.as_view(), name="product"),
    path("cosmetics/inventory", CosmeticInventoryView.as_view(), name="inventory"),
    path("cosmetics/equipped", CosmeticEquipmentView.as_view(), name="equipped"),
    # Store 1.0 & Lock Coin endpoints
    path("store/summary", StoreSummaryView.as_view(), name="store-summary"),
    path("store/ledger", StoreLedgerView.as_view(), name="store-ledger"),
    path("store/rules", StoreRulesView.as_view(), name="store-rules"),
    path("store/themes", StoreThemesView.as_view(), name="store-themes"),
    path(
        "store/themes/<uuid:product_id>/purchase",
        StoreThemePurchaseView.as_view(),
        name="store-theme-purchase",
    ),
    path("store/themes/apply", StoreThemeApplyView.as_view(), name="store-theme-apply"),
    path("store/admin/policy", AdminLockCoinPolicyView.as_view(), name="store-admin-policy"),
]
