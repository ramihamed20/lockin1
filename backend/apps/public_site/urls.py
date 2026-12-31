from django.http import HttpRequest, HttpResponse, HttpResponseRedirect
from django.urls import path, re_path
from django.urls.resolvers import URLPattern
from django.views.decorators.http import require_safe

from .agent_discovery import ai_catalog, api_catalog, auth_md, security_txt
from .agent_headers import apply_discovery_link_headers, ensure_vary_accept, wants_markdown
from .agent_search import agent_search
from .agent_skills import agent_skill_document, agent_skills_index
from .knowledge_exports import feature_markdown, learning_markdown, llms_full, llms_index
from .mcp_router import mcp_endpoint, mcp_server_card
from .mobile_views import (
    android_assetlinks,
    public_account_deletion,
    public_privacy_policy,
    public_terms_of_service,
)
from .views import (
    PUBLIC_ROUTES,
    canonical_redirect,
    public_page,
    render_page,
    sitemap,
    tool_page,
    tool_redirect,
)


@require_safe
def app_entry(request: HttpRequest) -> HttpResponse:
    if wants_markdown(request):
        return render_page(request, "home", "ar")
    query = request.META.get("QUERY_STRING", "")
    response = HttpResponseRedirect("/index.html" + ("?" + query if query else ""))
    response.headers["X-Robots-Tag"] = "noindex, follow"
    ensure_vary_accept(response)
    apply_discovery_link_headers(response)
    return response


urlpatterns: list[URLPattern] = [
    path("", app_entry, name="app-entry"),
    path("home/", public_page, name="public-home"),
    path("en/home/", public_page, {"language": "en"}, name="public-home-en"),
    path("home", canonical_redirect),
    path("en/home", canonical_redirect, {"language": "en"}),
    path("en/", canonical_redirect, {"language": "en"}),
    path("en", canonical_redirect, {"language": "en"}),
    path("privacy/", public_privacy_policy, {"language": "ar"}, name="public-privacy-ar"),
    path("privacy", public_privacy_policy, {"language": "ar"}),
    path("en/privacy/", public_privacy_policy, {"language": "en"}, name="public-privacy-en"),
    path("en/privacy", public_privacy_policy, {"language": "en"}),
    path("terms/", public_terms_of_service, {"language": "ar"}, name="public-terms-ar"),
    path("terms", public_terms_of_service, {"language": "ar"}),
    path("en/terms/", public_terms_of_service, {"language": "en"}, name="public-terms-en"),
    path("en/terms", public_terms_of_service, {"language": "en"}),
    path("delete-account/", public_account_deletion, {"language": "ar"}, name="public-deletion-ar"),
    path("delete-account", public_account_deletion, {"language": "ar"}),
    path(
        "en/delete-account/",
        public_account_deletion,
        {"language": "en"},
        name="public-deletion-en",
    ),
    path("en/delete-account", public_account_deletion, {"language": "en"}),
    path("sitemap.xml", sitemap),
    path("llms-full.txt", llms_full),
    path("llms.txt", llms_index),
    path("auth.md", auth_md, name="agent-auth-md"),
    path("mcp", mcp_endpoint, name="mcp-endpoint"),
    path(".well-known/assetlinks.json", android_assetlinks, name="well-known-assetlinks"),
    path(".well-known/security.txt", security_txt, name="well-known-security-txt"),
    path(".well-known/api-catalog", api_catalog, name="well-known-api-catalog"),
    path(".well-known/ai-catalog.json", ai_catalog, name="well-known-ai-catalog"),
    path(".well-known/ard.json", ai_catalog, name="well-known-ard"),
    path(
        ".well-known/agent-skills/index.json",
        agent_skills_index,
        name="well-known-agent-skills-index",
    ),
    path(
        ".well-known/agent-skills/<slug:slug>/SKILL.md",
        agent_skill_document,
        name="well-known-agent-skill-doc",
    ),
    path(
        ".well-known/mcp/server-card.json",
        mcp_server_card,
        name="well-known-mcp-server-card",
    ),
    path(".well-known/mcp.json", mcp_server_card, name="well-known-mcp-json"),
    path(".well-known/search", agent_search, name="well-known-search"),
]

keys = "|".join(
    key for key in PUBLIC_ROUTES if key != "home" and not key.startswith(("tool-", "learn-"))
)
for prefix, language in (("", "ar"), ("en/", "en")):
    kwargs = {"language": language}
    for key in PUBLIC_ROUTES:
        if key.startswith("learn-"):
            slug = key[6:]
            urlpatterns.extend(
                [
                    path(f"{prefix}learn/{slug}/", public_page, {"key": key, **kwargs}),
                    path(f"{prefix}learn/{slug}", canonical_redirect, {"key": key, **kwargs}),
                    path(
                        f"{prefix}learn/{slug}/index.html",
                        canonical_redirect,
                        {"key": key, **kwargs},
                    ),
                    path(f"{prefix}learn/{slug}.md", learning_markdown, {"slug": slug, **kwargs}),
                ]
            )
    urlpatterns.extend(
        [
            re_path(rf"^{prefix}(?P<key>{keys})/$", public_page, kwargs),
            re_path(rf"^{prefix}(?P<key>{keys})(?:/index\.html)?$", canonical_redirect, kwargs),
            re_path(rf"^{prefix}study-tools/(?P<slug>[a-z0-9-]+)/$", tool_page, kwargs),
            re_path(rf"^{prefix}study-tools/(?P<slug>[a-z0-9-]+)\.md$", feature_markdown, kwargs),
            re_path(
                rf"^{prefix}study-tools/(?P<slug>[a-z0-9-]+)(?:/index\.html)?$",
                tool_redirect,
                kwargs,
            ),
        ]
    )
