"""Staging/test-only administrative commands; no commerce or arbitrary CRUD."""

from typing import Any, cast

from django.core.exceptions import ValidationError as DomainValidationError
from django.db import IntegrityError, transaction
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.generics import GenericAPIView, ListCreateAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.models import User
from platform_core.api.pagination import LockinPagination

from .models import CosmeticOwnership, CosmeticProduct
from .permissions import CosmeticsAccountPermission
from .serializers import CosmeticOwnershipSerializer, CosmeticProductSerializer
from .services import grant_cosmetic


class CosmeticsAdminPermission(CosmeticsAccountPermission):
    def has_permission(self, request: Request, view: Any) -> bool:
        return super().has_permission(request, view) and bool(request.user.is_superuser)


class DraftThemeSerializer(serializers.Serializer[Any]):
    code = serializers.RegexField(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=80)
    title_en = serializers.CharField(max_length=120)
    title_ar = serializers.CharField(max_length=120)

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or set(data) != {"code", "title_en", "title_ar"}:
            raise serializers.ValidationError(
                {"non_field_errors": ["Supply code and both titles."]}
            )
        return super().to_internal_value(data)


class AdminThemeDraftView(ListCreateAPIView[CosmeticProduct]):
    permission_classes = [IsAuthenticated, CosmeticsAdminPermission]
    queryset = CosmeticProduct.objects.filter(kind=CosmeticProduct.Kind.THEME).order_by("code")
    pagination_class = LockinPagination
    serializer_class = CosmeticProductSerializer

    @extend_schema(request=DraftThemeSerializer, responses={201: CosmeticProductSerializer})
    @transaction.atomic
    def post(self, request: Request) -> Response:
        user = request.user
        if not isinstance(user, User):
            raise PermissionDenied("Active superuser required.")
        actor = User.objects.select_for_update().get(pk=user.pk)
        if not actor.is_active or actor.status != User.Status.ACTIVE or not actor.is_superuser:
            raise PermissionDenied("Active superuser required.")
        serializer = DraftThemeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                item = CosmeticProduct.objects.create(
                    kind=CosmeticProduct.Kind.THEME,
                    status=CosmeticProduct.Status.DRAFT,
                    **serializer.validated_data,
                )
        except IntegrityError as exc:
            raise ValidationError({"code": "A product with this code already exists."}) from exc
        return Response(CosmeticProductSerializer(item).data, status=status.HTTP_201_CREATED)


class GrantSerializer(serializers.Serializer[Any]):
    user_id = serializers.UUIDField()
    product_id = serializers.UUIDField()
    reference = serializers.CharField(max_length=160)
    reason = serializers.CharField(max_length=300)

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or set(data) != {
            "user_id",
            "product_id",
            "reference",
            "reason",
        }:
            raise serializers.ValidationError(
                {"non_field_errors": ["Supply recipient, product, reference and reason."]}
            )
        return super().to_internal_value(data)


class AdminCosmeticGrantView(GenericAPIView[CosmeticOwnership]):
    permission_classes = [IsAuthenticated, CosmeticsAdminPermission]
    serializer_class = GrantSerializer

    @extend_schema(request=GrantSerializer, responses=CosmeticOwnershipSerializer)
    def post(self, request: Request) -> Response:
        user = cast(User, request.user)
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            ownership = grant_cosmetic(actor_id=user.pk, **serializer.validated_data)
        except DomainValidationError as exc:
            raise ValidationError({"grant": exc.messages}) from exc
        return Response(CosmeticOwnershipSerializer(ownership).data)
