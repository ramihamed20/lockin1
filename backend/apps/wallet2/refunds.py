"""Test-only completion of approved, student-consented wallet refund claims."""
from django.conf import settings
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
from apps.subscriptions.models import Subscription, SubscriptionAccount
from platform_core.events import publish_after_commit

from .accounting import post_event
from .checkout import to_millimes
from .ledger import assert_wallet_reconciled
from .models import JournalEntry, Wallet, WalletEntry, WalletRefundConsent
from .notifications import notify_wallet
from .services import WalletUnavailable, next_balance


def _enabled():
    if (getattr(settings, "ENVIRONMENT", "") != "testing"
            or getattr(settings, "WALLET2_ENABLED", False) is not True
            or getattr(settings, "WALLET2_REFUNDS_ENABLED", False) is not True):
        raise WalletUnavailable("Wallet refund pilot is disabled.")


def _lock_claim(claim_id):
    stub = RefundClaim.objects.select_related("payment").get(pk=claim_id)
    account = SubscriptionAccount.objects.select_for_update().get(pk=stub.payment.account_id)
    subscription = Subscription.objects.select_for_update().get(pk=stub.payment.subscription_id)
    claim = RefundClaim.objects.select_for_update().get(pk=claim_id)
    payment = Payment.objects.select_for_update().get(pk=claim.payment_id)
    if (payment.method != Payment.Method.WALLET or payment.account_id != account.pk
            or payment.subscription_id != subscription.pk or claim.user_id != account.primary_user_id
            or payment.installment_agreement_id or claim.remedy != "refund"
            or claim.kind not in (RefundClaim.Kind.VOLUNTARY, RefundClaim.Kind.PLATFORM_ERROR)):
        raise WalletUnavailable("Claim requires separate financial review.")
    return account, subscription, claim, payment


def _amount(claim, payment):
    amount = claim.approved_amount_minor
    if type(amount) is not int or amount <= 0 or amount > payment.amount_minor:
        raise WalletUnavailable("Invalid approved refund amount.")
    if claim.allocations != [{"payment_id": str(payment.pk), "amount_minor": amount}]:
        raise WalletUnavailable("Allocation requires reconciliation.")
    return amount


@transaction.atomic
def consent_to_wallet_refund(*, claim_id, authenticated_user_id, approved_amount_minor):
    """Consent to this exact amount and destination; no balance change."""
    _enabled()
    account, _, claim, payment = _lock_claim(claim_id)
    if (account.primary_user_id != authenticated_user_id or claim.status != RefundClaim.Status.APPROVED
            or not User.objects.filter(pk=authenticated_user_id, is_active=True,
                status=User.Status.ACTIVE, email_verified_at__isnull=False).exists()):
        raise WalletUnavailable("Claim unavailable.")
    amount = _amount(claim, payment)
    if type(approved_amount_minor) is not int or approved_amount_minor != amount:
        raise WalletUnavailable("Approved amount changed.")
    consent, _ = WalletRefundConsent.objects.get_or_create(claim=claim, defaults={
        "user_id": authenticated_user_id, "amount_minor": amount})
    if consent.user_id != authenticated_user_id or consent.amount_minor != amount:
        raise WalletUnavailable("Consent requires review.")
    return consent


