"""Student-facing API for disposable wallet pilot environments only."""

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from rest_framework import serializers
from rest_framework.exceptions import NotFound, Throttled, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import auth_attempt_fingerprint
from apps.subscriptions.models import SubscriptionAccount
from platform_core.network import client_ip

from .checkout import purchase_subscription
from .models import TransferTopup, Wallet, WalletEntry
from .services import redeem_prepaid_code
from .transfers import cancel_topup, request_topup


def _user(request):
    if (
        getattr(settings, "ENVIRONMENT", "") != "testing"
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_STUDENT_API_ENABLED", False) is not True
    ):
        raise NotFound()
    user = request.user
    if not isinstance(user, User) or not user.is_active or user.status != User.Status.ACTIVE or not user.is_email_verified:
        raise NotFound()
    if user.policy_version != settings.ACCOUNT_POLICY_VERSION or user.policy_accepted_at is None:
        raise NotFound()
    return user


def _account(user):
    return SubscriptionAccount.objects.filter(
        primary_user=user, kind=SubscriptionAccount.Kind.INDIVIDUAL,
        status=SubscriptionAccount.Status.ACTIVE,
    ).first()


def _budget(request, user):
    scopes = [("wallet2_student", str(user.pk), "", 10),
              ("wallet2_source", "", client_ip(request) or "", 30)]
    budgets = [AttemptBudget(scope, auth_attempt_fingerprint(
        scope=scope, identifier=identity, remote_address=ip), 300, limit)
        for scope, identity, ip, limit in scopes]
    if reserve_attempts(budgets) is None:
        raise Throttled(wait=300)


class ActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=("redeem", "request", "cancel", "purchase"))
    code = serializers.CharField(max_length=29, required=False, trim_whitespace=False, write_only=True)
    channel = serializers.ChoiceField(choices=("libyana", "bank"), required=False)
    amount_millimes = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18, required=False)
    topup_id = serializers.UUIDField(required=False)
    plan_id = serializers.UUIDField(required=False)
    price_id = serializers.UUIDField(required=False)

    def validate(self, attrs):
        fields = {"redeem": {"code"}, "request": {"channel", "amount_millimes"},
                  "cancel": {"topup_id"}, "purchase": {"plan_id", "price_id", "amount_millimes"}}
        if set(attrs) != fields[attrs["action"]] | {"action"}:
            raise serializers.ValidationError("Invalid action fields.")
        return attrs


class WalletPilotView(APIView):
    permission_classes = [IsAuthenticated]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response

    def get(self, request):
        user = _user(request)
        account = _account(user)
        wallet = Wallet.objects.filter(account=account).first() if account else None
        entries = WalletEntry.objects.filter(wallet=wallet).order_by("-created_at", "-id")[:50] if wallet else []
        topups = TransferTopup.objects.filter(account=account).order_by("-created_at", "-id")[:50] if account else []
        return Response({
            "test_only": True,
            "balance_millimes": str(wallet.balance_millimes if wallet else 0),
            "frozen": bool(wallet and wallet.frozen),
            "can_redeem": bool(account and not (wallet and wallet.frozen)),
            "can_transfer": bool(account and not (wallet and wallet.frozen) and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)),
            "can_purchase": bool(account and wallet and not wallet.frozen and getattr(settings, "WALLET2_CHECKOUT_ENABLED", False)),
            "entries": [{"id": str(e.pk), "direction": e.direction, "source": e.source,
                         "amount_millimes": str(e.amount_millimes), "created_at": e.created_at.isoformat()} for e in entries],
            "topups": [{"id": str(t.pk), "channel": t.channel, "status": t.status,
                        "amount_millimes": str(t.amount_millimes), "created_at": t.created_at.isoformat()} for t in topups],
        })

    def post(self, request):
        user = _user(request)
        _budget(request, user)
        account = _account(user)
        if account is None:
            raise NotFound()
        serializer = ActionSerializer(data=request.data)
        if not serializer.is_valid():
            raise ValidationError({"detail": "Invalid wallet request."})
        data = serializer.validated_data
        key = request.headers.get("Idempotency-Key", "")
        try:
            if data["action"] == "redeem":
                entry = redeem_prepaid_code(account_id=account.pk, authenticated_user_id=user.pk, code=data["code"])
                return Response({"entry_id": str(entry.pk)})
            if data["action"] == "request":
                topup = request_topup(account_id=account.pk, authenticated_user_id=user.pk,
                    channel=data["channel"], amount_millimes=int(data["amount_millimes"]), idempotency_key=key)
                return Response({"topup_id": str(topup.pk), "status": topup.status})
            if data["action"] == "cancel":
                topup = cancel_topup(account_id=account.pk, authenticated_user_id=user.pk, topup_id=data["topup_id"])
                return Response({"topup_id": str(topup.pk), "status": topup.status})
            result = purchase_subscription(authenticated_user_id=user.pk, plan_id=data["plan_id"],
                quoted_price_id=data["price_id"], quoted_millimes=int(data["amount_millimes"]), idempotency_key=key)
            return Response({"payment_id": str(result.payment_id), "invoice_id": str(result.invoice_id),
                             "subscription_id": str(result.subscription_id), "created": result.created})
        except (ValueError, ObjectDoesNotExist):
            # Do not echo secret codes, raw exception text or other users' records.
            raise ValidationError({"detail": "Wallet request unavailable. Check the current balance and eligibility."}) from None
