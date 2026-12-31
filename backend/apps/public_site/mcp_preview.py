"""Streamable HTTP preview. Only selected by the staging profile."""

from __future__ import annotations

import base64
import json
import logging
from copy import deepcopy
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.db import DatabaseError
from django.db.models import OuterRef, Q, Subquery
from django.http import HttpRequest, HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from apps.accounts.services import (
    auth_attempt_fingerprint,
    auth_attempt_is_limited,
    record_auth_attempt,
)
from apps.content.models import CatalogDocument, CatalogSubject, LearningObject
from apps.education.models import EducationNode
from apps.education.selectors import selectable_cohorts
from platform_core.network import client_ip

from . import agent_search, mcp_apps
from . import mcp_server as legacy
from .agent_headers import (
    PUBLIC_LLMS_PATH,
    PUBLIC_MCP_ENDPOINT_PATH,
    apply_discovery_link_headers,
    apply_public_discovery_cors,
    mcp_origin,
)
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

MCP_PROTOCOL_VERSION = legacy.MCP_PROTOCOL_VERSION
MCP_SUPPORTED_VERSIONS = legacy.MCP_SUPPORTED_VERSIONS
MODERN = "2026-07-28"
MCP_SERVER_CARD_SCHEMA = legacy.MCP_SERVER_CARD_SCHEMA
MCP_SERVER_NAME = legacy.MCP_SERVER_NAME
MCP_SERVER_VERSION = legacy.MCP_SERVER_VERSION
_MCP_MAX_BODY_BYTES = legacy._MCP_MAX_BODY_BYTES
_MCP_RATE_WINDOW_SECONDS = legacy._MCP_RATE_WINDOW_SECONDS
_MCP_RATE_LIMIT = legacy._MCP_RATE_LIMIT


@cache
def _tools() -> list[dict[str, Any]]:
    # Never mutate shared descriptors or inherit future registrations implicitly.
    tools = []
    descriptions = {
        "list_subjects": "Find subjects by title, slug, program or cohort.",
        "list_available_sheets": "Find sheets by title or subject. Returns IDs and links.",
        "get_public_sheet_metadata": "Use sheet_id from list_available_sheets.",
        "search_public_content": "Search programs, subjects, published titles and help.",
    }
    for source in legacy.MCP_TOOLS:
        name = source["name"]
        if name not in _TOOL_HANDLERS:
            continue
        tool = deepcopy(source)
        tool["description"] = descriptions.get(name, tool["description"])
        props = tool["inputSchema"]["properties"]
        if name in mcp_apps.CARD_TOOLS:
            props["language"] = {"type": "string", "enum": ["ar", "en"]}
            if name != "get_public_sheet_metadata":
                props["query"] = {"type": "string", "minLength": 1, "maxLength": 200}
                props["cohort_code"] = {"type": "string", "maxLength": 80}
        tools.append(mcp_apps.describe(tool))
    tools.append(
        mcp_apps.describe(
            {
                "name": "get_access_policy",
                "title": "Explain Lock-in access rules",
                "description": "Explain access rules without account lookup.",
                "inputSchema": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {"language": {"type": "string", "enum": ["ar", "en"]}},
                },
                "annotations": legacy._READ_ONLY_ANNOTATIONS,
            }
        )
    )
    return tools


def _jsonrpc_error(
    request_id: Any,
    code: int,
    message: str,
    *,
    http_status: int = 200,
    data: dict[str, Any] | None = None,
) -> HttpResponse:
    payload: dict[str, Any] = {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": code, "message": message},
    }
    if data is not None:
        payload["error"]["data"] = data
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
        allow_headers="Accept, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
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
        allow_headers="Accept, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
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
    try:
        parsed = urlsplit(origin)
        _ = parsed.port
    except ValueError:
        return False
    if any(c.isspace() or c in "\\,?#" for c in origin):
        return False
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
        logger.warning("mcp_rate_store_unavailable")
        return True
    return False


class InvalidToolArgument(ValueError):
    """Only these messages are safe to include in a public RPC response."""


def _validate_language(raw: Any, *, default: str | None = None) -> str | None:
    if raw is None:
        return default
    if not isinstance(raw, str) or raw not in LANGUAGES:
        raise InvalidToolArgument("Parameter 'language' must be 'ar' or 'en'.")
    return raw


