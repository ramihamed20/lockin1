"""Isolated refund endpoints. No production URL registration."""
from django.core.exceptions import ObjectDoesNotExist
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .admin_views import operator
from .refunds import complete_wallet_refund, consent_to_wallet_refund
from .views import _budget, _user


class ConsentSerializer(serializers.Serializer):
    approved_amount_minor = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18)
    consent_to_wallet = serializers.BooleanField()


class CompletionSerializer(serializers.Serializer):
    reason = serializers.CharField(min_length=8, max_length=1000)
    confirmed = serializers.BooleanField()


class PrivateView(APIView):
    permission_classes = [IsAuthenticated]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response


class WalletRefundConsentView(PrivateView):
    def post(self, request, claim_id):
        user = _user(request)
        _budget(request, user)
        serializer = ConsentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["consent_to_wallet"] is not True:
            raise ValidationError("Explicit destination consent required.")
        try:
            consent = consent_to_wallet_refund(claim_id=claim_id,
                authenticated_user_id=user.pk,
                approved_amount_minor=int(serializer.validated_data["approved_amount_minor"]))
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError("Refund consent unavailable.") from None
        return Response({"claim_id": str(consent.claim_id), "accepted": True})


class WalletRefundCompletionView(PrivateView):
    def post(self, request, claim_id):
        actor = operator(request, write=True)
        _budget(request, actor)
        serializer = CompletionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["confirmed"] is not True:
            raise ValidationError("Explicit completion confirmation required.")
        try:
            entry = complete_wallet_refund(claim_id=claim_id, actor_id=actor.pk,
                reason=serializer.validated_data["reason"])
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError("Refund unavailable. Reconcile claim and wallet first.") from None
        return Response({"entry_id": str(entry.pk)})
