from collections.abc import Callable

from django.http import HttpRequest, HttpResponse

API_PATH_PREFIX = "/api/"


class ApiNoStoreMiddleware:
    """Keep API responses out of every cache, including the back/forward cache.

    These responses carry account and session data, and a copy of one is a copy
    of somebody's private state: a shared proxy must not hold it, the browser
    must not replay it from disk after a sign-out, and a page restored from the
    back/forward cache must not be able to re-read it without asking the server
    again. ``no-store`` is the one directive that says all three.

    Scope is deliberately narrow. Only ``/api/`` is touched, so static assets,
    media and any CDN-cached public document keep the caching they already have
    -- in production those are not served by Django at all. A response that has
    already declared its own ``Cache-Control`` is left alone, so an endpoint can
    still opt out deliberately rather than by accident.
    """

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        response = self.get_response(request)
        if not request.path.startswith(API_PATH_PREFIX):
            return response
        if response.has_header("Cache-Control"):
            return response
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
        response.headers["Pragma"] = "no-cache"
        return response


class MobileApiCorsMiddleware:
    """Emit scoped CORS headers on ``/api/`` strictly for allowlisted mobile app origins.

    Capacitor serves bundled local web assets from an app-private origin such as
    ``https://app.lockin.ly`` or ``https://localhost``. Because native clients
    authenticate via ``Authorization: Bearer`` tokens (never ambient browser
    cookies), CORS stays strictly origin-allowlisted without ``Allow-Credentials``
    for untrusted origins and exposes Range headers needed by PDF.js streaming.
    """

    _ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD"
    _ALLOW_HEADERS = (
        "Authorization, X-Lockin-Mobile-Token, Content-Type, Accept, Accept-Language, "
        "Range, If-Range, X-Request-ID, X-Lockin-Platform, X-Lockin-App-Version, "
        "X-Lockin-Build-Code, X-Lockin-Device"
    )
    _EXPOSE_HEADERS = (
        "Content-Range, Accept-Ranges, Content-Length, ETag, X-Request-ID, Content-Disposition"
    )

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        from django.conf import settings

        if not request.path.startswith(API_PATH_PREFIX):
            return self.get_response(request)

        origin = str(request.headers.get("Origin") or "").strip()
        allowed = set(getattr(settings, "MOBILE_CORS_ALLOWED_ORIGINS", ()))
        if not origin or origin not in allowed:
            return self.get_response(request)

        if request.method == "OPTIONS":
            response = HttpResponse(status=204)
            response.headers["Access-Control-Max-Age"] = "600"
        else:
            response = self.get_response(request)

        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Methods"] = self._ALLOW_METHODS
        response.headers["Access-Control-Allow-Headers"] = self._ALLOW_HEADERS
        response.headers["Access-Control-Expose-Headers"] = self._EXPOSE_HEADERS
        existing_vary = response.headers.get("Vary", "")
        if "Origin" not in {part.strip() for part in existing_vary.split(",") if part.strip()}:
            response.headers["Vary"] = f"{existing_vary}, Origin".strip(", ")
        return response

