"""Account-independent exports of published, publicly visible product guides.

HTML and Markdown use the same repository content and published editor overrides.
Never export drafts, held features, entitlement data or personal study content.
"""
from django.http import HttpRequest, HttpResponse
from django.views.decorators.http import require_safe

from .content import LANGUAGES, ORIGIN, feature_registry, page_path, pages
from .views import NOINDEX, _editions, _visible, is_indexable_host


def _markdown(key, language, editions):
    page = dict(pages(language)[key])
    edition = editions.get(key)
    if edition:
        page.update(edition.published)
    lines = [
        "# " + page["heading"],
        "",
        "Source: " + ORIGIN + page_path(key, language),
        "Language: " + language,
        "",
        page["lead"],
    ]
    for block in page.get("blocks", []):
        lines.extend(["", "## " + block["heading"], "", block["text"]])
    if page.get("sources"):
        lines.extend(["", "## المصادر / References", ""])
        for source in page["sources"]:
            lines.append(f'- [{source["label"]}]({source["url"]})')
    return "\n".join(lines) + "\n"


def _response(request, text, media_type, status=200, language=None):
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
    return response


def _feature_keys():
    return tuple(key for key, entry in feature_registry().items() if entry["public_indexable"])


@require_safe
def feature_markdown(request: HttpRequest, slug: str, language: str = "ar") -> HttpResponse:
    key = "tool-" + slug
    editions = _editions(language)
    if key not in _feature_keys() or key not in pages(language) or not _visible(key, editions):
        return _response(request, "Not found.\n", "text/plain", status=404)
    response = _response(request, _markdown(key, language, editions), "text/markdown", language=language)
    response.headers["Link"] = f'<{ORIGIN + page_path(key, language)}>; rel="canonical"'
    return response


@require_safe
def learning_markdown(request: HttpRequest, slug: str, language: str = "ar") -> HttpResponse:
    key = "learn-" + slug
    editions = _editions(language)
    if key not in pages(language) or not _visible(key, editions):
        return _response(request, "Not found.\n", "text/plain", status=404)
    response = _response(request, _markdown(key, language, editions), "text/markdown", language=language)
    response.headers["Link"] = f'<{ORIGIN + page_path(key, language)}>; rel="canonical"'
    return response


@require_safe
def llms_full(request: HttpRequest) -> HttpResponse:
    parts = [
        "# Lock-in — Official product documentation",
        "",
        "Public feature guides in Arabic and English. HTML is the canonical source.",
        "The index at https://lockin.ly/llms.txt also lists support answers.",
        "Feature access depends on deployment, account permissions and published content.",
        "For current prices and registration paths, consult the live HTML pages.",
        "https://lockin.ly/pricing/ | https://lockin.ly/universities/",
        "Independent learning guides: https://lockin.ly/learn/ | https://lockin.ly/en/learn/",
        "",
    ]
    for language in LANGUAGES:
        editions = _editions(language)
        for key in _feature_keys():
            if key in pages(language) and _visible(key, editions):
                parts.extend([_markdown(key, language, editions), "---", ""])
    return _response(request, "\n".join(parts), "text/plain")
