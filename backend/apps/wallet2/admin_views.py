"""Bounded, test-only financial console; no direct balance editing."""

import csv
from collections.abc import Iterable
from datetime import timedelta
from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.db.models import Count, OuterRef, Q, QuerySet, Subquery, Sum
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied, Throttled, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.rate_limits import AttemptBudget, reserve_attempts
from apps.accounts.services import auth_attempt_fingerprint
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.refunds.models import RefundClaim
from apps.system_configuration.models import ConfigurationEntry
from apps.system_configuration.services import update_configuration
from platform_core.wallet_environment import (
    wallet_financial_environment,
    wallet_production_environment,
)

from .accounting import accounting_enabled, accounting_snapshot
from .bank_refunds import bank_refunds_enabled
from .checkout import to_millimes
from .gateway import gateway_enabled, heartbeat_timeout
from .issuance import approve_funding, issue_voucher, request_funding
from .libyana_autopay import (
    get_autopay_switch_state,
    set_autopay_emergency_switch,
    sync_libyana_topup_telegram_resolved,
)
from .models import (
    BankRefundEvidence,
    GatewayDevice,
    GatewayObservation,
    PrepaidCode,
    ProviderSettlement,
    TransferTopup,
    VoucherBatch,
    VoucherFunding,
    Wallet,
    WalletEntry,
    WalletRestrictionEvent,
)
from .night_mode import state as night_state
from .night_mode import toggle as toggle_night
from .refunds import complete_wallet_refund
from .settlements import (
    bank_review_rows,
    bank_statements_enabled,
    carrier_review_rows,
    unclaimed_bank_credits,
)
from .transfers import (
    approve_libyana_topup_telegram,
    approve_transfer,
    live_manual_cards_enabled,
    reject_libyana_topup_telegram,
    reveal_libyana_card,
    review_transfer,
)
from .voucher_batches import (
    MAX_BATCH_QUANTITY,
    approve_batch,
    issue_batch,
    request_batch,
    voucher_batches_enabled,
)
from .wallet_restrictions import wallet_restrictions_enabled


def operator(request: Request, *, write: bool = False) -> User:
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_ADMIN_API_ENABLED", False) is not True
    ):
        raise NotFound()
    user = request.user
    if not isinstance(user, User) or not user.is_active or user.status != User.Status.ACTIVE:
        raise PermissionDenied()
    if not has_operational_capability(user, "payments.view"):
        raise PermissionDenied()
    if write and not has_operational_capability(user, "payments.manage"):
        raise PermissionDenied()
    return user


def total(queryset: QuerySet[Any], field: str) -> str:
    return str(queryset.aggregate(amount=Sum(field))["amount"] or 0)


def no_store(data: dict[str, Any]) -> Response:
    response = Response(data)
    response["Cache-Control"] = "no-store, private"
    return response


def _topup_statement_details(
    topup: TransferTopup, *, can_manage: bool, bank_enabled: bool
) -> dict[str, Any]:
    if topup.carrier_evidence_required:
        ambiguous = bool(getattr(topup, "carrier_ambiguous", False))
        reference = getattr(topup, "carrier_match", None)
        required = True
    else:
        bank_intent = bank_enabled and topup.channel == "bank"
        ambiguous = bank_intent and bool(getattr(topup, "evidence_ambiguous", False))
        reference = getattr(topup, "evidence_match", None) if bank_intent else None
        required = topup.evidence_required or bank_intent
    return {
        "statement_required": required,
        "statement_reference": reference if can_manage and not ambiguous else None,
        "statement_ambiguous": ambiguous,
    }


