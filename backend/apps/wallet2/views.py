"""Student-facing API for disposable wallet pilot environments only."""

from datetime import timedelta
from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.exceptions import NotFound, Throttled, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import auth_attempt_fingerprint
from apps.invoices.models import Invoice
from apps.payments.models import Payment
from apps.refunds.models import RefundClaim
from apps.subscriptions.models import SubscriptionAccount
from apps.subscriptions.services import get_or_create_individual_account
from apps.system_configuration.models import ConfigurationEntry
from apps.system_configuration.services import get_configuration_value
from platform_core.network import client_ip
from platform_core.wallet_environment import (
    production_libyana_funding_environment,
    wallet_financial_environment,
    wallet_production_environment,
)

from .bank_refunds import bank_refunds_enabled
from .checkout import _KEY, _result, purchase_subscription, to_millimes
from .gateway import gateway_enabled, hash_recipient_phone, heartbeat_timeout
from .installment_checkout import pay_next_installment
from .libyana_autopay import staging_test_auto_credit_configured
from .libyana_sms import normalize_libyana_phone
from .models import GatewayDevice, PeerTransfer, TransferTopup, Wallet, WalletEntry
from .night_mode import reserve as reserve_night_purchase
from .night_mode import summary as night_summary
from .peer_transfers import peer_transfers_enabled, send_credit
from .quotes import checkout_quotes_with_reason
from .refunds import consent_to_wallet_refund, withdraw_wallet_refund_consent
from .services import redeem_prepaid_code
from .settlements import bank_statements_enabled
from .transfers import (
    cancel_topup,
    live_manual_cards_enabled,
    request_libyana_card,
    request_topup,
)


def _user(request: Request) -> User:
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_STUDENT_API_ENABLED", False) is not True
    ):
        raise NotFound()
    user = request.user
    if (
        not isinstance(user, User)
        or not user.is_active
        or user.status != User.Status.ACTIVE
        or not user.is_email_verified
    ):
        raise NotFound()
    if user.policy_version != settings.ACCOUNT_POLICY_VERSION or user.policy_accepted_at is None:
        raise NotFound()
    return user


def _account(user: User) -> SubscriptionAccount | None:
    return SubscriptionAccount.objects.filter(
        primary_user=user,
        kind=SubscriptionAccount.Kind.INDIVIDUAL,
        status=SubscriptionAccount.Status.ACTIVE,
    ).first()


def _budget(request: Request, user: User) -> None:
    scopes = [
        ("wallet2_student", str(user.pk), "", 10),
        ("wallet2_source", "", client_ip(request) or "", 30),
    ]
    budgets = [
        AttemptBudget(
            scope,
            auth_attempt_fingerprint(scope=scope, identifier=identity, remote_address=ip),
            300,
            limit,
        )
        for scope, identity, ip, limit in scopes
    ]
    if reserve_attempts(budgets) is None:
        raise Throttled(wait=300)


