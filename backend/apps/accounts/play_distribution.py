"""Payment eligibility for Play-distributed student sessions.

The distribution marker is supplied by the compiled mobile client. Once a
session is marked, the restriction survives access and refresh-token rotation.
Client metadata is not device attestation; do not use it as proof of app origin
for privileged actions or use this policy to replace endpoint authorization.
"""

from __future__ import annotations

PLAY_SUFFIX = "-play"
CLOSED_TESTING_SUFFIX = "-closed-testing"
READ_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
READ_ONLY_FINANCIAL_PATHS = frozenset(
    {
        "/subscriptions/current",
    }
)
FINANCIAL_PREFIXES = (
    "/payments",
    "/subscriptions",
    "/wallet",
    "/wallet-pilot",
    "/wallet-admin-pilot",
    "/refunds",
    "/refund-requests",
    "/invoices",
    "/billing",
    "/catalog/products",
    "/admin",
    "/operations/admin",
    "/entitlements/admin",
    "/wallet-gateway-live",
    "/wallet-gateway-pilot",
    "/store",
    "/cosmetics",
    "/operations/actions",
    "/operations/configuration",
)


def is_play_version(version: str | None) -> bool:
    return str(version or "").strip().lower().endswith((PLAY_SUFFIX, CLOSED_TESTING_SUFFIX))


def pin_play_version(stored: str, reported: str) -> str:
    """Keep the distribution marker sticky for the lifetime of a token pair."""
    if is_play_version(stored):
        return stored
    return str(reported or stored).strip()[:32]


def play_financial_request_blocked(path: str, method: str) -> bool:
    route = path.removeprefix("/api/v1").rstrip("/")
    if route in READ_ONLY_FINANCIAL_PATHS and method.upper() in READ_METHODS:
        return False
    return any(route == prefix or route.startswith(prefix + "/") for prefix in FINANCIAL_PREFIXES)