def _validate_int(raw: Any, *, name: str, default: int, minimum: int, maximum: int) -> int:
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < minimum or raw > maximum:
        raise InvalidToolArgument(
            f"Parameter '{name}' must be an integer between {minimum} and {maximum}."
        )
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
            raise InvalidToolArgument(f"Missing required string parameter '{name}'.")
        return None
    if not isinstance(raw, str):
        raise InvalidToolArgument(f"Parameter '{name}' must be a string.")
    cleaned = raw.strip()
    if required and not cleaned:
        raise InvalidToolArgument(f"Parameter '{name}' must not be empty.")
    if "\x00" in raw:
        raise InvalidToolArgument("Invalid text.")
    if len(raw) > max_length:
        raise InvalidToolArgument(f"Parameter '{name}' must not exceed {max_length} characters.")
    return cleaned or None


def _validate_required_str(raw: Any, *, name: str, max_length: int = 200) -> str:
    value = _validate_str(raw, name=name, required=True, max_length=max_length)
    if value is None:
        raise InvalidToolArgument(f"Parameter '{name}' must not be empty.")
    return value


def _reject_unknown_keys(arguments: dict[str, Any], allowed: set[str]) -> None:
    unknown = set(arguments.keys()) - allowed
    if unknown:
        raise InvalidToolArgument("Unexpected tool argument.")


@cache
def _help() -> tuple[agent_search.PublicSearchEntry, ...]:
    path = Path(__file__).with_name("mcp_help.json")
    return tuple(
        agent_search.PublicSearchEntry(**row) for row in json.loads(path.read_text(encoding="utf8"))
    )


def _search(arguments: dict[str, Any], *, help_only: bool) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"query", "language", "limit"})
    query = _validate_required_str(arguments.get("query"), name="query", max_length=200)
    language = _validate_language(arguments.get("language"))
    limit = _validate_int(arguments.get("limit"), name="limit", default=10, minimum=1, maximum=20)
    languages = (language,) if language else LANGUAGES
    if not agent_search.normalize_search_text(query):
        return {"total": 0, "results": []}
    # Only reviewed help and academic entries. Never build the general pricing or CMS index.
    entries = [entry for entry in _help() if entry.language in languages]
    if not help_only:
        entries.extend(agent_search._public_academic_entries(languages, catalog_only=True))
    results, total = agent_search.rank_documents(
        entries,
        agent_search.normalize_search_text(query),
        agent_search._tokenize(query),
        None,
        limit,
        1,
    )
    return {
        "total": total,
        "results": [
            {
                "title": hit.entry.title,
                "language": hit.entry.language,
                "type": hit.entry.kind,
                "summary": hit.entry.summary,
                "score": hit.score,
                "url": mcp_origin() + hit.entry.url.removeprefix(ORIGIN),
            }
            for hit in results
        ],
    }


def _tool_list_academic_programs(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"language"})
    _validate_language(arguments.get("language"))
    result = legacy._tool_list_academic_programs(arguments)
    language = result.setdefault("language", arguments.get("language", "en"))
    result["canonical_url"] = mcp_origin() + page_path("universities", language)
    return result


