"""Public-only AI Agent Readiness, RFC 9116 security.txt, and read-only MCP endpoints.

All endpoints in this module expose strictly account-independent, published public
information from Lock-in's public site and catalog summary. They never read
request.user, never access private student content, never expose drafts or held
features, and never expose administrative or financial operations.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods, require_safe

from .catalog import public_cohorts, public_pricing
from .content import LANGUAGES, ORIGIN, is_held_page, page_path, pages, public_page_copy
from .knowledge_exports import _markdown
from .models import PublicPage
from .views import NOINDEX, _editions, _visible, is_indexable_host

MCP_PROTOCOL_VERSION = "2025-03-26"
MCP_MAX_BODY_BYTES = 16_384
SKILL_SLUG = "lockin-public-knowledge"
_VALID_KEY_RE = re.compile(r"^[a-z0-9-]+$")


def _public_cache_headers(request: HttpRequest, response: HttpResponse, max_age: int = 300) -> None:
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        f"public, max-age={max_age}, must-revalidate"
        if response.status_code == 200 and is_indexable_host(request)
        else "private, no-store"
    )


def wants_markdown(request: HttpRequest) -> bool:
    """Return True when the client explicitly prefers text/markdown over text/html."""
    accept = request.headers.get("Accept", "")
    if not accept or "text/markdown" not in accept.lower():
        return False
    md_q = 0.0
    html_q = 0.0
    for part in accept.split(","):
        tokens = [t.strip().lower() for t in part.split(";") if t.strip()]
        if not tokens:
            continue
        media = tokens[0]
        q = 1.0
        for param in tokens[1:]:
            if param.startswith("q="):
                try:
                    q = float(param[2:])
                except ValueError:
                    q = 0.0
        if media == "text/markdown":
            md_q = max(md_q, q)
        elif media == "text/html":
            html_q = max(html_q, q)
    return md_q > 0.0 and md_q >= html_q


def build_link_header(canonical_path: str | None = None, markdown_path: str | None = None) -> str:
    """Build RFC 8288 Link header for public agent discovery."""
    links = [
        f'<{ORIGIN}/.well-known/api-catalog>; rel="api-catalog"',
        f'<{ORIGIN}/llms.txt>; rel="describedby"; type="text/plain"',
        f'<{ORIGIN}/.well-known/mcp/server-card.json>; rel="service-doc"; type="application/json"',
        (
            f"<{ORIGIN}/.well-known/agent-skills/index.json>; "
            'rel="agent-skills"; type="application/json"'
        ),
    ]
    if canonical_path:
        links.append(f'<{ORIGIN}{canonical_path}>; rel="canonical"')
    if markdown_path:
        links.append(f'<{ORIGIN}{markdown_path}>; rel="alternate"; type="text/markdown"')
    return ", ".join(links)


def render_page_as_markdown(
    request: HttpRequest,
    key: str,
    language: str,
    editions: dict[str, PublicPage],
) -> HttpResponse:
    """Render any visible public page as Markdown for Agents with token estimate."""
    body = _markdown(key, language, editions)
    approx_tokens = max(1, len(body.split()) * 4 // 3)
    response = HttpResponse(body, status=200, content_type="text/markdown; charset=utf-8")
    response.headers["Content-Language"] = language
    response.headers["Vary"] = "Accept"
    response.headers["x-markdown-tokens"] = str(approx_tokens)
    response.headers["Link"] = build_link_header(canonical_path=page_path(key, language))
    _public_cache_headers(request, response, max_age=60)
    return response


@require_safe
def security_txt(request: HttpRequest) -> HttpResponse:
    """RFC 9116 security disclosure file."""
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
    _public_cache_headers(request, response, max_age=3600)
    return response


@require_safe
def auth_md(request: HttpRequest) -> HttpResponse:
    """Public documentation of Lock-in authentication and agent access boundaries."""
    body = "\n".join(
        [
            "# Lock-in Authentication & Agent Access Boundaries",
            "",
            f"Origin: {ORIGIN}",
            "",
            "## Public (No Authentication Required)",
            "",
            "The following resources are public, read-only, and safe for automated discovery:",
            "",
            "- Public web pages (`/home/`, `/en/home/`, `/about/`, `/pricing/`, `/universities/`,"
            " `/features/`, `/study-tools/`, `/learn/`, `/faq/`, `/help/`)",
            "- Markdown representations via `Accept: text/markdown` or `.md` routes",
            "- Public LLM indexes: `/llms.txt` and `/llms-full.txt`",
            "- Public search for agents: `/api/v1/public/search?q=<query>&lang=ar|en`",
            "- Read-only public MCP server: `/mcp` (card: `/.well-known/mcp/server-card.json`)",
            "- API catalog: `/.well-known/api-catalog`",
            "- Agent skills index: `/.well-known/agent-skills/index.json`",
            "- AI capability manifest: `/.well-known/ai-catalog.json`",
            "",
            "## Authenticated Student & Staff Surfaces (Not Exposed to Public Agents)",
            "",
            "- Student materials, PDF sheets, annotations, Active Study, question banks, review"
            " banks, study plans, and wallets require first-party `__Host-` session cookies"
            " and CSRF protection.",
            "- Sign-in supports email/password, passkeys (WebAuthn), and Google OAuth.",
            "- Lock-in does **not** operate a third-party OAuth 2.0 Authorization Server"
            " for external agents.",
            "- Administrative, moderation, financial, and student-private endpoints are"
            " strictly excluded from public discovery and MCP tools.",
            "",
        ]
    )
    response = HttpResponse(body, content_type="text/markdown; charset=utf-8")
    _public_cache_headers(request, response, max_age=3600)
    return response


@require_safe
def api_catalog(request: HttpRequest) -> HttpResponse:
    """RFC 9727 API Catalog (application/linkset+json) for public endpoints only."""
    payload = {
        "linkset": [
            {
                "anchor": f"{ORIGIN}/api/v1/public/search",
                "service-doc": [{"href": f"{ORIGIN}/llms.txt", "type": "text/plain"}],
                "describedby": [{"href": f"{ORIGIN}/auth.md", "type": "text/markdown"}],
            },
            {
                "anchor": f"{ORIGIN}/mcp",
                "service-doc": [
                    {
                        "href": f"{ORIGIN}/.well-known/mcp/server-card.json",
                        "type": "application/json",
                    }
                ],
                "describedby": [{"href": f"{ORIGIN}/auth.md", "type": "text/markdown"}],
            },
            {
                "anchor": f"{ORIGIN}/llms.txt",
                "describedby": [{"href": f"{ORIGIN}/llms-full.txt", "type": "text/plain"}],
            },
        ]
    }
    response = HttpResponse(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        content_type="application/linkset+json; charset=utf-8",
    )
    _public_cache_headers(request, response, max_age=3600)
    return response


def _skill_markdown() -> str:
    return "\n".join(
        [
            "---",
            f"name: {SKILL_SLUG}",
            "description: Search and read Lock-in's official public product guides, learning"
            " articles, supported universities, and public pricing in Arabic and English.",
            "---",
            "",
            "# Lock-in Public Knowledge Skill",
            "",
            f"Use this skill to answer factual questions about Lock-in ({ORIGIN}) using only"
            " published, account-independent documentation.",
            "",
            "## Endpoints",
            "",
            f"1. **Search public docs**: `GET {ORIGIN}/api/v1/public/search?q=<query>&lang=ar|en`",
            f"2. **Markdown for Agents**: Send `Accept: text/markdown` to `{ORIGIN}/home/`"
            f" or `{ORIGIN}/en/about/`.",
            f"3. **Read-only MCP server**: `POST {ORIGIN}/mcp` with JSON-RPC 2.0.",
            f"4. **Full public index**: `GET {ORIGIN}/llms.txt` and `GET {ORIGIN}/llms-full.txt`.",
            "",
            "## Boundaries",
            "",
            "- Never attempt to access student accounts, private PDFs, annotations, wallets,"
            " or admin endpoints.",
            f"- HTML pages on `{ORIGIN}` are the canonical source of truth.",
            "",
        ]
    )


@require_safe
def agent_skill_doc(request: HttpRequest) -> HttpResponse:
    """Serve the public Agent Skill SKILL.md document."""
    response = HttpResponse(_skill_markdown(), content_type="text/markdown; charset=utf-8")
    _public_cache_headers(request, response, max_age=3600)
    return response


@require_safe
def agent_skills_index(request: HttpRequest) -> JsonResponse:
    """Serve /.well-known/agent-skills/index.json with SHA-256 digest."""
    skill_bytes = _skill_markdown().encode("utf-8")
    digest = "sha256:" + hashlib.sha256(skill_bytes).hexdigest()
    payload = {
        "$schema": "https://agentskills.io/schemas/index-v0.2.0.json",
        "skills": [
            {
                "name": SKILL_SLUG,
                "type": "skill-md",
                "description": (
                    "Search and read Lock-in's official public product guides, learning articles, "
                    "supported universities, and public pricing in Arabic and English."
                ),
                "url": f"{ORIGIN}/.well-known/agent-skills/{SKILL_SLUG}/SKILL.md",
                "digest": digest,
            }
        ],
    }
    response = JsonResponse(payload, json_dumps_params={"indent": 2, "ensure_ascii": False})
    _public_cache_headers(request, response, max_age=3600)
    return response


def _mcp_tools_schema() -> list[dict[str, Any]]:
    return [
        {
            "name": "search_public_docs",
            "description": (
                "Search Lock-in's published public documentation, study tool guides, "
                "and learning articles in Arabic or English."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search keywords"},
                    "language": {
                        "type": "string",
                        "enum": ["ar", "en"],
                        "default": "ar",
                    },
                    "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 5},
                },
                "required": ["query"],
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "idempotentHint": True,
                "openWorldHint": False,
            },
        },
        {
            "name": "get_public_page",
            "description": (
                "Fetch a single published Lock-in public page as clean Markdown by key "
                "(e.g., home, about, pricing, universities, features, faq, tool-active)."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "description": "Public page key"},
                    "language": {
                        "type": "string",
                        "enum": ["ar", "en"],
                        "default": "ar",
                    },
                },
                "required": ["key"],
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "idempotentHint": True,
                "openWorldHint": False,
            },
        },
        {
            "name": "list_public_cohorts_and_pricing",
            "description": (
                "Retrieve non-personalized public availability of supported Libyan universities, "
                "cohorts, and public subscription plans."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "language": {
                        "type": "string",
                        "enum": ["ar", "en"],
                        "default": "ar",
                    }
                },
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "idempotentHint": True,
                "openWorldHint": False,
            },
        },
    ]


@require_safe
def mcp_server_card(request: HttpRequest) -> JsonResponse:
    """Serve /.well-known/mcp/server-card.json for Lock-in's public read-only MCP server."""
    payload = {
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "serverInfo": {
            "name": "lockin-public-knowledge",
            "title": "Lock-in Public Knowledge MCP Server",
            "version": "0.1.7",
            "description": (
                "Read-only MCP server for Lock-in's official public documentation, "
                "learning guides, and public university/pricing summaries."
            ),
            "websiteUrl": f"{ORIGIN}/home/",
        },
        "transport": {
            "type": "streamable-http",
            "endpoint": f"{ORIGIN}/mcp",
        },
        "authentication": {
            "required": False,
            "policyUrl": f"{ORIGIN}/auth.md",
        },
        "capabilities": {
            "tools": {"listChanged": False},
        },
        "tools": _mcp_tools_schema(),
    }
    response = JsonResponse(payload, json_dumps_params={"indent": 2, "ensure_ascii": False})
    _public_cache_headers(request, response, max_age=3600)
    return response


