from django.urls import path

from .editor import PublicSiteEdition, PublicSiteEditor, PublicSitePreview

urlpatterns = [
    path("", PublicSiteEditor.as_view()),
    path("<str:language>/<slug:key>", PublicSiteEdition.as_view()),
    path("<str:language>/<slug:key>/preview", PublicSitePreview.as_view()),
]
