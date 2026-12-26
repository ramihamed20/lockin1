"""Public read-only Model Context Protocol (MCP) Streamable HTTP server and Server Card.

Implements MCP specification 2025-11-25 over Streamable HTTP (JSON-RPC 2.0 on
POST /mcp) plus SEP-2127 MCP Server Card at /.well-known/mcp/server-card.json.

Security invariants:
- Strictly public, read-only tools (all annotated readOnlyHint=true).
- Never exposes authenticated student data, paid PDF bytes, private question
  banks, admin actions, wallet operations, drafts, or held features.
- Authenticated tools are intentionally deferred until OAuth 2.1 delegated
  authorization with PKCE S256 and granular scopes is implemented.
- Enforces bounded payload size, strict JSON-RPC & argument validation,
  per-IP rate limiting, and sanitized audit logging (no sensitive payloads).
"""

from __future__ import annotations

import json
import logging
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from django.conf import settings
from django.db import DatabaseError
from django.db.models import Q
from django.http import HttpRequest, HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from apps.accounts.services import (
    auth_attempt_fingerprint,
    auth_attempt_is_limited,
    record_auth_attempt,
)
from apps.content.models import CatalogSubject, LearningObject
from apps.education.selectors import selectable_cohorts
from platform_core.network import client_ip

from .agent_headers import (
    PUBLIC_LLMS_PATH,
    PUBLIC_MCP_ENDPOINT_PATH,
    apply_discovery_link_headers,
    apply_public_discovery_cors,
)
from .agent_search import search_public_documents
from .catalog import public_pricing
from .content import (
    BRAND_DESCRIPTION,
    BRAND_NAME,
    LANGUAGES,
    ORIGIN,
    feature_registry,
    is_held_page,
    page_path,
    pages,
    public_page_copy,
)
from .views import NOINDEX, _editions, _visible, is_indexable_host

logger = logging.getLogger(__name__)

MCP_PROTOCOL_VERSION = "2025-11-25"
MCP_SUPPORTED_VERSIONS: tuple[str, ...] = ("2025-11-25", "2025-06-18", "2025-03-26")
MCP_SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json"
MCP_SERVER_NAME = "lockin-public-mcp"
MCP_SERVER_VERSION = "0.1.7"

_MCP_MAX_BODY_BYTES = 32 * 1024
_MCP_RATE_WINDOW_SECONDS = 60
_MCP_RATE_LIMIT = 60
_READ_ONLY_ANNOTATIONS: dict[str, bool] = {
    "readOnlyHint": True,
    "destructiveHint": False,
    "idempotentHint": True,
    "openWorldHint": False,
}


MCP_TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "search_public_content",
        "title": "Search Lock-in Public Content",
        "description": (
            "Search approved public Lock-in documentation, features, academic programs, "
            "subjects, published sheet titles, pricing, and FAQs in Arabic or English."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "query": {"type": "string", "minLength": 1, "maxLength": 200},
                "language": {"type": "string", "enum": ["ar", "en"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
            },
            "required": ["query"],
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "list_academic_programs",
        "title": "List Supported Academic Programs",
        "description": (
            "List active Libyan academic programs and selectable student cohorts currently "
            "open on Lock-in."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "language": {"type": "string", "enum": ["ar", "en"], "default": "en"},
            },
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "list_subjects",
        "title": "List Public Academic Subjects",
        "description": (
            "List active public academic subjects on Lock-in, optionally filtered by "
            "program_code or cohort_code."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "program_code": {"type": "string", "maxLength": 80},
                "cohort_code": {"type": "string", "maxLength": 80},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 50},
            },
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "list_available_sheets",
        "title": "List Published Sheet Titles",
        "description": (
            "List public metadata (ID, title, subject, exam classification) of published "
            "study sheets. Never returns paid PDF bytes or private question banks."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "material_slug": {"type": "string", "maxLength": 240},
                "program_code": {"type": "string", "maxLength": 80},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 25},
            },
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "get_public_sheet_metadata",
        "title": "Get Public Sheet Metadata",
        "description": (
            "Return public catalog metadata for a single published study sheet by UUID. "
            "Never returns PDF contents, answers, or private annotations."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "sheet_id": {"type": "string", "format": "uuid"},
            },
            "required": ["sheet_id"],
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "get_platform_features",
        "title": "Get Public Lock-in Platform Features",
        "description": (
            "List publicly indexable Lock-in study tools and platform features with their "
            "canonical documentation URLs."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "language": {"type": "string", "enum": ["ar", "en"], "default": "en"},
            },
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "get_subscription_information",
        "title": "Get Lock-in Subscription & Pricing Information",
        "description": (
            "Return live, non-personalized public subscription offers (in LYD) and access "
            "policy information for Lock-in."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "language": {"type": "string", "enum": ["ar", "en"], "default": "en"},
            },
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "search_help_center",
        "title": "Search Lock-in Help Center",
        "description": (
            "Search published Lock-in Help Center guides and troubleshooting answers in "
            "Arabic or English."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "query": {"type": "string", "minLength": 1, "maxLength": 200},
                "language": {"type": "string", "enum": ["ar", "en"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
            },
            "required": ["query"],
        },
        "annotations": _READ_ONLY_ANNOTATIONS,
    },
)