@require_safe
def ai_catalog(request: HttpRequest) -> JsonResponse:
    """Serve /.well-known/ai-catalog.json (ARD / AI capability manifest)."""
    payload = {
        "schema_version": "1.0",
        "name": "Lock-in",
        "origin": ORIGIN,
        "languages": list(LANGUAGES),
        "content_signals": {
            "search": True,
            "ai_input": True,
            "ai_train": False,
        },
        "privacy_boundary": {
            "public_only": True,
            "private_user_data_exposed": False,
            "admin_or_financial_exposed": False,
            "auth_documentation": f"{ORIGIN}/auth.md",
        },
        "capabilities": {
            "llms_txt": f"{ORIGIN}/llms.txt",
            "llms_full_txt": f"{ORIGIN}/llms-full.txt",
            "markdown_negotiation": {
                "supported": True,
                "header": "Accept: text/markdown",
            },
            "search_for_agents": {
                "endpoint": f"{ORIGIN}/api/v1/public/search",
                "method": "GET",
                "parameters": ["q", "lang", "limit"],
            },
            "mcp": {
                "endpoint": f"{ORIGIN}/mcp",
                "server_card": f"{ORIGIN}/.well-known/mcp/server-card.json",
                "read_only": True,
            },
            "api_catalog": f"{ORIGIN}/.well-known/api-catalog",
            "agent_skills": f"{ORIGIN}/.well-known/agent-skills/index.json",
            "webmcp": {
                "supported": True,
                "progressive_enhancement": True,
            },
        },
    }
    response = JsonResponse(payload, json_dumps_params={"indent": 2, "ensure_ascii": False})
    _public_cache_headers(request, response, max_age=3600)
    return response


