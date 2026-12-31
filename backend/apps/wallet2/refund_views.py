"""Isolated refund endpoints. No production URL registration."""

from typing import Any
from uuid import UUID

from django.core.exceptions import ObjectDoesNotExist
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .admin_views import operator
from .bank_refunds import bank_refunds_enabled, complete_bank_refund, select_bank_refund
from .refunds import complete_wallet_refund, consent_to_wallet_refund
from .views import _budget, _user


class ConsentSerializer(serializers.Serializer[Any]):
    approved_amount_minor = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18)
    consent_to_wallet = serializers.BooleanField()


class CompletionSerializer(serializers.Serializer[Any]):
    reason = serializers.CharField(min_length=8, max_length=1000)
    confirmed = serializers.BooleanField()


class PrivateView(APIView):
    permission_classes = [IsAuthenticated]

    def get_permissions(self) -> list[Any]:
        from apps.entitlements.access_permissions import DemoFinancialIsolationPermission

        return [IsAuthenticated(), DemoFinancialIsolationPermission()]

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response


class WalletRefundConsentView(PrivateView):
    def post(self, request: Request, claim_id: UUID) -> Response:
        user = _user(request)
        _budget(request, user)
        serializer = ConsentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["consent_to_wallet"] is not True:
            raise ValidationError("Explicit destination consent required.")
        try:
            consent = consent_to_wallet_refund(
                claim_id=claim_id,
                authenticated_user_id=user.pk,
                approved_amount_minor=int(serializer.validated_data["approved_amount_minor"]),
            )
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError("Refund consent unavailable.") from None
        return Response({"claim_id": str(consent.claim_id), "accepted": True})


class WalletRefundCompletionView(PrivateView):
    def post(self, request: Request, claim_id: UUID) -> Response:
        actor = operator(request, write=True)
        _budget(request, actor)
        serializer = CompletionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["confirmed"] is not True:
            raise ValidationError("Explicit completion confirmation required.")
        try:
            entry = complete_wallet_refund(
                claim_id=claim_id, actor_id=actor.pk, reason=serializer.validated_data["reason"]
            )
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError("Refund unavailable. Reconcile claim and wallet first.") from None
        return Response({"entry_id": str(entry.pk)})


class BankConsentSerializer(serializers.Serializer[Any]):
    approved_amount_minor = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18)
    destination = serializers.UUIDField(write_only=True)
    confirmed = serializers.BooleanField()


class BankCompletionSerializer(CompletionSerializer):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)


class BankRefundConsentView(PrivateView):
    def post(self, request: Request, claim_id: UUID) -> Response:
        if not bank_refunds_enabled():
            raise NotFound()
        user = _user(request)
        _budget(request, user)
        serializer = BankConsentSerializer(data=request.data)
        if not serializer.is_valid() or not serializer.validated_data["confirmed"]:
            raise ValidationError("Explicit bank destination confirmation is required.")
        data = serializer.validated_data
        try:
            consent = select_bank_refund(
                claim_id=claim_id,
                user_id=user.pk,
                destination=data["destination"],
                approved_amount_minor=int(data["approved_amount_minor"]),
            )
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError("Bank refund destination unavailable.") from None
        return Response({"claim_id": str(consent.claim_id), "destination_selected": True})


class BankRefundCompletionView(PrivateView):
    @sensitive_variables("serializer", "data")
    def post(self, request: Request, claim_id: UUID) -> Response:
        if not bank_refunds_enabled():
            raise NotFound()
        actor = operator(request, write=True)
        _budget(request, actor)
        serializer = BankCompletionSerializer(data=request.data)
        if not serializer.is_valid() or not serializer.validated_data["confirmed"]:
            raise ValidationError("Explicit bank refund completion confirmation is required.")
        data = serializer.validated_data
        try:
            claim = complete_bank_refund(
                claim_id=claim_id,
                actor_id=actor.pk,
                reason=data["reason"],
                current_password=data["current_password"],
            )
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError(
                "Bank refund unavailable. Verify approval and bank debits."
            ) from None
        return Response({"claim_id": str(claim.pk), "status": claim.status})
