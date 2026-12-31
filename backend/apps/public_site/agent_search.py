"""Search for Agents (/.well-known/search) over approved public Lock-in content.

Supports both HTTP GET (?q=...) and HTTP QUERY (RFC 10008) with text/plain or
application/json request bodies, returning ranked Markdown chunks with
canonical URLs.

Security boundary:
- Indexes ONLY approved public pages, published help guides, active academic
  programs/cohorts, active subject titles, published sheet titles (metadata
  only), and live public pricing.
- NEVER indexes paid sheet contents, PDF text, private question banks, draft
  editions, held features, or user data.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import DatabaseError
from django.db.models import Q
from django.http import HttpRequest, HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from apps.accounts.services import (
    auth_attempt_fingerprint,
    auth_attempt_is_limited,
    record_auth_attempt,
)
from apps.content.models import CatalogSubject, LearningObject
from apps.education.models import EducationNode
from apps.education.selectors import selectable_cohorts
from platform_core.network import client_ip

from .agent_headers import (
    AGENT_SEARCH_META,
    PUBLIC_SEARCH_PATH,
    apply_discovery_link_headers,
    apply_public_discovery_cors,
    ensure_vary_accept,
    yaml_escape,
)
from .catalog import public_pricing
from .content import LANGUAGES, ORIGIN, page_path, pages, public_page_copy
from .views import NOINDEX, _editions, _visible, is_indexable_host

_MAX_QUERY_LENGTH = 200
_MAX_BODY_BYTES = 2048
_DEFAULT_LIMIT = 10
_MAX_LIMIT = 20
_MAX_PAGE = 10
_SEARCH_RATE_WINDOW_SECONDS = 60
_SEARCH_RATE_LIMIT = 60
_ACCEPT_QUERY_VALUE = '"text/plain", "application/json"'

_ARABIC_DIACRITICS = re.compile(r"[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]")
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
_TOKEN_RE = re.compile(r"[\w\u0600-\u06ff]+", re.UNICODE)


@dataclass(frozen=True)
class PublicSearchEntry:
    kind: str
    language: str
    title: str
    summary: str
    url: str
    body: str


@dataclass(frozen=True)
class ScoredSearchResult:
    entry: PublicSearchEntry
    score: float


def normalize_search_text(text: str) -> str:
    """Normalize Arabic and English text for resilient bilingual matching."""
    cleaned = _ARABIC_DIACRITICS.sub("", text).lower()
    cleaned = (
        cleaned.replace("أ", "ا")
        .replace("إ", "ا")
        .replace("آ", "ا")
        .replace("ى", "ي")
        .replace("ة", "ه")
    )
    return " ".join(cleaned.split())


def _tokenize(text: str) -> list[str]:
    return [tok for tok in _TOKEN_RE.findall(normalize_search_text(text)) if len(tok) >= 2]


@lru_cache(maxsize=1)
def _load_help_center_entries() -> tuple[PublicSearchEntry, ...]:
    """Load published, public-documentable Help Center entries when bundled."""
    repo_root = Path(__file__).resolve().parents[3]
    ar_path = repo_root / "frontend" / "content" / "public-knowledge.json"
    en_path = repo_root / "frontend" / "content" / "public-knowledge.en.json"
    if not ar_path.exists():
        return ()

    try:
        ar_data = json.loads(ar_path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return ()

    en_data: dict[str, Any] = {}
    if en_path.exists():
        try:
            en_data = json.loads(en_path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            en_data = {}

    documentable_features = {
        str(item["id"])
        for item in ar_data.get("features", [])
        if isinstance(item, dict) and item.get("publicDocumentable")
    }
    en_questions = en_data.get("questions", {}) if isinstance(en_data, dict) else {}

    entries: list[PublicSearchEntry] = []
    for item in ar_data.get("questions", []):
        if not isinstance(item, dict):
            continue
        if item.get("status") != "published":
            continue
        if str(item.get("relatedFeature", "")) not in documentable_features:
            continue
        qid = str(item.get("id", "")).strip()
        if not qid:
            continue
        ar_title = str(item.get("question", "")).strip()
        ar_summary = str(item.get("shortAnswer", "")).strip()
        ar_steps = " ".join(str(step) for step in item.get("detailedSteps", []))
        if ar_title:
            entries.append(
                PublicSearchEntry(
                    kind="help",
                    language="ar",
                    title=ar_title,
                    summary=ar_summary,
                    url=f"{ORIGIN}/help/{qid}/",
                    body=f"{ar_summary} {ar_steps}".strip(),
                )
            )
        en_item = en_questions.get(qid) if isinstance(en_questions, dict) else None
        if isinstance(en_item, dict):
            en_title = str(en_item.get("question", "")).strip()
            en_summary = str(en_item.get("shortAnswer", "")).strip()
            en_steps = " ".join(str(step) for step in en_item.get("detailedSteps", []))
            if en_title:
                entries.append(
                    PublicSearchEntry(
                        kind="help",
                        language="en",
                        title=en_title,
                        summary=en_summary,
                        url=f"{ORIGIN}/en/help/{qid}/",
                        body=f"{en_summary} {en_steps}".strip(),
                    )
                )
    return tuple(entries)


def _public_page_entries(languages: tuple[str, ...]) -> list[PublicSearchEntry]:
    entries: list[PublicSearchEntry] = []
    for lang in languages:
        editions = _editions(lang)
        for key, default_page in pages(lang).items():
            if not _visible(key, editions):
                continue
            page = dict(default_page)
            if key in editions:
                page.update(editions[key].published)
            page = public_page_copy(key, page)
            block_text = " ".join(
                f"{block.get('heading', '')} {block.get('text', '')}"
                for block in page.get("blocks", [])
            )
            kind = "faq" if key == "faq" else ("feature" if key.startswith("tool-") else "page")
            entries.append(
                PublicSearchEntry(
                    kind=kind,
                    language=lang,
                    title=str(page.get("heading") or page.get("title") or key),
                    summary=str(page.get("description") or page.get("lead") or ""),
                    url=ORIGIN + page_path(key, lang),
                    body=f"{page.get('lead', '')} {block_text}".strip(),
                )
            )
    return entries


def _public_academic_entries(
    languages: tuple[str, ...], *, catalog_only: bool = False
) -> list[PublicSearchEntry]:
    entries: list[PublicSearchEntry] = []
    try:
        cohorts = list(selectable_cohorts())
    except DatabaseError:
        return entries

    for cohort in cohorts:
        for lang in languages:
            prog_name = cohort.program.name_ar if lang == "ar" else cohort.program.name_en
            cohort_name = cohort.name_ar if lang == "ar" else cohort.name_en
            url = ORIGIN + page_path("universities", lang)
            entries.append(
                PublicSearchEntry(
                    kind="program",
                    language=lang,
                    title=f"{prog_name} — {cohort_name}",
                    summary=(
                        f"مسار دراسي مدعوم في Lock-in: {prog_name} ({cohort_name})."
                        if lang == "ar"
                        else f"Supported study path on Lock-in: {prog_name} ({cohort_name})."
                    ),
                    url=url,
                    body=(
                        f"{cohort.program.name_ar} {cohort.program.name_en} "
                        f"{cohort.name_ar} {cohort.name_en} {cohort.program.code} {cohort.code}"
                    ),
                )
            )

    try:
        query = CatalogSubject.objects.select_related("cohort", "cohort__program", "source_node")
        if catalog_only:
            query = query.filter(cohort__in=selectable_cohorts()).filter(
                Q(source_node__isnull=True) | Q(source_node__status=EducationNode.Status.PUBLISHED)
            )
        subjects = list(
            query.filter(
                is_active=True,
                cohort__is_active=True,
                cohort__program__is_active=True,
            ).order_by("cohort__position", "position", "title")[:250]
        )
    except DatabaseError:
        subjects = []

    node_to_subject: dict[Any, CatalogSubject] = {}
    for subject in subjects:
        if subject.source_node_id is not None:
            node_to_subject[subject.source_node_id] = subject
        for lang in languages:
            prog_name = (
                subject.cohort.program.name_ar if lang == "ar" else subject.cohort.program.name_en
            )
            cohort_name = subject.cohort.name_ar if lang == "ar" else subject.cohort.name_en
            entries.append(
                PublicSearchEntry(
                    kind="subject",
                    language=lang,
                    title=subject.title,
                    summary=(
                        f"مادة دراسية ضمن {prog_name} · {cohort_name}."
                        if lang == "ar"
                        else f"Academic subject in {prog_name} · {cohort_name}."
                    ),
                    url=ORIGIN + page_path("universities", lang),
                    body=f"{subject.title} {subject.slug} {prog_name} {cohort_name}",
                )
            )

    if node_to_subject:
        now = timezone.now()
        try:
            sheet_query = LearningObject.objects.select_related("published_version")
            if catalog_only:
                sheet_query = sheet_query.filter(published_version__content_type="pdf").only(
                    "exam_classification",
                    "published_version__title",
                    "published_version__academic_node_id",
                )
            sheets = list(
                sheet_query.filter(
                    workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
                    archived_at__isnull=True,
                    published_version__isnull=False,
                    published_version__academic_node_id__in=list(node_to_subject.keys()),
                )
                .filter(
                    Q(published_version__available_from__isnull=True)
                    | Q(published_version__available_from__lte=now)
                )
                .filter(
                    Q(published_version__available_until__isnull=True)
                    | Q(published_version__available_until__gt=now)
                )
                .order_by("position", "-published_at")[:300]
            )
        except DatabaseError:
            sheets = []

        for sheet in sheets:
            version = sheet.published_version
            if version is None:
                continue
            matched_subject = node_to_subject.get(version.academic_node_id)
            if matched_subject is None:
                continue
            # Metadata only: NEVER expose PDF bytes, private summaries, or question banks.
            for lang in languages:
                prog_name = (
                    matched_subject.cohort.program.name_ar
                    if lang == "ar"
                    else matched_subject.cohort.program.name_en
                )
                entries.append(
                    PublicSearchEntry(
                        kind="sheet",
                        language=lang,
                        title=version.title,
                        summary=(
                            f"شيت منشور في مادة {matched_subject.title} ({prog_name})."
                            if lang == "ar"
                            else f"Published study sheet in {matched_subject.title} ({prog_name})."
                        ),
                        url=ORIGIN + page_path("universities", lang),
                        body=(
                            f"{version.title} {matched_subject.title} "
                            f"{prog_name} {sheet.exam_classification}"
                        ),
                    )
                )

    return entries


def _public_pricing_entries(languages: tuple[str, ...]) -> list[PublicSearchEntry]:
    entries: list[PublicSearchEntry] = []
    for lang in languages:
        pricing = public_pricing(lang)
        if pricing.get("unavailable"):
            continue
        for offer in pricing.get("offers", []):
            title = str(offer.get("title", "")).strip()
            if not title:
                continue
            amount = f"{offer.get('amount', '')} {offer.get('currency', 'LYD')}".strip()
            scope_text = ", ".join(offer.get("scope", []))
            summary = (
                f"اشتراك {title} — {amount}." + (f" المسارات: {scope_text}." if scope_text else "")
                if lang == "ar"
                else f"{title} subscription — {amount}."
                + (f" Study paths: {scope_text}." if scope_text else "")
            )
            entries.append(
                PublicSearchEntry(
                    kind="pricing",
                    language=lang,
                    title=title,
                    summary=summary,
                    url=ORIGIN + page_path("pricing", lang),
                    body=f"{title} {amount} {scope_text} pricing subscription اشتراك أسعار",
                )
            )
    return entries


def _score_entry(entry: PublicSearchEntry, query_norm: str, tokens: list[str]) -> float:
    title_norm = normalize_search_text(entry.title)
    summary_norm = normalize_search_text(entry.summary)
    body_norm = normalize_search_text(entry.body)

    score = 0.0
    if query_norm and query_norm in title_norm:
        score += 10.0
    elif query_norm and query_norm in summary_norm:
        score += 6.0
    elif query_norm and query_norm in body_norm:
        score += 3.5

    if tokens:
        matched_tokens = 0
        for token in tokens:
            token_score = 0.0
            if token in title_norm:
                token_score = 3.0
            elif token in summary_norm:
                token_score = 2.0
            elif token in body_norm:
                token_score = 1.0
            if token_score > 0:
                matched_tokens += 1
                score += token_score
        if matched_tokens == len(tokens):
            score += 2.5

    return round(score, 3)


def search_public_documents(
    query: str,
    *,
    language: str | None = None,
    kinds: tuple[str, ...] | None = None,
    limit: int = _DEFAULT_LIMIT,
    page: int = 1,
) -> tuple[list[ScoredSearchResult], int]:
    """Search approved public Lock-in documents and return (page_results, total_count)."""
    query_norm = normalize_search_text(query)
    tokens = _tokenize(query)
    if not query_norm:
        return [], 0

    languages: tuple[str, ...] = (language,) if language in LANGUAGES else LANGUAGES
    allowed_kinds = frozenset(kinds) if kinds else None

    candidates: list[PublicSearchEntry] = []
    if not allowed_kinds or allowed_kinds & {"page", "feature", "faq"}:
        candidates.extend(_public_page_entries(languages))
    if not allowed_kinds or "help" in allowed_kinds:
        candidates.extend(
            entry for entry in _load_help_center_entries() if entry.language in languages
        )
    if not allowed_kinds or allowed_kinds & {"program", "subject", "sheet"}:
        candidates.extend(_public_academic_entries(languages))
    if not allowed_kinds or "pricing" in allowed_kinds:
        candidates.extend(_public_pricing_entries(languages))

    return rank_documents(candidates, query_norm, tokens, allowed_kinds, limit, page)


def rank_documents(
    candidates: list[PublicSearchEntry],
    query_norm: str,
    tokens: list[str],
    allowed_kinds: frozenset[str] | None,
    limit: int,
    page: int,
) -> tuple[list[ScoredSearchResult], int]:
    scored: list[ScoredSearchResult] = []
    for entry in candidates:
        if allowed_kinds and entry.kind not in allowed_kinds:
            continue
        score = _score_entry(entry, query_norm, tokens)
        if score > 0.0:
            scored.append(ScoredSearchResult(entry=entry, score=score))

    scored.sort(key=lambda item: (-item.score, item.entry.title, item.entry.url))
    total = len(scored)
    start = (page - 1) * limit
    end = start + limit
    return scored[start:end], total


def _parse_int_param(raw: Any, *, default: int, minimum: int, maximum: int) -> int | None:
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    if value < minimum or value > maximum:
        return None
    return value


def _extract_search_params(
    request: HttpRequest,
) -> tuple[str | None, str | None, int, int, str | None]:
    """Return (query, lang, limit, page, error_message)."""
    raw_query: Any = ""
    raw_lang: Any = request.GET.get("lang")
    raw_limit: Any = request.GET.get("limit")
    raw_page: Any = request.GET.get("page")

    if request.method == "QUERY":
        if len(request.body) > _MAX_BODY_BYTES:
            return None, None, _DEFAULT_LIMIT, 1, "Query payload exceeds maximum size."
        content_type = (request.content_type or "").split(";")[0].strip().lower()
        try:
            decoded = request.body.decode("utf-8")
        except UnicodeDecodeError:
            return None, None, _DEFAULT_LIMIT, 1, "Query body must be valid UTF-8."
        if content_type == "application/json":
            try:
                payload = json.loads(decoded)
            except ValueError:
                return None, None, _DEFAULT_LIMIT, 1, "Invalid JSON query body."
            if not isinstance(payload, dict):
                return None, None, _DEFAULT_LIMIT, 1, "JSON query body must be an object."
            raw_query = payload.get("q", "")
            raw_lang = payload.get("lang", raw_lang)
            raw_limit = payload.get("limit", raw_limit)
            raw_page = payload.get("page", raw_page)
        elif content_type in {"text/plain", ""}:
            raw_query = decoded
        else:
            return (
                None,
                None,
                _DEFAULT_LIMIT,
                1,
                "Unsupported QUERY Content-Type. Use text/plain or application/json.",
            )
    else:
        raw_query = request.GET.get("q", "")

    if not isinstance(raw_query, str):
        return None, None, _DEFAULT_LIMIT, 1, "Query parameter 'q' must be a string."

    cleaned_query = _CONTROL_CHARS.sub(" ", raw_query).strip()
    if not cleaned_query:
        return None, None, _DEFAULT_LIMIT, 1, "Missing required search query 'q'."
    if len(cleaned_query) > _MAX_QUERY_LENGTH:
        return (
            None,
            None,
            _DEFAULT_LIMIT,
            1,
            f"Search query must not exceed {_MAX_QUERY_LENGTH} characters.",
        )

    lang: str | None = None
    if raw_lang is not None and str(raw_lang).strip() != "":
        candidate_lang = str(raw_lang).strip().lower()
        if candidate_lang not in LANGUAGES:
            return None, None, _DEFAULT_LIMIT, 1, "Parameter 'lang' must be 'ar' or 'en'."
        lang = candidate_lang

    limit = _parse_int_param(raw_limit, default=_DEFAULT_LIMIT, minimum=1, maximum=_MAX_LIMIT)
    if limit is None:
        return (
            None,
            None,
            _DEFAULT_LIMIT,
            1,
            f"Parameter 'limit' must be between 1 and {_MAX_LIMIT}.",
        )

    page = _parse_int_param(raw_page, default=1, minimum=1, maximum=_MAX_PAGE)
    if page is None:
        return None, None, _DEFAULT_LIMIT, 1, f"Parameter 'page' must be between 1 and {_MAX_PAGE}."

    return cleaned_query, lang, limit, page, None


def _is_search_rate_limited(request: HttpRequest) -> bool:
    source = client_ip(request)
    fingerprint = auth_attempt_fingerprint(
        scope="agent_search",
        identifier="public_search",
        remote_address=source,
    )
    window = int(getattr(settings, "AGENT_SEARCH_RATE_WINDOW_SECONDS", _SEARCH_RATE_WINDOW_SECONDS))
    limit = int(getattr(settings, "AGENT_SEARCH_RATE_LIMIT", _SEARCH_RATE_LIMIT))
    try:
        if auth_attempt_is_limited(
            key_hash=fingerprint,
            scope="agent_search",
            window_seconds=window,
            limit=limit,
        ):
            return True
        record_auth_attempt(key_hash=fingerprint, scope="agent_search")
    except DatabaseError:
        return False
    return False


def _render_search_markdown(
    *,
    query: str,
    language: str | None,
    page: int,
    limit: int,
    total: int,
    results: list[ScoredSearchResult],
) -> str:
    lines = [
        "---",
        f"query: {yaml_escape(query)}",
        f"language: {yaml_escape(language or 'all')}",
        f"total_results: {total}",
        f"page: {page}",
        f"limit: {limit}",
        f"agent_search_endpoint: {yaml_escape(AGENT_SEARCH_META['endpoint'])}",
        f"agent_search_method: {yaml_escape(AGENT_SEARCH_META['method'])}",
        "---",
        "",
        f"# Lock-in Public Search Results for `{query}`",
        "",
        f"Showing {len(results)} of {total} matching public resources (page {page}).",
        "",
    ]
    if not results:
        lines.append(
            "No matching public resources were found. Try broader Arabic or English terms "
            "(for example: `Active Study`, `dentistry`, `pricing`, `طب الأسنان`, `طرابلس`)."
        )
        lines.append("")
        return "\n".join(lines)

    for idx, item in enumerate(results, start=1 + (page - 1) * limit):
        entry = item.entry
        lines.extend(
            [
                f"## {idx}. {entry.title}",
                "",
                f"- **URL**: {entry.url}",
                f"- **Type**: {entry.kind}",
                f"- **Language**: {entry.language}",
                f"- **Score**: {item.score:.3f}",
                "",
                entry.summary,
                "",
            ]
        )
    return "\n".join(lines)


@csrf_exempt
def agent_search(request: HttpRequest) -> HttpResponse:
    """Serve /.well-known/search over GET, HEAD, QUERY (RFC 10008), and OPTIONS."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(
            response,
            allow_methods="GET, HEAD, QUERY, OPTIONS",
            allow_headers="Accept, Content-Type",
        )
        response.headers["Accept-Query"] = _ACCEPT_QUERY_VALUE
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    if request.method not in {"GET", "HEAD", "QUERY"}:
        response = HttpResponse(
            "Method not allowed. Use GET or QUERY.\n",
            status=405,
            content_type="text/plain; charset=utf-8",
        )
        response.headers["Allow"] = "GET, HEAD, QUERY, OPTIONS"
        response.headers["Accept-Query"] = _ACCEPT_QUERY_VALUE
        return response

    if _is_search_rate_limited(request):
        response = HttpResponse(
            "# Rate limit exceeded\n\nPlease retry later.\n",
            status=429,
            content_type="text/markdown; charset=utf-8",
        )
        response.headers["Retry-After"] = str(
            int(getattr(settings, "AGENT_SEARCH_RATE_WINDOW_SECONDS", _SEARCH_RATE_WINDOW_SECONDS))
        )
        response.headers["Accept-Query"] = _ACCEPT_QUERY_VALUE
        response.headers["Cache-Control"] = "private, no-store"
        return response

    query, language, limit, page, error = _extract_search_params(request)
    if error is not None or query is None:
        status = 415 if error and error.startswith("Unsupported QUERY") else 400
        response = HttpResponse(
            f"# Invalid search request\n\n{error}\n",
            status=status,
            content_type="text/markdown; charset=utf-8",
        )
        response.headers["Accept-Query"] = _ACCEPT_QUERY_VALUE
        response.headers["Cache-Control"] = "private, no-store"
        apply_public_discovery_cors(
            response,
            allow_methods="GET, HEAD, QUERY, OPTIONS",
            allow_headers="Accept, Content-Type",
        )
        return response

    results, total = search_public_documents(
        query,
        language=language,
        limit=limit,
        page=page,
    )
    markdown_body = _render_search_markdown(
        query=query,
        language=language,
        page=page,
        limit=limit,
        total=total,
        results=results,
    )
    response = HttpResponse(markdown_body, content_type="text/markdown; charset=utf-8")
    response.headers["Accept-Query"] = _ACCEPT_QUERY_VALUE
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=300" if is_indexable_host(request) else "private, no-store"
    )
    ensure_vary_accept(response)
    apply_public_discovery_cors(
        response,
        allow_methods="GET, HEAD, QUERY, OPTIONS",
        allow_headers="Accept, Content-Type",
    )
    apply_discovery_link_headers(
        response,
        extra_links=(f'<{ORIGIN}{PUBLIC_SEARCH_PATH}>; rel="self"; type="text/markdown"',),
    )
    return response
