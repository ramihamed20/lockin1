import json
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from xml.etree.ElementTree import Element, SubElement, tostring

from django.conf import settings
from django.http import HttpRequest, HttpResponse, HttpResponsePermanentRedirect
from django.shortcuts import render
from django.utils.safestring import SafeString, mark_safe
from django.views.decorators.http import require_safe

from .agent_headers import (
    AGENT_SEARCH_META,
    PUBLIC_AI_CATALOG_PATH,
    PUBLIC_API_CATALOG_PATH,
    apply_discovery_link_headers,
    ensure_vary_accept,
    markdown_front_matter,
    wants_markdown,
)
from .catalog import public_cohorts, public_pricing
from .content import (
    BRAND_ALIASES,
    BRAND_DESCRIPTION,
    BRAND_LOGO,
    BRAND_NAME,
    FEATURE_GROUPS,
    FOUNDER_LINKEDIN,
    FOUNDER_NAMES,
    FOUNDER_ROLES,
    IMAGES,
    LANGUAGES,
    ORIGIN,
    PRIMARY,
    TELEGRAM,
    is_held_page,
    page_path,
    pages,
    public_feature_text,
    public_page_copy,
)
from .models import PublicPage

INDEX = "index, follow, max-image-preview:large"
NOINDEX = "noindex, nofollow, noarchive"
PUBLIC_ROUTES = tuple(pages("ar"))
SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9"
XHTML_NS = "http://www.w3.org/1999/xhtml"
FACTS_VERIFIED_ON = "2026-11-28"
FOOTER = (
    ("dentistry", "medicine", "universities", "pricing"),
    ("features", "study-tools", "how-it-works", "card"),
    ("learn", "faq", "updates", "about", "contact", "help"),
)
RELATED = {
    "home": ("features", "study-tools", "universities", "pricing", "about"),
    "features": ("study-tools", "learn", "how-it-works", "card"),
    "study-tools": ("features", "how-it-works", "card"),
    "how-it-works": ("universities", "tool-reader", "tool-active", "tool-questions", "tool-review"),
    "dentistry": ("universities", "tool-reader", "tool-questions", "pricing"),
    "medicine": ("universities", "tool-translation", "tool-companion", "pricing"),
    "universities": ("dentistry", "medicine", "pricing"),
    "pricing": ("universities", "faq"),
    "faq": ("universities", "pricing", "help", "contact"),
    "about": ("founder", "features", "universities", "card", "updates"),
    "updates": ("features", "study-tools"),
    "contact": ("faq", "help"),
}


def is_indexable_host(request: HttpRequest) -> bool:
    hostname = urlsplit(ORIGIN).hostname
    return (
        settings.ENVIRONMENT == "production"
        and urlsplit(settings.PUBLIC_APP_URL).hostname == hostname
        and urlsplit(f"//{request.get_host()}").hostname == hostname
    )


def _label(key: str, language: str) -> str:
    if key == "card":
        return "العرض التفاعلي" if language == "ar" else "Interactive showcase"
    if key == "help":
        return "مركز المساعدة" if language == "ar" else "Help Center"
    return str(pages(language)[key]["label"])


def _link(key: str, language: str) -> dict[str, str]:
    return {
        "key": key,
        "label": _label(key, language),
        "path": page_path(key, language),
    }


def _links(keys: Iterable[str], language: str) -> list[dict[str, str]]:
    return [_link(key, language) for key in keys]


def _editions(language: str) -> dict[str, PublicPage]:
    return {entry.key: entry for entry in PublicPage.objects.filter(language=language)}


def _visible(key: str, editions: dict[str, PublicPage]) -> bool:
    if is_held_page(key):
        return False
    return key not in editions or editions[key].visible


