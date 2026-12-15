from django.conf import settings
from django.db import transaction
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import (
    auth_attempt_fingerprint,
)
from apps.product_catalog.models import Price
from apps.product_catalog.selectors import (
    active_libyana_price_for_plan,
    active_price,
    plan_version_available_to_user,
)
from apps.provider_integrations.services import create_checkout_session
from apps.subscriptions.serializers import SubscriptionSerializer
from apps.subscriptions.services import (
    create_pending_subscription,
    get_or_create_individual_account,
)
from platform_core.network import client_ip

from .lockin_codes import (
    LockinCodeError,
    preview_lockin_code,
    redeem_free_subscription_code,
)
from .manual_services import (
    DuplicateRechargeCodeError,
    ManualPaymentError,
    ManualPaymentResult,
    price_eligibilities,
    submit_installment_payment,
    submit_manual_recharge,
)
from .models import LockinCodeRedemption, Payment
from .questions_upgrades import UPGRADE_BY_ELIGIBILITY
from .selectors import payments_for_user
from .serializers import (
    LockinCodePreviewRequestSerializer,
    LockinCodeRedeemRequestSerializer,
    LockinCodeRedemptionSerializer,
    ManualInstallmentRequestSerializer,
    ManualRechargeRequestSerializer,
    ManualRechargeSubmissionSerializer,
    PaymentIntentSerializer,
    PaymentSerializer,
)
from .services import create_payment


class MyPaymentsView(ListAPIView[Payment]):
    serializer_class = PaymentSerializer

    def get_queryset(self):  # type: ignore[no-untyped-def]
        user = self.request.user
        if not isinstance(user, User):
            return Payment.objects.none()
        return payments_for_user(user=user)


