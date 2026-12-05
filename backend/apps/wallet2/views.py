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
from apps.payments.models import Payment
from apps.subscriptions.models import SubscriptionAccount
from platform_core.network import client_ip

from .checkout import _KEY, _result, purchase_subscription, to_millimes
from .bank_refunds import bank_refunds_enabled
from apps.refunds.models import RefundClaim
from .refunds import consent_to_wallet_refund, withdraw_wallet_refund_consent
from .installment_checkout import pay_next_installment
from .quotes import checkout_quotes
from .models import TransferTopup, Wallet, WalletEntry
from .services import redeem_prepaid_code
from .settlements import bank_statements_enabled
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
    action = serializers.ChoiceField(choices=("redeem", "request", "cancel", "purchase", "renewal", "upgrade", "installments", "next_installment", "trial_conversion", "trial_installments", "consent_refund", "withdraw_refund_consent"))
    code = serializers.CharField(max_length=29, required=False, trim_whitespace=False, write_only=True)
    channel = serializers.ChoiceField(choices=("libyana", "bank"), required=False)
    amount_millimes = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18, required=False)
    topup_id = serializers.UUIDField(required=False)
    plan_id = serializers.UUIDField(required=False)
    price_id = serializers.UUIDField(required=False)

    subscription_id = serializers.UUIDField(required=False)
    expected_revision = serializers.RegexField(r"^[1-9][0-9]{0,18}$", max_length=19, required=False)
    agreement_id = serializers.UUIDField(required=False)
    expected_number = serializers.IntegerField(min_value=2, required=False)
    schedule_millimes = serializers.ListField(child=serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18), min_length=2, max_length=24, required=False)

    claim_id = serializers.UUIDField(required=False)
    approved_amount_minor = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18, required=False)
    consent_to_wallet = serializers.BooleanField(required=False)

    def validate(self, attrs):
        fields = {"redeem": {"code"}, "request": {"channel", "amount_millimes"},
                  "cancel": {"topup_id"}, "purchase": {"plan_id", "price_id", "amount_millimes"},
                  "renewal": {"plan_id", "price_id", "amount_millimes", "subscription_id", "expected_revision"},
                  "upgrade": {"plan_id", "price_id", "amount_millimes", "subscription_id", "expected_revision"},
                  "trial_conversion": {"plan_id", "price_id", "amount_millimes", "subscription_id", "expected_revision"},
                  "trial_installments": {"plan_id", "price_id", "amount_millimes", "subscription_id", "expected_revision", "schedule_millimes"},
                  "installments": {"plan_id", "price_id", "amount_millimes", "schedule_millimes"},
                  "next_installment": {"agreement_id", "expected_number", "amount_millimes"},
                  "consent_refund": {"claim_id", "approved_amount_minor", "consent_to_wallet"},
                  "withdraw_refund_consent": {"claim_id"}}
        if set(attrs) != fields[attrs["action"]] | {"action"}:
            raise serializers.ValidationError("Invalid action fields.")
        if attrs["action"] == "consent_refund" and attrs["consent_to_wallet"] is not True:
            raise serializers.ValidationError("Explicit consent required.")
        return attrs


class WalletPrivateView(APIView):
    permission_classes = [IsAuthenticated]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response


class WalletOperationView(WalletPrivateView):
    def get(self, request):
        account = _account(_user(request))
        key = request.headers.get("Idempotency-Key", "")
        if account is None or not _KEY.fullmatch(key):
            raise NotFound()
        kind = request.query_params.get("kind")
        if kind == "topup":
            item = TransferTopup.objects.filter(account=account, idempotency_key=key).first()
            if item is not None:
                return Response({"topup_id": str(item.pk), "status": item.status})
        if kind == "payment":
            payment = Payment.objects.filter(
                account=account, idempotency_key=f"wallet2:{key}", method=Payment.Method.WALLET,
                status__in=(Payment.Status.SUCCEEDED, Payment.Status.PARTIALLY_REFUNDED,
                            Payment.Status.REFUNDED),
            ).first()
            if payment is not None:
                try:
                    result = _result(payment, account.pk, created=False)
                except (ValueError, ObjectDoesNotExist):
                    raise ValidationError({"detail": "Operation requires reconciliation."}) from None
                return Response({
                    "payment_id": str(result.payment_id), "invoice_id": str(result.invoice_id),
                    "status": payment.status,
                })
        raise NotFound()


