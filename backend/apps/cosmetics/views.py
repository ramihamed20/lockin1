from typing import cast

from django.core.exceptions import ValidationError as DomainValidationError
from django.db import transaction
from django.db.models import Exists, OuterRef, QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.generics import GenericAPIView, ListAPIView, RetrieveAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.models import User
from platform_core.api.pagination import LockinPagination

from .models import CosmeticEquipment, CosmeticOwnership, CosmeticProduct
from .permissions import CosmeticsAccountPermission
from .serializers import (
    CosmeticCatalogSerializer,
    CosmeticOwnershipSerializer,
    EquipmentChangeSerializer,
    EquipmentStateSerializer,
)
from .services import equip_cosmetic, equipped_cosmetics, unequip_cosmetic

# Keep the project's configured SessionAuthentication and CSRF enforcement.
# Cosmetics are independent of study subscription entitlements.
COSMETICS_PERMISSIONS = [IsAuthenticated, CosmeticsAccountPermission]


class CosmeticCatalogView(ListAPIView[CosmeticProduct]):
    permission_classes = COSMETICS_PERMISSIONS
    serializer_class = CosmeticCatalogSerializer
    pagination_class = LockinPagination

    def get_queryset(self) -> QuerySet[CosmeticProduct]:
        user = cast(User, self.request.user)
        owned = CosmeticOwnership.objects.filter(user=user, product_id=OuterRef("pk"))
        queryset = CosmeticProduct.objects.filter(status=CosmeticProduct.Status.ACTIVE)
        kind = self.request.query_params.get("kind")
        if kind is not None:
            if kind not in CosmeticProduct.Kind.values:
                raise ValidationError({"kind": "Unknown cosmetic kind."})
            queryset = queryset.filter(kind=kind)
        return queryset.annotate(owned=Exists(owned)).order_by("code")


class CosmeticProductView(RetrieveAPIView[CosmeticProduct]):
    permission_classes = COSMETICS_PERMISSIONS
    serializer_class = CosmeticCatalogSerializer

    def get_queryset(self) -> QuerySet[CosmeticProduct]:
        user = cast(User, self.request.user)
        owned = CosmeticOwnership.objects.filter(user=user, product_id=OuterRef("pk"))
        return CosmeticProduct.objects.annotate(owned=Exists(owned)).filter(
            status=CosmeticProduct.Status.ACTIVE
        )


class CosmeticInventoryView(ListAPIView[CosmeticOwnership]):
    permission_classes = COSMETICS_PERMISSIONS
    serializer_class = CosmeticOwnershipSerializer
    pagination_class = LockinPagination

    def get_queryset(self) -> QuerySet[CosmeticOwnership]:
        user = cast(User, self.request.user)
        return (
            CosmeticOwnership.objects.filter(
                user=user,
                product__status__in=(
                    CosmeticProduct.Status.ACTIVE,
                    CosmeticProduct.Status.RETIRED,
                ),
            )
            .select_related("product")
            .order_by("-granted_at", "id")
        )


class CosmeticEquipmentView(GenericAPIView[CosmeticEquipment]):
    permission_classes = COSMETICS_PERMISSIONS
    serializer_class = EquipmentChangeSerializer

    def _state(self, request: Request) -> Response:
        user = cast(User, request.user)
        return Response(
            EquipmentStateSerializer({"results": equipped_cosmetics(user_id=user.pk)}).data
        )

    @extend_schema(responses=EquipmentStateSerializer)
    def get(self, request: Request) -> Response:
        return self._state(request)

    @extend_schema(request=EquipmentChangeSerializer, responses=EquipmentStateSerializer)
    @transaction.atomic
    def patch(self, request: Request) -> Response:
        user = cast(User, request.user)
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        slot = serializer.validated_data["slot"]
        ownership_id = serializer.validated_data["ownership_id"]
        try:
            if ownership_id is None:
                unequip_cosmetic(user_id=user.pk, slot=slot)
            else:
                equip_cosmetic(user_id=user.pk, ownership_id=ownership_id, expected_slot=slot)
        except DomainValidationError as exc:
            raise ValidationError({"slot": exc.messages}) from exc
        # The domain's user lock remains held until this response snapshot is built.
        return self._state(request)
