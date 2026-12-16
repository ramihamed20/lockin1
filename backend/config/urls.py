from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from django.urls.resolvers import URLPattern, URLResolver
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from platform_core.wallet_environment import (
    production_gateway_environment,
    wallet_production_environment,
)

handler404 = "apps.public_site.views.public_not_found"

urlpatterns: list[URLPattern | URLResolver] = [
    path("admin/", admin.site.urls),
    path("api/v1/", include("platform_core.api.urls")),
    path("", include("apps.public_site.urls")),
]

if settings.EXPOSE_API_DOCS:
    urlpatterns += [
        path("api/v1/schema/", SpectacularAPIView.as_view(), name="api-schema"),
        path(
            "api/v1/docs/",
            SpectacularSwaggerView.as_view(url_name="api-schema"),
            name="api-docs",
        ),
    ]


if wallet_production_environment():
    urlpatterns += [path("api/v1/", include("apps.wallet2.production_urls"))]

if production_gateway_environment():
    from apps.wallet2.gateway_views import GatewayEventView

    urlpatterns += [
        path(
            "api/v1/wallet-gateway-live/events",
            GatewayEventView.as_view(),
            name="wallet-gateway-live-events",
        )
    ]