def _search_public_pages(query: str, language: str, limit: int) -> list[dict[str, Any]]:
    lang = language if language in LANGUAGES else "ar"
    terms = [t for t in re.split(r"\s+", query.strip().lower()) if len(t) >= 2]
    editions = _editions(lang)
    scored: list[tuple[int, dict[str, Any]]] = []
    for key, raw_page in pages(lang).items():
        if is_held_page(key) or not _visible(key, editions):
            continue
        page = dict(raw_page)
        if key in editions:
            page.update(editions[key].published)
        page = public_page_copy(key, page)
        heading = str(page.get("heading", ""))
        title = str(page.get("title", heading))
        lead = str(page.get("lead", ""))
        blocks_text = " ".join(
            f"{b.get('heading', '')} {b.get('text', '')}" for b in page.get("blocks", [])
        )
        haystack = f"{heading} {title} {lead} {blocks_text}".lower()
        if not terms:
            score = 1
        else:
            score = sum(
                (3 if t in heading.lower() else 0)
                + (2 if t in lead.lower() else 0)
                + (1 if t in haystack else 0)
                for t in terms
            )
        if score <= 0:
            continue
        path = page_path(key, lang)
        md_path = (
            path.rstrip("/") + ".md"
            if (key.startswith("tool-") or key.startswith("learn-"))
            else path
        )
        scored.append(
            (
                score,
                {
                    "key": key,
                    "title": title,
                    "heading": heading,
                    "lead": lead,
                    "language": lang,
                    "url": ORIGIN + path,
                    "markdown_url": ORIGIN + md_path,
                },
            )
        )
    scored.sort(key=lambda item: (-item[0], item[1]["key"]))
    return [item for _, item in scored[:limit]]