def _schema(
    key: str,
    language: str,
    page: dict[str, Any],
    breadcrumbs: list[dict[str, str]],
    *,
    founder_visible: bool = False,
) -> SafeString:
    canonical = ORIGIN + page_path(key, language)
    organization = ORIGIN + "/#organization"
    site = ORIGIN + "/#website"
    application = ORIGIN + "/#application"
    graph: list[dict[str, Any]] = [
        {
            "@type": "Organization",
            "@id": organization,
            "name": BRAND_NAME,
            "url": ORIGIN + "/",
            "alternateName": BRAND_ALIASES,
            "description": BRAND_DESCRIPTION,
            "logo": ORIGIN + BRAND_LOGO,
            "sameAs": [TELEGRAM],
            "areaServed": {"@type": "Country", "name": "Libya"},
        },
        {
            "@type": "WebSite",
            "@id": site,
            "url": ORIGIN + "/",
            "name": BRAND_NAME,
            "alternateName": ["Lock-in Libya", *BRAND_ALIASES],
            "inLanguage": list(LANGUAGES),
            "publisher": {"@id": organization},
        },
        {
            "@type": {
                "about": "AboutPage",
                "contact": "ContactPage",
                "faq": "FAQPage",
                "founder": "ProfilePage",
            }.get(key, "WebPage"),
            "@id": canonical + "#page",
            "url": canonical,
            "name": page["title"],
            "description": page["description"],
            "inLanguage": language,
            "isPartOf": {"@id": site},
        },
    ]
    web_page = graph[-1]
    if breadcrumbs:
        web_page["breadcrumb"] = {"@id": canonical + "#breadcrumbs"}
        graph.append(
            {
                "@type": "BreadcrumbList",
                "@id": canonical + "#breadcrumbs",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": i,
                        "name": item["label"],
                        "item": ORIGIN + item["path"],
                    }
                    for i, item in enumerate(breadcrumbs, 1)
                ],
            }
        )
    if key == "home":
        web_page["mainEntity"] = {"@id": application}
        graph.append(
            {
                "@type": ["SoftwareApplication", "WebApplication"],
                "@id": application,
                "name": BRAND_NAME,
                "url": ORIGIN + "/",
                "description": BRAND_DESCRIPTION,
                "operatingSystem": "Web browser",
                "applicationCategory": "EducationalApplication",
                "publisher": {"@id": organization},
            }
        )
    if key == "about":
        web_page["mainEntity"] = {"@id": organization}
    if founder_visible and key in ("about", "founder"):
        person_id = ORIGIN + "/founder/#person"
        graph[0]["founder"] = {"@id": person_id}
        graph.append(
            {
                "@type": "Person",
                "@id": person_id,
                "name": FOUNDER_NAMES[language],
                "alternateName": FOUNDER_NAMES["en" if language == "ar" else "ar"],
                "jobTitle": FOUNDER_ROLES[language],
                "url": ORIGIN + page_path("founder", language),
                "worksFor": {"@id": organization},
                "sameAs": [FOUNDER_LINKEDIN],
            }
        )
        if key == "founder":
            web_page["mainEntity"] = {"@id": person_id}
    if key.startswith("learn-"):
        web_page["mainEntity"] = {"@id": canonical + "#article"}
        graph.append(
            {
                "@type": "Article",
                "@id": canonical + "#article",
                "headline": page["heading"],
                "description": page["description"],
                "inLanguage": language,
                "mainEntityOfPage": {"@id": canonical + "#page"},
                "author": {"@id": organization},
                "publisher": {"@id": organization},
                "citation": [source["url"] for source in page.get("sources", [])],
            }
        )
    if key == "faq":
        web_page["mainEntity"] = [
            {
                "@type": "Question",
                "name": block["heading"],
                "acceptedAnswer": {"@type": "Answer", "text": block["text"]},
            }
            for block in page["blocks"]
        ]
    return mark_safe(  # noqa: S308 - Escape HTML before embedding JSON.
        json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False).replace(
            "<", "\\u003c"
        )
    )


