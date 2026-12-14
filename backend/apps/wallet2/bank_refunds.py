"""Reconcile signed external settlement of approved wallet-origin refunds."""

from uuid import UUID

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.services import record_audit
from apps.refunds.models import RefundClaim
from apps.refunds.wallet_claims import (
    apply_wallet_refund_access,
    wallet_refund_access,
    wallet_refunds_enabled,
)

from .accounting import accounting_enabled
from .ledger import assert_wallet_reconciled
from .models import BankRefundEvidence, Wallet, WalletRefundConsent
from .notifications import notify_wallet
from .refunds import _allocations, _lock_claim, _settle_allocation, _verified_claim_owner
from .services import WalletUnavailable


def bank_refunds_enabled() -> bool:
    return (
        wallet_refunds_enabled()
        and accounting_enabled()
        and connection.vendor == "postgresql"
        and getattr(settings, "WALLET3_BANK_REFUNDS_ENABLED", False) is True
    )


@transaction.atomic
def select_bank_refund(
    *, claim_id: UUID, user_id: UUID, approved_amount_minor: int, destination: UUID
) -> WalletRefundConsent:
    if not bank_refunds_enabled():
        raise WalletUnavailable("Bank refund settlement is disabled.")
    _, subscription, claim, payment = _lock_claim(claim_id, owner_id=user_id)
    user = _verified_claim_owner(claim, user_id)
    if (
        claim.status not in (RefundClaim.Status.APPROVED, RefundClaim.Status.COMPLETED)
        or type(approved_amount_minor) is not int
        or approved_amount_minor != claim.approved_amount_minor
        or not isinstance(destination, UUID)
        or destination.version != 4
    ):
        raise WalletUnavailable("Approved claim or bank destination unavailable.")
    _allocations(claim, payment)
    consent = WalletRefundConsent.objects.filter(claim=claim).first()
    if consent is not None and consent.bank_destination is not None:
        if (consent.bank_destination, consent.amount_minor, consent.user_id) == (
            destination,
            approved_amount_minor,
            user_id,
        ):
            return consent
        raise WalletUnavailable("The bank destination is already designated.")
    if claim.status != RefundClaim.Status.APPROVED:
        raise WalletUnavailable("Claim is already settled.")
    wallet_refund_access(claim=claim, subscription=subscription)
    if consent is None:
        consent = WalletRefundConsent.objects.create(
            claim=claim,
            user=user,
            amount_minor=approved_amount_minor,
            bank_destination=destination,
        )
    elif (
        consent.withdrawn_at is not None
        and consent.user_id == user.pk
        and consent.amount_minor == approved_amount_minor
    ):
        consent.bank_destination = destination
        consent.withdrawn_at = None
        consent.accepted_at = timezone.now()
        consent.save(update_fields=("bank_destination", "withdrawn_at", "accepted_at"))
    else:
        raise WalletUnavailable("Withdraw the active wallet choice before choosing the bank.")
    record_audit(
        actor=user,
        action="wallet3.bank_refund_destination_selected",
        domain="wallet2",
        target_type="refunds.refund_claim",
        target_id=str(claim.pk),
        reason="Student designated the bank destination",
        source="wallet2_student",
        new_state={"amount_minor": approved_amount_minor, "channel": "bank"},
    )
    return consent


@transaction.atomic
@sensitive_variables("current_password")
def complete_bank_refund(
    *, claim_id: UUID, actor_id: UUID, reason: str, current_password: str
) -> RefundClaim:
    """Reconcile external debits already settled by the bank. Never sends a payment."""
    if not bank_refunds_enabled():
        raise WalletUnavailable("Bank refund settlement is disabled.")
    actor = User.objects.filter(pk=actor_id, is_active=True, status=User.Status.ACTIVE).first()
    if (
        actor is None
        or not has_operational_capability(actor, "payments.manage")
        or not isinstance(current_password, str)
        or not 0 < len(current_password) <= 128
        or not actor.check_password(current_password)
    ):
        raise WalletUnavailable("Financial permission and reauthentication required.")
    if not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 1000:
        raise WalletUnavailable("An explanatory decision reason is required.")
    account, subscription, claim, payment = _lock_claim(claim_id)
    if (
        claim.reviewed_at is None
        or claim.reviewed_by_id is None
        or actor.pk in (claim.user_id, claim.reviewed_by_id)
    ):
        raise WalletUnavailable("Independent approver required.")
    completed = claim.status == RefundClaim.Status.COMPLETED
    if not completed and claim.status != RefundClaim.Status.APPROVED:
        raise WalletUnavailable("Claim requires approval.")
    consent = (
        WalletRefundConsent.objects.select_for_update()
        .filter(
            claim=claim,
            user_id=claim.user_id,
            amount_minor=claim.approved_amount_minor,
            bank_destination__isnull=False,
            withdrawn_at__isnull=True,
        )
        .first()
        if claim.approved_amount_minor is not None
        else None
    )
    if consent is None or consent.bank_destination is None:
        raise WalletUnavailable("Bank destination choice required.")
    allocations = _allocations(claim, payment)
    evidence = {
        row.refund.payment_id: row
        for row in BankRefundEvidence.objects.filter(
            claim=claim,
            destination=consent.bank_destination,
            occurred_at__gte=max(claim.reviewed_at, consent.accepted_at),
        ).select_related("refund")
    }
    if set(evidence) != {item.pk for item, _ in allocations}:
        raise WalletUnavailable("Every allocation requires a matching independent bank debit.")
    wallet = Wallet.objects.select_for_update().get(account=account)
    restored = None
    if not completed:
        restored = wallet_refund_access(claim=claim, subscription=subscription)
        assert_wallet_reconciled(wallet)
    now = timezone.now()
    settled = [
        _settle_allocation(
            claim=claim,
            payment=item,
            amount=amount,
            wallet=wallet,
            now=now,
            bank_evidence=evidence[item.pk],
        )
        for item, amount in allocations
    ]
    refund_ids = [str(refund.pk) for refund, _ in settled]
    if completed:
        if (
            claim.transfer_details.get("channel") != "bank"
            or claim.transfer_details.get("refund_ids") != refund_ids
        ):
            raise WalletUnavailable("Completed bank claim requires reconciliation.")
        return claim
    apply_wallet_refund_access(
        claim=claim,
        subscription=subscription,
        restored=restored,
        actor=actor,
        now=now,
    )
    claim.status = RefundClaim.Status.COMPLETED
    claim.transfer_reference = f"bank-refund:{claim.pk}"
    claim.transfer_details = {
        "channel": "bank",
        "net_amount_minor": claim.approved_amount_minor,
        "refund_ids": refund_ids,
        "approver_id": str(actor.pk),
    }
    claim.completed_at = now
    claim.save(
        update_fields=(
            "status",
            "transfer_reference",
            "transfer_details",
            "completed_at",
            "updated_at",
        )
    )
    with connection.cursor() as cursor:
        for refund, _ in settled:
            cursor.execute("SELECT public.wallet3_post_bank_refund(%s)", [refund.pk])
    notify_wallet(claim.user_id, "refund", settled[0][0].pk)
    record_audit(
        actor=actor,
        action="wallet3.bank_refund_reconciled",
        domain="wallet2",
        target_type="refunds.refund_claim",
        target_id=str(claim.pk),
        reason=reason.strip(),
        source="wallet2_internal",
        new_state={"refund_ids": refund_ids, "amount_minor": claim.approved_amount_minor},
    )
    return claim
