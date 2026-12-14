"""Store 1.0, Lock Coin wallet/ledger/rules, Appearance theme apply, and admin policy API views."""

from typing import Any, cast
from uuid import UUID

from django.core.exceptions import PermissionDenied
from django.core.exceptions import ValidationError as DomainValidationError
from django.db.models import QuerySet
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from platform_core.api.pagination import LockinPagination

from .feature_flags import is_paid_themes_enabled, is_store_v1_enabled
from .lock_coin_services import (
    StoreError,
    apply_theme,
    create_policy_version,
    ensure_store_v1_catalog,
    get_active_policy,
    get_active_theme_payload,
    get_policy_rules_payload,
    get_store_summary,
    purchase_theme,
)
from .models import (
    CosmeticEquipment,
    CosmeticOwnership,
    CosmeticProduct,
    LockCoinAccount,
    LockCoinLedgerEntry,
    LockCoinPolicy,
)
from .permissions import CosmeticsAccountPermission
from .theme_catalog import BUILTIN_FREE_THEMES

STORE_PERMISSIONS = [IsAuthenticated, CosmeticsAccountPermission]


class LockCoinLedgerEntrySerializer(serializers.ModelSerializer[LockCoinLedgerEntry]):
    class Meta:
        model = LockCoinLedgerEntry
        fields = (
            "id",
            "amount",
            "balance_after",
            "entry_type",
            "source",
            "event_id",
            "policy_version",
            "study_date",
            "study_week",
            "metadata",
            "created_at",
        )
        read_only_fields = fields


class PurchaseThemeSerializer(serializers.Serializer[dict[str, Any]]):
    idempotency_key = serializers.CharField(max_length=160, min_length=4)

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or not set(data).issubset({"idempotency_key"}):
            raise serializers.ValidationError(
                {"non_field_errors": ["Supply only idempotency_key."]}
            )
        return super().to_internal_value(data)


class ApplyThemeSerializer(serializers.Serializer[dict[str, Any]]):
    theme_code = serializers.CharField(max_length=80)
    auto_theme = serializers.BooleanField(required=False, default=False)

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or not set(data).issubset({"theme_code", "auto_theme"}):
            raise serializers.ValidationError(
                {"non_field_errors": ["Supply theme_code and optional auto_theme."]}
            )
        return super().to_internal_value(data)


class PolicyUpdateSerializer(serializers.Serializer[dict[str, Any]]):
    reason = serializers.CharField(min_length=8, max_length=300)
    timezone_name = serializers.CharField(max_length=64, required=False)
    daily_cap = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    task_daily_cap = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    off_plan_daily_cap = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    login_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    reading_task_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    practice_task_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    off_plan_practice_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    off_plan_review_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    daily_goal_reward = serializers.IntegerField(min_value=0, max_value=500, required=False)
    weekly_5day_reward = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    weekly_days_required = serializers.IntegerField(min_value=1, max_value=7, required=False)
    default_theme_price = serializers.IntegerField(min_value=1, max_value=50000, required=False)
    auto_reading_rewards_enabled = serializers.BooleanField(required=False)


class StoreSummaryView(APIView):
    """Return Lock Coin balance, daily/weekly cap progress, owned theme codes, and active theme."""

    permission_classes = STORE_PERMISSIONS

    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        return Response(get_store_summary(user))


class StoreLedgerView(ListAPIView[LockCoinLedgerEntry]):
    """Paginated, auditable Lock Coin transaction history for the authenticated student."""

    permission_classes = STORE_PERMISSIONS
    serializer_class = LockCoinLedgerEntrySerializer
    pagination_class = LockinPagination

    def get_queryset(self) -> QuerySet[LockCoinLedgerEntry]:
        user = cast(User, self.request.user)
        return LockCoinLedgerEntry.objects.filter(user=user).order_by("-created_at", "-id")


class StoreRulesView(APIView):
    """Live server-configured Lock Coin earning rules and caps for 'How to earn Lock Coin?'."""

    permission_classes = STORE_PERMISSIONS

    def get(self, request: Request) -> Response:
        return Response(get_policy_rules_payload())


