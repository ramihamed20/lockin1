"""Test-only completion of approved, student-consented wallet refund claims."""

from datetime import datetime
from typing import overload
from uuid import UUID

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.services import record_audit
from apps.invoices.models import Invoice
from apps.invoices.services import apply_invoice_refund
from apps.payments.events import PaymentRefundStateChanged
from apps.payments.models import Payment, PaymentTransition
from apps.payments.validation import validate_payment_transition
from apps.refunds.models import Refund, RefundClaim, RefundTransition
from apps.refunds.validation import validate_refund_transition
from apps.refunds.wallet_claims import (
    apply_wallet_refund_access,
    wallet_refund_access,
    wallet_refunds_enabled,
)
from apps.subscriptions.models import Subscription, SubscriptionAccount
from platform_core.events import publish_after_commit

from .accounting import post_event
from .checkout import to_millimes
from .ledger import assert_wallet_reconciled
from .models import BankRefundEvidence, JournalEntry, Wallet, WalletEntry, WalletRefundConsent
from .notifications import notify_wallet
from .services import WalletUnavailable, next_balance


def _enabled() -> None:
    if not wallet_refunds_enabled():
        raise WalletUnavailable("Wallet refund pilot is disabled.")


def _lock_claim(
    claim_id: UUID, *, owner_id: UUID | None = None
) -> tuple[SubscriptionAccount, Subscription, RefundClaim, Payment]:
    query = RefundClaim.objects.select_related("payment")
    if owner_id is not None:
        query = query.filter(user_id=owner_id)
    try:
        stub = query.get(pk=claim_id)
    except RefundClaim.DoesNotExist:
        raise WalletUnavailable("Claim unavailable.") from None
    account = SubscriptionAccount.objects.select_for_update().get(pk=stub.payment.account_id)
    subscription = Subscription.objects.select_for_update().get(pk=stub.payment.subscription_id)
    claim = RefundClaim.objects.select_for_update().get(pk=claim_id)
    payment = Payment.objects.select_for_update().get(pk=claim.payment_id)
    if (
        payment.method != Payment.Method.WALLET
        or payment.account_id != account.pk
        or payment.subscription_id != subscription.pk
        or claim.user_id != account.primary_user_id
        or claim.remedy != "refund"
        or claim.kind not in (RefundClaim.Kind.VOLUNTARY, RefundClaim.Kind.PLATFORM_ERROR)
    ):
        raise WalletUnavailable("Claim requires separate financial review.")
    claim.payment = payment
    return account, subscription, claim, payment


def _allocations(claim: RefundClaim, payment: Payment) -> list[tuple[Payment, int]]:
    total = claim.approved_amount_minor
    if type(total) is not int or total <= 0:
        raise WalletUnavailable("Invalid approved refund amount.")
    if not isinstance(claim.allocations, list):
        raise WalletUnavailable("Allocation requires reconciliation.")
    approved = {}
    for row in claim.allocations:
        if not isinstance(row, dict) or set(row) != {"payment_id", "amount_minor"}:
            raise WalletUnavailable("Allocation requires reconciliation.")
        try:
            identifier = UUID(row["payment_id"])
        except (ValueError, AttributeError, TypeError):
            raise WalletUnavailable("Allocation requires reconciliation.") from None
        amount = row["amount_minor"]
        if identifier in approved or type(amount) is not int or amount <= 0:
            raise WalletUnavailable("Allocation requires reconciliation.")
        approved[identifier] = amount
    if sum(approved.values()) != total:
        raise WalletUnavailable("Allocation requires reconciliation.")
    if payment.installment_agreement_id is None and set(approved) != {payment.pk}:
        raise WalletUnavailable("Allocation requires reconciliation.")
    entries = list(
        Payment.objects.select_for_update()
        .filter(
            pk__in=approved,
            account_id=payment.account_id,
            subscription_id=payment.subscription_id,
            installment_agreement_id=payment.installment_agreement_id,
            method=Payment.Method.WALLET,
            currency=payment.currency,
            currency_exponent=payment.currency_exponent,
        )
        .order_by("pk")
    )
    if len(entries) != len(approved) or any(
        approved[item.pk] > item.amount_minor for item in entries
    ):
        raise WalletUnavailable("Allocation requires reconciliation.")
    return [(item, approved[item.pk]) for item in entries]


