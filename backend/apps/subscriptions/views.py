from uuid import UUID

from django.conf import settings
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.permissions import IsAdministrator
from apps.accounts.roles import is_subscription_exempt
from apps.entitlements.free_access import free_access_ends_at

from .models import Subscription, SubscriptionTransition
from .selectors import current_subscription_for_user
from .serializers import (
    AdminTransitionSerializer,
    SubscriptionSerializer,
    founder_access_snapshot,
    free_access_snapshot,
)
from .services import refresh_subscription, schedule_cancellation, transition_subscription


class CurrentSubscriptionResponseSerializer(serializers.Serializer[dict[str, object]]):
    subscription = SubscriptionSerializer(allow_null=True)
    free_access_v1_enabled = serializers.BooleanField()
    access_tier = serializers.CharField()


class CurrentSubscriptionView(APIView):
    @extend_schema(
        operation_id="subscriptions_current_retrieve",
        responses={200: CurrentSubscriptionResponseSerializer},
    )
    def get(self, request: Request) -> Response:
        from apps.entitlements.free_access_policy import (
            is_free_access_v1_enabled,
            user_access_tier,
        )

        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        subscription = current_subscription_for_user(user=user)
        free_v1 = is_free_access_v1_enabled()
        if subscription is None:
            free_until = free_access_ends_at(user)
            snapshot = (
                founder_access_snapshot()
                if is_subscription_exempt(user)
                else free_access_snapshot(free_until)
                if free_until
                else None
            )
            return Response(
                {
                    "subscription": snapshot,
                    "free_access_v1_enabled": free_v1,
                    "access_tier": user_access_tier(user),
                }
            )
        if not getattr(settings, "STAGING_FINANCIAL_PREVIEW_ONLY", False):
            subscription = refresh_subscription(subscription=subscription)
        return Response(
            {
                "subscription": SubscriptionSerializer(subscription).data,
                "free_access_v1_enabled": free_v1,
                "access_tier": user_access_tier(user),
            }
        )


class CancelSubscriptionView(APIView):
    @extend_schema(
        operation_id="subscriptions_current_cancel",
        request=None,
        responses={200: SubscriptionSerializer},
    )
    def post(self, request: Request) -> Response:
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        subscription = current_subscription_for_user(user=user)
        if subscription is None:
            raise NotFound("No subscription is available.")
        try:
            subscription = schedule_cancellation(subscription=subscription, user=user)
        except Subscription.DoesNotExist as error:
            raise ValidationError(
                {"subscription": ["This subscription cannot be cancelled."]}
            ) from error
        return Response(SubscriptionSerializer(subscription).data)


class AdminSubscriptionTransitionView(APIView):
    permission_classes = [IsAdministrator]

    @extend_schema(
        operation_id="admin_subscriptions_transition",
        request=AdminTransitionSerializer,
        responses={200: SubscriptionSerializer},
    )
    def post(self, request: Request, subscription_id: UUID) -> Response:
        serializer = AdminTransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        actor = request.user
        if not isinstance(actor, User):
            raise NotFound()
        to_status = str(serializer.validated_data["to_status"])
        if to_status == Subscription.Status.TRIALING:
            raise ValidationError({"to_status": ["New free trials cannot be activated."]})
        try:
            result = transition_subscription(
                subscription_id=subscription_id,
                to_status=to_status,
                reason_code=str(serializer.validated_data["reason_code"]),
                source=SubscriptionTransition.Source.ADMIN,
                effective_at=timezone.now(),
                idempotency_key=request.headers.get("Idempotency-Key", "")[:180]
                or f"admin:{subscription_id}:{timezone.now().isoformat()}",
                actor=actor,
            )
        except (Subscription.DoesNotExist, ValueError) as error:
            raise ValidationError({"subscription": [str(error)]}) from error
        return Response(SubscriptionSerializer(result.subscription).data, status=status.HTTP_200_OK)