class WalletPilotView(WalletPrivateView):

    def get(self, request):
        user = _user(request)
        account = _account(user)
        wallet = Wallet.objects.filter(account=account).first() if account else None
        entries = WalletEntry.objects.filter(wallet=wallet).order_by("-created_at", "-id")[:50] if wallet else []
        topups = TransferTopup.objects.filter(account=account).order_by("-created_at", "-id")[:50] if account else []
        bank_enabled = bank_statements_enabled()
        can_purchase = bool(account and wallet and not wallet.frozen and getattr(settings, "WALLET2_CHECKOUT_ENABLED", False))
        refunds = []
        if account and getattr(settings, "WALLET2_REFUNDS_ENABLED", False) is True:
            for claim in RefundClaim.objects.filter(user=user, payment__account=account, payment__method="wallet", status="approved", remedy="refund", kind__in=("voluntary", "platform_error")).select_related("payment", "wallet_consent")[:50]:
                if not claim.approved_amount_minor:
                    continue
                try:
                    value = to_millimes(claim.approved_amount_minor, claim.payment.currency_exponent, claim.payment.currency)
                except ValueError:
                    continue
                consent = getattr(claim, "wallet_consent", None)
                bank_selected = consent is not None and consent.bank_destination is not None
                refunds.append({
                    "id": str(claim.pk), "approved_amount_minor": str(claim.approved_amount_minor),
                    "amount_millimes": str(value), "bank_selected": bank_selected,
                    "consented": consent is not None and consent.withdrawn_at is None and not bank_selected,
                })
        return Response({
            "test_only": True,
            "refund_claims": refunds,
            "bank_refunds_enabled": bank_refunds_enabled(),
            "checkout_quotes": checkout_quotes(user, account) if can_purchase else [],
            "balance_millimes": str(wallet.balance_millimes if wallet else 0),
            "frozen": bool(wallet and wallet.frozen),
            "can_redeem": bool(account and not (wallet and wallet.frozen)),
            "can_transfer": bool(account and not (wallet and wallet.frozen) and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)),
            "can_cancel_topup": bool(account and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)),
            "can_purchase": bool(account and wallet and not wallet.frozen and getattr(settings, "WALLET2_CHECKOUT_ENABLED", False)),
            "entries": [{"id": str(e.pk), "direction": e.direction, "source": e.source,
                         "amount_millimes": str(e.amount_millimes), "created_at": e.created_at.isoformat()} for e in entries],
            "topups": [{"id": str(t.pk), "channel": t.channel, "status": t.status,
                        "bank_intent_reference": str(t.pk) if t.evidence_required or (bank_enabled and t.channel == "bank") else None,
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
            if data["action"] == "consent_refund":
                consent = consent_to_wallet_refund(claim_id=data["claim_id"], authenticated_user_id=user.pk,
                    approved_amount_minor=int(data["approved_amount_minor"]))
                return Response({"claim_id": str(consent.claim_id), "accepted": True})
            if data["action"] == "withdraw_refund_consent":
                withdraw_wallet_refund_consent(claim_id=data["claim_id"], authenticated_user_id=user.pk)
                return Response({"claim_id": str(data["claim_id"]), "accepted": False})
            if data["action"] == "next_installment":
                result = pay_next_installment(authenticated_user_id=user.pk, agreement_id=data["agreement_id"],
                    expected_number=data["expected_number"], quoted_millimes=int(data["amount_millimes"]), idempotency_key=key)
            else:
                trial = data["action"] in ("trial_conversion", "trial_installments")
                result = purchase_subscription(authenticated_user_id=user.pk, plan_id=data["plan_id"],
                    quoted_price_id=data["price_id"], quoted_millimes=int(data["amount_millimes"]), idempotency_key=key,
                    renewal_subscription_id=None if trial else data.get("subscription_id"),
                    trial_subscription_id=data["subscription_id"] if trial else None,
                    expected_revision=int(data["expected_revision"]) if "expected_revision" in data else None,
                    upgrade=data["action"] == "upgrade", pay_in_installments=data["action"] in ("installments", "trial_installments"),
                    expected_schedule_millimes=data.get("schedule_millimes"))
            return Response({"payment_id": str(result.payment_id), "invoice_id": str(result.invoice_id),
                             "subscription_id": str(result.subscription_id), "created": result.created})
        except (ValueError, ObjectDoesNotExist):
            # Do not echo secret codes, raw exception text or other users' records.
            raise ValidationError({"detail": "Wallet request unavailable. Check the current balance and eligibility."}) from None
