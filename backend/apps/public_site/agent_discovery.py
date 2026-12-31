"""Public AI discovery catalogs: RFC 9727 API Catalog, ARD AI Catalog, Public OpenAPI, and auth.md.

All endpoints in this module are strictly public, non-personalized, and expose
only approved public platform metadata. Private APIs, admin operations, wallet
endpoints, and student records are excluded by construction.
"""

from __future__ import annotations

import json
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from django.urls import path
from django.views.decorators.http import require_http_methods, require_safe
from drf_spectacular.generators import SchemaGenerator

from apps.accounts.policy_views import PolicyMetadataView
from apps.accounts.views import CohortListView
from platform_core.api.views import live, ready

from .agent_headers import (
    PUBLIC_AGENT_SKILLS_INDEX_PATH,
    PUBLIC_AI_CATALOG_PATH,
    PUBLIC_API_CATALOG_PATH,
    PUBLIC_HEALTH_READY_PATH,
    PUBLIC_LLMS_PATH,
    PUBLIC_MCP_ENDPOINT_PATH,
    PUBLIC_MCP_SERVER_CARD_PATH,
    PUBLIC_OPENAPI_PATH,
    PUBLIC_SEARCH_PATH,
    apply_discovery_link_headers,
    apply_public_discovery_cors,
    mcp_origin,
    mcp_preview_enabled,
)
from .content import BRAND_DESCRIPTION, BRAND_NAME, ORIGIN
from .views import NOINDEX, is_indexable_host

_PUBLIC_OPENAPI_CACHE: str | None = None


def _discovery_json_response(
    request: HttpRequest,
    payload: dict[str, Any],
    *,
    content_type: str,
    max_age: int = 3600,
) -> HttpResponse:
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        response.headers["Cache-Control"] = f"public, max-age={max_age}"
        return response

    body = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    response = HttpResponse(body, content_type=f"{content_type}; charset=utf-8")
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        f"public, max-age={max_age}" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def api_catalog(request: HttpRequest) -> HttpResponse:
    """Serve RFC 9727 / RFC 9264 API Catalog as application/linkset+json."""
    payload: dict[str, Any] = {
        "linkset": [
            {
                "anchor": f"{ORIGIN}/api/v1/public/",
                "service-desc": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_OPENAPI_PATH}",
                        "type": "application/vnd.oai.openapi+json",
                    }
                ],
                "service-doc": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
                        "type": "text/plain",
                    },
                    {
                        "href": f"{ORIGIN}/en/features/",
                        "type": "text/html",
                    },
                ],
                "status": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_HEALTH_READY_PATH}",
                        "type": "application/json",
                    }
                ],
            },
            {
                "anchor": f"{mcp_origin()}{PUBLIC_MCP_ENDPOINT_PATH}",
                "service-desc": [
                    {
                        "href": f"{mcp_origin()}{PUBLIC_MCP_SERVER_CARD_PATH}",
                        "type": "application/mcp-server-card+json",
                    }
                ],
                "service-doc": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
                        "type": "text/plain",
                    }
                ],
                "status": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_HEALTH_READY_PATH}",
                        "type": "application/json",
                    }
                ],
            },
            {
                "anchor": f"{ORIGIN}{PUBLIC_SEARCH_PATH}",
                "service-doc": [
                    {
                        "href": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
                        "type": "text/plain",
                    }
                ],
            },
        ]
    }
    return _discovery_json_response(
        request,
        payload,
        content_type="application/linkset+json",
    )