def _jsonrpc_error(
    request_id: Any,
    code: int,
    message: str,
    *,
    http_status: int = 200,
) -> HttpResponse:
    payload = {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": code, "message": message},
    }
    response = HttpResponse(
        json.dumps(payload, ensure_ascii=False),
        status=http_status,
        content_type="application/json; charset=utf-8",
    )
    response.headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION
    response.headers["Cache-Control"] = "private, no-store"
    apply_public_discovery_cors(
        response,
        allow_methods="POST, OPTIONS",
        allow_headers="Accept, Content-Type, MCP-Protocol-Version",
    )
    return response


def _jsonrpc_result(request_id: Any, result: dict[str, Any]) -> HttpResponse:
    payload = {
        "jsonrpc": "2.0",
        "id": request_id,
        "result": result,
    }
    response = HttpResponse(
        json.dumps(payload, ensure_ascii=False),
        status=200,
        content_type="application/json; charset=utf-8",
    )
    response.headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION
    response.headers["Cache-Control"] = "private, no-store"
    apply_public_discovery_cors(
        response,
        allow_methods="POST, OPTIONS",
        allow_headers="Accept, Content-Type, MCP-Protocol-Version",
    )
    return response


def _is_valid_origin(request: HttpRequest) -> bool:
    """Validate RFC 6454 Origin headers to mitigate DNS rebinding and malformed origins.

    Supported client security model (documented in docs/AI_AGENT_READINESS_REPORT.md):
    - Non-browser MCP clients omit Origin (allowed).
    - Browser-based public read-only MCP clients must send a strict RFC 6454 Origin
      (`scheme://host[:port]`, no path/query/fragment/userinfo, not `null`).
    - Only HTTPS origins or loopback HTTP (`localhost`, `127.0.0.1`, `::1`) are accepted.
    - If `settings.AGENT_MCP_ALLOWED_ORIGINS` is configured (non-empty), the serialized
      origin must also match that explicit allowlist.
    """
    origin = request.headers.get("Origin", "").strip()
    if not origin:
        return True
    if origin.lower() == "null":
        return False
    parsed = urlsplit(origin)
    if parsed.scheme not in {"https", "http"} or not parsed.netloc or not parsed.hostname:
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if parsed.path or parsed.query or parsed.fragment:
        return False
    if parsed.scheme == "http" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        return False
    allowed_origins = getattr(settings, "AGENT_MCP_ALLOWED_ORIGINS", None)
    if allowed_origins:
        normalized = f"{parsed.scheme}://{parsed.netloc}".lower()
        return normalized in {str(item).strip().rstrip("/").lower() for item in allowed_origins}
    return True


def _is_mcp_rate_limited(request: HttpRequest) -> bool:
    source = client_ip(request)
    fingerprint = auth_attempt_fingerprint(
        scope="mcp_public",
        identifier="mcp_endpoint",
        remote_address=source,
    )
    window = int(getattr(settings, "AGENT_MCP_RATE_WINDOW_SECONDS", _MCP_RATE_WINDOW_SECONDS))
    limit = int(getattr(settings, "AGENT_MCP_RATE_LIMIT", _MCP_RATE_LIMIT))
    try:
        if auth_attempt_is_limited(
            key_hash=fingerprint,
            scope="mcp_public",
            window_seconds=window,
            limit=limit,
        ):
            return True
        record_auth_attempt(key_hash=fingerprint, scope="mcp_public")
    except DatabaseError:
        return False
    return False


