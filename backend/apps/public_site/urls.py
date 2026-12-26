from django.http import HttpRequest, HttpResponseRedirect
from django.urls import path, re_path
from django.urls.resolvers import URLPattern
from django.views.decorators.http import require_safe

from .agent_readiness import (
    agent_skill_doc,
    agent_skills_index,
    ai_catalog,
    api_catalog,
    auth_md,
    mcp_endpoint,
    mcp_server_card,
    public_search,
    security_txt,
)
from .knowledge_exports import feature_markdown, learning_markdown, llms_full, llms_index
from .views import PUBLIC_ROUTES, canonical_redirect, public_page, sitemap, tool_page, tool_redirect


@require_safe
def app_entry(request: HttpRequest) -> HttpResponseRedirect:
    query = request.META.get("QUERY_STRING", "")
    response = HttpResponseRedirect("/index.html" + ("?" + query if query else ""))
    response.headers["X-Robots-Tag"] = "noindex, follow"
    return response


urlpatterns: list[URLPattern] = [
    path("", app_entry, name="app-entry"),
    path("home/", public_page, name="public-home"),
    path("en/home/", public_page, {"language": "en"}, name="public-home-en"),
    path("home", canonical_redirect),
    path("en/home", canonical_redirect, {"language": "en"}),
    path("en/", canonical_redirect, {"language": "en"}),
    path("en", canonical_redirect, {"language": "en"}),
    path("sitemap.xml", sitemap),
    path("llms-full.txt", llms_full),
    path("llms.txt", llms_index),
    path(".well-known/security.txt", security_txt, name="security-txt"),
    path(".well-known/api-catalog", api_catalog, name="api-catalog"),
    path(".well-known/agent-skills/index.json", agent_skills_index, name="agent-skills-index"),
    path(
        ".well-known/agent-skills/lockin-public-knowledge/SKILL.md",
        agent_skill_doc,
        name="agent-skill-doc",
    ),
    path(".well-known/mcp/server-card.json", mcp_server_card, name="mcp-server-card"),
    path(".well-known/ai-catalog.json", ai_catalog, name="ai-catalog"),
    path(".well-known/auth.md", auth_md, name="well-known-auth-md"),
    path("auth.md", auth_md, name="auth-md"),
    path("mcp", mcp_endpoint, name="mcp-endpoint"),
    path("api/v1/public/search", public_search, name="public-search"),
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