class PaymentIntentView(APIView):
    """Provider-backed checkout. Inert until a real provider is configured.

    Production pins ``PAYMENT_PROVIDER=none``, so this route could only ever
    reach ``DisabledProvider`` and answer 400 after creating and rolling back a
    pending subscription and payment. Closing it at the door keeps an unreachable
    flow from presenting itself as a working one, and keeps the write path out of
    reach of anyone probing it. The implementation is untouched: configure a
    provider and it serves again, under exactly the same permissions.
    """

    @transaction.atomic
    def post(self, request: Request) -> Response:
        if str(settings.PAYMENT_PROVIDER) == "none":
            raise NotFound()
        serializer = PaymentIntentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        idempotency_key = request.headers.get("Idempotency-Key", "")
        # SubscriptionTransition also stores the prefix in its 180 character field.
        if len(idempotency_key.strip()) < 12 or len(idempotency_key) > 180 - len("subscription:"):
            raise ValidationError({"idempotency_key": ["A stable idempotency key is required."]})
        try:
            price = active_price(price_id=serializer.validated_data["price_id"])
            if price.eligibility in UPGRADE_BY_ELIGIBILITY:
                raise ValueError("This upgrade requires manual Libyana payment.")
            if not plan_version_available_to_user(version=price.plan_version, user=user):
                raise ValueError("This question-only plan is for Tripoli Dentistry Year 2.")
            account = get_or_create_individual_account(user=user)
            subscription, _ = create_pending_subscription(
                account=account,
                plan_version=price.plan_version,
                idempotency_key=f"subscription:{idempotency_key}",
            )
            payment, created = create_payment(
                account=account,
                subscription=subscription,
                price=price,
                idempotency_key=idempotency_key,
            )
            # Account-scoped keys are shared across payment channels. Check the
            # winning row inside this transaction before contacting the provider.
            if not created and (
                payment.method != Payment.Method.PROVIDER
                or payment.subscription_id != subscription.pk
                or payment.price_id != price.pk
                or payment.amount_minor != price.amount_minor
                or payment.currency != price.currency
                or payment.currency_exponent != price.currency_exponent
            ):
                raise ValidationError({"idempotency_key": ["Checkout details have changed."]})
            session = create_checkout_session(payment=payment)
        except (Price.DoesNotExist, ValueError) as error:
            raise ValidationError({"payment": [str(error)]}) from error
        return Response(
            {"payment": PaymentSerializer(payment).data, "checkout": session},
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


def _manual_payment_rate_limited(*, request: Request, user: User) -> Response | None:
    key_hash = auth_attempt_fingerprint(
        scope="manual_payment",
        identifier=str(user.id),
        remote_address=client_ip(request),
    )
    account_hash = auth_attempt_fingerprint(
        scope="manual_payment_account",
        identifier=str(user.id),
        remote_address="",
    )
    window = int(getattr(settings, "MANUAL_PAYMENT_RATE_WINDOW_SECONDS", 3600))
    limit = int(getattr(settings, "MANUAL_PAYMENT_RATE_LIMIT", 5))
    if (
        reserve_attempts(
            [
                AttemptBudget("manual_payment", key_hash, window, limit),
                AttemptBudget("manual_payment_account", account_hash, window, limit),
            ]
        )
        is None
    ):
        return Response(
            {
                "detail": "Too many recharge submissions. Try again later.",
                "code": "rate_limited",
            },
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    return None


def _manual_payment_response(result: ManualPaymentResult) -> Response:
    return Response(
        {
            "payment": PaymentSerializer(result.payment).data,
            "submission": ManualRechargeSubmissionSerializer(result.submission).data,
            "subscription": SubscriptionSerializer(result.subscription).data,
        },
        status=status.HTTP_201_CREATED if result.created else status.HTTP_200_OK,
    )


class ManualLibyanaPaymentView(APIView):
    def post(self, request: Request) -> Response:
        serializer = ManualRechargeRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        limited = _manual_payment_rate_limited(request=request, user=user)
        if limited is not None:
            return limited
        idempotency_key = request.headers.get("Idempotency-Key", "")[:180]
        try:
            # Replays must retain the original price. After a questions-only
            # upgrade is submitted, the account is provisional and its cheap
            # price is intentionally no longer offered to new purchases.
            original = (
                Payment.objects.filter(
                    account__primary_user=user,
                    idempotency_key=idempotency_key,
                    method=Payment.Method.LIBYANA,
                )
                .select_related("price__plan_version")
                .first()
                if len(idempotency_key.strip()) >= 12
                else None
            )
            if (
                original is not None
                and original.price.plan_version.plan_id == serializer.validated_data["plan_id"]
                and original.installment_number in (None, 1)
            ):
                price = original.price
            else:
                price = active_libyana_price_for_plan(
                    plan_id=serializer.validated_data["plan_id"],
                    eligibilities=price_eligibilities(user=user),
                )
            result = submit_manual_recharge(
                user=user,
                price=price,
                recharge_codes=[
                    str(value) for value in serializer.validated_data["recharge_codes"]
                ],
                idempotency_key=idempotency_key,
                pay_in_installments=bool(serializer.validated_data["pay_in_installments"]),
                lockin_code=str(serializer.validated_data.get("lockin_code") or ""),
            )
        except Price.DoesNotExist as error:
            raise ValidationError(
                {"plan_id": ["This plan is not available for Libyana payment."]}
            ) from error
        except DuplicateRechargeCodeError as error:
            raise ValidationError(
                {"recharge_codes": [str(error)]}, code="duplicate_code"
            ) from error
        except ManualPaymentError as error:
            raise ValidationError({"payment": [str(error)]}) from error
        return _manual_payment_response(result)


class ManualInstallmentPaymentView(APIView):
    def post(self, request: Request) -> Response:
        serializer = ManualInstallmentRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        limited = _manual_payment_rate_limited(request=request, user=user)
        if limited is not None:
            return limited
        try:
            result = submit_installment_payment(
                user=user,
                agreement_id=serializer.validated_data["agreement_id"],
                recharge_codes=[
                    str(value) for value in serializer.validated_data["recharge_codes"]
                ],
                idempotency_key=request.headers.get("Idempotency-Key", "")[:180],
            )
        except DuplicateRechargeCodeError as error:
            raise ValidationError(
                {"recharge_codes": [str(error)]}, code="duplicate_code"
            ) from error
        except ManualPaymentError as error:
            raise ValidationError({"payment": [str(error)]}) from error
        return _manual_payment_response(result)


def _lockin_code_rate_limited(*, request: Request, user: User) -> Response | None:
    key_hash = auth_attempt_fingerprint(
        scope="lockin_code",
        identifier=str(user.id),
        remote_address=client_ip(request),
    )
    window = int(getattr(settings, "LOCKIN_CODE_RATE_WINDOW_SECONDS", 3600))
    limit = int(getattr(settings, "LOCKIN_CODE_RATE_LIMIT", 20))
    if reserve_attempts([AttemptBudget("lockin_code", key_hash, window, limit)]) is None:
        return Response(
            {
                "detail": "Too many code attempts. Try again later.",
                "code": "rate_limited",
            },
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    return None


class LockinCodePreviewView(APIView):
    def post(self, request: Request) -> Response:
        serializer = LockinCodePreviewRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        limited = _lockin_code_rate_limited(request=request, user=user)
        if limited is not None:
            return limited
        try:
            payload = preview_lockin_code(
                user=user,
                raw_code=str(serializer.validated_data["code"]),
                plan_id=serializer.validated_data.get("plan_id"),
            )
        except LockinCodeError as error:
            raise ValidationError({"code": [str(error)]}) from error
        return Response(payload, status=status.HTTP_200_OK)


class LockinCodeRedeemView(APIView):
    def post(self, request: Request) -> Response:
        serializer = LockinCodeRedeemRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        limited = _lockin_code_rate_limited(request=request, user=user)
        if limited is not None:
            return limited
        idempotency_key = request.headers.get("Idempotency-Key", "")[:180]
        try:
            result = redeem_free_subscription_code(
                user=user,
                raw_code=str(serializer.validated_data["code"]),
                idempotency_key=idempotency_key,
            )
        except LockinCodeError as error:
            raise ValidationError({"code": [str(error)]}) from error
        return Response(
            {
                "redemption": LockinCodeRedemptionSerializer(result.redemption).data,
                "subscription": SubscriptionSerializer(result.subscription).data,
            },
            status=status.HTTP_201_CREATED if result.created else status.HTTP_200_OK,
        )


class MyLockinCodeRedemptionsView(ListAPIView[LockinCodeRedemption]):
    serializer_class = LockinCodeRedemptionSerializer

    def get_queryset(self):  # type: ignore[no-untyped-def]
        user = self.request.user
        if not isinstance(user, User):
            return LockinCodeRedemption.objects.none()
        return (
            LockinCodeRedemption.objects.filter(user=user)
            .select_related("lockin_code__plan__current_version", "subscription__plan_version")
            .order_by("-redeemed_at", "-id")
        )
