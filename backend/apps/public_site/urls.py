from django.http import HttpResponseRedirect
from django.urls import path, re_path
from django.views.decorators.http import require_safe
from django.urls.resolvers import URLPattern

from .knowledge_exports import feature_markdown, llms_full
from .views import PUBLIC_ROUTES, canonical_redirect, public_page, sitemap, tool_page, tool_redirect

@require_safe
def app_entry(request):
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
]

keys = "|".join(key for key in PUBLIC_ROUTES if key != "home" and not key.startswith("tool-"))
for prefix, language in (("", "ar"), ("en/", "en")):
    kwargs = {"language": language}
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