@require_safe
def public_search(request: HttpRequest) -> JsonResponse:
    """Search for Agents: public, read-only search across published Lock-in pages."""
    query = (request.GET.get("q") or "").strip()[:200]
    language = (request.GET.get("lang") or "ar").strip().lower()
    if language not in LANGUAGES:
        language = "ar"
    try:
        limit = max(1, min(20, int(request.GET.get("limit", "10"))))
    except ValueError:
        limit = 10
    results = _search_public_pages(query, language, limit)
    response = JsonResponse(
        {
            "query": query,
            "language": language,
            "count": len(results),
            "results": results,
        },
        json_dumps_params={"ensure_ascii": False},
    )
    _public_cache_headers(request, response, max_age=60)
    return response


def _jsonrpc_error(req_id: Any, code: int, message: str, status: int = 200) -> JsonResponse:
    return JsonResponse(
        {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}},
        status=status,
    )


def _execute_mcp_tool(name: str, arguments: dict[str, Any]) -> tuple[bool, Any]:
    lang = str(arguments.get("language") or "ar").strip().lower()
    if lang not in LANGUAGES:
        lang = "ar"

    if name == "search_public_docs":
        query = str(arguments.get("query") or "").strip()[:200]
        if not query:
            return False, "Parameter 'query' is required."
        try:
            limit = max(1, min(20, int(arguments.get("limit", 5))))
        except (TypeError, ValueError):
            limit = 5
        return True, _search_public_pages(query, lang, limit)

    if name == "get_public_page":
        key = str(arguments.get("key") or "").strip()
        if not key or not _VALID_KEY_RE.match(key):
            return False, "Invalid public page key."
        editions = _editions(lang)
        if key not in pages(lang) or is_held_page(key) or not _visible(key, editions):
            return False, f"Public page '{key}' is not available."
        return True, {
            "key": key,
            "language": lang,
            "url": ORIGIN + page_path(key, lang),
            "markdown": _markdown(key, lang, editions),
        }

    if name == "list_public_cohorts_and_pricing":
        return True, {
            "language": lang,
            "cohorts": public_cohorts(lang),
            "pricing": public_pricing(lang),
            "source_urls": [
                ORIGIN + page_path("universities", lang),
                ORIGIN + page_path("pricing", lang),
            ],
        }

    return False, f"Unknown or unauthorized tool: {name}"


