from django.urls import path

from .views import (
    CosmeticCatalogView,
    CosmeticEquipmentView,
    CosmeticInventoryView,
    CosmeticProductView,
)

from .theme_views import PublishedThemeView, ThemePublishView
from .admin_views import AdminThemeDraftView, AdminCosmeticGrantView

app_name = "cosmetics"

urlpatterns = [
    path("cosmetics/admin/theme-drafts", AdminThemeDraftView.as_view(), name="admin-theme-drafts"),
    path("cosmetics/admin/grants", AdminCosmeticGrantView.as_view(), name="admin-grants"),
    path("cosmetics/themes", PublishedThemeView.as_view(), name="themes"),
    path("cosmetics/admin/themes/<uuid:product_id>/publish", ThemePublishView.as_view(), name="theme-publish"),
    path("cosmetics/catalog", CosmeticCatalogView.as_view(), name="catalog"),
    path("cosmetics/products/<uuid:pk>", CosmeticProductView.as_view(), name="product"),
    path("cosmetics/inventory", CosmeticInventoryView.as_view(), name="inventory"),
    path("cosmetics/equipped", CosmeticEquipmentView.as_view(), name="equipped"),
]