def _render_page_markdown(
    *,
    key: str,
    language: str,
    page: dict[str, Any],
    canonical: str,
    tools: list[dict[str, Any]],
    learning_articles: list[dict[str, Any]],
    pricing: dict[str, Any] | None,
    cohorts: dict[str, list[str]] | None,
    official_facts: dict[str, Any] | None,
    founder_visible: bool,
) -> str:
    front_matter = markdown_front_matter(
        title=str(page.get("title") or page.get("heading") or BRAND_NAME),
        description=str(page.get("description") or page.get("lead") or BRAND_DESCRIPTION),
        canonical=canonical,
        language=language,
    )
    lines: list[str] = [
        f"# {page.get('heading', BRAND_NAME)}",
        "",
        str(page.get("lead", "")).strip(),
    ]
    if pricing and not pricing.get("unavailable"):
        lines.extend(
            ["", "## " + ("الخطط والأسعار" if language == "ar" else "Plans & Pricing"), ""]
        )
        offers = pricing.get("offers", [])
        if offers:
            for offer in offers:
                scope = ", ".join(offer.get("scope", []))
                scope_suffix = f" ({scope})" if scope else ""
                lines.append(
                    f"- **{offer['title']}**: {offer['amount']} {offer['currency']}{scope_suffix}"
                )
        else:
            lines.append(
                "لا توجد خطط مدفوعة منشورة حاليًا."
                if language == "ar"
                else "No paid subscription plans are currently published."
            )
    if key == "universities" and cohorts is not None:
        lines.extend(
            ["", "## " + ("المسارات المفتوحة" if language == "ar" else "Open study paths"), ""]
        )
        if cohorts:
            for program, entries in cohorts.items():
                lines.append(f"### {program}")
                for entry in entries:
                    lines.append(f"- {entry}")
                lines.append("")
        else:
            lines.append(
                "لا توجد دفعات مفتوحة للتسجيل حاليًا."
                if language == "ar"
                else "There are currently no cohorts open for registration."
            )
    if learning_articles:
        lines.extend(
            ["", "## " + ("المقالات التعليمية" if language == "ar" else "Learning articles"), ""]
        )
        for item in learning_articles:
            lines.append(f"- [{item['label']}]({ORIGIN}{item['path']}): {item['lead']}")
    if tools:
        lines.extend(
            ["", "## " + ("استكشف الأدوات" if language == "ar" else "Explore the tools"), ""]
        )
        for item in tools:
            lines.append(f"- [{item['label']}]({ORIGIN}{item['path']}): {item['lead']}")
    for block in page.get("blocks", []):
        lines.extend(["", f"## {block['heading']}", "", str(block["text"]).strip()])
    if key == "founder" and founder_visible:
        label = "حساب المؤسس على LinkedIn" if language == "ar" else "Founder's LinkedIn profile"
        lines.extend(["", f"- [{label}]({FOUNDER_LINKEDIN})"])
    if page.get("sources"):
        lines.extend(
            [
                "",
                "## " + ("المراجع والقراءة الإضافية" if language == "ar" else "References"),
                "",
            ]
        )
        for source in page["sources"]:
            lines.append(f"- [{source['label']}]({source['url']})")
    if official_facts:
        lines.extend(
            [
                "",
                "## " + ("الحقائق الرسمية" if language == "ar" else "Official Lock-in facts"),
                "",
                f"- Official domain: {official_facts['domain']}",
                f"- Official Telegram: {official_facts['telegram']}",
                f"- Support email: {official_facts['support_email']}",
                f"- Last verified: {official_facts['verified_on']}",
            ]
        )
    return front_matter + "\n".join(lines).strip() + "\n"