@csrf_exempt
@require_http_methods(["GET", "POST"])
def mcp_endpoint(request: HttpRequest) -> HttpResponse:
    """Stateless, read-only public MCP endpoint (JSON-RPC 2.0 over HTTP)."""
    if request.method == "GET":
        return mcp_server_card(request)

    if len(request.body) > MCP_MAX_BODY_BYTES:
        return _jsonrpc_error(None, -32600, "Request payload too large.", status=413)

    try:
        payload = json.loads(request.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return _jsonrpc_error(None, -32700, "Parse error: invalid JSON.", status=400)

    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return _jsonrpc_error(
            None, -32600, "Invalid Request: expected JSON-RPC 2.0 object.", status=400
        )

    req_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params") or {}
    if not isinstance(params, dict):
        return _jsonrpc_error(req_id, -32602, "Invalid params: expected JSON object.")

    if method == "initialize":
        result: dict[str, Any] = {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "lockin-public-knowledge", "version": "0.1.7"},
        }
        return JsonResponse({"jsonrpc": "2.0", "id": req_id, "result": result})

    if method == "notifications/initialized":
        return HttpResponse(status=204)

    if method == "ping":
        return JsonResponse({"jsonrpc": "2.0", "id": req_id, "result": {}})

    if method == "tools/list":
        return JsonResponse(
            {"jsonrpc": "2.0", "id": req_id, "result": {"tools": _mcp_tools_schema()}}
        )

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") or {}
        if not isinstance(arguments, dict):
            return _jsonrpc_error(req_id, -32602, "Tool arguments must be an object.")
        ok, data = _execute_mcp_tool(tool_name, arguments)
        if not ok:
            return _jsonrpc_error(req_id, -32602, str(data))
        return JsonResponse(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(data, ensure_ascii=False, indent=2),
                        }
                    ],
                    "isError": False,
                },
            }
        )

    return _jsonrpc_error(req_id, -32601, f"Method not found: {method}")