class ActionSerializer(serializers.Serializer[Any]):
    action = serializers.ChoiceField(
        choices=(
            "redeem",
            "request_card",
            "night_purchase",
            "request",
            "cancel",
            "send_credit",
            "purchase",
            "renewal",
            "renewal_installments",
            "upgrade",
            "installments",
            "next_installment",
            "trial_conversion",
            "trial_installments",
            "consent_refund",
            "withdraw_refund_consent",
        )
    )
    recipient_code = serializers.RegexField(r"\ALW-[0-9A-F]{32}\Z", required=False)
    code = serializers.CharField(
        max_length=29, required=False, trim_whitespace=False, write_only=True
    )
    card_codes = serializers.ListField(
        child=serializers.RegexField(r"\A(?:[0-9]{13}|LK-[A-Z2-7]{26})\Z", trim_whitespace=False),
        min_length=1,
        max_length=5,
        required=False,
        write_only=True,
    )
    wallet_contribution_millimes = serializers.RegexField(r"^(0|[1-9][0-9]{0,17})$", required=False)
    channel = serializers.ChoiceField(choices=("libyana", "bank"), required=False)
    sender_phone = serializers.CharField(
        max_length=24, required=False, allow_blank=True, write_only=True
    )
    amount_millimes = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18, required=False)
    topup_id = serializers.UUIDField(required=False)
    night_mode = serializers.ChoiceField(
        choices=("new", "trial_conversion", "installments", "trial_installments"), required=False
    )
    plan_id = serializers.UUIDField(required=False)
    price_id = serializers.UUIDField(required=False)

    subscription_id = serializers.UUIDField(required=False)
    expected_revision = serializers.RegexField(r"^[1-9][0-9]{0,18}$", max_length=19, required=False)
    agreement_id = serializers.UUIDField(required=False)
    expected_number = serializers.IntegerField(min_value=2, required=False)
    schedule_millimes = serializers.ListField(
        child=serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18),
        min_length=2,
        max_length=24,
        required=False,
    )

    claim_id = serializers.UUIDField(required=False)
    approved_amount_minor = serializers.RegexField(
        r"^[1-9][0-9]{0,17}$", max_length=18, required=False
    )
    consent_to_wallet = serializers.BooleanField(required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        fields = {
            "redeem": {"code"},
            "request_card": {"code", "amount_millimes"},
            "night_purchase": {"plan_id", "price_id", "amount_millimes", "night_mode"},
            "request": {"channel", "amount_millimes"},
            "send_credit": {"recipient_code", "amount_millimes"},
            "cancel": {"topup_id"},
            "purchase": {"plan_id", "price_id", "amount_millimes"},
            "renewal": {
                "plan_id",
                "price_id",
                "amount_millimes",
                "subscription_id",
                "expected_revision",
            },
            "renewal_installments": {
                "plan_id",
                "price_id",
                "amount_millimes",
                "subscription_id",
                "expected_revision",
                "schedule_millimes",
            },
            "upgrade": {
                "plan_id",
                "price_id",
                "amount_millimes",
                "subscription_id",
                "expected_revision",
            },
            "trial_conversion": {
                "plan_id",
                "price_id",
                "amount_millimes",
                "subscription_id",
                "expected_revision",
            },
            "trial_installments": {
                "plan_id",
                "price_id",
                "amount_millimes",
                "subscription_id",
                "expected_revision",
                "schedule_millimes",
            },
            "installments": {"plan_id", "price_id", "amount_millimes", "schedule_millimes"},
            "next_installment": {"agreement_id", "expected_number", "amount_millimes"},
            "consent_refund": {"claim_id", "approved_amount_minor", "consent_to_wallet"},
            "withdraw_refund_consent": {"claim_id"},
        }
        allowed = fields[attrs["action"]] | {"action"}
        if attrs["action"] == "request" and "sender_phone" in attrs:
            allowed |= {"sender_phone"}
        if attrs["action"] == "night_purchase":
            if attrs.get("night_mode") in ("trial_conversion", "trial_installments"):
                allowed |= {"subscription_id", "expected_revision"}
            if attrs.get("night_mode") in ("installments", "trial_installments"):
                allowed.add("schedule_millimes")
        funding = {"card_codes", "wallet_contribution_millimes"}
        if set(attrs) & funding and attrs["action"] in {
            "purchase",
            "renewal",
            "renewal_installments",
            "upgrade",
            "installments",
            "trial_conversion",
            "trial_installments",
        }:
            allowed |= funding
        if set(attrs) != allowed:
            raise serializers.ValidationError("Invalid action fields.")
        if attrs["action"] == "consent_refund" and attrs["consent_to_wallet"] is not True:
            raise serializers.ValidationError("Explicit consent required.")
        return attrs


class WalletPrivateView(APIView):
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


class WalletOperationView(WalletPrivateView):
    def get(self, request: Request) -> Response:
        account = _account(_user(request))
        key = request.headers.get("Idempotency-Key", "")
        if account is None or not _KEY.fullmatch(key):
            raise NotFound()
        kind = request.query_params.get("kind")
        if kind == "peer_transfer" and peer_transfers_enabled():
            transfer = PeerTransfer.objects.filter(
                sender__account=account, idempotency_key=key
            ).first()
            if transfer is not None:
                return Response({"transfer_id": str(transfer.pk)})
        if kind == "topup":
            item = TransferTopup.objects.filter(account=account, idempotency_key=key).first()
            if item is not None:
                return Response({"topup_id": str(item.pk), "status": item.status})
        if kind == "payment":
            payment = Payment.objects.filter(
                account=account,
                idempotency_key=f"wallet2:{key}",
                method=Payment.Method.WALLET,
                status__in=(
                    Payment.Status.SUCCEEDED,
                    Payment.Status.PARTIALLY_REFUNDED,
                    Payment.Status.REFUNDED,
                ),
            ).first()
            if payment is not None:
                try:
                    result = _result(payment, account.pk, created=False)
                except (ValueError, ObjectDoesNotExist):
                    raise ValidationError(
                        {"detail": "Operation requires reconciliation."}
                    ) from None
                return Response(
                    {
                        "payment_id": str(result.payment_id),
                        "invoice_id": str(result.invoice_id),
                        "status": payment.status,
                    }
                )
        raise NotFound()


class WalletPilotView(WalletPrivateView):
    DEFAULT_PAGE_SIZE = 50
    MAX_PAGE_SIZE = 100

    def get(self, request: Request) -> Response:
        from platform_core.api.pagination import paginate_queryset, parse_limit_offset

        user = _user(request)
        account = _account(user)
        entries_limit, entries_offset = parse_limit_offset(
            request,
            default_limit=self.DEFAULT_PAGE_SIZE,
            max_limit=self.MAX_PAGE_SIZE,
            limit_param="entries_limit" if "entries_limit" in request.query_params else "limit",
            offset_param="entries_offset" if "entries_offset" in request.query_params else "offset",
        )
        topups_limit, topups_offset = parse_limit_offset(
            request,
            default_limit=self.DEFAULT_PAGE_SIZE,
            max_limit=self.MAX_PAGE_SIZE,
            limit_param="topups_limit" if "topups_limit" in request.query_params else "limit",
            offset_param="topups_offset" if "topups_offset" in request.query_params else "offset",
        )
        # Read top-up state before balance so a committed credit can never be
        # returned alongside a wallet balance read before that credit posted.
        if account:
            topups, topups_pagination = paginate_queryset(
                TransferTopup.objects.filter(account=account).order_by("-created_at", "-id"),
                limit=topups_limit,
                offset=topups_offset,
            )
        else:
            topups = []
            topups_pagination = {
                "limit": topups_limit,
                "offset": topups_offset,
                "has_more": False,
                "next_offset": None,
            }
        wallet = Wallet.objects.filter(account=account).first() if account else None
        if wallet:
            entries, entries_pagination = paginate_queryset(
                WalletEntry.objects.filter(wallet=wallet).order_by("-created_at", "-id"),
                limit=entries_limit,
                offset=entries_offset,
            )
        else:
            entries = []
            entries_pagination = {
                "limit": entries_limit,
                "offset": entries_offset,
                "has_more": False,
                "next_offset": None,
            }
        bank_enabled = bank_statements_enabled()
        demo_cards = getattr(settings, "WALLET2_LIBYANA_DEMO_CARDS_ENABLED", False) is True
        has_inactive_account = (
            account is None
            and SubscriptionAccount.objects.filter(
                primary_user=user,
                kind=SubscriptionAccount.Kind.INDIVIDUAL,
            ).exists()
        )
        can_purchase = bool(
            not has_inactive_account
            and getattr(settings, "WALLET2_CHECKOUT_ENABLED", False)
            and not (wallet and wallet.frozen)
        )
        peers_enabled = peer_transfers_enabled()
        receiving_phone = normalize_libyana_phone(
            get_configuration_value("wallet.libyana_receiving_phone")
        )
        can_libyana_transfer = bool(
            account
            and not (wallet and wallet.frozen)
            and receiving_phone
            and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
            and gateway_enabled()
            and (
                getattr(settings, "ENVIRONMENT", "") == "testing"
                or production_libyana_funding_environment()
                or getattr(settings, "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False) is True
            )
        )
        gateway_online = False
        if can_libyana_transfer:
            # Android's persisted periodic heartbeat has a 15-minute minimum
            # interval and can be deferred by power management.
            freshness = max(heartbeat_timeout(), timedelta(minutes=30))
            gateways = GatewayDevice.objects.filter(
                revoked_at=None,
                last_heartbeat_at__gte=timezone.now() - freshness,
            )
            if production_libyana_funding_environment() and receiving_phone:
                gateways = gateways.filter(recipient_digest=hash_recipient_phone(receiving_phone))
            if staging_test_auto_credit_configured():
                gateways = gateways.filter(
                    pk=str(getattr(settings, "LIBYANA_STAGING_SMS_TEST_DEVICE_ID", ""))
                )
            gateway_online = gateways.exists()
        refunds = []
        if account and getattr(settings, "WALLET2_REFUNDS_ENABLED", False) is True:
            for claim in RefundClaim.objects.filter(
                user=user,
                payment__account=account,
                payment__method="wallet",
                status="approved",
                remedy="refund",
                kind__in=("voluntary", "platform_error"),
            ).select_related("payment", "wallet_consent")[:50]:
                if not claim.approved_amount_minor:
                    continue
                try:
                    value = to_millimes(
                        claim.approved_amount_minor,
                        claim.payment.currency_exponent,
                        claim.payment.currency,
                    )
                except ValueError:
                    continue
                consent = getattr(claim, "wallet_consent", None)
                bank_selected = consent is not None and consent.bank_destination is not None
                refunds.append(
                    {
                        "id": str(claim.pk),
                        "approved_amount_minor": str(claim.approved_amount_minor),
                        "amount_millimes": str(value),
                        "bank_selected": bank_selected,
                        "consented": consent is not None
                        and consent.withdrawn_at is None
                        and not bank_selected,
                    }
                )
        if can_purchase:
            quotes, unavailable_reason = checkout_quotes_with_reason(user, account)
        else:
            quotes = []
            unavailable_reason = (
                "wallet_frozen"
                if (wallet and wallet.frozen)
                else "checkout_disabled"
                if not getattr(settings, "WALLET2_CHECKOUT_ENABLED", False)
                else "account_unavailable"
            )
        return Response(
            {
                **night_summary(account),
                "test_only": not wallet_production_environment(),
                "refund_claims": refunds,
                "bank_refunds_enabled": bank_refunds_enabled(),
                "wallet_code": f"LW-{account.pk.hex.upper()}"
                if account and peers_enabled
                else None,
                "can_send_credit": bool(wallet and not wallet.frozen and peers_enabled),
                "checkout_quotes": quotes,
                "checkout_unavailable_reason": unavailable_reason,
                "balance_millimes": str(wallet.balance_millimes if wallet else 0),
                "frozen": bool(wallet and wallet.frozen),
                "libyana_demo_cards_enabled": demo_cards,
                "can_request_libyana_card": bool(
                    (demo_cards or live_manual_cards_enabled())
                    and account
                    and not (wallet and wallet.frozen)
                    and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
                ),
                "checkout_codes_enabled": demo_cards,
                "can_redeem": bool(account and not (wallet and wallet.frozen)),
                "can_transfer": bool(
                    account
                    and not (wallet and wallet.frozen)
                    and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
                ),
                "can_libyana_transfer": can_libyana_transfer,
                "libyana_gateway_online": gateway_online,
                "can_cancel_topup": bool(
                    account and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
                ),
                "can_purchase": can_purchase,
                "entries": [
                    {
                        "id": str(e.pk),
                        "direction": e.direction,
                        "source": e.source,
                        "amount_millimes": str(e.amount_millimes),
                        "created_at": e.created_at.isoformat(),
                    }
                    for e in entries
                ],
                "entries_pagination": entries_pagination,
                "topups": [
                    {
                        "id": str(t.pk),
                        "channel": t.channel,
                        "status": t.status,
                        "approval_mode": t.approval_mode or None,
                        "auto_verify_expires_at": t.auto_verify_expires_at.isoformat()
                        if t.auto_verify_expires_at
                        else None,
                        "bank_intent_reference": str(t.pk)
                        if t.evidence_required or (bank_enabled and t.channel == "bank")
                        else None,
                        "amount_millimes": str(t.amount_millimes),
                        "created_at": t.created_at.isoformat(),
                    }
                    for t in topups
                ],
                "topups_pagination": topups_pagination,
            }
        )

    @sensitive_variables("data", "serializer", "request")
    def post(self, request: Request) -> Response:
        user = _user(request)
        _budget(request, user)
        account = _account(user)
        if account is None:
            if SubscriptionAccount.objects.filter(
                primary_user=user,
                kind=SubscriptionAccount.Kind.INDIVIDUAL,
            ).exists():
                raise NotFound()
            account = get_or_create_individual_account(user=user)
            if account.status != SubscriptionAccount.Status.ACTIVE:
                raise NotFound()
        serializer = ActionSerializer(data=request.data)
        if not serializer.is_valid():
            raise ValidationError({"detail": "Invalid wallet request."})
        data = serializer.validated_data
        if wallet_production_environment() and (
            (data["action"] == "request_card" and not live_manual_cards_enabled())
            or (
                data["action"] == "request"
                and data["channel"] != "bank"
                and not production_libyana_funding_environment()
            )
            or (data["action"] == "redeem" and not data["code"].startswith("LK-"))
            or data.get("card_codes")
            or "wallet_contribution_millimes" in data
        ):
            raise ValidationError("This funding method is not enabled for the live wallet.")
        key = request.headers.get("Idempotency-Key", "")
        try:
            if data["action"] == "send_credit":
                transfer = send_credit(
                    sender_account_id=account.pk,
                    recipient_account_id=UUID(data["recipient_code"][3:]),
                    user_id=user.pk,
                    amount=int(data["amount_millimes"]),
                    key=key,
                )
                return Response({"transfer_id": str(transfer.pk)})
            if data["action"] == "request_card":
                topup = request_libyana_card(
                    account_id=account.pk,
                    authenticated_user_id=user.pk,
                    code=data["code"],
                    amount_millimes=int(data["amount_millimes"]),
                    idempotency_key=key,
                )
                return Response(
                    {
                        "topup_id": str(topup.pk),
                        "status": topup.status,
                        "night_accepted": bool(
                            topup.night_expires_at
                            and topup.night_expires_at > timezone.now()
                            and topup.status == "pending"
                        ),
                    }
                )
            if data["action"] == "night_purchase":
                order = reserve_night_purchase(
                    account_id=account.pk,
                    user=user,
                    plan_id=data["plan_id"],
                    price_id=data["price_id"],
                    amount=int(data["amount_millimes"]),
                    mode=data["night_mode"],
                    key=key,
                    subscription_id=data.get("subscription_id"),
                    expected_revision=data.get("expected_revision"),
                    schedule_millimes=data.get("schedule_millimes"),
                )
                return Response(
                    {
                        "night_purchase_id": str(order.pk),
                        "status": order.status,
                        "expires_at": order.expires_at.isoformat(),
                    }
                )
            if data["action"] == "redeem":
                if getattr(settings, "ENVIRONMENT", "") != "testing" and len(data["code"]) == 13:
                    raise ValidationError({"detail": "Submit Libyana cards for manual review."})
                entry = redeem_prepaid_code(
                    account_id=account.pk, authenticated_user_id=user.pk, code=data["code"]
                )
                return Response({"entry_id": str(entry.pk)})
            if (
                data["action"] == "request"
                and data["channel"] == "libyana"
                and (
                    getattr(settings, "ENVIRONMENT", "") != "testing"
                    or get_configuration_value("wallet.libyana_receiving_phone")
                )
            ):
                with transaction.atomic():
                    config_entry = (
                        ConfigurationEntry.objects.select_for_update()
                        .filter(key="wallet.libyana_receiving_phone")
                        .first()
                    )
                    phone = normalize_libyana_phone(config_entry.value) if config_entry else None
                    if (
                        not phone
                        or not gateway_enabled()
                        or (
                            getattr(settings, "ENVIRONMENT", "") != "testing"
                            and not production_libyana_funding_environment()
                            and not getattr(
                                settings, "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False
                            )
                        )
                    ):
                        raise ValidationError({"detail": "Libyana transfers are unavailable."})
                    if (
                        not normalize_libyana_phone(data.get("sender_phone", ""))
                        or normalize_libyana_phone(data["sender_phone"]) == phone
                    ):
                        raise ValidationError(
                            {
                                "detail": (
                                    "Enter a valid sender number different "
                                    "from the receiving number."
                                )
                            }
                        )
                    topup = request_topup(
                        account_id=account.pk,
                        authenticated_user_id=user.pk,
                        channel="libyana",
                        amount_millimes=int(data["amount_millimes"]),
                        idempotency_key=key,
                        sender_phone=data["sender_phone"],
                    )
                    expires = topup.auto_verify_expires_at
                    active = (
                        topup.status == TransferTopup.Status.PENDING
                        and expires is not None
                        and expires > timezone.now()
                    )
                    return Response(
                        {
                            "topup_id": str(topup.pk),
                            "status": topup.status,
                            "auto_verify_expires_at": expires.isoformat() if expires else None,
                            "receiving_phone": phone if active else None,
                        }
                    )
            if data["action"] == "request":
                topup = request_topup(
                    account_id=account.pk,
                    authenticated_user_id=user.pk,
                    channel=data["channel"],
                    amount_millimes=int(data["amount_millimes"]),
                    idempotency_key=key,
                    sender_phone=data.get("sender_phone", ""),
                )
                return Response({"topup_id": str(topup.pk), "status": topup.status})
            if data["action"] == "cancel":
                topup = cancel_topup(
                    account_id=account.pk, authenticated_user_id=user.pk, topup_id=data["topup_id"]
                )
                return Response({"topup_id": str(topup.pk), "status": topup.status})
            if data["action"] == "consent_refund":
                consent = consent_to_wallet_refund(
                    claim_id=data["claim_id"],
                    authenticated_user_id=user.pk,
                    approved_amount_minor=int(data["approved_amount_minor"]),
                )
                return Response({"claim_id": str(consent.claim_id), "accepted": True})
            if data["action"] == "withdraw_refund_consent":
                withdraw_wallet_refund_consent(
                    claim_id=data["claim_id"], authenticated_user_id=user.pk
                )
                return Response({"claim_id": str(data["claim_id"]), "accepted": False})
            if data["action"] == "next_installment":
                result = pay_next_installment(
                    authenticated_user_id=user.pk,
                    agreement_id=data["agreement_id"],
                    expected_number=data["expected_number"],
                    quoted_millimes=int(data["amount_millimes"]),
                    idempotency_key=key,
                )
            else:
                trial = data["action"] in ("trial_conversion", "trial_installments")
                result = purchase_subscription(
                    authenticated_user_id=user.pk,
                    plan_id=data["plan_id"],
                    quoted_price_id=data["price_id"],
                    quoted_millimes=int(data["amount_millimes"]),
                    idempotency_key=key,
                    renewal_subscription_id=None if trial else data.get("subscription_id"),
                    trial_subscription_id=data["subscription_id"] if trial else None,
                    expected_revision=int(data["expected_revision"])
                    if "expected_revision" in data
                    else None,
                    upgrade=data["action"] == "upgrade",
                    pay_in_installments=data["action"]
                    in ("installments", "trial_installments", "renewal_installments"),
                    expected_schedule_millimes=data.get("schedule_millimes"),
                    card_codes=tuple(data.get("card_codes", ())),
                    wallet_contribution=int(data["wallet_contribution_millimes"])
                    if "wallet_contribution_millimes" in data
                    else None,
                )
            invoice = Invoice.objects.get(pk=result.invoice_id)
            return Response(
                {
                    "payment_id": str(result.payment_id),
                    "invoice_id": str(result.invoice_id),
                    "invoice_number": invoice.number,
                    "subscription_id": str(result.subscription_id),
                    "created": result.created,
                }
            )
        except (ValueError, ObjectDoesNotExist):
            # Do not echo secret codes, raw exception text or other users' records.
            raise ValidationError(
                {"detail": "Wallet request unavailable. Check the current balance and eligibility."}
            ) from None