class AdminActionSerializer(serializers.Serializer[Any]):
    action = serializers.ChoiceField(
        choices=(
            "reveal_card",
            "confirm_night_card",
            "review_card",
            "reject_card",
            "review_transfer",
            "approve_transfer",
            "request_funding",
            "approve_funding",
            "issue_voucher",
            "complete_refund",
            "request_batch",
            "approve_batch",
            "issue_batch",
        )
    )
    topup_id = serializers.UUIDField(required=False)
    funding_id = serializers.UUIDField(required=False)
    batch_id = serializers.UUIDField(required=False)
    quantity = serializers.IntegerField(min_value=1, max_value=MAX_BATCH_QUANTITY, required=False)
    reference = serializers.RegexField(
        r"^[a-z0-9][a-z0-9:._/-]{0,159}$", max_length=160, required=False
    )
    amount_millimes = serializers.RegexField(r"^[1-9][0-9]{0,17}$", max_length=18, required=False)
    claim_id = serializers.UUIDField(required=False)
    reason = serializers.CharField(min_length=8, max_length=1000, required=False)
    attested = serializers.BooleanField(required=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        required = {
            "reveal_card": {"topup_id"},
            "confirm_night_card": {"topup_id"},
            "review_card": {"topup_id", "amount_millimes"},
            "reject_card": {"topup_id", "reason"},
            "review_transfer": {"topup_id", "reference", "amount_millimes"},
            "approve_transfer": {"topup_id"},
            "request_funding": {"reference", "amount_millimes"},
            "approve_funding": {"funding_id"},
            "issue_voucher": {"funding_id"},
            "complete_refund": {"claim_id", "reason"},
            "request_batch": {"reference", "amount_millimes", "quantity"},
            "approve_batch": {"batch_id"},
            "issue_batch": {"batch_id"},
        }
        if attrs["attested"] is not True or set(attrs) != required[attrs["action"]] | {
            "action",
            "attested",
        }:
            raise serializers.ValidationError("Explicit review confirmation required.")
        return attrs


class GatewaySwitchSerializer(serializers.Serializer[Any]):
    action = serializers.ChoiceField(choices=("toggle_autopay", "toggle_night"))
    enabled = serializers.BooleanField(required=True)
    reason = serializers.CharField(min_length=8, max_length=300, required=True)
    attested = serializers.BooleanField(required=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["attested"] is not True:
            raise serializers.ValidationError("Explicit confirmation required.")
        return attrs


class GatewayRecipientSerializer(serializers.Serializer[Any]):
    action = serializers.ChoiceField(choices=("set_receiving_phone",))
    receiving_phone = serializers.RegexField(
        r"\A(?:09[24][0-9]{7})?\Z", allow_blank=True, max_length=10
    )
    expected_version = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(min_length=8, max_length=300)
    attested = serializers.BooleanField()

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["attested"] is not True:
            raise serializers.ValidationError("Explicit confirmation required.")
        return attrs


def receiving_phone_state() -> dict[str, Any]:
    entry = ConfigurationEntry.objects.filter(key="wallet.libyana_receiving_phone").first()
    return {"phone": entry.value if entry else "", "version": entry.version if entry else 1}


class WalletAdminPrivateView(APIView):
    permission_classes = [IsAuthenticated]

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store, private"
        return response


class WalletAccountingView(WalletAdminPrivateView):
    def get(self, request: Request) -> Response | HttpResponse:
        user = operator(request)
        if not accounting_enabled():
            raise NotFound()
        csv_requested = request.query_params.get("download") == "csv"
        can_export = has_operational_capability(user, "reports.export")
        if csv_requested and not can_export:
            raise PermissionDenied()
        snapshot = accounting_snapshot()
        if csv_requested:
            response = HttpResponse(content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = 'attachment; filename="lockin-trial-balance-lyd.csv"'
            writer = csv.writer(response)
            writer.writerow(("account", "debit_millimes", "credit_millimes"))
            writer.writerows(
                (row.code, row.debit_millimes, row.credit_millimes)
                for row in snapshot.trial_balance
            )
            return response
        return no_store(
            {
                "currency": "LYD",
                "reconciled": snapshot.reconciled,
                "can_export": can_export,
                "unaccounted_wallet_entries": snapshot.unaccounted_wallet_entries,
                "unaccounted_issued_vouchers": snapshot.unaccounted_issued_vouchers,
                "wallet_difference_millimes": str(snapshot.wallet_difference_millimes),
                "voucher_difference_millimes": str(snapshot.voucher_difference_millimes),
                "trial_balance": [
                    {
                        "code": row.code,
                        "debit_millimes": str(row.debit_millimes),
                        "credit_millimes": str(row.credit_millimes),
                    }
                    for row in snapshot.trial_balance
                ],
            }
        )


class WalletGatewayReviewView(WalletAdminPrivateView):
    def get(self, request: Request) -> Response:
        user = operator(request)
        if not gateway_enabled():
            raise NotFound()
        now = timezone.now()
        offline_before = now - heartbeat_timeout()
        devices = GatewayDevice.objects.order_by("label", "id")[:50]
        observations = GatewayObservation.objects.order_by("-received_at", "-id")
        state = request.query_params.get("state", "")
        if state:
            if state not in GatewayObservation.State.values:
                raise ValidationError({"state": "Unknown observation state."})
            observations = observations.filter(state=state)
        identifier = request.query_params.get("q", "").strip()
        if identifier:
            try:
                observation_id = UUID(identifier)
            except ValueError:
                raise ValidationError({"q": "An event or device UUID is required."}) from None
            observations = observations.filter(
                Q(event_id=observation_id) | Q(device_id=observation_id)
            )
        reviews = observations.exclude(state=GatewayObservation.State.TEST)[:50]
        tests = observations.filter(state=GatewayObservation.State.TEST)[:15]

        libyana_topups = (
            TransferTopup.objects.filter(channel=TransferTopup.Channel.LIBYANA)
            .select_related("account__primary_user", "night_purchase")
            .order_by("-created_at", "-id")
        )
        pending_payments = libyana_topups.filter(
            status__in=(TransferTopup.Status.PENDING, TransferTopup.Status.REVIEW)
        )[:50]
        auto_approved = libyana_topups.filter(
            status=TransferTopup.Status.CREDITED,
            approval_mode=TransferTopup.ApprovalMode.AUTOMATIC,
        )[:50]
        manual_approved = libyana_topups.filter(
            status=TransferTopup.Status.CREDITED,
            approval_mode__in=(
                "",
                TransferTopup.ApprovalMode.MANUAL,
                TransferTopup.ApprovalMode.TELEGRAM,
            ),
        )[:50]

        gateway_errors = AuditRecord.objects.filter(
            domain="wallet2", action="wallet3.gateway_device_error"
        ).order_by("-occurred_at", "-id")[:50]

        audit_history = (
            AuditRecord.objects.filter(domain="wallet2").order_by("-occurred_at", "-id")[:50]
            if has_operational_capability(user, "audit.view")
            else []
        )

        def rows(items: Iterable[GatewayObservation]) -> list[dict[str, Any]]:
            return [
                {
                    "event_id": str(item.event_id),
                    "device_id": str(item.device_id),
                    "state": item.state,
                    "amount_millimes": str(item.amount_millimes),
                    "received_at": item.received_at,
                    "carrier_reference": item.carrier_reference or None,
                }
                for item in items
            ]

        def payment_rows(items: Iterable[TransferTopup]) -> list[dict[str, Any]]:
            return [
                {
                    "id": str(t.pk),
                    "name": t.account.display_name,
                    "status": t.status,
                    "approval_mode": t.approval_mode or "manual",
                    "is_card": bool(t.card_digest),
                    "night_card": t.night_expires_at is not None,
                    "username": t.account.primary_user.username if t.account.primary_user else "",
                    "night_purchase_status": t.night_purchase.status if t.night_purchase else None,
                    "night_direct_confirm": bool(
                        t.night_expires_at and live_manual_cards_enabled()
                    ),
                    "reviewed_by": str(t.reviewed_by_id) if t.reviewed_by_id else None,
                    "owner_id": str(t.account.primary_user_id),
                    "amount_millimes": str(t.amount_millimes),
                    "created_at": t.created_at.isoformat(),
                    "auto_verify_expires_at": (
                        t.auto_verify_expires_at.isoformat() if t.auto_verify_expires_at else None
                    ),
                    "within_auto_window": bool(
                        t.status == TransferTopup.Status.PENDING
                        and t.auto_verify_expires_at
                        and t.auto_verify_expires_at >= now
                    ),
                }
                for t in items
            ]

        return no_store(
            {
                "can_manage": has_operational_capability(user, "payments.manage"),
                "autopay_switch": get_autopay_switch_state(),
                "night_mode": {**night_state(), "can_toggle": user.is_superuser},
                "receiving_phone": receiving_phone_state(),
                "actor_id": str(user.pk),
                "devices": [
                    {
                        "id": str(device.pk),
                        "label": device.label,
                        "status": (
                            "revoked"
                            if device.revoked_at
                            else "online"
                            if device.last_heartbeat_at
                            and device.last_heartbeat_at >= offline_before
                            else "offline"
                        ),
                        "last_heartbeat_at": device.last_heartbeat_at,
                        "last_error_at": device.last_error_at,
                        "last_error_code": device.last_error_code or None,
                    }
                    for device in devices
                ],
                "observations": rows(reviews),
                "test_observations": rows(tests),
                "pending_payments": payment_rows(pending_payments),
                "auto_approved_payments": payment_rows(auto_approved),
                "manual_approved_payments": payment_rows(manual_approved),
                "gateway_errors": [
                    {
                        "id": str(e.pk),
                        "device_id": e.target_id,
                        "code": e.reason,
                        "occurred_at": e.occurred_at.isoformat(),
                    }
                    for e in gateway_errors
                ],
                "audit_history": [
                    {
                        "id": str(a.pk),
                        "action": a.action,
                        "target_id": a.target_id,
                        "reason": a.reason,
                        "occurred_at": a.occurred_at.isoformat(),
                    }
                    for a in audit_history
                ],
                "last_seven_days": dict(
                    GatewayObservation.objects.filter(received_at__gte=now - timedelta(days=7))
                    .order_by()
                    .values("state")
                    .annotate(total=Count("pk"))
                    .values_list("state", "total")
                ),
            }
        )

    def post(self, request: Request) -> Response:
        user = operator(request, write=True)
        if not gateway_enabled():
            raise NotFound()
        scope = "wallet2_gateway_switch"
        key_hash = auth_attempt_fingerprint(scope=scope, identifier=str(user.pk), remote_address="")
        if reserve_attempts([AttemptBudget(scope, key_hash, 300, 20)]) is None:
            raise Throttled(wait=300)
        if request.data.get("action") == "set_receiving_phone":
            recipient_serializer = GatewayRecipientSerializer(data=request.data)
            recipient_serializer.is_valid(raise_exception=True)
            data = recipient_serializer.validated_data
            try:
                update_configuration(
                    key="wallet.libyana_receiving_phone",
                    value=data["receiving_phone"],
                    expected_version=data["expected_version"],
                    actor=user,
                    reason=data["reason"],
                    source="wallet2.admin_panel",
                )
            except ValueError as error:
                raise ValidationError({"detail": str(error)}) from None
            return no_store({"receiving_phone": receiving_phone_state()})
        switch_serializer = GatewaySwitchSerializer(data=request.data)
        if not switch_serializer.is_valid():
            raise ValidationError({"detail": "Invalid emergency switch action."})
        d = switch_serializer.validated_data
        try:
            if d["action"] == "toggle_night":
                return no_store({"night_mode": toggle_night(actor=user, enabled=d["enabled"])})
            state = set_autopay_emergency_switch(
                actor=user,
                enabled=d["enabled"],
                reason=d["reason"],
            )
        except ValueError as error:
            raise ValidationError({"detail": str(error)}) from None
        return no_store({"autopay_switch": state})


class WalletAdminPilotView(WalletAdminPrivateView):
    def get(self, request: Request) -> Response:
        user = operator(request)
        can_manage = has_operational_capability(user, "payments.manage")
        wallets = Wallet.objects.all()
        entries = WalletEntry.objects.all()
        pending = TransferTopup.objects.filter(status__in=("pending", "review"))
        bank_enabled = bank_statements_enabled()
        topups = pending.select_related("account").order_by("created_at", "id")
        if bank_enabled:
            topups = bank_review_rows(topups)
        if wallet_production_environment():
            topups = carrier_review_rows(topups)
        credits = (
            unclaimed_bank_credits().order_by("-received_at", "reference")[:50]
            if bank_enabled and can_manage
            else []
        )
        batches_enabled = voucher_batches_enabled()
        batches = VoucherBatch.objects.annotate(
            redeemed=Count("fundings", filter=Q(fundings__voucher__redeemed_entry__isnull=False)),
        ).order_by("-created_at", "-id")[:50]
        batch_receipts = (
            ProviderSettlement.objects.filter(
                provider="bank",
                purpose="voucher_batch",
                voucherbatch__isnull=True,
            ).order_by("-received_at", "reference")[:50]
            if batches_enabled and can_manage
            else []
        )
        codes = PrepaidCode.objects.all()
        available_codes = codes.filter(redeemed_entry__isnull=True, revoked_at__isnull=True)
        # Liability components are deliberately separate from purchase debits.
        # These are diagnostic counters, not recognized revenue or a trial balance.
        query = request.query_params.get("q", "").strip()[:100]
        wallet_rows = wallets
        if query:
            wallet_rows = wallet_rows.filter(
                Q(account__display_name__icontains=query)
                | Q(account__primary_user__email__icontains=query)
            )
        restriction_enabled = wallet_restrictions_enabled()
        last_restriction = WalletRestrictionEvent.objects.filter(
            wallet_id=OuterRef("pk"),
            revision=OuterRef("restriction_revision"),
        )
        wallet_rows = wallet_rows.annotate(
            restriction_kind=Subquery(last_restriction.values("kind")[:1]),
            restriction_actor=Subquery(last_restriction.values("actor_id")[:1]),
        )
        refund_rows = []
        if getattr(settings, "WALLET2_REFUNDS_ENABLED", False) is True:
            debits = (
                BankRefundEvidence.objects.filter(claim_id=OuterRef("pk"))
                .order_by()
                .values("claim_id")
                .annotate(debit_count=Count("pk"))
                .values("debit_count")
            )
            claims = (
                RefundClaim.objects.filter(
                    payment__method="wallet",
                    status="approved",
                    remedy="refund",
                    kind__in=("voluntary", "platform_error"),
                    wallet_consent__isnull=False,
                    wallet_consent__withdrawn_at__isnull=True,
                )
                .select_related("payment", "user", "wallet_consent")
                .annotate(bank_debit_count=Subquery(debits))
            )
            for claim in claims[:50]:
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
                refund_rows.append(
                    {
                        "id": str(claim.pk),
                        "name": claim.user.full_name,
                        "amount_millimes": str(value),
                        "owner_id": str(claim.user_id),
                        "reviewer_id": str(claim.reviewed_by_id) if claim.reviewed_by_id else None,
                        "bank_selected": claim.wallet_consent.bank_destination is not None,
                        "bank_evidence_complete": isinstance(claim.allocations, list)
                        and bool(claim.allocations)
                        and claim.bank_debit_count == len(claim.allocations),
                    }
                )
        return no_store(
            {
                "test_only": not wallet_production_environment(),
                "accounting_enabled": accounting_enabled(),
                "gateway_enabled": gateway_enabled(),
                "bank_statements_enabled": bank_enabled,
                "bank_refunds_enabled": bank_refunds_enabled(),
                "voucher_batches_enabled": batches_enabled,
                "can_restrict_wallets": restriction_enabled
                and has_operational_capability(user, Capability.WALLET_RESTRICT),
                "can_release_wallets": restriction_enabled
                and has_operational_capability(user, Capability.WALLET_RELEASE),
                "batch_funding_receipts": [
                    {"reference": item.reference, "amount_millimes": str(item.amount_millimes)}
                    for item in batch_receipts
                ],
                "voucher_batches": [
                    {
                        "id": str(batch.pk),
                        "amount_millimes": str(batch.amount_millimes),
                        "quantity": batch.quantity,
                        "redeemed": batch.redeemed,
                        "requested_by": str(batch.requested_by_id),
                        "approved": batch.approved_at is not None,
                        "issued": batch.issued_at is not None,
                        "issued_at": batch.issued_at,
                        "reference": batch.provider_receipt_id if can_manage else None,
                    }
                    for batch in batches
                ],
                "unclaimed_bank_credits": [
                    {
                        "reference": row.reference,
                        "intent_reference": str(row.intent_reference)
                        if row.intent_reference
                        else None,
                        "amount_millimes": str(row.amount_millimes),
                        "occurred_at": row.occurred_at,
                    }
                    for row in credits
                ],
                "refund_claims": refund_rows,
                "actor_id": str(user.pk),
                "can_manage": can_manage,
                "transfers_enabled": getattr(settings, "WALLET2_TRANSFERS_ENABLED", False) is True,
                "issuance_enabled": not wallet_production_environment()
                and getattr(settings, "WALLET2_ISSUANCE_ENABLED", False) is True,
                "metrics": {
                    "wallet_count": wallets.count(),
                    "frozen_count": wallets.filter(frozen=True).count(),
                    "wallet_balance_millimes": total(wallets, "balance_millimes"),
                    "unredeemed_voucher_face_value_millimes": total(
                        available_codes, "amount_millimes"
                    ),
                    "purchase_debits_millimes": total(
                        entries.filter(source="purchase", direction="debit"), "amount_millimes"
                    ),
                    "pending_count": pending.count(),
                },
                "wallets": [
                    {
                        "id": str(w.pk),
                        "account_id": str(w.account_id),
                        "name": w.account.display_name,
                        "balance_millimes": str(w.balance_millimes),
                        "frozen": w.frozen,
                        "restriction_revision": str(w.restriction_revision),
                        "restriction_status": w.restriction_kind,
                        "restriction_requester": str(w.restriction_actor)
                        if w.restriction_kind == "request_release"
                        else None,
                        "owner_id": str(w.account.primary_user_id) if restriction_enabled else None,
                    }
                    for w in wallet_rows.select_related("account").order_by("-created_at", "-id")[
                        :50
                    ]
                ],
                "topups": [
                    {
                        "id": str(t.pk),
                        "account_id": str(t.account_id),
                        "owner_id": str(t.account.primary_user_id),
                        "name": t.account.display_name,
                        "channel": t.channel,
                        "is_card": bool(t.card_digest),
                        "status": t.status,
                        "amount_millimes": str(t.amount_millimes),
                        "reviewed_by": str(t.reviewed_by_id) if t.reviewed_by_id else None,
                        "reference": t.settlement_id if can_manage else None,
                        **_topup_statement_details(
                            t, can_manage=can_manage, bank_enabled=bank_enabled
                        ),
                        "created_at": t.created_at.isoformat(),
                    }
                    for t in topups[:50]
                ],
                "fundings": [
                    {
                        "id": str(f.pk),
                        "amount_millimes": str(f.amount_millimes),
                        "requested_by": str(f.requested_by_id),
                        "approved": f.approved_at is not None,
                        "issued": f.voucher_id is not None,
                        "reference": f.reference if can_manage else None,
                        "created_at": f.created_at.isoformat(),
                    }
                    for f in VoucherFunding.objects.filter(batch__isnull=True).order_by(
                        "-created_at", "-id"
                    )[:50]
                ],
                "entries": [
                    {
                        "id": str(e.pk),
                        "account_id": str(e.wallet.account_id),
                        "source": e.source,
                        "direction": e.direction,
                        "amount_millimes": str(e.amount_millimes),
                        "created_at": e.created_at.isoformat(),
                    }
                    for e in entries.select_related("wallet").order_by("-created_at", "-id")[:50]
                ],
                "audit": [
                    {
                        "id": str(a.pk),
                        "action": a.action,
                        "target_id": a.target_id,
                        "occurred_at": a.occurred_at.isoformat(),
                    }
                    for a in AuditRecord.objects.filter(domain="wallet2").order_by(
                        "-occurred_at", "-id"
                    )[:50]
                ]
                if has_operational_capability(user, "audit.view")
                else [],
            }
        )

    @sensitive_variables("issued", "code")
    def post(self, request: Request) -> Response:
        user = operator(request, write=True)
        scope = "wallet2_admin"
        key_hash = auth_attempt_fingerprint(scope=scope, identifier=str(user.pk), remote_address="")
        if reserve_attempts([AttemptBudget(scope, key_hash, 300, 20)]) is None:
            raise Throttled(wait=300)
        serializer = AdminActionSerializer(data=request.data)
        if not serializer.is_valid():
            raise ValidationError({"detail": "Invalid financial action."})
        d = serializer.validated_data
        live_card_actions = ("reveal_card", "review_card", "reject_card", "confirm_night_card")
        live_card_allowed = d["action"] in live_card_actions and live_manual_cards_enabled()
        if (
            wallet_production_environment()
            and not live_card_allowed
            and d["action"]
            not in (
                "complete_refund",
                "review_transfer",
                "approve_transfer",
                "request_batch",
                "approve_batch",
                "issue_batch",
            )
        ):
            raise ValidationError("This funding action is not enabled for the live wallet.")
        try:
            if d["action"] == "complete_refund":
                entry = complete_wallet_refund(
                    claim_id=d["claim_id"], actor_id=user.pk, reason=d["reason"]
                )
                return no_store({"entry_id": str(entry.pk)})
            if d["action"] == "confirm_night_card":
                if (
                    not live_card_allowed
                    or not TransferTopup.objects.filter(
                        pk=d["topup_id"], night_expires_at__isnull=False
                    ).exists()
                ):
                    raise ValidationError("Night card unavailable.")
                item, changed = approve_libyana_topup_telegram(
                    actor_id=user.pk,
                    topup_id=d["topup_id"],
                    reason="Operator confirmed redemption and exact face value.",
                    source="wallet2.admin_panel",
                )
                if changed:
                    transaction.on_commit(
                        lambda: sync_libyana_topup_telegram_resolved(
                            topup_id=item.pk, outcome="approve", reviewer=user.username or ""
                        ),
                        robust=True,
                    )
                return no_store({"id": str(item.pk), "status": item.status})
            if d["action"] == "reveal_card":
                code = reveal_libyana_card(actor_id=user.pk, topup_id=d["topup_id"])
                return no_store({"code": code})
            if d["action"] in ("review_card", "reject_card"):
                card = TransferTopup.objects.filter(
                    pk=d["topup_id"], card_digest__isnull=False
                ).first()
                if card is None:
                    raise ValidationError({"detail": "Card request unavailable."})
                if d["action"] == "review_card":
                    item = review_transfer(
                        actor_id=user.pk,
                        topup_id=card.pk,
                        reference=f"libyana:card:{card.card_digest}",
                        confirmed_amount_millimes=int(d["amount_millimes"]),
                    )
                    return no_store({"id": str(item.pk), "status": item.status})
                if card.account.primary_user_id == user.pk:
                    raise ValidationError({"detail": "Cannot review your own request."})
                item, changed = reject_libyana_topup_telegram(
                    actor_id=user.pk,
                    topup_id=card.pk,
                    reason=d["reason"],
                    source="wallet2.admin_panel",
                )
                if changed:
                    transaction.on_commit(
                        lambda: sync_libyana_topup_telegram_resolved(
                            topup_id=item.pk, outcome="reject", reviewer=user.username or ""
                        ),
                        robust=True,
                    )
                return no_store({"id": str(item.pk), "status": item.status})
            if d["action"] == "review_transfer":
                item = review_transfer(
                    actor_id=user.pk,
                    topup_id=d["topup_id"],
                    reference=d["reference"],
                    confirmed_amount_millimes=int(d["amount_millimes"]),
                )
                return no_store({"id": str(item.pk), "status": item.status})
            if d["action"] == "approve_transfer":
                approved_entry = approve_transfer(actor_id=user.pk, topup_id=d["topup_id"])
                return no_store({"entry_id": str(approved_entry.pk)})
            if d["action"] == "request_funding":
                funding = request_funding(
                    actor_id=user.pk,
                    reference=d["reference"],
                    amount_millimes=int(d["amount_millimes"]),
                )
                return no_store({"id": str(funding.pk)})
            if d["action"] == "approve_funding":
                funding = approve_funding(actor_id=user.pk, funding_id=d["funding_id"])
                return no_store({"id": str(funding.pk), "approved": True})
            if d["action"] == "request_batch":
                batch = request_batch(
                    actor_id=user.pk,
                    reference=d["reference"],
                    amount_millimes=int(d["amount_millimes"]),
                    quantity=d["quantity"],
                )
                return no_store({"id": str(batch.pk)})
            if d["action"] == "approve_batch":
                batch = approve_batch(actor_id=user.pk, batch_id=d["batch_id"])
                return no_store({"id": str(batch.pk), "approved": True})
            if d["action"] == "issue_batch":
                issued = issue_batch(actor_id=user.pk, batch_id=d["batch_id"])
                return no_store(
                    {
                        "batch_id": str(issued.batch_id),
                        "quantity": issued.quantity,
                        "issued": True,
                        "codes": [voucher.code for voucher in issued.vouchers],
                    }
                )
            voucher = issue_voucher(actor_id=user.pk, funding_id=d["funding_id"])
            # One-time disclosure; never returned by GET or logged here.
            return no_store({"voucher_id": str(voucher.voucher_id), "code": voucher.code})
        except (ValueError, ObjectDoesNotExist):
            raise ValidationError(
                {"detail": "Action unavailable. Refresh and verify review state."}
            ) from None