def _validate_language(raw: Any, *, default: str | None = None) -> str | None:
    if raw is None:
        return default
    if not isinstance(raw, str) or raw not in LANGUAGES:
        raise ValueError("Parameter 'language' must be 'ar' or 'en'.")
    return raw


def _validate_int(raw: Any, *, name: str, default: int, minimum: int, maximum: int) -> int:
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < minimum or raw > maximum:
        raise ValueError(f"Parameter '{name}' must be an integer between {minimum} and {maximum}.")
    return int(raw)


def _validate_str(
    raw: Any,
    *,
    name: str,
    required: bool = False,
    max_length: int = 200,
) -> str | None:
    if raw is None:
        if required:
            raise ValueError(f"Missing required string parameter '{name}'.")
        return None
    if not isinstance(raw, str):
        raise ValueError(f"Parameter '{name}' must be a string.")
    cleaned = raw.strip()
    if required and not cleaned:
        raise ValueError(f"Parameter '{name}' must not be empty.")
    if len(cleaned) > max_length:
        raise ValueError(f"Parameter '{name}' must not exceed {max_length} characters.")
    return cleaned or None


def _validate_required_str(raw: Any, *, name: str, max_length: int = 200) -> str:
    value = _validate_str(raw, name=name, required=True, max_length=max_length)
    if value is None:
        raise ValueError(f"Parameter '{name}' must not be empty.")
    return value


def _reject_unknown_keys(arguments: dict[str, Any], allowed: set[str]) -> None:
    unknown = set(arguments.keys()) - allowed
    if unknown:
        raise ValueError(f"Unexpected argument(s): {', '.join(sorted(unknown))}.")


def _tool_search_public_content(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"query", "language", "limit"})
    query = _validate_required_str(arguments.get("query"), name="query", max_length=200)
    language = _validate_language(arguments.get("language"), default=None)
    limit = _validate_int(arguments.get("limit"), name="limit", default=10, minimum=1, maximum=20)
    results, total = search_public_documents(query, language=language, limit=limit, page=1)
    return {
        "query": query,
        "total": total,
        "results": [
            {
                "title": item.entry.title,
                "type": item.entry.kind,
                "language": item.entry.language,
                "summary": item.entry.summary,
                "url": item.entry.url,
                "score": item.score,
            }
            for item in results
        ],
    }


def _tool_list_academic_programs(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"language"})
    language = _validate_language(arguments.get("language"), default="en") or "en"
    try:
        cohorts = list(selectable_cohorts())
    except DatabaseError:
        return {"programs": [], "unavailable": True}

    grouped: dict[str, dict[str, Any]] = {}
    for cohort in cohorts:
        program = cohort.program
        entry = grouped.setdefault(
            program.code,
            {
                "code": program.code,
                "name": program.name_ar if language == "ar" else program.name_en,
                "name_ar": program.name_ar,
                "name_en": program.name_en,
                "cohorts": [],
            },
        )
        entry["cohorts"].append(
            {
                "code": cohort.code,
                "name": cohort.name_ar if language == "ar" else cohort.name_en,
                "name_ar": cohort.name_ar,
                "name_en": cohort.name_en,
            }
        )
    return {
        "language": language,
        "programs": list(grouped.values()),
        "canonical_url": ORIGIN + page_path("universities", language),
    }


def _tool_list_subjects(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"program_code", "cohort_code", "limit"})
    program_code = _validate_str(arguments.get("program_code"), name="program_code", max_length=80)
    cohort_code = _validate_str(arguments.get("cohort_code"), name="cohort_code", max_length=80)
    limit = _validate_int(arguments.get("limit"), name="limit", default=50, minimum=1, maximum=100)

    qs = CatalogSubject.objects.select_related("cohort", "cohort__program").filter(
        is_active=True,
        cohort__is_active=True,
        cohort__program__is_active=True,
    )
    if program_code:
        qs = qs.filter(cohort__program__code=program_code)
    if cohort_code:
        qs = qs.filter(cohort__code=cohort_code)

    subjects = [
        {
            "title": subject.title,
            "slug": subject.slug,
            "material_slug": subject.material_slug,
            "program_code": subject.cohort.program.code,
            "program_name_en": subject.cohort.program.name_en,
            "program_name_ar": subject.cohort.program.name_ar,
            "cohort_code": subject.cohort.code,
            "cohort_name_en": subject.cohort.name_en,
            "cohort_name_ar": subject.cohort.name_ar,
        }
        for subject in qs.order_by("cohort__position", "position", "title")[:limit]
    ]
    return {"count": len(subjects), "subjects": subjects}