def _tool_list_subjects(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"program_code", "cohort_code", "limit", "query", "language"})
    language = _validate_language(arguments.get("language"), default="en")
    query = _validate_str(arguments.get("query"), name="query", required="query" in arguments)
    program_code = _validate_str(arguments.get("program_code"), name="program_code", max_length=80)
    cohort_code = _validate_str(arguments.get("cohort_code"), name="cohort_code", max_length=80)
    limit = _validate_int(arguments.get("limit"), name="limit", default=50, minimum=1, maximum=100)

    qs = (
        CatalogSubject.objects.select_related("cohort", "cohort__program")
        .filter(
            is_active=True,
            cohort__in=selectable_cohorts(),
        )
        .filter(Q(source_node__isnull=True) | Q(source_node__status=EducationNode.Status.PUBLISHED))
    )
    if query:
        qs = qs.filter(Q(title__icontains=query) | Q(material_slug__icontains=query))
    if program_code:
        qs = qs.filter(cohort__program__code=program_code)
    if cohort_code:
        qs = qs.filter(cohort__code=cohort_code)

    subjects = [
        {
            "title": subject.title,
            "slug": subject.slug,
            "url": f"{mcp_origin()}/materials/catalog/{subject.material_slug}",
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
    return {"language": language, "count": len(subjects), "subjects": subjects}


def _published_public_sheets_queryset() -> Any:
    now = timezone.now()
    alias = CatalogDocument.objects.filter(
        version_id=OuterRef("published_version_id"),
        material_slug=OuterRef("published_version__academic_node__catalog_subject__material_slug"),
        is_active=True,
    ).order_by("sheet_slug")
    return (
        LearningObject.objects.select_related(
            "published_version__academic_node__catalog_subject__cohort__program"
        )
        .filter(
            workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
            archived_at__isnull=True,
            published_version__content_type="pdf",
            published_version__academic_node__status=EducationNode.Status.PUBLISHED,
            published_version__academic_node__catalog_subject__is_active=True,
            published_version__academic_node__catalog_subject__cohort__in=selectable_cohorts(),
        )
        .filter(
            Q(published_version__available_from__isnull=True)
            | Q(published_version__available_from__lte=now)
        )
        .filter(
            Q(published_version__available_until__isnull=True)
            | Q(published_version__available_until__gt=now)
        )
        .defer("published_version__summary")
        .annotate(route_slug=Subquery(alias.values("sheet_slug")[:1]))
    )


def _sheet_metadata(sheet: Any) -> dict[str, Any]:
    version = sheet.published_version
    subject = version.academic_node.catalog_subject
    url = f"{mcp_origin()}/materials/catalog/{subject.material_slug}"
    if sheet.route_slug:
        url += f"/sheets/{sheet.route_slug}"
    return {
        "url": url,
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


def _tool_list_available_sheets(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(
        arguments, {"material_slug", "program_code", "cohort_code", "limit", "language", "query"}
    )
    language = _validate_language(arguments.get("language"), default="en")
    limit = _validate_int(arguments.get("limit"), name="limit", default=25, minimum=1, maximum=50)
    query = _validate_str(arguments.get("query"), name="query", required="query" in arguments)
    qs = _published_public_sheets_queryset()
    prefix = "published_version__academic_node__catalog_subject__"
    for key, field in (
        ("material_slug", "material_slug"),
        ("program_code", "cohort__program__code"),
        ("cohort_code", "cohort__code"),
    ):
        value = _validate_str(
            arguments.get(key), name=key, max_length=240 if key == "material_slug" else 80
        )
        if value:
            qs = qs.filter(**{prefix + field: value})
    if query:
        qs = qs.filter(
            Q(published_version__title__icontains=query) | Q(**{prefix + "title__icontains": query})
        )
    items = [
        _sheet_metadata(sheet) for sheet in qs.order_by("position", "-published_at", "id")[:limit]
    ]
    return {"language": language, "count": len(items), "sheets": items}


def _tool_get_public_sheet_metadata(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"sheet_id", "language"})
    language = _validate_language(arguments.get("language"), default="en")
    raw_id = _validate_required_str(arguments.get("sheet_id"), name="sheet_id", max_length=64)
    try:
        sheet_uuid = UUID(raw_id)
    except ValueError as exc:
        raise InvalidToolArgument("Parameter 'sheet_id' must be a valid UUID.") from exc
    sheet = _published_public_sheets_queryset().filter(id=sheet_uuid).first()
    if sheet is None:
        return {"language": language, "found": False, "sheet": None}
    program = sheet.published_version.academic_node.catalog_subject.cohort.program
    return {
        "language": language,
        "found": True,
        "sheet": {
            **_sheet_metadata(sheet),
            "program_name_en": program.name_en,
            "program_name_ar": program.name_ar,
            "access_note": (
                "يتطلب فتح المحتوى تسجيل الدخول وصلاحية الوصول في المنصة."
                if language == "ar"
                else "Sign in to Lock-in to open content subject to your access permissions."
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
        # Keep live visibility checks but never pull marketing copy from the CMS.
        if not key.startswith("tool-"):
            continue
        page = public_page_copy(key, lang_pages[key])
        features.append(
            {
                "key": key,
                "name": page["heading"],
                "summary": page["lead"],
                "url": mcp_origin() + page_path(key, language),
                "markdown_url": mcp_origin() + page_path(key, language).rstrip("/") + ".md",
            }
        )
    return {
        "language": language,
        "count": len(features),
        "features": features,
    }


def _tool_get_access_policy(arguments: dict[str, Any]) -> dict[str, Any]:
    _reject_unknown_keys(arguments, {"language"})
    language = _validate_language(arguments.get("language"), default="en")
    return {
        "language": language,
        "personalized": False,
        "access_policy": (
            "يتحقق تطبيق Lock-in من مسارك الدراسي وصلاحيات حسابك عند فتح المحتوى."
            if language == "ar"
            else "Lock-in checks your study path and permissions when you open content."
        ),
    }


def _search_catalog(arguments: dict[str, Any]) -> dict[str, Any]:
    return _search(arguments, help_only=False)


def _search_help(arguments: dict[str, Any]) -> dict[str, Any]:
    return _search(arguments, help_only=True)


_TOOL_HANDLERS = {
    "search_public_content": _search_catalog,
    "list_academic_programs": _tool_list_academic_programs,
    "list_subjects": _tool_list_subjects,
    "list_available_sheets": _tool_list_available_sheets,
    "get_public_sheet_metadata": _tool_get_public_sheet_metadata,
    "get_platform_features": _tool_get_platform_features,
    "get_access_policy": _tool_get_access_policy,
    "search_help_center": _search_help,
}


def _versions() -> list[str]:
    return [MODERN, *MCP_SUPPORTED_VERSIONS]


def _capabilities() -> dict[str, Any]:
    caps = {"tools": {"listChanged": False}}
    caps["resources"] = {"subscribe": False, "listChanged": False}
    return caps


def _matches_headers(request: HttpRequest, method: str, params: dict[str, Any]) -> bool:
    if request.headers.get("Mcp-Method") != method:
        return False
    name = request.headers.get("Mcp-Name")
    if name and name.startswith("=?base64?") and name.endswith("?="):
        try:
            name = base64.b64decode(name[9:-2], validate=True).decode()
        except ValueError:
            return False
    if method in {"tools/call", "prompts/get", "resources/read"}:
        key = "uri" if method == "resources/read" else "name"
        return name is not None and name == params.get(key)
    return name is None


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
            "subjects, published sheet metadata, features, access rules, and Help Center search."
        ),
        "version": MCP_SERVER_VERSION,
        "protocolVersion": _versions()[0],
        "supportedProtocolVersions": _versions(),
        "websiteUrl": f"{mcp_origin()}/",
        "documentationUrl": f"{mcp_origin()}{PUBLIC_LLMS_PATH}",
        "serverInfo": {
            "name": MCP_SERVER_NAME,
            "version": MCP_SERVER_VERSION,
        },
        "remotes": [
            {
                "type": "streamable-http",
                "url": f"{mcp_origin()}{PUBLIC_MCP_ENDPOINT_PATH}",
            }
        ],
        "capabilities": _capabilities(),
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
    if not _is_valid_origin(request):
        return _jsonrpc_error(None, -32600, "Invalid Origin header.", http_status=403)
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(
            response,
            allow_methods="POST, OPTIONS",
            allow_headers="Accept, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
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

    if _is_mcp_rate_limited(request):
        response = _jsonrpc_error(None, -32000, "Rate limit exceeded.", http_status=429)
        response.headers["Retry-After"] = str(
            int(getattr(settings, "AGENT_MCP_RATE_WINDOW_SECONDS", _MCP_RATE_WINDOW_SECONDS))
        )
        return response

    if request.content_type != "application/json":
        return _jsonrpc_error(None, -32600, "Expected application/json.", http_status=415)
    try:
        if int(request.META.get("CONTENT_LENGTH") or 0) > _MCP_MAX_BODY_BYTES:
            raise RequestDataTooBig
        body = request.body
        if len(body) > _MCP_MAX_BODY_BYTES:
            raise RequestDataTooBig
    except (RequestDataTooBig, ValueError):
        return _jsonrpc_error(None, -32600, "Request payload too large.", http_status=413)

    try:
        payload = json.loads(body.decode("utf-8"))
        json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()
    except (ValueError, RecursionError):
        return _jsonrpc_error(None, -32700, "Parse error: invalid JSON.", http_status=400)

    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return _jsonrpc_error(
            None, -32600, "Invalid Request: expected JSON-RPC 2.0 object.", http_status=400
        )

    method = payload.get("method")
    request_id = payload.get("id")
    params = payload.get("params", {})
    if (
        not isinstance(method, str)
        or not isinstance(params, dict)
        or (
            "id" in payload
            and (isinstance(request_id, bool) or not isinstance(request_id, (str, int)))
        )
    ):
        return _jsonrpc_error(None, -32600, "Invalid request.", http_status=400)
    meta = params.get("_meta", {})
    if not isinstance(meta, dict):
        return _jsonrpc_error(request_id, -32602, "Invalid metadata.", http_status=400)
    version = request.headers.get("MCP-Protocol-Version")
    body_version = meta.get("io.modelcontextprotocol/protocolVersion")
    modern = version == MODERN or body_version is not None
    if modern and (version != body_version or not _matches_headers(request, method, params)):
        return _jsonrpc_error(request_id, -32020, "Header mismatch.", http_status=400)
    if version is not None and version not in _versions():
        return _jsonrpc_error(
            request_id,
            -32022,
            "Unsupported protocol version",
            http_status=400,
            data={"supported": _versions(), "requested": version[:32]},
        )

    if "id" not in payload and method.startswith("notifications/"):
        response = HttpResponse(status=202)
        response.headers["MCP-Protocol-Version"] = version or MCP_PROTOCOL_VERSION
        apply_public_discovery_cors(
            response,
            allow_methods="POST, OPTIONS",
            allow_headers="Accept, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
        )
        return response

    if "id" not in payload:
        return _jsonrpc_error(None, -32600, "Missing request ID.", http_status=400)
    response = _dispatch(method, request_id, params, modern)
    if method == "initialize" and params.get("protocolVersion") in MCP_SUPPORTED_VERSIONS:
        version = params["protocolVersion"]
    response.headers["MCP-Protocol-Version"] = version or MCP_PROTOCOL_VERSION
    return response


def _dispatch(method: str, request_id: Any, params: dict[str, Any], modern: bool) -> HttpResponse:
    def success(result: dict[str, Any]) -> HttpResponse:
        if modern:
            result = {
                **result,
                "resultType": "complete",
                "_meta": {
                    "io.modelcontextprotocol/serverInfo": {
                        "name": MCP_SERVER_NAME,
                        "version": MCP_SERVER_VERSION,
                    }
                },
            }
        return _jsonrpc_result(request_id, result)

    if modern and method == "server/discover":
        return success({"supportedVersions": _versions(), "capabilities": _capabilities()})
    if method == "initialize" and not modern:
        requested_version = params.get("protocolVersion")
        negotiated = (
            requested_version
            if isinstance(requested_version, str) and requested_version in MCP_SUPPORTED_VERSIONS
            else MCP_PROTOCOL_VERSION
        )
        return success(
            {
                "protocolVersion": negotiated,
                "capabilities": _capabilities(),
                "serverInfo": {
                    "name": MCP_SERVER_NAME,
                    "version": MCP_SERVER_VERSION,
                },
                "instructions": (
                    "Read-only public MCP server for Lock-in. "
                    "Use tools to discover supported Libyan academic programs, subjects, "
                    "published sheet titles, features, access rules, and Help Center guides."
                ),
            },
        )

    if method == "ping":
        return success({})

    if method == "tools/list":
        tools = _tools()
        return success({"tools": tools})

    if method == "resources/list":
        return success({"resources": [mcp_apps.RESOURCE]})
    if method == "resources/templates/list":
        return success({"resourceTemplates": []})
    if method == "resources/read":
        if params.get("uri") != mcp_apps.URI:
            return _jsonrpc_error(request_id, -32002, "Resource not found.")
        return success({"contents": [mcp_apps.resource()]})
    if method == "tools/call":
        tool_name = params.get("name")
        arguments = params.get("arguments", {})
        if not isinstance(tool_name, str) or tool_name not in _TOOL_HANDLERS:
            return _jsonrpc_error(request_id, -32602, "Unknown public tool.")
        if not isinstance(arguments, dict):
            return _jsonrpc_error(
                request_id, -32602, "Invalid params: 'arguments' must be an object."
            )
        if any(value is None for value in arguments.values()):
            return _jsonrpc_error(request_id, -32602, "Omit unused parameters.")
        meta_locale = params.get("_meta", {}).get("openai/locale")
        if isinstance(meta_locale, str) and "language" not in arguments:
            locale = meta_locale.lower().split("-")[0]
            if locale in LANGUAGES:
                arguments = {**arguments, "language": locale}
        handler = _TOOL_HANDLERS[tool_name]
        try:
            structured = handler(arguments)
        except InvalidToolArgument as exc:
            return _jsonrpc_error(request_id, -32602, str(exc))
        except Exception as exc:
            logger.error(
                "mcp_tool_failure", extra={"tool_name": tool_name, "error_type": type(exc).__name__}
            )
            return success(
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
        return success(
            {
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps(structured, ensure_ascii=False, separators=(",", ":")),
                    }
                ],
                "structuredContent": structured,
                "isError": False,
            },
        )

    return _jsonrpc_error(
        request_id, -32601, "Method not found.", http_status=404 if modern else 200
    )
