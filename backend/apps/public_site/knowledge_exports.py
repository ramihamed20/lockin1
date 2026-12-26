"""Account-independent exports of published, publicly visible product guides.

HTML and Markdown use the same repository content and published editor overrides.
Never export drafts, held features, entitlement data or personal study content.
"""

from django.http import HttpRequest, HttpResponse
from django.views.decorators.http import require_safe

from .agent_headers import (
    apply_discovery_link_headers,
    ensure_vary_accept,
    markdown_front_matter,
)
from .content import (
    FOUNDER_LINKEDIN,
    LANGUAGES,
    ORIGIN,
    feature_registry,
    page_path,
    pages,
    public_page_copy,
)
from .models import PublicPage
from .views import NOINDEX, _editions, _visible, is_indexable_host, legacy_search_paths


def _markdown(key: str, language: str, editions: dict[str, PublicPage]) -> str:
    page = dict(pages(language)[key])
    edition = editions.get(key)
    if edition:
        page.update(edition.published)
    page = public_page_copy(key, page)
    canonical = ORIGIN + page_path(key, language)
    front_matter = markdown_front_matter(
        title=str(page.get("title") or page["heading"]),
        description=str(page.get("description") or page["lead"]),
        canonical=canonical,
        language=language,
    )
    lines = [
        "# " + page["heading"],
        "",
        "Source: " + canonical,
        "Language: " + language,
        "",
        page["lead"],
    ]
    for block in page.get("blocks", []):
        lines.extend(["", "## " + block["heading"], "", block["text"]])
    if key == "founder":
        label = "حساب المؤسس على LinkedIn" if language == "ar" else "Founder's LinkedIn profile"
        lines.extend(["", f"[{label}]({FOUNDER_LINKEDIN})"])
    if page.get("sources"):
        lines.extend(["", "## المصادر / References", ""])
        for source in page["sources"]:
            lines.append(f"- [{source['label']}]({source['url']})")
    return front_matter + "\n".join(lines) + "\n"


def _response(
    request: HttpRequest,
    text: str,
    media_type: str,
    status: int = 200,
    language: str | None = None,
) -> HttpResponse:
    response = HttpResponse(text, status=status, content_type=media_type + "; charset=utf-8")
    # Supplemental representations are not competing HTML search results.
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=0, must-revalidate"
        if status == 200 and is_indexable_host(request)
        else "private, no-store"
    )
    if language:
        response.headers["Content-Language"] = language
    if status == 200:
        ensure_vary_accept(response)
        apply_discovery_link_headers(response)
    return response


def _feature_keys() -> tuple[str, ...]:
    return tuple(key for key, entry in feature_registry().items() if entry["public_indexable"])


@require_safe
def feature_markdown(request: HttpRequest, slug: str, language: str = "ar") -> HttpResponse:
    key = "tool-" + slug
    editions = _editions(language)
    if key not in _feature_keys() or key not in pages(language) or not _visible(key, editions):
        return _response(request, "Not found.\n", "text/plain", status=404)
    response = _response(
        request, _markdown(key, language, editions), "text/markdown", language=language
    )
    response.headers["Link"] = f'<{ORIGIN + page_path(key, language)}>; rel="canonical"'
    return response


@require_safe
def learning_markdown(request: HttpRequest, slug: str, language: str = "ar") -> HttpResponse:
    key = "learn-" + slug
    editions = _editions(language)
    if key not in pages(language) or not _visible(key, editions):
        return _response(request, "Not found.\n", "text/plain", status=404)
    response = _response(
        request, _markdown(key, language, editions), "text/markdown", language=language
    )
    response.headers["Link"] = f'<{ORIGIN + page_path(key, language)}>; rel="canonical"'
    return response


def _published_keys(language: str, editions: dict[str, PublicPage]) -> tuple[str, ...]:
    feature_keys = frozenset(_feature_keys())
    return tuple(
        key
        for key in pages(language)
        if (
            key in feature_keys
            or key.startswith("learn-")
            or key
            in (
                "features",
                "study-tools",
                "learn",
                "faq",
                "about",
                "founder",
                "pricing",
                "universities",
                "updates",
            )
        )
        and _visible(key, editions)
    )


@require_safe
def llms_index(request: HttpRequest) -> HttpResponse:
    parts = [
        "# Lock-in",
        "",
        "> Independent educational platform for students in Libya. "
        "Official public documentation in Arabic and English.",
        "",
        "Public guides describe product behavior, not individual account access.",
        "HTML is canonical. Do not infer live enablement from a development reference.",
        "",
        "## Official entry points",
        "- [Arabic home](https://lockin.ly/home/)",
        "- [English home](https://lockin.ly/en/home/)",
        "- [Full public documentation](https://lockin.ly/llms-full.txt)",
    ]
    owned = {page_path(key, lang) for lang in LANGUAGES for key in pages(lang)}
    for language in LANGUAGES:
        editions = _editions(language)
        parts.extend(["", "## " + ("العربية" if language == "ar" else "English")])
        for key in _published_keys(language, editions):
            default = pages(language)[key]
            page = public_page_copy(
                key, {**default, **(editions[key].published if key in editions else {})}
            )
            title = page["heading"].replace("\n", " ").replace("[", "(").replace("]", ")")
            parts.append(f"- [{title}]({ORIGIN + page_path(key, language)}): {page['lead']}")
            if key == "founder":
                label = (
                    "حساب المؤسس على LinkedIn" if language == "ar" else "Founder’s LinkedIn profile"
                )
                parts.append(f"  - [{label}]({FOUNDER_LINKEDIN})")
    parts.extend(["", "## Support guides"])
    for path in legacy_search_paths():
        if path not in owned and (path.startswith("/help/") or path.startswith("/en/help/")):
            parts.append(f"- {ORIGIN + path}")
    return _response(request, "\n".join(parts) + "\n", "text/plain")


@require_safe
def llms_full(request: HttpRequest) -> HttpResponse:
    parts = [
        "# Lock-in — Official product documentation",
        "",
        "Public product guides and learning articles in Arabic and English. "
        "HTML is the canonical source.",
        "The index at https://lockin.ly/llms.txt also lists support answers.",
        "Feature access depends on deployment, account permissions and published content.",
        "For current prices and registration paths, consult the live HTML pages.",
        "",
    ]
    for language in LANGUAGES:
        editions = _editions(language)
        for key in _published_keys(language, editions):
            if key in ("pricing", "universities"):
                parts.extend(["Live catalog: " + ORIGIN + page_path(key, language), ""])
            else:
                parts.extend([_markdown(key, language, editions), "---", ""])
    return _response(request, "\n".join(parts), "text/plain")