def _verified_claim_owner(claim: RefundClaim, user_id: UUID) -> User:
    user = User.objects.filter(
        pk=user_id,
        is_active=True,
        status=User.Status.ACTIVE,
        email_verified_at__isnull=False,
    ).first()
    if user is None or claim.user_id != user_id:
        raise WalletUnavailable("Claim unavailable.")
    return user


def _audit_consent(claim: RefundClaim, *, actor: User, action: str) -> None:
    record_audit(
        actor=actor,
        action=f"wallet2.refund_consent_{action}",
        domain="wallet2",
        target_type="refunds.refund_claim",
        target_id=str(claim.pk),
        reason=f"Student {action} wallet destination consent",
        source="wallet2_student",
        new_state={"amount_minor": claim.approved_amount_minor},
    )


@transaction.atomic
def consent_to_wallet_refund(
    *, claim_id: UUID, authenticated_user_id: UUID, approved_amount_minor: int
) -> WalletRefundConsent:
    """Consent to this exact amount and destination; no balance change."""
    _enabled()
    _, subscription, claim, payment = _lock_claim(claim_id, owner_id=authenticated_user_id)
    user = _verified_claim_owner(claim, authenticated_user_id)
    if claim.status not in (RefundClaim.Status.APPROVED, RefundClaim.Status.COMPLETED):
        raise WalletUnavailable("Claim unavailable.")
    _allocations(claim, payment)
    amount = claim.approved_amount_minor
    if type(approved_amount_minor) is not int or approved_amount_minor != amount:
        raise WalletUnavailable("Approved amount changed.")
    if claim.status == RefundClaim.Status.COMPLETED:
        consent = WalletRefundConsent.objects.filter(
            claim=claim,
            user_id=authenticated_user_id,
            amount_minor=amount,
            withdrawn_at__isnull=True,
            bank_destination__isnull=True,
        ).first()
        if consent is None or claim.transfer_details.get("channel") != "wallet":
            raise WalletUnavailable("Claim unavailable.")
        return consent
    wallet_refund_access(claim=claim, subscription=subscription)
    consent, changed = WalletRefundConsent.objects.get_or_create(
        claim=claim, defaults={"user_id": authenticated_user_id, "amount_minor": amount}
    )
    if (
        consent.user_id != authenticated_user_id
        or consent.amount_minor != amount
        or consent.bank_destination is not None
    ):
        raise WalletUnavailable("Consent requires review.")
    if consent.withdrawn_at is not None:
        consent.accepted_at = timezone.now()
        consent.withdrawn_at = None
        consent.save(update_fields=("accepted_at", "withdrawn_at"))
        changed = True
    if changed:
        _audit_consent(claim, actor=user, action="granted")
    return consent


@transaction.atomic
def withdraw_wallet_refund_consent(*, claim_id: UUID, authenticated_user_id: UUID) -> None:
    """Revoke the wallet destination while leaving the approved claim available."""
    _enabled()
    _, _, claim, _ = _lock_claim(claim_id, owner_id=authenticated_user_id)
    user = _verified_claim_owner(claim, authenticated_user_id)
    if claim.status != RefundClaim.Status.APPROVED:
        raise WalletUnavailable("Only a pending settlement permits withdrawing consent.")
    updated = WalletRefundConsent.objects.filter(
        claim=claim,
        user=user,
        withdrawn_at__isnull=True,
        bank_destination__isnull=True,
    ).update(withdrawn_at=timezone.now())
    if updated:
        _audit_consent(claim, actor=user, action="withdrawn")


@overload
def _settle_allocation(
    *,
    claim: RefundClaim,
    payment: Payment,
    amount: int,
    wallet: Wallet,
    now: datetime,
    bank_evidence: None = None,
) -> tuple[Refund, WalletEntry]: ...


@overload
def _settle_allocation(
    *,
    claim: RefundClaim,
    payment: Payment,
    amount: int,
    wallet: Wallet,
    now: datetime,
    bank_evidence: BankRefundEvidence,
) -> tuple[Refund, BankRefundEvidence]: ...


