"""Shared HTTP discovery headers, CORS, and content negotiation for AI agents.

Every helper in this module applies only to public, account-independent
discovery and documentation endpoints. Never attach permissive CORS or public
cache headers to authenticated or private student endpoints.
"""

from __future__ import annotations

from collections.abc import Iterable

from django.conf import settings
from django.http import HttpRequest, HttpResponse

from .content import ORIGIN

PUBLIC_API_CATALOG_PATH = "/.well-known/api-catalog"
PUBLIC_AI_CATALOG_PATH = "/.well-known/ai-catalog.json"
PUBLIC_AGENT_SKILLS_INDEX_PATH = "/.well-known/agent-skills/index.json"
PUBLIC_MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json"
PUBLIC_SEARCH_PATH = "/.well-known/search"
PUBLIC_OPENAPI_PATH = "/api/v1/public/openapi.json"
PUBLIC_HEALTH_READY_PATH = "/api/v1/health/ready"
PUBLIC_LLMS_PATH = "/llms.txt"
PUBLIC_MCP_ENDPOINT_PATH = "/mcp"
PUBLIC_AUTH_MD_PATH = "/auth.md"

DISCOVERY_LINK_HEADERS: tuple[str, ...] = (
    f'<{ORIGIN}{PUBLIC_API_CATALOG_PATH}>; rel="api-catalog"; type="application/linkset+json"',
    f'<{ORIGIN}{PUBLIC_AI_CATALOG_PATH}>; rel="ai-catalog"; type="application/ai-catalog+json"',
    f'<{ORIGIN}{PUBLIC_OPENAPI_PATH}>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
    f'<{ORIGIN}{PUBLIC_LLMS_PATH}>; rel="service-doc"; type="text/plain"',
    f'<{ORIGIN}{PUBLIC_HEALTH_READY_PATH}>; rel="status"; type="application/json"',
    f'<{ORIGIN}{PUBLIC_AGENT_SKILLS_INDEX_PATH}>; rel="describedby"; type="application/json"',
    f'<{ORIGIN}{PUBLIC_MCP_SERVER_CARD_PATH}>; rel="describedby"; '
    'type="application/mcp-server-card+json"',
)

AGENT_SEARCH_META: dict[str, str] = {
    "instructions": (
        "Use the Lock-in Search for Agents endpoint to query public documentation, "
        "academic programs, subjects, sheet titles, pricing, and help guides instead "
        "of crawling every page."
    ),
    "endpoint": f"{ORIGIN}{PUBLIC_SEARCH_PATH}?q={{query}}",
    "method": "GET, QUERY",
    "documentation": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
}


def mcp_preview_enabled() -> bool:
    return getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging"


def mcp_origin() -> str:
    if mcp_preview_enabled():
        return str(settings.PUBLIC_APP_URL).rstrip("/")
    return ORIGIN


def ensure_vary_accept(response: HttpResponse) -> None:
    """Append Accept to Vary without overwriting existing Vary tokens."""
    existing = response.headers.get("Vary", "")
    tokens = [part.strip() for part in existing.split(",") if part.strip()]
    if not any(token.lower() == "accept" for token in tokens):
        tokens.append("Accept")
    response.headers["Vary"] = ", ".join(tokens)


def apply_discovery_link_headers(
    response: HttpResponse,
    extra_links: Iterable[str] = (),
) -> None:
    """Attach RFC 8288 Link headers for Lock-in public discovery resources."""
    existing = response.headers.get("Link", "")
    parts = [part.strip() for part in existing.split(",") if part.strip()]
    for item in (*extra_links, *DISCOVERY_LINK_HEADERS):
        if PUBLIC_MCP_SERVER_CARD_PATH in item:
            item = item.replace(ORIGIN, mcp_origin())
        if item not in parts:
            parts.append(item)
    response.headers["Link"] = ", ".join(parts)


def apply_public_discovery_cors(
    response: HttpResponse,
    *,
    allow_methods: str = "GET, HEAD, OPTIONS",
    allow_headers: str = "Accept, Content-Type, MCP-Protocol-Version",
) -> None:
    """Enable read-only cross-origin access for public discovery metadata only."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = allow_methods
    response.headers["Access-Control-Allow-Headers"] = allow_headers
    response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"


def _parse_q_value(params: list[str]) -> float:
    for param in params:
        key, _, value = param.partition("=")
        if key.strip().lower() == "q":
            try:
                parsed = float(value.strip())
            except ValueError:
                return 0.0
            return max(0.0, min(1.0, parsed))
    return 1.0


def wants_markdown(request: HttpRequest) -> bool:
    """Return True when the HTTP Accept header explicitly prefers text/markdown over HTML.

    HTML remains the default for browsers (including ``Accept: */*`` or
    ``Accept: text/html, */*;q=0.8``). Only an explicit ``text/markdown``
    media range with q > 0 and q >= any explicit ``text/html`` q-value
    triggers Markdown content negotiation.
    """
    raw_accept = request.headers.get("Accept", "")
    if not raw_accept or "text/markdown" not in raw_accept.lower():
        return False

    markdown_q = 0.0
    html_q = 0.0
    for item in raw_accept.split(","):
        segments = [seg.strip() for seg in item.split(";") if seg.strip()]
        if not segments:
            continue
        media_type = segments[0].lower()
        q = _parse_q_value(segments[1:])
        if media_type == "text/markdown":
            markdown_q = max(markdown_q, q)
        elif media_type in {"text/html", "application/xhtml+xml"}:
            html_q = max(html_q, q)

    return markdown_q > 0.0 and markdown_q >= html_q


def yaml_escape(value: str) -> str:
    """Safely double-quote a single-line YAML scalar."""
    cleaned = value.replace("\\", "\\\\").replace('"', '\\"').replace("\r", " ").replace("\n", " ")
    return f'"{cleaned}"'


def markdown_front_matter(
    *,
    title: str,
    description: str,
    canonical: str,
    language: str,
) -> str:
    """Build YAML front matter carrying page metadata and Search for Agents discovery."""
    lines = [
        "---",
        f"title: {yaml_escape(title)}",
        f"description: {yaml_escape(description)}",
        f"canonical: {yaml_escape(canonical)}",
        f"language: {yaml_escape(language)}",
        f"agent_search_endpoint: {yaml_escape(AGENT_SEARCH_META['endpoint'])}",
        f"agent_search_method: {yaml_escape(AGENT_SEARCH_META['method'])}",
        f"agent_search_documentation: {yaml_escape(AGENT_SEARCH_META['documentation'])}",
        "---",
        "",
    ]
    return "\n".join(lines)