def _published_public_sheets_queryset() -> Any:
    now = timezone.now()
    return (
        LearningObject.objects.select_related(
            "published_version",
            "published_version__academic_node",
        )
        .filter(
            workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
            archived_at__isnull=True,
            published_version__isnull=False,
        )
        .filter(
            Q(published_version__available_from__isnull=True)
            | Q(published_version__available_from__lte=now)
        )
        .filter(
            Q(published_version__available_until__isnull=True)
            | Q(published_version__available_until__gt=now)
        )
    )


def _tool_list_available_sheets(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"material_slug", "program_code", "limit"})
    material_slug = _validate_str(
        arguments.get("material_slug"), name="material_slug", max_length=240
    )
    program_code = _validate_str(arguments.get("program_code"), name="program_code", max_length=80)
    limit = _validate_int(arguments.get("limit"), name="limit", default=25, minimum=1, maximum=50)

    subject_qs = CatalogSubject.objects.select_related("cohort", "cohort__program").filter(
        is_active=True,
        cohort__is_active=True,
        cohort__program__is_active=True,
        source_node__isnull=False,
    )
    if material_slug:
        subject_qs = subject_qs.filter(material_slug=material_slug)
    if program_code:
        subject_qs = subject_qs.filter(cohort__program__code=program_code)

    subjects_by_node = {subject.source_node_id: subject for subject in subject_qs}
    if not subjects_by_node:
        return {"count": 0, "sheets": []}

    sheets = (
        _published_public_sheets_queryset()
        .filter(published_version__academic_node_id__in=list(subjects_by_node.keys()))
        .order_by("position", "-published_at")[:limit]
    )

    items = []
    for sheet in sheets:
        version = sheet.published_version
        if version is None:
            continue
        subject = subjects_by_node.get(version.academic_node_id)
        if subject is None:
            continue
        items.append(
            {
                "sheet_id": str(sheet.id),
                "title": version.title,
                "content_type": version.content_type,
                "language": version.language,
                "page_count": version.page_count,
                "exam_classification": sheet.exam_classification,
                "subject_title": subject.title,
                "material_slug": subject.material_slug,
                "program_code": subject.cohort.program.code,
                "cohort_code": subject.cohort.code,
                "published_at": sheet.published_at.isoformat() if sheet.published_at else None,
            }
        )
    return {"count": len(items), "sheets": items}


def _tool_get_public_sheet_metadata(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"sheet_id"})
    raw_id = _validate_required_str(arguments.get("sheet_id"), name="sheet_id", max_length=64)
    try:
        sheet_uuid = UUID(raw_id)
    except ValueError as exc:
        raise ValueError("Parameter 'sheet_id' must be a valid UUID.") from exc

    sheet = _published_public_sheets_queryset().filter(id=sheet_uuid).first()
    if sheet is None or sheet.published_version is None:
        return {"found": False, "sheet": None}

    version = sheet.published_version
    subject = (
        CatalogSubject.objects.select_related("cohort", "cohort__program")
        .filter(
            source_node_id=version.academic_node_id,
            is_active=True,
            cohort__is_active=True,
            cohort__program__is_active=True,
        )
        .first()
    )
    if subject is None:
        return {"found": False, "sheet": None}

    return {
        "found": True,
        "sheet": {
            "sheet_id": str(sheet.id),
            "title": version.title,
            "content_type": version.content_type,
            "language": version.language,
            "page_count": version.page_count,
            "exam_classification": sheet.exam_classification,
            "subject_title": subject.title,
            "material_slug": subject.material_slug,
            "program_code": subject.cohort.program.code,
            "program_name_en": subject.cohort.program.name_en,
            "program_name_ar": subject.cohort.program.name_ar,
            "cohort_code": subject.cohort.code,
            "published_at": sheet.published_at.isoformat() if sheet.published_at else None,
            "access_note": (
                "Full PDF content and questions require an authenticated Lock-in student account "
                "with eligible cohort access (first sheet per subject is free)."
            ),
        },
    }


