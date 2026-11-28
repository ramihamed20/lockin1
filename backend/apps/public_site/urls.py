from django.urls import path, re_path
from django.urls.resolvers import URLPattern

from .views import PUBLIC_ROUTES, canonical_redirect, public_page, sitemap, tool_page, tool_redirect

urlpatterns: list[URLPattern] = [
    path("", public_page, name="public-home"),
    path("en/", public_page, {"language": "en"}, name="public-home-en"),
    path("en", canonical_redirect, {"language": "en"}),
    path("sitemap.xml", sitemap),
]

keys = "|".join(key for key in PUBLIC_ROUTES if key != "home" and not key.startswith("tool-"))
for prefix, language in (("", "ar"), ("en/", "en")):
    kwargs = {"language": language}
    urlpatterns.extend(
        [
            re_path(rf"^{prefix}(?P<key>{keys})/$", public_page, kwargs),
            re_path(rf"^{prefix}(?P<key>{keys})(?:/index\.html)?$", canonical_redirect, kwargs),
            re_path(rf"^{prefix}study-tools/(?P<slug>[a-z0-9-]+)/$", tool_page, kwargs),
            re_path(
                rf"^{prefix}study-tools/(?P<slug>[a-z0-9-]+)(?:/index\.html)?$",
                tool_redirect,
                kwargs,
            ),
        ]
    )
