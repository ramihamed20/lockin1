"""Test-only transfer top-up workflow. SMS observations never settle funds."""
import re
from uuid import UUID

from django.conf import settings
from platform_core.wallet_environment import wallet_pilot_environment
from django.db import transaction

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.subscriptions.models import SubscriptionAccount

from .accounting import accounting_enabled, post_event
from .ledger import assert_wallet_reconciled
from .models import FundingReference, JournalEntry, TransferTopup, Wallet, WalletEntry
from .notifications import notify_wallet
from .services import WalletUnavailable, next_balance
from .settlements import (
    BANK_REFERENCE_PREFIX,
    bank_statements_enabled,
    needs_bank_evidence,
    require_bank_evidence,
)

_KEY = re.compile(r"[A-Za-z0-9_-]{12,100}", re.ASCII)
_REF = re.compile(r"[a-z0-9][a-z0-9:._/-]{0,159}", re.ASCII)
_LIMITS = {"libyana": (1000, 50000), "bank": (1000, 100000)}


def _enabled() -> None:
    if (
        not wallet_pilot_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_TRANSFERS_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Wallet transfer pilot is disabled.")


def _operator(actor_id: UUID) -> User:
    actor = User.objects.filter(pk=actor_id, status=User.Status.ACTIVE, is_active=True).first()
    if actor is None or not has_operational_capability(actor, "payments.manage"):
        raise WalletUnavailable("Financial permission required.")
    return actor


def _lock_account(account_id: UUID) -> SubscriptionAccount:
    account = SubscriptionAccount.objects.select_for_update().filter(
        pk=account_id, kind=SubscriptionAccount.Kind.INDIVIDUAL,
        status=SubscriptionAccount.Status.ACTIVE,
    ).first()
    if account is None or not User.objects.filter(
        pk=account.primary_user_id, is_active=True, status=User.Status.ACTIVE,
        email_verified_at__isnull=False, policy_accepted_at__isnull=False,
        policy_version=settings.ACCOUNT_POLICY_VERSION,
    ).exists():
        raise WalletUnavailable("Active verified account required.")
    return account


def _audit(actor: User, topup: TransferTopup, action: str, *, previous_reference=None) -> None:
    AuditRecord.objects.create(
        actor=actor, action=action, domain="wallet2", target_type="transfer_topup",
        target_id=str(topup.pk), reason="Transfer review", source="wallet2_internal",
        previous_state={"reference": previous_reference} if previous_reference else {},
        new_state={"channel": topup.channel, "amount_millimes": topup.amount_millimes,
                   "status": topup.status},
    )


@transaction.atomic
def request_topup(*, account_id: UUID, authenticated_user_id: UUID, channel: str,
                  amount_millimes: int, idempotency_key: str) -> TransferTopup:
    _enabled()
    if not isinstance(channel, str) or channel not in _LIMITS:
        raise ValueError("Unsupported transfer channel.")
    low, high = _LIMITS[channel]
    if type(amount_millimes) is not int or not low <= amount_millimes <= high:
        raise ValueError("Unsupported transfer amount.")
    if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
        raise ValueError("Stable request key required.")
    account = _lock_account(account_id)
    if account.primary_user_id != authenticated_user_id:
        raise WalletUnavailable("Wallet unavailable.")
    topup = TransferTopup.objects.filter(account=account, idempotency_key=idempotency_key).first()
    if topup is not None:
        if topup.channel != channel or topup.amount_millimes != amount_millimes:
            raise ValueError("Request key conflict.")
        return topup
    if Wallet.objects.filter(account=account, frozen=True).exists():
        raise WalletUnavailable("Wallet activity is restricted.")
    topup = TransferTopup.objects.create(
        account=account, idempotency_key=idempotency_key, channel=channel,
        amount_millimes=amount_millimes, evidence_required=channel == "bank" and bank_statements_enabled(),
    )
    notify_wallet(authenticated_user_id, "topup_requested", topup.pk)
    return topup


@transaction.atomic
def review_transfer(*, actor_id: UUID, topup_id: UUID, reference: str,
                    confirmed_amount_millimes: int) -> TransferTopup:
    """Only after inspecting independent provider evidence, not a screenshot or SMS."""
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if actor.pk == account.primary_user_id:
        raise WalletUnavailable("Cannot review your own deposit.")
    if (
        not isinstance(reference, str) or not _REF.fullmatch(reference)
        or not reference.startswith(topup.channel + ":")
        or len(reference) <= len(topup.channel) + 1
        or type(confirmed_amount_millimes) is not int
        or confirmed_amount_millimes != topup.amount_millimes
    ):
        raise ValueError("Canonical settlement reference and exact amount required.")
    old_reference = topup.settlement_id
    replacing_manual_review = (
        topup.status == TransferTopup.Status.REVIEW
        and not topup.evidence_required
        and bool(old_reference)
        and not old_reference.startswith(BANK_REFERENCE_PREFIX)
        and reference.startswith(BANK_REFERENCE_PREFIX)
    )
    if needs_bank_evidence(topup) or reference.startswith(BANK_REFERENCE_PREFIX):
        require_bank_evidence(topup, reference)
        topup.evidence_required = True
    if topup.status == TransferTopup.Status.REVIEW and not replacing_manual_review:
        if topup.settlement_id == reference and topup.reviewed_by_id == actor.pk:
            return topup
        raise WalletUnavailable("Transfer already reviewed.")
    if topup.status != TransferTopup.Status.PENDING and not replacing_manual_review:
        raise WalletUnavailable("Transfer is not pending.")
    reservation, created = FundingReference.objects.get_or_create(
        reference=reference, defaults={"purpose": FundingReference.Purpose.TOPUP},
    )
    if not created:
        raise WalletUnavailable("Settlement reference already reserved.")
    topup.settlement = reservation
    topup.reviewed_by = actor
    topup.status = TransferTopup.Status.REVIEW
    topup.save(update_fields=("settlement", "reviewed_by", "status", "evidence_required"))
    action = "wallet3.transfer_evidence_replaced" if replacing_manual_review else "wallet2.transfer_reviewed"
    _audit(actor, topup, action, previous_reference=old_reference if replacing_manual_review else None)
    return topup


@transaction.atomic
def approve_transfer(*, actor_id: UUID, topup_id: UUID) -> WalletEntry:
    """A distinct operator attests independent evidence and posts one credit."""
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if actor.pk in (account.primary_user_id, topup.reviewed_by_id):
        raise WalletUnavailable("Independent financial approver required.")
    if topup.status == TransferTopup.Status.CREDITED:
        if topup.approved_by_id != actor.pk:
            raise WalletUnavailable("Transfer already approved.")
        return topup.entry
    if topup.status != TransferTopup.Status.REVIEW or not topup.settlement_id:
        raise WalletUnavailable("Transfer has not been reviewed.")
    if needs_bank_evidence(topup) or topup.settlement_id.startswith(BANK_REFERENCE_PREFIX):
        if not accounting_enabled():
            raise WalletUnavailable("Bank deposits require journal accounting.")
        require_bank_evidence(topup, topup.settlement_id)
        topup.evidence_required = True
    if not FundingReference.objects.filter(
        pk=topup.settlement_id, purpose=FundingReference.Purpose.TOPUP,
    ).exists():
        raise WalletUnavailable("Settlement reservation invalid.")
    wallet, _ = Wallet.objects.get_or_create(account=account)
    wallet = Wallet.objects.select_for_update().get(pk=wallet.pk)
    if wallet.frozen:
        raise WalletUnavailable("Wallet unavailable.")
    balance = next_balance(assert_wallet_reconciled(wallet), topup.amount_millimes, "credit")
    entry = WalletEntry.objects.create(
        wallet=wallet, direction=WalletEntry.Direction.CREDIT, source=WalletEntry.Source.TRANSFER,
        source_reference=topup.settlement_id, amount_millimes=topup.amount_millimes,
        balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    topup.entry = entry
    topup.approved_by = actor
    topup.status = TransferTopup.Status.CREDITED
    topup.save(update_fields=("entry", "approved_by", "status", "evidence_required"))
    post_event(JournalEntry.Kind.TRANSFER, topup.pk)
    notify_wallet(account.primary_user_id, "topup_credited", topup.pk)
    _audit(actor, topup, "wallet2.transfer_credited")
    return entry


@transaction.atomic
def cancel_topup(*, account_id: UUID, authenticated_user_id: UUID,
                 topup_id: UUID) -> TransferTopup:
    _enabled()
    account = _lock_account(account_id)
    if account.primary_user_id != authenticated_user_id:
        raise WalletUnavailable("Wallet unavailable.")
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if topup.status == TransferTopup.Status.CANCELLED:
        return topup
    if topup.status != TransferTopup.Status.PENDING:
        raise WalletUnavailable("Reviewed transfers require financial reconciliation.")
    topup.status = TransferTopup.Status.CANCELLED
    topup.save(update_fields=("status",))
    return topup