def _tool_get_platform_features(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"language"})
    language = _validate_language(arguments.get("language"), default="en") or "en"
    editions = _editions(language)
    lang_pages = pages(language)
    features = []
    for key, entry in feature_registry().items():
        if not entry.get("public_indexable") or is_held_page(key) or not _visible(key, editions):
            continue
        if key not in lang_pages:
            continue
        page = public_page_copy(
            key, {**lang_pages[key], **(editions[key].published if key in editions else {})}
        )
        features.append(
            {
                "key": key,
                "name": page["heading"],
                "summary": page["lead"],
                "url": ORIGIN + page_path(key, language),
                "markdown_url": ORIGIN + page_path(key, language).rstrip("/") + ".md",
            }
        )
    return {
        "language": language,
        "count": len(features),
        "features": features,
    }


def _tool_get_subscription_information(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"language"})
    language = _validate_language(arguments.get("language"), default="en") or "en"
    pricing = public_pricing(language)
    offers = [
        {
            "title": offer["title"],
            "amount": offer["amount"],
            "currency": offer["currency"],
            "interval_count": offer["count"],
            "interval": offer["interval"],
            "scope": offer["scope"],
            "questions_only": offer["questions"],
            "introductory": offer["introductory"],
            "fixed_period_ends_on": offer["end"].isoformat() if offer["end"] else None,
        }
        for offer in pricing.get("offers", [])
    ]
    return {
        "language": language,
        "unavailable": bool(pricing.get("unavailable")),
        "free_access_policy": "First sheet per subject is free on Lock-in.",
        "offers": offers,
        "canonical_url": ORIGIN + page_path("pricing", language),
    }


def _tool_search_help_center(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"query", "language", "limit"})
    query = _validate_required_str(arguments.get("query"), name="query", max_length=200)
    language = _validate_language(arguments.get("language"), default=None)
    limit = _validate_int(arguments.get("limit"), name="limit", default=10, minimum=1, maximum=20)
    results, total = search_public_documents(
        query, language=language, kinds=("help",), limit=limit, page=1
    )
    return {
        "query": query,
        "total": total,
        "results": [
            {
                "title": item.entry.title,
                "language": item.entry.language,
                "summary": item.entry.summary,
                "url": item.entry.url,
                "score": item.score,
            }
            for item in results
        ],
    }


