"""Staging-only, non-mutating synthetic financial UI fixtures.

No view, provider, database balance or checkout service is called by this
middleware for financial requests. The Play client does not use these fixtures.
"""

from collections.abc import Callable

from django.http import HttpRequest, HttpResponse, JsonResponse

from apps.accounts.play_distribution import FINANCIAL_PREFIXES

READ_METHODS = {"GET", "HEAD"}
EMPTY_LIST: dict[str, object] = {"count": 0, "results": [], "next": None, "previous": None}
WALLET_FIXTURE: dict[str, object] = {
    "test_only": True,
    "balance_millimes": "68000",
    "wallet_code": "MOCK-PREVIEW",
    "can_redeem": True,
    "can_libyana_transfer": True,
    "libyana_demo_cards_enabled": True,
    "can_send_credit": True,
    "libyana_gateway_online": False,
    "checkout_codes_enabled": False,
    "entries": [],
    "topups": [],
    "checkout_quotes": [
        {
            "mode": "new",
            "title": "Demo study plan",
            "plan_id": "mock-plan",
            "price_id": "mock-price",
            "amount_millimes": "35000",
            "term_ends_at": "2027-05-21T00:00:00Z",
        },
    ],
}
MOCK_READS: dict[str, dict[str, object]] = {
    "/wallet-pilot": WALLET_FIXTURE,
    "/wallet/summary": {"test_only": True, "transactions_enabled": False},
    "/catalog/products": {
        "results": [],
        "checkout_available": False,
        "manual_payment_available": False,
    },
    "/payments": EMPTY_LIST,
    "/invoices": EMPTY_LIST,
    "/refunds": EMPTY_LIST,
    "/refund-requests": EMPTY_LIST,
    "/refunds/claims": EMPTY_LIST,
    "/payments/lockin-codes/mine": EMPTY_LIST,
}
STAGING_PREFIXES = (
    *(path for path in FINANCIAL_PREFIXES if path != "/operations/admin"),
    "/operations/admin/purchases",
    "/operations/admin/subscriptions",
    "/operations/admin/plans",
    "/operations/admin/lockin-codes",
    "/operations/admin/entitlements",
    "/operations/admin/free-access",
    "/wallet-gateway-pilot",
    "/store",
    "/cosmetics",
    "/operations/actions",
    "/operations/configuration",
)


def matches(route: str, prefix: str) -> bool:
    return route == prefix or route.startswith(prefix + "/")


class StagingFinancePreviewMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        path = request.path_info.rstrip("/")
        route = path.removeprefix("/api/v1")
        if path.startswith("/api/v1/"):
            # Real entitlement status remains available to web and mobile clients.
            if route == "/subscriptions/current" and request.method in READ_METHODS:
                return self.get_response(request)
            if (
                route.startswith("/operations/admin/users/")
                and request.method not in READ_METHODS
                and ("/actions" in route or "/entitlements" in route)
            ):
                return self.denied()
            if any(matches(route, prefix) for prefix in STAGING_PREFIXES):
                # Synthetic data only, and never as an Android financial endpoint.
                mobile = bool(
                    request.headers.get("Authorization")
                    or request.headers.get("X-Lockin-Mobile-Token")
                    or request.headers.get("X-Lockin-Platform")
                )
                if request.method in READ_METHODS and route in MOCK_READS and not mobile:
                    return JsonResponse({**MOCK_READS[route], "mock_preview": True})
                return self.denied()
        elif matches(path, "/admin") and request.method not in READ_METHODS:
            # Django admin can mutate financial models without a DRF endpoint.
            return self.denied()
        return self.get_response(request)

    @staticmethod
    def denied() -> JsonResponse:
        return JsonResponse(
            {
                "error": {
                    "code": "staging_financial_preview_only",
                    "message": "Financial operations are disabled in Staging.",
                }
            },
            status=403,
        )
