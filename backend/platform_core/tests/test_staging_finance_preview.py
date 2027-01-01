import pytest
from django.core.management import CommandError
from django.http import JsonResponse
from django.test import RequestFactory, override_settings

from apps.accounts.play_distribution import play_financial_request_blocked
from platform_core.management.commands.production_preflight import (
    STAGING_PREVIEW_DISABLED_FLAGS,
    validate_staging_wallet_feature_flags,
)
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


def preview_preflight_settings() -> dict[str, object]:
    return {
        **dict.fromkeys(STAGING_PREVIEW_DISABLED_FLAGS, False),
        "STAGING_FINANCIAL_PREVIEW_ONLY": True,
        "WALLET2_ENABLED": True,
        "WALLET2_STUDENT_API_ENABLED": True,
        "WALLET2_ADMIN_API_ENABLED": True,
        "WALLET3_LEDGER_ENABLED": True,
        "MIDDLEWARE": ["platform_core.staging_finance.StagingFinancePreviewMiddleware"],
    }


def test_preflight_accepts_disabled_checkout_in_financial_preview() -> None:
    with override_settings(**preview_preflight_settings()):
        validate_staging_wallet_feature_flags()


@pytest.mark.parametrize("flag", STAGING_PREVIEW_DISABLED_FLAGS)
def test_preflight_rejects_reenabled_financial_feature(flag: str) -> None:
    with (
        override_settings(**(preview_preflight_settings() | {flag: True})),
        pytest.raises(CommandError, match="requires all financial writes disabled"),
    ):
        validate_staging_wallet_feature_flags()


def test_preflight_requires_preview_middleware() -> None:
    with (
        override_settings(**(preview_preflight_settings() | {"MIDDLEWARE": []})),
        pytest.raises(CommandError, match="middleware is missing"),
    ):
        validate_staging_wallet_feature_flags()


def test_preflight_retains_legacy_wallet_checkout_requirement() -> None:
    with (
        override_settings(
            **(preview_preflight_settings() | {"STAGING_FINANCIAL_PREVIEW_ONLY": False})
        ),
        pytest.raises(CommandError, match="feature flags are incomplete"),
    ):
        validate_staging_wallet_feature_flags()