def render_page(
    request: HttpRequest, key: str, language: str, *, preview: bool = False
) -> HttpResponse:
    default = pages(language).get(key)
    editions = _editions(language)
    edition = editions.get(key)
    found = bool(default and (preview or _visible(key, editions)))
    page = dict(default or {})
    if not found:
        page = {
            "title": "الصفحة غير موجودة | Lock-in"
            if language == "ar"
            else "Page not found | Lock-in",
            "heading": "الصفحة غير موجودة" if language == "ar" else "Page not found",
            "lead": "يمكنك متابعة التصفح من الصفحة الرئيسية."
            if language == "ar"
            else "Continue from the home page.",
        }
    elif edition:
        page.update(edition.draft if preview and edition.draft else edition.published)
    page = public_page_copy(key, page)
    primary = _links((k for k in PRIMARY if _visible(k, editions)), language)
    footer = [_links((k for k in group if _visible(k, editions)), language) for group in FOOTER]
    tools = [
        {
            **_link(f"tool-{slug}", language),
            "lead": public_feature_text(
                (editions[f"tool-{slug}"].published if f"tool-{slug}" in editions else {}).get(
                    "lead", pages(language)[f"tool-{slug}"]["lead"]
                )
            ),
        }
        for slug in FEATURE_GROUPS.get(key, ())
        if _visible(f"tool-{slug}", editions)
    ]
    breadcrumbs = []
    if key != "home" and found:
        breadcrumbs = [_link("home", language)]
        if key.startswith("tool-"):
            parent = "features" if key[5:] in FEATURE_GROUPS["features"] else "study-tools"
            if _visible(parent, editions):
                breadcrumbs.extend(_links((parent,), language))
        if key == "founder" and _visible("about", editions):
            breadcrumbs.append(_link("about", language))
        if key.startswith("learn-") and _visible("learn", editions):
            breadcrumbs.append(_link("learn", language))
        breadcrumbs.append(_link(key, language))
    other_language = "en" if language == "ar" else "ar"
    counterpart = (
        PublicPage.objects.filter(key=key, language=other_language).first() if found else None
    )
    alternates = {language: ORIGIN + page_path(key, language)} if found else {}
    if found and (counterpart is None or counterpart.visible):
        alternates[other_language] = ORIGIN + page_path(key, other_language)
    indexable = found and not preview and is_indexable_host(request)
    related_keys = RELATED.get(
        key, page.get("related_keys", (f"tool-{page['related']}",) if page.get("related") else ())
    )
    if key.startswith("tool-"):
        learning_links = [
            article
            for article, data in pages(language).items()
            if article != key
            and article.startswith(("learn-", "tool-"))
            and key in data.get("related_keys", [])
        ]
        related_keys = tuple(dict.fromkeys([*related_keys, *learning_links]))
    learning_articles: list[dict[str, Any]] = (
        [
            {
                **_link(article, language),
                "lead": public_feature_text(
                    (editions[article].published if article in editions else {}).get(
                        "lead", data["lead"]
                    )
                ),
            }
            for article, data in pages(language).items()
            if key == "learn" and article.startswith("learn-") and _visible(article, editions)
        ]
        if found
        else []
    )
    context: dict[str, Any] = {
        "key": key,
        "language": language,
        "ar": language == "ar",
        "page": page,
        "origin": ORIGIN,
        "canonical": ORIGIN + page_path(key, language) if found and not preview else "",
        "alternates": alternates.items() if not preview else (),
        "default_alternate": alternates.get("ar"),
        "language_path": page_path(
            key if found and other_language in alternates else "home", other_language
        ),
        "robots": INDEX if indexable else NOINDEX,
        "schema": _schema(
            key, language, page, breadcrumbs, founder_visible=_visible("founder", editions)
        )
        if found and not preview
        else "",
        "founder_linkedin": FOUNDER_LINKEDIN
        if found and key == "founder" and _visible("founder", editions) and not preview
        else "",
        "founder_credit": {**_link("founder", language), "name": FOUNDER_NAMES[language]}
        if _visible("founder", editions)
        else None,
        "primary": primary,
        "footer_groups": footer,
        "breadcrumbs": breadcrumbs,
        "related": _links((k for k in related_keys if _visible(k, editions)), language)
        if found
        else [],
        "home": page_path("home", language),
        "journey": page_path("how-it-works", language)
        if _visible("how-it-works", editions)
        else "",
        "image": IMAGES.get(page.get("image", "")),
        "tools": tools,
        "learning_articles": learning_articles,
        "is_learning_article": found and key.startswith("learn-"),
        "markdown_url": page_path(key, language).rstrip("/") + ".md"
        if found
        and not preview
        and (key.startswith("tool-") or key.startswith("learn-"))
        and not is_held_page(key)
        else "",
        "preview": preview,
        "support_email": settings.PUBLIC_SITE_SUPPORT_EMAIL,
        "telegram": TELEGRAM,
        "google_verification": settings.PUBLIC_SITE_GOOGLE_VERIFICATION
        if indexable and key == "home"
        else "",
        "bing_verification": settings.PUBLIC_SITE_BING_VERIFICATION
        if indexable and key == "home"
        else "",
    }
    catalog_unavailable = False
    pricing: dict[str, Any] | None = None
    cohorts: dict[str, list[str]] | None = None
    official_facts: dict[str, Any] | None = None
    if found and key == "pricing":
        pricing = public_pricing(language)
        context["pricing"] = pricing
        catalog_unavailable = bool(pricing.get("unavailable"))
    if found and key == "universities":
        cohorts = public_cohorts(language)
        context["cohorts"] = cohorts
        catalog_unavailable = cohorts is None
    if found and key == "about":
        official_facts = {
            "verified_on": FACTS_VERIFIED_ON,
            "domain": ORIGIN + "/",
            "telegram": TELEGRAM,
            "support_email": settings.PUBLIC_SITE_SUPPORT_EMAIL,
        }
        context["official_facts"] = official_facts
    context["agent_search_meta"] = AGENT_SEARCH_META
    context["api_catalog_url"] = ORIGIN + PUBLIC_API_CATALOG_PATH
    context["ai_catalog_url"] = ORIGIN + PUBLIC_AI_CATALOG_PATH

    if found and not preview and wants_markdown(request):
        md_body = _render_page_markdown(
            key=key,
            language=language,
            page=page,
            canonical=ORIGIN + page_path(key, language),
            tools=tools,
            learning_articles=learning_articles,
            pricing=pricing,
            cohorts=cohorts,
            official_facts=official_facts,
            founder_visible=_visible("founder", editions),
        )
        response = HttpResponse(md_body, status=200, content_type="text/markdown; charset=utf-8")
        response.headers["X-Robots-Tag"] = "noindex, follow" if indexable else NOINDEX
        response.headers["Cache-Control"] = (
            "private, no-store"
            if not indexable or catalog_unavailable
            else "public, max-age=0, must-revalidate"
        )
        response.headers["Content-Language"] = language
        ensure_vary_accept(response)
        apply_discovery_link_headers(
            response,
            extra_links=(f'<{ORIGIN + page_path(key, language)}>; rel="canonical"',),
        )
        return response

    response = render(request, "public_site/page.html", context, status=200 if found else 404)
    response.headers["X-Robots-Tag"] = INDEX if indexable else NOINDEX
    response.headers["Cache-Control"] = (
        "private, no-store"
        if not indexable or catalog_unavailable
        else "public, max-age=0, must-revalidate"
    )
    response.headers["Content-Language"] = language
    if found and not preview:
        ensure_vary_accept(response)
        apply_discovery_link_headers(response)
    return response


