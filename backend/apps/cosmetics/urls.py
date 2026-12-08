from django.urls import path

from .views import (
    CosmeticCatalogView,
    CosmeticEquipmentView,
    CosmeticInventoryView,
    CosmeticProductView,
)

app_name = "cosmetics"

urlpatterns = [
    path("cosmetics/catalog", CosmeticCatalogView.as_view(), name="catalog"),
    path("cosmetics/products/<uuid:pk>", CosmeticProductView.as_view(), name="product"),
    path("cosmetics/inventory", CosmeticInventoryView.as_view(), name="inventory"),
    path("cosmetics/equipped", CosmeticEquipmentView.as_view(), name="equipped"),
]