@transaction.atomic
def complete_wallet_refund(*, claim_id, actor_id, reason):
    """Credit, payment, invoice and claim commit together or not at all."""
    _enabled()
    actor = User.objects.filter(pk=actor_id, is_active=True, status=User.Status.ACTIVE).first()
    if actor is None or not has_operational_capability(actor, "payments.manage"):
        raise WalletUnavailable("Financial permission required.")
    if not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 1000:
        raise ValueError("An explanatory decision reason is required.")
    account, subscription, claim, payment = _lock_claim(claim_id)
    if actor.pk in (claim.user_id, claim.reviewed_by_id) or claim.reviewed_by_id is None:
        raise WalletUnavailable("Independent approver required.")
    amount = _amount(claim, payment)
    consent = WalletRefundConsent.objects.select_for_update().filter(
        claim=claim, user_id=claim.user_id, amount_minor=amount).first()
    if consent is None:
        raise WalletUnavailable("Student consent required.")
    refund = Refund.objects.select_for_update().get(
        payment=payment, idempotency_key=f"claim:{claim.pk}:{payment.pk}")
    if (refund.amount_minor != amount or refund.currency != payment.currency
            or refund.currency_exponent != payment.currency_exponent):
        raise WalletUnavailable("Refund reservation mismatch.")
    wallet = Wallet.objects.select_for_update().get(account=account)
    purchase = WalletEntry.objects.get(wallet=wallet, source=WalletEntry.Source.PURCHASE,
        direction=WalletEntry.Direction.DEBIT, source_reference=str(payment.pk))
    if purchase.amount_millimes != to_millimes(payment.amount_minor, payment.currency_exponent, payment.currency):
        raise WalletUnavailable("Original debit mismatch.")
    reference = f"refund:{refund.pk}"
    credit = WalletEntry.objects.filter(source=WalletEntry.Source.REVERSAL, source_reference=reference).first()
    millimes = to_millimes(amount, payment.currency_exponent, payment.currency)
    invoice = Invoice.objects.select_for_update().get(payment=payment)
    if claim.status == RefundClaim.Status.COMPLETED:
        if (claim.transfer_reference == reference and refund.status == Refund.Status.SUCCEEDED
                and credit is not None and credit.wallet_id == wallet.pk
                and credit.direction == WalletEntry.Direction.CREDIT and credit.amount_millimes == millimes
                and invoice.amount_refunded_minor == payment.refunded_amount_minor):
            return credit
        raise WalletUnavailable("Completed claim requires reconciliation.")
    if (claim.status != RefundClaim.Status.APPROVED or refund.status != Refund.Status.REQUESTED
            or credit is not None or wallet.frozen):
        raise WalletUnavailable("Claim requires financial review.")
    # Existing claim approval already cancels the purchased access. Never cancel
    # a later purchase or modify a different subscription in this settlement.
    if subscription.status not in (Subscription.Status.CANCELLED, Subscription.Status.EXPIRED,
                                   Subscription.Status.REFUNDED):
        raise WalletUnavailable("Access cancellation requires review.")
    if Payment.objects.filter(subscription=subscription).exclude(pk=payment.pk).exists():
        raise WalletUnavailable("Multiple payments require separate review.")
    settled = payment.refunds.filter(status=Refund.Status.SUCCEEDED).aggregate(n=Sum("amount_minor"))["n"] or 0
    if (settled != payment.refunded_amount_minor or invoice.amount_refunded_minor != settled
            or invoice.amount_paid_minor != payment.amount_minor):
        raise WalletUnavailable("Existing refund records disagree.")
    new_total = settled + amount
    if new_total > payment.amount_minor:
        raise WalletUnavailable("Refund exceeds purchase.")
    target = Payment.Status.REFUNDED if new_total == payment.amount_minor else Payment.Status.PARTIALLY_REFUNDED
    validate_payment_transition(from_status=payment.status, to_status=target)
    validate_refund_transition(from_status=refund.status, to_status=Refund.Status.SUCCEEDED)
    balance = next_balance(assert_wallet_reconciled(wallet), millimes, "credit")
    now = timezone.now()
    credit = WalletEntry.objects.create(wallet=wallet, direction=WalletEntry.Direction.CREDIT,
        source=WalletEntry.Source.REVERSAL, source_reference=reference, amount_millimes=millimes,
        balance_after_millimes=balance)
    wallet.balance_millimes = balance
    wallet.save(update_fields=["balance_millimes"])
    old_status = payment.status
    payment.status = target
    payment.refunded_amount_minor = new_total
    payment.revision += 1
    payment.save(update_fields=["status", "refunded_amount_minor", "revision", "updated_at"])
    PaymentTransition.objects.create(payment=payment, from_status=old_status, to_status=target,
        source=PaymentTransition.Source.REFUND, reason_code="wallet_refund_committed",
        idempotency_key=reference, source_reference=str(refund.pk), effective_at=now,
        metadata={"amount_minor": amount, "refunded_total": new_total})
    apply_invoice_refund(payment_id=payment.pk, refund_id=refund.pk, amount_minor=amount)
    refund.status = Refund.Status.SUCCEEDED
    refund.succeeded_at = now
    refund.revision += 1
    refund.save(update_fields=["status", "succeeded_at", "revision", "updated_at"])
    RefundTransition.objects.create(refund=refund, from_status=Refund.Status.REQUESTED,
        to_status=Refund.Status.SUCCEEDED, source=RefundTransition.Source.ADMIN,
        reason_code="wallet_refund_committed", idempotency_key=reference,
        source_reference=str(credit.pk), effective_at=now)
    claim.status = RefundClaim.Status.COMPLETED
    claim.transfer_reference = reference
    claim.transfer_details = {"channel": "wallet", "net_amount_minor": amount,
                              "wallet_entry_id": str(credit.pk), "approver_id": str(actor.pk)}
    claim.completed_at = now
    claim.save(update_fields=["status", "transfer_reference", "transfer_details", "completed_at", "updated_at"])
    post_event(JournalEntry.Kind.REFUND, refund.pk)
    notify_wallet(claim.user_id, "refund", refund.pk)
    record_audit(actor=actor, action="wallet2.refund_credited", domain="wallet2",
        target_type="refunds.refund_claim", target_id=str(claim.pk), reason=reason.strip(),
        source="wallet2_internal", new_state={"entry_id": str(credit.pk), "amount_minor": amount})
    # Do not publish RefundSucceeded: its legacy subscriber would reapply the refund.
    publish_after_commit(PaymentRefundStateChanged(payment_id=payment.pk,
        subscription_id=subscription.pk, user_id=claim.user_id, refunded_amount_minor=new_total,
        fully_refunded=target == Payment.Status.REFUNDED))
    return credit