@require_safe
def public_page(request: HttpRequest, key: str = "home", language: str = "ar") -> HttpResponse:
    return render_page(request, key, language)


@require_safe
def canonical_redirect(
    request: HttpRequest, key: str = "home", language: str = "ar"
) -> HttpResponse:
    raw_query = request.META.get("QUERY_STRING", "")
    query = raw_query if raw_query else request.GET.urlencode()
    path = page_path(key, language)
    if not path.startswith("/") or path.startswith("//"):
        path = "/"
    return HttpResponsePermanentRedirect(
        path + ("?" + query if query else ""), preserve_request=True
    )


@require_safe
def tool_page(request: HttpRequest, slug: str, language: str) -> HttpResponse:
    return render_page(request, "tool-" + slug, language)


@require_safe
def tool_redirect(request: HttpRequest, slug: str, language: str) -> HttpResponse:
    key = "tool-" + slug
    if key not in PUBLIC_ROUTES or is_held_page(key):
        return render_page(request, key, language)
    return canonical_redirect(request, key, language)


def public_not_found(request: HttpRequest, exception: Exception) -> HttpResponse:
    language = "en" if request.path.startswith("/en/") else "ar"
    return render_page(request, "missing", language)


@lru_cache(maxsize=1)
def legacy_search_paths() -> tuple[str, ...]:
    manifest = Path(__file__).with_name("legacy-search-routes.json")
    return tuple(json.loads(manifest.read_text(encoding="utf-8")))


