from typing import Any, cast

from django.db import transaction
from django.http import Http404, HttpResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability
from apps.audit.services import record_audit
from platform_core.api.serializers import StrictSerializer

from .content import IMAGES, LANGUAGES, is_held_page, page_path, pages
from .models import PublicPage
from .views import render_page


class PageBlock(StrictSerializer):
    heading = serializers.CharField(max_length=160)
    text = serializers.CharField(max_length=2500)


class PageDraft(StrictSerializer):
    heading = serializers.CharField(max_length=140)
    lead = serializers.CharField(max_length=480)
    title = serializers.CharField(max_length=120)
    description = serializers.CharField(max_length=260)
    image = serializers.ChoiceField(choices=tuple(IMAGES), allow_blank=True)
    blocks = serializers.ListField(child=PageBlock(), max_length=24)


class PageEdit(StrictSerializer):
    action = serializers.ChoiceField(choices=("save", "publish", "withdraw"))
    revision = serializers.IntegerField(min_value=0)
    draft = PageDraft(required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["action"] == "save" and "draft" not in attrs:
            raise serializers.ValidationError({"draft": "A draft is required."})
        return attrs


def _default(key: str, language: str) -> dict[str, Any]:
    if language not in LANGUAGES or key not in pages(language):
        raise Http404
    return pages(language)[key]


def _entry(key: str, language: str, page: PublicPage | None = None) -> dict[str, Any]:
    default = _default(key, language)
    held = is_held_page(key)
    return {
        "key": key,
        "language": language,
        "label": default["label"],
        "path": page_path(key, language),
        "preview_path": f"/api/v1/operations/admin/public-site/{language}/{key}/preview",
        "visible": False if held else (page.visible if page else True),
        "held": held,
        "revision": page.revision if page else 0,
        "has_draft": bool(page and page.draft and page.draft != page.published),
    }


class PublicSiteEditor(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    @extend_schema(
        operation_id="operations_admin_public_site_list", responses={200: OpenApiTypes.OBJECT}
    )
    def get(self, request: Request) -> Response:
        stored = {(page.key, page.language): page for page in PublicPage.objects.all()}
        return Response(
            {
                "results": [
                    _entry(key, language, stored.get((key, language)))
                    for language in LANGUAGES
                    for key in pages(language)
                ],
                "images": [{"id": key, **value} for key, value in IMAGES.items()],
            }
        )


class PublicSiteEdition(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    def get(self, request: Request, language: str, key: str) -> Response:
        default = _default(key, language)
        entry = PublicPage.objects.filter(key=key, language=language).first()
        draft = (entry.draft or entry.published) if entry else {}
        return Response(
            {
                **_entry(key, language, entry),
                "draft": {
                    name: draft.get(name, default[name]) for name in PageDraft().get_fields()
                },
            }
        )

    @transaction.atomic
    def patch(self, request: Request, language: str, key: str) -> Response:
        _default(key, language)
        serializer = PageEdit(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        action = data["action"]
        if action == "publish" and is_held_page(key):
            return Response(
                {
                    "detail": (
                        "This feature is held by the public feature registry and cannot be "
                        "published yet."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        page, _ = PublicPage.objects.select_for_update().get_or_create(key=key, language=language)
        if page.revision != data["revision"]:
            return Response(
                {"detail": "The edition changed. Reload it before saving."},
                status=status.HTTP_409_CONFLICT,
            )
        if action == "save":
            page.draft = data["draft"]
        elif action == "publish":
            if page.draft:
                page.published = page.draft
            page.visible = True
            page.published_at = timezone.now()
        else:
            if key == "home":
                return Response(
                    {"detail": "The home page also serves legacy app entry links."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            page.visible = False
        page.revision += 1
        page.save()
        record_audit(
            actor=cast(User, request.user),
            action=f"public_site.{action}",
            domain="content",
            target_type="public_site.page",
            target_id=f"{language}:{key}",
            source="operations",
            reason="Public website editorial change",
            new_state={"revision": page.revision, "visible": page.visible},
        )
        return self.get(request, language, key)


class PublicSitePreview(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    def get(self, request: Request, language: str, key: str) -> HttpResponse:
        _default(key, language)
        return render_page(request._request, key, language, preview=True)