def _build_public_openapi_json() -> str:
    """Generate a strictly allowlisted public OpenAPI 3.0 schema via DRF Spectacular.

    Only anonymous, public-safe endpoints are included. Admin operations, wallet
    routes, private student content, and question banks are never exposed.
    """
    global _PUBLIC_OPENAPI_CACHE
    if _PUBLIC_OPENAPI_CACHE is not None:
        return _PUBLIC_OPENAPI_CACHE

    public_patterns = [
        path("api/v1/auth/cohorts", CohortListView.as_view(), name="public-api-cohorts"),
        path("api/v1/policies", PolicyMetadataView.as_view(), name="public-api-policies"),
        path("api/v1/health/live", live, name="public-api-health-live"),
        path("api/v1/health/ready", ready, name="public-api-health-ready"),
    ]
    generator = SchemaGenerator(patterns=public_patterns)  # type: ignore[no-untyped-call]
    schema = generator.get_schema(request=None, public=True)  # type: ignore[no-untyped-call]
    if not isinstance(schema, dict):
        schema = {"openapi": "3.0.3", "info": {}, "paths": {}}

    schema["info"] = {
        "title": "Lock-in Public API",
        "version": "1.0.0",
        "description": (
            "Public, read-only discovery endpoints for the Lock-in educational platform. "
            "Private student APIs, administration endpoints, and financial workflows are "
            "intentionally excluded from public OpenAPI discovery."
        ),
        "contact": {"url": f"{ORIGIN}/en/contact/"},
    }
    schema["servers"] = [{"url": ORIGIN, "description": "Lock-in Production"}]

    paths = schema.setdefault("paths", {})
    paths["/api/v1/health/live"] = {
        "get": {
            "operationId": "getHealthLive",
            "summary": "Service liveness check",
            "tags": ["Status"],
            "responses": {
                "200": {
                    "description": "Service process is alive",
                    "content": {
                        "application/json": {
                            "schema": {
                                "type": "object",
                                "properties": {
                                    "status": {"type": "string", "example": "ok"},
                                    "service": {"type": "string", "example": "lockin-api"},
                                },
                            }
                        }
                    },
                }
            },
        }
    }
    paths["/api/v1/health/ready"] = {
        "get": {
            "operationId": "getHealthReady",
            "summary": "Service readiness check",
            "tags": ["Status"],
            "responses": {
                "200": {
                    "description": "Service and database are ready",
                    "content": {
                        "application/json": {
                            "schema": {
                                "type": "object",
                                "properties": {
                                    "status": {"type": "string", "example": "ready"},
                                    "service": {"type": "string", "example": "lockin-api"},
                                },
                            }
                        }
                    },
                },
                "503": {"description": "Service temporarily unavailable"},
            },
        }
    }
    paths[PUBLIC_SEARCH_PATH] = {
        "get": {
            "operationId": "searchPublicContent",
            "summary": "Search for Agents (Markdown)",
            "description": (
                "Search public Lock-in pages, academic programs, subjects, sheet titles, "
                "pricing, and help guides. Returns Markdown chunks."
            ),
            "tags": ["Agent Discovery"],
            "parameters": [
                {
                    "name": "q",
                    "in": "query",
                    "required": True,
                    "schema": {"type": "string", "minLength": 1, "maxLength": 200},
                    "description": "Arabic or English search query",
                },
                {
                    "name": "lang",
                    "in": "query",
                    "required": False,
                    "schema": {"type": "string", "enum": ["ar", "en"]},
                },
                {
                    "name": "limit",
                    "in": "query",
                    "required": False,
                    "schema": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
                },
                {
                    "name": "page",
                    "in": "query",
                    "required": False,
                    "schema": {"type": "integer", "minimum": 1, "maximum": 10, "default": 1},
                },
            ],
            "responses": {
                "200": {
                    "description": "Markdown search results",
                    "content": {"text/markdown": {"schema": {"type": "string"}}},
                },
                "400": {"description": "Invalid or missing query parameter"},
                "429": {"description": "Rate limit exceeded"},
            },
        }
    }

    _PUBLIC_OPENAPI_CACHE = json.dumps(schema, ensure_ascii=False, indent=2) + "\n"
    return _PUBLIC_OPENAPI_CACHE


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def public_openapi_schema(request: HttpRequest) -> HttpResponse:
    """Serve the allowlisted public OpenAPI description."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    body = _build_public_openapi_json()
    response = HttpResponse(
        body,
        content_type="application/vnd.oai.openapi+json; charset=utf-8",
    )
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def ai_catalog(request: HttpRequest) -> HttpResponse:
    """Serve Agentic Resource Discovery (ARD) manifest at /.well-known/ai-catalog.json."""
    payload: dict[str, Any] = {
        "specVersion": "0.91",
        "host": {
            "displayName": BRAND_NAME,
            "domain": "lockin.ly",
            "url": f"{ORIGIN}/",
            "description": BRAND_DESCRIPTION,
            "languages": ["ar", "en"],
            "documentationUrl": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
        },
        "entries": [
            {
                "id": "urn:air:lockin.ly:mcp:public",
                "name": "Lock-in Public MCP Server",
                "description": (
                    "Read-only Lock-in programs, study sheets, access rules and help."
                    if mcp_preview_enabled()
                    else "Read-only Model Context Protocol server exposing public Lock-in academic "
                    "programs, subjects, published sheet metadata, features, pricing, and help "
                    "center search over Streamable HTTP."
                ),
                "kind": "mcp",
                "protocols": ["mcp"],
                "transport": "streamable-http",
                "endpoint": f"{mcp_origin()}{PUBLIC_MCP_ENDPOINT_PATH}",
                "mediaType": "application/mcp-server-card+json",
                "serverCardUrl": f"{mcp_origin()}{PUBLIC_MCP_SERVER_CARD_PATH}",
                "authentication": {"required": False},
                "representativeQueries": [
                    "Which Libyan universities and study paths does Lock-in support?",
                    "How does Lock-in determine access to study sheets?"
                    if mcp_preview_enabled()
                    else "What are the current Lock-in subscription plans and pricing?",
                    "How does Active Study work on Lock-in?",
                    "ما هي الجامعات والدفعات المدعومة في منصة Lock-in؟",
                ],
            },
            {
                "id": "urn:air:lockin.ly:search:public",
                "name": "Lock-in Search for Agents",
                "description": (
                    "Bilingual Arabic and English Markdown search endpoint over public Lock-in "
                    "documentation, universities, subjects, sheet titles, pricing, and FAQs."
                ),
                "kind": "search",
                "protocols": ["http-search", "http-query"],
                "endpoint": f"{ORIGIN}{PUBLIC_SEARCH_PATH}?q={{query}}",
                "methods": ["GET", "QUERY"],
                "mediaType": "text/markdown",
                "authentication": {"required": False},
                "representativeQueries": [
                    "Active Study",
                    "dentistry Tripoli",
                    "طب الأسنان طرابلس",
                    "pricing",
                ],
            },
            {
                "id": "urn:air:lockin.ly:api:public",
                "name": "Lock-in Public API",
                "description": (
                    "Public OpenAPI 3.0 description and RFC 9727 API catalog for Lock-in's "
                    "anonymous discovery and service-status endpoints."
                ),
                "kind": "api",
                "protocols": ["openapi", "api-catalog"],
                "endpoint": f"{ORIGIN}{PUBLIC_OPENAPI_PATH}",
                "catalogUrl": f"{ORIGIN}{PUBLIC_API_CATALOG_PATH}",
                "mediaType": "application/vnd.oai.openapi+json",
                "authentication": {"required": False},
                "representativeQueries": [
                    "List open academic cohorts",
                    "Check Lock-in API readiness status",
                ],
            },
            {
                "id": "urn:air:lockin.ly:skills:public",
                "name": "Lock-in Agent Skills",
                "description": (
                    "Curated Agent Skills index (v0.2.0) with SHA-256 verified SKILL.md "
                    "guides for discovering Lock-in, programs, subscriptions, and workflows."
                ),
                "kind": "agent-skills",
                "protocols": ["agent-skills"],
                "endpoint": f"{ORIGIN}{PUBLIC_AGENT_SKILLS_INDEX_PATH}",
                "mediaType": "application/json",
                "authentication": {"required": False},
                "representativeQueries": [
                    "How do Lock-in Active Recall and study planning workflows work?",
                    "What are Lock-in's platform terms and access policies?",
                ],
            },
        ],
    }
    return _discovery_json_response(
        request,
        payload,
        content_type="application/ai-catalog+json",
    )


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def auth_md(request: HttpRequest) -> HttpResponse:
    """Publish honest /auth.md explaining Lock-in's current authentication model."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        return response

    body = "\n".join(
        [
            "---",
            'title: "Lock-in Authentication & Agent Access Policy"',
            f'canonical: "{ORIGIN}/auth.md"',
            'language: "en"',
            "---",
            "",
            "# Lock-in Authentication",
            "",
            "Lock-in uses first-party session authentication (`__Host-` session cookies with "
            "CSRF protection) for interactive student accounts in the web application.",
            "",
            "## Supported Interactive Sign-In Methods",
            "",
            "- Email and password",
            "- Passkeys (WebAuthn)",
            "- Cross-device QR sign-in (approved from an already-signed-in device)",
            "- Google OAuth (Lock-in acts as an OAuth relying party / client)",
            "- Apple Sign-In (Lock-in acts as an OAuth relying party / client)",
            "",
            "## Public Agent Access",
            "",
            "The following agent discovery and read-only endpoints require **no authentication**:",
            "",
            f"- Search for Agents: `{ORIGIN}{PUBLIC_SEARCH_PATH}?q={{query}}`",
            f"- Public MCP Server (Streamable HTTP): `{mcp_origin()}{PUBLIC_MCP_ENDPOINT_PATH}`",
            f"- MCP Server Card: `{mcp_origin()}{PUBLIC_MCP_SERVER_CARD_PATH}`",
            f"- AI Catalog (ARD): `{ORIGIN}{PUBLIC_AI_CATALOG_PATH}`",
            f"- API Catalog (RFC 9727): `{ORIGIN}{PUBLIC_API_CATALOG_PATH}`",
            f"- Agent Skills Index: `{ORIGIN}{PUBLIC_AGENT_SKILLS_INDEX_PATH}`",
            "",
            "## Delegated OAuth for Third-Party Agents",
            "",
            "Lock-in does **not** currently operate a public OAuth 2.1 Authorization Server "
            "or OpenID Connect Provider for third-party AI agents. Accordingly, Lock-in does "
            "not publish `/.well-known/oauth-authorization-server` or "
            "`/.well-known/openid-configuration`.",
            "",
            "Protected student data (study plans, progress, private notes, paid sheet PDFs, "
            "and question banks) is strictly isolated behind authenticated first-party sessions "
            "and is never exposed through anonymous agent endpoints.",
            "",
        ]
    )
    response = HttpResponse(body, content_type="text/markdown; charset=utf-8")
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response


@require_safe
def security_txt(request: HttpRequest) -> HttpResponse:
    """Serve RFC 9116 security disclosure file."""
    support_email = getattr(settings, "PUBLIC_SITE_SUPPORT_EMAIL", "") or "support@lockin.ly"
    lines = [
        f"Contact: mailto:{support_email}",
        f"Contact: {ORIGIN}/contact/",
        "Expires: 2027-12-31T23:59:59.000Z",
        "Preferred-Languages: ar, en",
        f"Canonical: {ORIGIN}/.well-known/security.txt",
        f"Policy: {ORIGIN}/help/account-security/",
    ]
    response = HttpResponse("\n".join(lines) + "\n", content_type="text/plain; charset=utf-8")
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600, must-revalidate"
        if is_indexable_host(request)
        else "private, no-store"
    )
    return response
