from django.http import JsonResponse
from django.test import RequestFactory

from apps.accounts.play_distribution import play_financial_request_blocked
from platform_core.staging_finance import StagingFinancePreviewMiddleware


def test_preview_cannot_execute_financial_views():
    factory = RequestFactory()
    middleware = StagingFinancePreviewMiddleware(lambda request: JsonResponse({"ordinary": True}))
    for route in (
        "/wallet-pilot",
        "/wallet-gateway-pilot/events",
        "/payments/manual-libyana",
        "/billing/webhooks/telegram",
        "/subscriptions/current/cancel",
        "/refunds/claims",
        "/store/themes/mock/purchase",
        "/cosmetics/admin/grants",
        "/operations/admin/purchases/mock/refunds",
        "/operations/actions/mock/execute",
    ):
        response = middleware(factory.post("/api/v1" + route, {}))
        assert response.status_code == 403, route
        assert play_financial_request_blocked("/api/v1" + route, "POST"), route
    assert middleware(factory.get("/api/v1/wallet-pilot")).status_code == 200
    mobile = factory.get("/api/v1/wallet-pilot", HTTP_AUTHORIZATION="Bearer mock")
    assert middleware(mobile).status_code == 403
    assert middleware(factory.get("/api/v1/subscriptions/current")).status_code == 200
    assert middleware(factory.post("/api/v1/questions/mock", {})).status_code == 200