def _settle_allocation(
    *,
    claim: RefundClaim,
    payment: Payment,
    amount: int,
    wallet: Wallet,
    now: datetime,
    bank_evidence: BankRefundEvidence | None = None,
) -> tuple[Refund, WalletEntry | BankRefundEvidence]:
    refund = Refund.objects.select_for_update().get(
        payment=payment, idempotency_key=f"claim:{claim.pk}:{payment.pk}"
    )
    if (
        refund.amount_minor != amount
        or refund.currency != payment.currency
        or refund.currency_exponent != payment.currency_exponent
    ):
        raise WalletUnavailable("Refund reservation mismatch.")
    purchase = WalletEntry.objects.get(
        wallet=wallet,
        source=WalletEntry.Source.PURCHASE,
        direction=WalletEntry.Direction.DEBIT,
        source_reference=str(payment.pk),
    )
    if purchase.amount_millimes != to_millimes(
        payment.amount_minor, payment.currency_exponent, payment.currency
    ):
        raise WalletUnavailable("Original debit mismatch.")
    reference = f"refund:{refund.pk}"
    credit = WalletEntry.objects.filter(
        source=WalletEntry.Source.REVERSAL, source_reference=reference
    ).first()
    millimes = to_millimes(amount, payment.currency_exponent, payment.currency)
    if bank_evidence is not None and (
        bank_evidence.refund_id != refund.pk or bank_evidence.amount_millimes != millimes
    ):
        raise WalletUnavailable("Bank debit does not match the allocation.")
    invoice = Invoice.objects.select_for_update().get(payment=payment)
    if claim.status == RefundClaim.Status.COMPLETED:
        if bank_evidence is not None:
            if (
                refund.status == Refund.Status.SUCCEEDED
                and credit is None
                and invoice.amount_refunded_minor == payment.refunded_amount_minor
                and JournalEntry.objects.filter(
                    kind=JournalEntry.Kind.BANK_REFUND,
                    source_id=refund.pk,
                    sealed=True,
                ).exists()
            ):
                return refund, bank_evidence
            raise WalletUnavailable("Completed bank claim requires reconciliation.")
        if (
            refund.status == Refund.Status.SUCCEEDED
            and credit is not None
            and credit.wallet_id == wallet.pk
            and credit.direction == WalletEntry.Direction.CREDIT
            and credit.amount_millimes == millimes
            and invoice.amount_refunded_minor == payment.refunded_amount_minor
        ):
            return refund, credit
        raise WalletUnavailable("Completed claim requires reconciliation.")
    if refund.status != Refund.Status.REQUESTED or credit is not None:
        raise WalletUnavailable("Claim requires financial review.")
    settled = (
        payment.refunds.filter(status=Refund.Status.SUCCEEDED).aggregate(n=Sum("amount_minor"))["n"]
        or 0
    )
    if (
        settled != payment.refunded_amount_minor
        or invoice.amount_refunded_minor != settled
        or invoice.amount_paid_minor != payment.amount_minor
    ):
        raise WalletUnavailable("Existing refund records disagree.")
    new_total = settled + amount
    if new_total > payment.amount_minor:
        raise WalletUnavailable("Refund exceeds purchase.")
    target = (
        Payment.Status.REFUNDED
        if new_total == payment.amount_minor
        else Payment.Status.PARTIALLY_REFUNDED
    )
    validate_payment_transition(from_status=payment.status, to_status=target)
    validate_refund_transition(from_status=refund.status, to_status=Refund.Status.SUCCEEDED)
    if bank_evidence is None:
        balance = next_balance(wallet.balance_millimes, millimes, "credit")
        credit = WalletEntry.objects.create(
            wallet=wallet,
            direction=WalletEntry.Direction.CREDIT,
            source=WalletEntry.Source.REVERSAL,
            source_reference=reference,
            amount_millimes=millimes,
            balance_after_millimes=balance,
        )
        wallet.balance_millimes = balance
        wallet.save(update_fields=["balance_millimes"])
    decision_code = "bank_refund_committed" if bank_evidence else "wallet_refund_committed"
    old_status = payment.status
    payment.status = target
    payment.refunded_amount_minor = new_total
    payment.revision += 1
    payment.save(update_fields=["status", "refunded_amount_minor", "revision", "updated_at"])
    PaymentTransition.objects.create(
        payment=payment,
        from_status=old_status,
        to_status=target,
        source=PaymentTransition.Source.REFUND,
        reason_code=decision_code,
        idempotency_key=reference,
        source_reference=str(refund.pk),
        effective_at=now,
        metadata={"amount_minor": amount, "refunded_total": new_total},
    )
    apply_invoice_refund(payment_id=payment.pk, refund_id=refund.pk, amount_minor=amount)
    refund.status = Refund.Status.SUCCEEDED
    refund.succeeded_at = now
    refund.revision += 1
    refund.save(update_fields=["status", "succeeded_at", "revision", "updated_at"])
    if bank_evidence is not None:
        transition_source_ref = bank_evidence.reference
    else:
        if credit is None:
            raise WalletUnavailable("Claim requires financial review.")
        transition_source_ref = str(credit.pk)
    RefundTransition.objects.create(
        refund=refund,
        from_status=Refund.Status.REQUESTED,
        to_status=Refund.Status.SUCCEEDED,
        source=RefundTransition.Source.ADMIN,
        reason_code=decision_code,
        idempotency_key=reference,
        source_reference=transition_source_ref,
        effective_at=now,
    )
    if bank_evidence is None:
        post_event(JournalEntry.Kind.REFUND, refund.pk)
    # Do not publish RefundSucceeded: its legacy subscriber would reapply the refund.
    publish_after_commit(
        PaymentRefundStateChanged(
            payment_id=payment.pk,
            subscription_id=payment.subscription_id,
            user_id=claim.user_id,
            refunded_amount_minor=new_total,
            fully_refunded=target == Payment.Status.REFUNDED,
        )
    )
    if bank_evidence is not None:
        return refund, bank_evidence
    if credit is None:
        raise WalletUnavailable("Claim requires financial review.")
    return refund, credit


