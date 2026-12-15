from typing import Any, cast
from uuid import UUID

from django.core.exceptions import ValidationError as DomainValidationError
from django.db.models import OuterRef, Q, QuerySet, Subquery
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.generics import GenericAPIView, ListAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.models import User
from platform_core.api.pagination import LockinPagination

from .models import CosmeticOwnership, CosmeticProduct, ThemeRelease
from .permissions import CosmeticsAccountPermission
from .publication import StaleThemeVersion, publish_theme


class ThemeReleaseSerializer(serializers.ModelSerializer[ThemeRelease]):
    class Meta:
        model = ThemeRelease
        fields = ("version", "palette", "published_at")
        read_only_fields = fields


class PublishedThemeSerializer(serializers.ModelSerializer[CosmeticProduct]):
    version = serializers.IntegerField(read_only=True)
    palette = serializers.JSONField(read_only=True)
    ownership_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = CosmeticProduct
        fields = (
            "id",
            "code",
            "title_en",
            "title_ar",
            "status",
            "version",
            "palette",
            "ownership_id",
        )
        read_only_fields = fields


class ThemePublishSerializer(serializers.Serializer[Any]):
    expected_version = serializers.IntegerField(min_value=0, max_value=2147483646)
    palette = serializers.JSONField()

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or set(data) != {"expected_version", "palette"}:
            raise serializers.ValidationError(
                {"non_field_errors": ["Supply exactly expected_version and palette."]}
            )
        return super().to_internal_value(data)


class ThemeVersionConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "theme_version_conflict"
    default_detail = "Reload the current theme release before publishing."


class PublishedThemeView(ListAPIView[CosmeticProduct]):
    permission_classes = [IsAuthenticated, CosmeticsAccountPermission]
    serializer_class = PublishedThemeSerializer
    pagination_class = LockinPagination

    def get_queryset(self) -> QuerySet[CosmeticProduct]:
        user = cast(User, self.request.user)
        latest = ThemeRelease.objects.filter(product_id=OuterRef("pk")).order_by("-version")
        owned = CosmeticOwnership.objects.filter(user=user, product_id=OuterRef("pk"))
        return (
            CosmeticProduct.objects.filter(kind=CosmeticProduct.Kind.THEME)
            .annotate(
                version=Subquery(latest.values("version")[:1]),
                palette=Subquery(latest.values("palette")[:1]),
                ownership_id=Subquery(owned.values("id")[:1]),
            )
            .filter(version__isnull=False)
            .filter(
                Q(status=CosmeticProduct.Status.ACTIVE)
                | Q(status=CosmeticProduct.Status.RETIRED, ownership_id__isnull=False)
            )
            .order_by("code")
        )


class ThemePublishView(GenericAPIView[ThemeRelease]):
    permission_classes = [IsAuthenticated, CosmeticsAccountPermission]
    serializer_class = ThemePublishSerializer

    @extend_schema(request=ThemePublishSerializer, responses={201: ThemeReleaseSerializer})
    def post(self, request: Request, product_id: UUID) -> Response:
        user = cast(User, request.user)
        if not user.is_superuser:
            raise PermissionDenied("Theme publication requires an active superuser.")
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            release = publish_theme(
                actor_id=user.pk,
                product_id=product_id,
                expected_version=serializer.validated_data["expected_version"],
                palette=serializer.validated_data["palette"],
            )
        except StaleThemeVersion as exc:
            raise ThemeVersionConflict() from exc
        except DomainValidationError as exc:
            raise ValidationError({"theme": exc.messages}) from exc
        return Response(ThemeReleaseSerializer(release).data, status=status.HTTP_201_CREATED)