class StoreThemesView(APIView):
    """Store 1.0 theme catalog (15 purchasable themes at 750 Lock Coin) + built-in free themes."""

    permission_classes = STORE_PERMISSIONS

    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        store_enabled = is_store_v1_enabled()
        paid_enabled = is_paid_themes_enabled()
        ensure_store_v1_catalog()

        account = LockCoinAccount.objects.filter(user=user).first()
        balance = account.balance if account else 0

        ownership_by_product: dict[UUID, CosmeticOwnership] = {
            item.product_id: item
            for item in CosmeticOwnership.objects.filter(
                user=user,
                product__kind=CosmeticProduct.Kind.THEME,
                product__status__in=(
                    CosmeticProduct.Status.ACTIVE,
                    CosmeticProduct.Status.RETIRED,
                ),
            ).select_related("product")
        }
        equipped = (
            CosmeticEquipment.objects.filter(user=user, slot=CosmeticProduct.Kind.THEME)
            .select_related("ownership")
            .first()
        )
        equipped_product_id = equipped.ownership.product_id if equipped else None
        active_theme = get_active_theme_payload(user)

        products = CosmeticProduct.objects.filter(
            kind=CosmeticProduct.Kind.THEME,
            status=CosmeticProduct.Status.ACTIVE,
            price_coins__gt=0,
        ).order_by("sort_order", "code")

        store_themes: list[dict[str, Any]] = []
        for product in products:
            ownership = ownership_by_product.get(product.id)
            owned = ownership is not None
            is_active = owned and equipped_product_id == product.id
            if is_active:
                card_state = "active"
            elif owned:
                card_state = "owned"
            elif balance >= product.price_coins:
                card_state = "available"
            else:
                card_state = "insufficient_balance"

            store_themes.append(
                {
                    "id": str(product.id),
                    "code": product.code,
                    "sort_order": product.sort_order,
                    "title_en": product.title_en,
                    "title_ar": product.title_ar,
                    "description_en": product.description_en,
                    "description_ar": product.description_ar,
                    "price_coins": product.price_coins,
                    "color_scheme": product.color_scheme,
                    "palette": product.default_palette,
                    "owned": owned,
                    "active": is_active,
                    "ownership_id": str(ownership.id) if ownership else None,
                    "can_afford": balance >= product.price_coins,
                    "state": card_state,
                }
            )

        free_themes = [
            {
                **item,
                "owned": True,
                "active": active_theme["source"] == "builtin"
                and active_theme["code"] == item["code"],
                "price_coins": 0,
            }
            for item in BUILTIN_FREE_THEMES
        ]

        return Response(
            {
                "currency_name": "Lock Coin",
                "balance": balance,
                "store_v1_enabled": store_enabled,
                "paid_themes_enabled": paid_enabled,
                "active_theme": active_theme,
                "free_themes": free_themes,
                "themes": store_themes
                if store_enabled
                else [t for t in store_themes if t["owned"]],
            }
        )


class StoreThemePurchaseView(APIView):
    """Atomically purchase a Store 1.0 theme with Lock Coin without auto-equipping."""

    permission_classes = STORE_PERMISSIONS

    def post(self, request: Request, product_id: UUID) -> Response:
        user = cast(User, request.user)
        serializer = PurchaseThemeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            result = purchase_theme(
                user_id=user.pk,
                product_id=product_id,
                idempotency_key=serializer.validated_data["idempotency_key"],
            )
        except StoreError as exc:
            return Response(
                {"error": {"code": exc.code, "message": exc.message}},
                status=exc.status_code,
            )
        except PermissionDenied as exc:
            return Response(
                {"error": {"code": "permission_denied", "message": str(exc)}},
                status=status.HTTP_403_FORBIDDEN,
            )

        product = result.purchase.product
        return Response(
            {
                "purchase_id": str(result.purchase.id),
                "ownership_id": str(result.ownership.id),
                "product_id": str(product.id),
                "code": product.code,
                "title_en": product.title_en,
                "title_ar": product.title_ar,
                "price_coins": result.purchase.price_coins,
                "balance": result.balance,
                "idempotent": result.idempotent,
                "auto_applied": False,
            },
            status=status.HTTP_200_OK if result.idempotent else status.HTTP_201_CREATED,
        )


class StoreThemeApplyView(APIView):
    """Apply a built-in free theme or an owned Store theme (persisted server-side)."""

    permission_classes = STORE_PERMISSIONS

    def post(self, request: Request) -> Response:
        user = cast(User, request.user)
        serializer = ApplyThemeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            active_theme = apply_theme(
                user_id=user.pk,
                theme_code=serializer.validated_data["theme_code"],
                auto_theme=serializer.validated_data["auto_theme"],
            )
        except PermissionDenied as exc:
            return Response(
                {"error": {"code": "theme_not_owned", "message": str(exc)}},
                status=status.HTTP_403_FORBIDDEN,
            )
        except DomainValidationError as exc:
            raise ValidationError({"theme_code": exc.messages}) from exc

        return Response({"active_theme": active_theme})


class AdminLockCoinPolicyView(APIView):
    """Superuser-only versioned management of Lock Coin earning rules."""

    permission_classes = STORE_PERMISSIONS

    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        if not user.is_superuser:
            return Response(
                {"error": {"code": "permission_denied", "message": "Superuser required."}},
                status=status.HTTP_403_FORBIDDEN,
            )
        active = get_active_policy()
        history = list(
            LockCoinPolicy.objects.order_by("-version").values(
                "id",
                "version",
                "is_active",
                "effective_from",
                "timezone_name",
                "daily_cap",
                "task_daily_cap",
                "off_plan_daily_cap",
                "login_reward",
                "reading_task_reward",
                "practice_task_reward",
                "off_plan_practice_reward",
                "off_plan_review_reward",
                "daily_goal_reward",
                "weekly_5day_reward",
                "weekly_days_required",
                "default_theme_price",
                "auto_reading_rewards_enabled",
                "change_reason",
                "created_at",
            )[:25]
        )
        return Response({"active": get_policy_rules_payload(active), "history": history})

    def post(self, request: Request) -> Response:
        user = cast(User, request.user)
        if not user.is_superuser:
            return Response(
                {"error": {"code": "permission_denied", "message": "Superuser required."}},
                status=status.HTTP_403_FORBIDDEN,
            )
        serializer = PolicyUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = dict(serializer.validated_data)
        reason = payload.pop("reason")
        try:
            policy = create_policy_version(actor=user, reason=reason, overrides=payload)
        except DomainValidationError as exc:
            raise ValidationError({"policy": exc.messages}) from exc
        return Response(
            {"policy": get_policy_rules_payload(policy)},
            status=status.HTTP_201_CREATED,
        )
