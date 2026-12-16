"""Reviewed legacy Libyana surplus credits, never an arbitrary balance adjustment."""

import re
from uuid import UUID

from django.conf import settings
from django.db import connection, transaction

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.payments.models import ManualRechargeSubmission, Payment
from apps.subscriptions.models import SubscriptionAccount

from .accounting import accounting_enabled
from .checkout import to_millimes
from .ledger import assert_wallet_reconciled
from .models import FundingReference, PaymentOverpayment, Wallet, WalletEntry
from .notifications import notify_wallet
from .services import MAX_AMOUNT, WalletUnavailable, next_balance

_REFERENCE = re.compile(r"libyana:[a-z0-9][a-z0-9:._/-]{0,150}", re.ASCII)


def overpayment_enabled() -> bool:
    return (
        accounting_enabled()
        and connection.vendor == "postgresql"
        and getattr(settings, "WALLET3_OVERPAYMENT_CREDITS_ENABLED", False) is True
    )


def _operator(actor_id: UUID) -> User:
    if not overpayment_enabled():
        raise WalletUnavailable("Overpayment credits are disabled.")
    actor = User.objects.get(pk=actor_id, is_active=True, status=User.Status.ACTIVE)
    if not has_operational_capability(actor, "payments.manage"):
        raise WalletUnavailable("Financial permission required.")
    return actor


def _payment(payment_id: UUID) -> tuple[SubscriptionAccount, Payment, int]:
    account_id = Payment.objects.values_list("account_id", flat=True).get(pk=payment_id)
    account = SubscriptionAccount.objects.select_for_update().get(
        pk=account_id, kind=SubscriptionAccount.Kind.INDIVIDUAL,
        status=SubscriptionAccount.Status.ACTIVE,
    )
    payment = Payment.objects.select_for_update().get(pk=payment_id, account=account)
    if (
        not account.primary_user_id
        or payment.method != Payment.Method.LIBYANA
        or payment.status != Payment.Status.SUCCEEDED
        or payment.refunded_amount_minor != 0
        or not ManualRechargeSubmission.objects.filter(
            payment=payment, user_id=account.primary_user_id,
            status=ManualRechargeSubmission.Status.APPROVED,
            reviewed_by__isnull=False,
        ).exists()
    ):
        raise WalletUnavailable("An approved legacy Libyana payment is required.")
    return account, payment, to_millimes(
        payment.amount_minor, payment.currency_exponent, payment.currency
    )


def _audit(actor: User, row: PaymentOverpayment, action: str) -> None:
    AuditRecord.objects.create(
        actor=actor,
        action=f"wallet3.overpayment_{action}",
        domain="wallet2",
        target_type="payment_overpayment",
        target_id=str(row.pk),
        reason=row.reason,
        source="wallet3_overpayment",
        new_state={
            "payment_id": str(row.payment_id),
            "original_millimes": row.original_millimes,
            "received_millimes": row.received_millimes,
            "amount_millimes": row.received_millimes - row.original_millimes,
            "entry_id": str(row.entry_id) if row.entry_id else None,
        },
    )


@transaction.atomic
def request_overpayment(
    *, actor_id: UUID, payment_id: UUID, received_millimes: int,
    reference: str, reason: str,
) -> PaymentOverpayment:
    """Attest independently inspected original collection evidence, never a new payment."""
    actor = _operator(actor_id)
    account, payment, original = _payment(payment_id)
    if actor.pk == account.primary_user_id:
        raise WalletUnavailable("Cannot review your own payment.")
    if (
        type(received_millimes) is not int or not original < received_millimes <= MAX_AMOUNT
        or not isinstance(reference, str) or not _REFERENCE.fullmatch(reference)
        or not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 500
    ):
        raise ValueError("Verified received amount, stable receipt reference and reason required.")
    existing = PaymentOverpayment.objects.filter(payment=payment).first()
    if existing is not None:
        if (
            existing.received_millimes != received_millimes
            or existing.evidence_id != reference
            or existing.reason != reason.strip()
            or existing.requested_by_id != actor.pk
        ):
            raise WalletUnavailable("Payment already has an overpayment record.")
        return existing
    evidence, created = FundingReference.objects.get_or_create(
        reference=reference, defaults={"purpose": FundingReference.Purpose.EXCESS}
    )
    if not created:
        raise WalletUnavailable("Receipt reference already reserved.")
    row = PaymentOverpayment.objects.create(
        payment=payment, evidence=evidence, original_millimes=original,
        received_millimes=received_millimes, reason=reason.strip(), requested_by=actor,
    )
    _audit(actor, row, "requested")
    return row


@transaction.atomic
def approve_overpayment(*, actor_id: UUID, overpayment_id: UUID) -> WalletEntry:
    """A distinct operator verifies the original receipt and posts its exact surplus."""
    actor = _operator(actor_id)
    payment_id = PaymentOverpayment.objects.values_list("payment_id", flat=True).get(
        pk=overpayment_id
    )
    account, _, original = _payment(payment_id)
    row = PaymentOverpayment.objects.select_for_update().get(pk=overpayment_id)
    if actor.pk in (account.primary_user_id, row.requested_by_id):
        raise WalletUnavailable("Independent financial approver required.")
    if row.entry_id is not None:
        if row.approved_by_id != actor.pk:
            raise WalletUnavailable("Already approved by another operator.")
        return WalletEntry.objects.get(pk=row.entry_id)
    if original != row.original_millimes:
        raise WalletUnavailable("Original payment changed.")
    wallet, _ = Wallet.objects.get_or_create(account=account)
    wallet = Wallet.objects.select_for_update().get(pk=wallet.pk)
    if wallet.frozen:
        raise WalletUnavailable("Wallet unavailable.")
    next_balance(
        assert_wallet_reconciled(wallet), row.received_millimes - original, "credit"
    )
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT public.wallet3_post_overpayment(%s, %s)", [row.pk, actor.pk]
        )
    row.refresh_from_db()
    if row.entry_id is None:
        raise WalletUnavailable("Posting did not produce a wallet entry.")
    _audit(actor, row, "credited")
    notify_wallet(account.primary_user_id, "overpayment_credited", row.pk)
    return WalletEntry.objects.get(pk=row.entry_id)
