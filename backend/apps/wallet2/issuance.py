"""Internal voucher funding workflow. No routes or production activation."""

import re
from dataclasses import dataclass, field
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from platform_core.wallet_environment import (
    wallet_financial_environment,
    wallet_production_environment,
)

from .accounting import post_event
from .models import FundingReference, JournalEntry, PrepaidCode, VoucherFunding
from .services import WalletUnavailable, code_digest, voucher_key_id
from .vouchers import generate_code

DENOMINATIONS = frozenset({5000, 10000, 20000, 25000, 50000, 100000})
_REFERENCE = re.compile(r"[a-z0-9][a-z0-9:._/-]{0,159}", re.ASCII)
BATCH_ITEM_PREFIX = "batch-item:"


@dataclass(frozen=True)
class IssuedVoucher:
    voucher_id: UUID
    code: str = field(repr=False)


def _operator(actor_id: UUID) -> User:
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_ISSUANCE_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Voucher issuance is disabled.")
    actor = User.objects.filter(pk=actor_id, status=User.Status.ACTIVE, is_active=True).first()
    # Existing financial permission; review dedicated wallet roles before exposure.
    if actor is None or not has_operational_capability(actor, "payments.manage"):
        raise WalletUnavailable("Financial permission required.")
    return actor


def _audit(actor: User, funding: VoucherFunding, action: str) -> None:
    AuditRecord.objects.create(
        actor=actor,
        action=action,
        domain="wallet2",
        target_type="voucher_funding",
        target_id=str(funding.pk),
        reason="External funding review",
        source="wallet2_internal",
        new_state={
            "amount_millimes": funding.amount_millimes,
            "approved": funding.approved_at is not None,
            "issued": funding.voucher_id is not None,
        },
    )


@transaction.atomic
def request_funding(*, actor_id: UUID, reference: str, amount_millimes: int) -> VoucherFunding:
    actor = _operator(actor_id)
    if wallet_production_environment():
        raise WalletUnavailable("Production issuance requires signed batch funding.")
    if not isinstance(reference, str) or not _REFERENCE.fullmatch(reference):
        raise ValueError("Canonical external funding reference required.")
    if reference.startswith(("bank:statement:", BATCH_ITEM_PREFIX)):
        raise ValueError("Use the dedicated signed funding workflow for this reference.")
    if type(amount_millimes) is not int or amount_millimes not in DENOMINATIONS:
        raise ValueError("Unsupported voucher denomination.")
    reservation, _ = FundingReference.objects.get_or_create(
        reference=reference,
        defaults={"purpose": FundingReference.Purpose.VOUCHER},
    )
    if reservation.purpose != FundingReference.Purpose.VOUCHER:
        raise WalletUnavailable("Funding reference is already reserved.")
    funding, created = VoucherFunding.objects.get_or_create(
        reference=reference,
        defaults={"amount_millimes": amount_millimes, "requested_by": actor},
    )
    if not created and (
        funding.amount_millimes != amount_millimes or funding.requested_by_id != actor.pk
    ):
        raise ValueError("Funding reference already recorded.")
    if created:
        _audit(actor, funding, "wallet2.funding_requested")
    return funding


@transaction.atomic
def approve_funding(*, actor_id: UUID, funding_id: UUID) -> VoucherFunding:
    """Operator must independently inspect settlement evidence before approval."""
    actor = _operator(actor_id)
    if wallet_production_environment():
        raise WalletUnavailable("Production issuance requires signed batch funding.")
    funding = VoucherFunding.objects.select_for_update().get(pk=funding_id)
    if funding.requested_by_id == actor.pk:
        raise WalletUnavailable("Independent reviewer required.")
    if funding.approved_at is not None:
        if funding.approved_by_id != actor.pk:
            raise WalletUnavailable("Funding already reviewed.")
        return funding
    funding.approved_by = actor
    funding.approved_at = timezone.now()
    funding.save(update_fields=("approved_by", "approved_at"))
    _audit(actor, funding, "wallet2.funding_approved")
    return funding


@transaction.atomic
def issue_voucher(*, actor_id: UUID, funding_id: UUID) -> IssuedVoucher:
    actor = _operator(actor_id)
    if wallet_production_environment():
        raise WalletUnavailable("Production issuance requires signed batch funding.")
    funding = VoucherFunding.objects.select_for_update().get(pk=funding_id)
    if funding.approved_at is None or funding.approved_by_id is None:
        raise WalletUnavailable("Funding has not been independently approved.")
    if funding.voucher_id is not None:
        # A retry must never mint another code or reveal the first secret.
        raise WalletUnavailable("Voucher already issued; secret cannot be recovered.")
    if funding.amount_millimes not in DENOMINATIONS:
        raise ValueError("Unsupported voucher denomination.")
    result = issue_funded_voucher(funding)
    _audit(actor, funding, "wallet2.voucher_issued")
    return result


@sensitive_variables("raw")
def issue_funded_voucher(funding: VoucherFunding) -> IssuedVoucher:
    """The caller has locked and validated the funding inside its transaction."""
    if wallet_production_environment() and funding.batch_id is None:
        raise WalletUnavailable("Production issuance requires signed batch funding.")
    raw = generate_code()
    voucher = PrepaidCode.objects.create(
        digest=code_digest(raw),
        hmac_key_id=voucher_key_id(),
        amount_millimes=funding.amount_millimes,
        funding_reference=funding.reference,
    )
    funding.voucher = voucher
    funding.save(update_fields=("voucher",))
    post_event(JournalEntry.Kind.VOUCHER_ISSUE, voucher.pk)
    return IssuedVoucher(voucher.pk, raw)