def _sitemap_alternates(item: Element, paths: dict[str, str]) -> None:
    alternates = {**paths, **({"x-default": paths["ar"]} if "ar" in paths else {})}
    for language, path in alternates.items():
        SubElement(
            item,
            "xhtml:link",
            {
                "rel": "alternate",
                "hreflang": language,
                "href": ORIGIN + path,
            },
        )


@require_safe
def sitemap(request: HttpRequest) -> HttpResponse:
    response = HttpResponse(status=404, content_type="application/xml")
    response.headers["X-Robots-Tag"] = NOINDEX
    if not is_indexable_host(request):
        return response
    root = Element("urlset", {"xmlns": SITEMAP_NS, "xmlns:xhtml": XHTML_NS})
    overrides = {language: _editions(language) for language in LANGUAGES}
    owned = {page_path(key, language) for key in PUBLIC_ROUTES for language in LANGUAGES}
    # Nginx owns the always-published showcase at /home/ and /en/home/.
    for key in PUBLIC_ROUTES:
        if key == "home":
            continue
        for language in LANGUAGES:
            if not _visible(key, overrides[language]):
                continue
            item = SubElement(root, "url")
            SubElement(item, "loc").text = ORIGIN + page_path(key, language)
            page = overrides[language].get(key)
            if page and page.published_at:
                SubElement(item, "lastmod").text = page.published_at.date().isoformat()
            # Only built-in guides with a verified substantive edit get a source date.
            elif (not page or not page.published) and key in {
                "updates",
                "pricing",
                "features",
                "tool-plan",
                "tool-companion",
                "faq",
                "learn-ai-study",
                "tool-translation",
                "about",
                "universities",
                "dentistry",
                "medicine",
                "tool-active",
                "tool-pomodoro",
                "tool-review",
                "tool-xp",
                "study-tools",
                "how-it-works",
                "tool-reader",
                "tool-split",
                "tool-customize",
                "tool-questions",
                "tool-written",
                "tool-weekly-recall",
                "learn-medical-terminology",
                "learn-histology",
                "founder",
            }:
                SubElement(item, "lastmod").text = "2026-12-16"
            _sitemap_alternates(
                item,
                {
                    other: page_path(key, other)
                    for other in LANGUAGES
                    if _visible(key, overrides[other])
                },
            )
    home_paths = {language: page_path("home", language) for language in LANGUAGES}
    for path in home_paths.values():
        item = SubElement(root, "url")
        SubElement(item, "loc").text = ORIGIN + path
        _sitemap_alternates(item, home_paths)
    static_paths = dict.fromkeys(path for path in legacy_search_paths() if path not in owned)
    for path in static_paths:
        item = SubElement(root, "url")
        SubElement(item, "loc").text = ORIGIN + path
        arabic_path = path.removeprefix("/en/") if path.startswith("/en/") else path[1:]
        _sitemap_alternates(
            item,
            {
                language: alternate
                for language, alternate in (("ar", "/" + arabic_path), ("en", "/en/" + arabic_path))
                if alternate in static_paths
            },
        )
    response = HttpResponse(
        tostring(root, encoding="utf-8", xml_declaration=True), content_type="application/xml"
    )
    response.headers["Cache-Control"] = "public, max-age=0, must-revalidate"
    return response