_TOOL_HANDLERS = {
    "search_public_content": _tool_search_public_content,
    "list_academic_programs": _tool_list_academic_programs,
    "list_subjects": _tool_list_subjects,
    "list_available_sheets": _tool_list_available_sheets,
    "get_public_sheet_metadata": _tool_get_public_sheet_metadata,
    "get_platform_features": _tool_get_platform_features,
    "get_subscription_information": _tool_get_subscription_information,
    "search_help_center": _tool_search_help_center,
}


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def mcp_server_card(request: HttpRequest) -> HttpResponse:
    """Serve SEP-2127 MCP Server Card at /.well-known/mcp/server-card.json."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    payload: dict[str, Any] = {
        "$schema": MCP_SERVER_CARD_SCHEMA,
        "name": MCP_SERVER_NAME,
        "title": f"{BRAND_NAME} Public MCP Server",
        "description": (
            f"{BRAND_DESCRIPTION} Provides read-only public tools for academic programs, "
            "subjects, published sheet metadata, features, pricing, and Help Center search."
        ),
        "version": MCP_SERVER_VERSION,
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "supportedProtocolVersions": list(MCP_SUPPORTED_VERSIONS),
        "websiteUrl": f"{ORIGIN}/",
        "documentationUrl": f"{ORIGIN}{PUBLIC_LLMS_PATH}",
        "serverInfo": {
            "name": MCP_SERVER_NAME,
            "version": MCP_SERVER_VERSION,
        },
        "remotes": [
            {
                "type": "streamable-http",
                "url": f"{ORIGIN}{PUBLIC_MCP_ENDPOINT_PATH}",
            }
        ],
        "capabilities": {
            "tools": {"listChanged": False},
        },
        "authentication": {
            "required": False,
        },
    }
    content_type = (
        "application/json; charset=utf-8"
        if request.path.endswith("/mcp.json")
        else "application/mcp-server-card+json; charset=utf-8"
    )
    body = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    response = HttpResponse(body, content_type=content_type)
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response


@csrf_exempt
def mcp_endpoint(request: HttpRequest) -> HttpResponse:
    """Handle MCP Streamable HTTP JSON-RPC 2.0 requests on /mcp."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(
            response,
            allow_methods="POST, OPTIONS",
            allow_headers="Accept, Content-Type, MCP-Protocol-Version",
        )
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    if request.method != "POST":
        response = HttpResponse(
            "Method not allowed. Send JSON-RPC 2.0 requests via POST.\n",
            status=405,
            content_type="text/plain; charset=utf-8",
        )
        response.headers["Allow"] = "POST, OPTIONS"
        return response

    if not _is_valid_origin(request):
        return _jsonrpc_error(None, -32600, "Invalid Origin header.", http_status=403)

    if _is_mcp_rate_limited(request):
        response = _jsonrpc_error(None, -32000, "Rate limit exceeded.", http_status=429)
        response.headers["Retry-After"] = str(
            int(getattr(settings, "AGENT_MCP_RATE_WINDOW_SECONDS", _MCP_RATE_WINDOW_SECONDS))
        )
        return response

    if len(request.body) > _MCP_MAX_BODY_BYTES:
        return _jsonrpc_error(None, -32600, "Request payload too large.", http_status=413)

    try:
        payload = json.loads(request.body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return _jsonrpc_error(None, -32700, "Parse error: invalid JSON.", http_status=400)

    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return _jsonrpc_error(
            None, -32600, "Invalid Request: expected JSON-RPC 2.0 object.", http_status=400
        )

    method = payload.get("method")
    request_id = payload.get("id")
    params = payload.get("params")

    if not isinstance(method, str):
        return _jsonrpc_error(
            request_id, -32600, "Invalid Request: missing method.", http_status=400
        )

    logger.info(
        "mcp_public_request",
        extra={
            "mcp_method": method,
            "request_id": request.META.get("LOCKIN_REQUEST_ID", ""),
            "tool_name": params.get("name")
            if isinstance(params, dict) and method == "tools/call"
            else None,
        },
    )

    if method == "notifications/initialized":
        response = HttpResponse(status=202)
        response.headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION
        apply_public_discovery_cors(
            response,
            allow_methods="POST, OPTIONS",
            allow_headers="Accept, Content-Type, MCP-Protocol-Version",
        )
        return response

    if method == "initialize":
        requested_version = params.get("protocolVersion") if isinstance(params, dict) else None
        negotiated = (
            requested_version
            if isinstance(requested_version, str) and requested_version in MCP_SUPPORTED_VERSIONS
            else MCP_PROTOCOL_VERSION
        )
        return _jsonrpc_result(
            request_id,
            {
                "protocolVersion": negotiated,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {
                    "name": MCP_SERVER_NAME,
                    "version": MCP_SERVER_VERSION,
                },
                "instructions": (
                    "Read-only public MCP server for Lock-in (https://lockin.ly). "
                    "Use tools to discover supported Libyan academic programs, subjects, "
                    "published sheet titles, features, pricing, and Help Center guides."
                ),
            },
        )

    if method == "ping":
        return _jsonrpc_result(request_id, {})

    if method == "tools/list":
        return _jsonrpc_result(request_id, {"tools": list(MCP_TOOLS)})

    if method == "tools/call":
        if not isinstance(params, dict):
            return _jsonrpc_error(request_id, -32602, "Invalid params: expected object.")
        tool_name = params.get("name")
        arguments = params.get("arguments", {})
        if not isinstance(tool_name, str) or tool_name not in _TOOL_HANDLERS:
            return _jsonrpc_error(request_id, -32602, f"Unknown tool: {tool_name!r}.")
        if not isinstance(arguments, dict):
            return _jsonrpc_error(
                request_id, -32602, "Invalid params: 'arguments' must be an object."
            )
        handler = _TOOL_HANDLERS[tool_name]
        try:
            structured = handler(arguments)
        except ValueError as exc:
            return _jsonrpc_error(request_id, -32602, str(exc))
        except DatabaseError:
            return _jsonrpc_result(
                request_id,
                {
                    "content": [
                        {
                            "type": "text",
                            "text": "Lock-in public catalog is temporarily unavailable.",
                        }
                    ],
                    "isError": True,
                },
            )
        return _jsonrpc_result(
            request_id,
            {
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps(structured, ensure_ascii=False, indent=2),
                    }
                ],
                "structuredContent": structured,
                "isError": False,
            },
        )

    return _jsonrpc_error(request_id, -32601, f"Method not found: {method}.")