@transaction.atomic
def complete_wallet_refund(*, claim_id: UUID, actor_id: UUID, reason: str) -> WalletEntry:
    """Credit every approved wallet allocation and converge access in one transaction."""
    _enabled()
    actor = User.objects.filter(pk=actor_id, is_active=True, status=User.Status.ACTIVE).first()
    if actor is None or not has_operational_capability(actor, "payments.manage"):
        raise WalletUnavailable("Financial permission required.")
    if not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 1000:
        raise ValueError("An explanatory decision reason is required.")
    account, subscription, claim, payment = _lock_claim(claim_id)
    if actor.pk in (claim.user_id, claim.reviewed_by_id) or claim.reviewed_by_id is None:
        raise WalletUnavailable("Independent approver required.")
    allocations = _allocations(claim, payment)
    amount = claim.approved_amount_minor
    if amount is None:
        raise WalletUnavailable("Invalid approved refund amount.")
    if (
        not WalletRefundConsent.objects.select_for_update()
        .filter(
            claim=claim,
            user_id=claim.user_id,
            amount_minor=amount,
            withdrawn_at__isnull=True,
            bank_destination__isnull=True,
        )
        .exists()
    ):
        raise WalletUnavailable("Student consent required.")
    wallet = Wallet.objects.select_for_update().get(account=account)
    completed = claim.status == RefundClaim.Status.COMPLETED
    restored = None
    if not completed:
        if claim.status != RefundClaim.Status.APPROVED or wallet.frozen:
            raise WalletUnavailable("Claim requires financial review.")
        restored = wallet_refund_access(claim=claim, subscription=subscription)
        assert_wallet_reconciled(wallet)
    now = timezone.now()
    settled = [
        _settle_allocation(claim=claim, payment=item, amount=value, wallet=wallet, now=now)
        for item, value in allocations
    ]
    refund, credit = settled[0]
    credit_ids = [str(credit.pk) for _, credit in settled]
    if completed:
        recorded = claim.transfer_details.get(
            "wallet_entry_ids",
            [claim.transfer_details.get("wallet_entry_id")],
        )
        if claim.transfer_reference != credit.source_reference or recorded != credit_ids:
            raise WalletUnavailable("Completed claim requires reconciliation.")
        return credit

    apply_wallet_refund_access(
        claim=claim,
        subscription=subscription,
        restored=restored,
        actor=actor,
        now=now,
    )
    claim.status = RefundClaim.Status.COMPLETED
    claim.transfer_reference = credit.source_reference
    claim.transfer_details = {
        "channel": "wallet",
        "net_amount_minor": amount,
        "wallet_entry_id": str(credit.pk),
        "wallet_entry_ids": credit_ids,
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
    notify_wallet(claim.user_id, "refund", refund.pk)
    record_audit(
        actor=actor,
        action="wallet2.refund_credited",
        domain="wallet2",
        target_type="refunds.refund_claim",
        target_id=str(claim.pk),
        reason=reason.strip(),
        source="wallet2_internal",
        new_state={"entry_id": str(credit.pk), "entry_ids": credit_ids, "amount_minor": amount},
    )
    return credit
