"""Paid voucher batches with independently verified funding and one disclosure."""

from dataclasses import dataclass, field
from uuid import UUID

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.accounts.models import User
from apps.audit.models import AuditRecord

from .accounting import accounting_enabled
from .issuance import (
    BATCH_ITEM_PREFIX,
    DENOMINATIONS,
    IssuedVoucher,
    _operator,
    issue_funded_voucher,
)
from .models import FundingReference, ProviderSettlement, VoucherBatch, VoucherFunding
from .services import WalletUnavailable
from .settlements import BANK_REFERENCE_PREFIX

MAX_BATCH_QUANTITY = 50


@dataclass(frozen=True, slots=True)
class BatchIssueResult:
    batch_id: UUID
    quantity: int
    vouchers: tuple[IssuedVoucher, ...] = field(default=(), repr=False)


def voucher_batches_enabled() -> bool:
    return (
        accounting_enabled()
        and connection.vendor == "postgresql"
        and getattr(settings, "WALLET2_ISSUANCE_ENABLED", False) is True
        and getattr(settings, "WALLET3_VOUCHER_BATCHES_ENABLED", False) is True
    )


def _batch_operator(actor_id: UUID) -> User:
    if not voucher_batches_enabled():
        raise WalletUnavailable("Voucher batch issuance is disabled.")
    return _operator(actor_id)


def _audit(actor: User, batch: VoucherBatch, action: str) -> None:
    AuditRecord.objects.create(
        actor=actor,
        action=f"wallet3.voucher_batch_{action}",
        domain="wallet2",
        target_type="voucher_batch",
        target_id=str(batch.pk),
        reason="Voucher batch funding and issuance",
        source="wallet2_internal",
        new_state={
            "amount_millimes": batch.amount_millimes,
            "quantity": batch.quantity,
            "approved": batch.approved_at is not None,
            "issued": batch.issued_at is not None,
        },
    )


@transaction.atomic
def request_batch(
    *, actor_id: UUID, reference: str, amount_millimes: int, quantity: int
) -> VoucherBatch:
    actor = _batch_operator(actor_id)
    if (
        not isinstance(reference, str)
        or len(reference) > 160
        or not reference.startswith(BANK_REFERENCE_PREFIX)
    ):
        raise ValueError("A canonical signed funding reference is required.")
    if type(amount_millimes) is not int or amount_millimes not in DENOMINATIONS:
        raise ValueError("Unsupported voucher denomination.")
    if type(quantity) is not int or not 1 <= quantity <= MAX_BATCH_QUANTITY:
        raise ValueError("Unsupported voucher batch size.")
    receipt = ProviderSettlement.objects.filter(
        pk=reference,
        provider="bank",
        purpose="voucher_batch",
        intent_reference=None,
        amount_millimes=amount_millimes * quantity,
    ).first()
    if receipt is None:
        raise WalletUnavailable("An exact batch funding receipt is required.")
    reserved, _ = FundingReference.objects.get_or_create(
        reference=receipt.pk,
        defaults={"purpose": FundingReference.Purpose.BATCH},
    )
    if reserved.purpose != FundingReference.Purpose.BATCH:
        raise WalletUnavailable("Funding receipt has another reservation.")
    batch, created = VoucherBatch.objects.get_or_create(
        provider_receipt=receipt,
        defaults={"amount_millimes": amount_millimes, "quantity": quantity, "requested_by": actor},
    )
    if not created and (batch.amount_millimes, batch.quantity, batch.requested_by_id) != (
        amount_millimes,
        quantity,
        actor.pk,
    ):
        raise WalletUnavailable("Funding receipt already assigned to a batch.")
    if created:
        _audit(actor, batch, "requested")
    return batch


@transaction.atomic
def approve_batch(*, actor_id: UUID, batch_id: UUID) -> VoucherBatch:
    actor = _batch_operator(actor_id)
    batch = VoucherBatch.objects.select_for_update().get(pk=batch_id)
    if batch.requested_by_id == actor.pk:
        raise WalletUnavailable("Independent reviewer required.")
    if batch.approved_at is not None:
        if batch.approved_by_id != actor.pk:
            raise WalletUnavailable("Batch already reviewed.")
        return batch
    batch.approved_by = actor
    batch.approved_at = timezone.now()
    batch.save(update_fields=("approved_at", "approved_by"))
    _audit(actor, batch, "approved")
    return batch


@sensitive_variables("vouchers")
@transaction.atomic
def issue_batch(*, actor_id: UUID, batch_id: UUID) -> BatchIssueResult:
    actor = _batch_operator(actor_id)
    batch = VoucherBatch.objects.select_for_update().get(pk=batch_id)
    if batch.issued_at is not None:
        return BatchIssueResult(batch.pk, batch.quantity)
    if batch.approved_at is None or batch.requested_by_id == actor.pk:
        raise WalletUnavailable("Batch requires independent approval and issuance.")
    batch.issued_by = actor
    batch.issued_at = timezone.now()
    batch.save(update_fields=("issued_at", "issued_by"))
    vouchers = []
    for position in range(1, batch.quantity + 1):
        reference = f"{BATCH_ITEM_PREFIX}{batch.pk}:{position}"
        FundingReference.objects.create(
            reference=reference, purpose=FundingReference.Purpose.VOUCHER
        )
        funding = VoucherFunding.objects.create(
            batch=batch,
            batch_position=position,
            reference=reference,
            amount_millimes=batch.amount_millimes,
            requested_by_id=batch.requested_by_id,
            approved_at=batch.approved_at,
            approved_by_id=batch.approved_by_id,
        )
        vouchers.append(issue_funded_voucher(funding))
    _audit(actor, batch, "issued")
    return BatchIssueResult(batch.pk, batch.quantity, tuple(vouchers))
