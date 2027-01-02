"""Transfer top-up workflow with shared atomic manual and hybrid AutoPay settlement."""

import base64
import hashlib
import hmac
import re
import secrets
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.accounts.models import User
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.payments.models import ManualRechargeCode, ManualRechargeSubmission
from apps.payments.recharge_codes import recharge_code_digest
from apps.subscriptions.models import SubscriptionAccount
from apps.system_configuration.models import ConfigurationEntry
from platform_core.wallet_environment import (
    production_libyana_funding_environment,
    production_libyana_sms_environment,
    wallet_financial_environment,
    wallet_production_environment,
)

from .accounting import accounting_enabled, post_event
from .gateway import gateway_enabled, hash_recipient_phone, hash_sender_phone
from .ledger import assert_wallet_reconciled
from .libyana_autopay import (
    AUTO_VERIFY_WINDOW,
    CLOCK_SKEW_TOLERANCE,
    notify_libyana_reviewed_for_approval,
    notify_libyana_topup_created,
    sms_credit_eligible,
    sync_libyana_topup_telegram_resolved,
)
from .libyana_sms import normalize_libyana_phone
from .models import (
    FundingReference,
    GatewayDevice,
    GatewayObservation,
    JournalEntry,
    TransferTopup,
    Wallet,
    WalletEntry,
)
from .notifications import notify_wallet
from .services import WalletUnavailable, next_balance
from .settlements import (
    BANK_REFERENCE_PREFIX,
    bank_statements_enabled,
    needs_bank_evidence,
    require_bank_evidence,
    require_libyana_evidence,
)

_KEY = re.compile(r"[A-Za-z0-9_-]{12,100}", re.ASCII)
_REF = re.compile(r"[a-z0-9][a-z0-9:._/-]{0,159}", re.ASCII)
_LIMITS = {"libyana": (1000, 50000), "bank": (1000, 100000)}


def _enabled() -> None:
    if (
        not wallet_financial_environment()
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
    account = (
        SubscriptionAccount.objects.select_for_update()
        .filter(
            pk=account_id,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            status=SubscriptionAccount.Status.ACTIVE,
        )
        .first()
    )
    if (
        account is None
        or account.primary_user_id is None
        or not User.objects.filter(
            pk=account.primary_user_id,
            is_active=True,
            status=User.Status.ACTIVE,
            email_verified_at__isnull=False,
            policy_accepted_at__isnull=False,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        ).exists()
    ):
        raise WalletUnavailable("Active verified account required.")
    return account


def _audit(
    actor: User | None,
    topup: TransferTopup,
    action: str,
    *,
    previous_reference: str | None = None,
    source: str = "wallet2_internal",
    reason: str = "Transfer review",
) -> None:
    AuditRecord.objects.create(
        actor=actor,
        action=action,
        domain="wallet2",
        target_type="transfer_topup",
        target_id=str(topup.pk),
        reason=reason,
        source=source,
        previous_state={"reference": previous_reference} if previous_reference else {},
        new_state={
            "channel": topup.channel,
            "amount_millimes": topup.amount_millimes,
            "status": topup.status,
            "approval_mode": topup.approval_mode,
        },
    )


def _sync_matched_observations_manual(topup: TransferTopup) -> None:
    """Mark any matching gateway observation as manually approved to keep gateway in sync."""
    if topup.channel != TransferTopup.Channel.LIBYANA or not topup.sender_digest:
        return
    window_start = topup.created_at - CLOCK_SKEW_TOLERANCE
    window_end = topup.auto_verify_expires_at or (topup.created_at + AUTO_VERIFY_WINDOW)
    GatewayObservation.objects.filter(
        sender_digest=topup.sender_digest,
        amount_millimes=topup.amount_millimes,
        observation_at__gte=window_start,
        observation_at__lte=window_end,
        state__in=(GatewayObservation.State.UNMATCHED, GatewayObservation.State.MATCHED),
    ).update(state=GatewayObservation.State.MANUAL_APPROVED)


def settle_topup_credit(
    *,
    account: SubscriptionAccount,
    topup: TransferTopup,
    approval_mode: str,
    actor: User | None = None,
    observation: GatewayObservation | None = None,
) -> WalletEntry:
    """Shared atomic, idempotent settlement service for manual and automatic approval.

    Callers MUST hold row locks on ``account`` and ``topup`` in canonical order
    (SubscriptionAccount -> TransferTopup) inside ``transaction.atomic()``.
    """
    if wallet_production_environment():
        if not topup.settlement_id or not accounting_enabled():
            raise WalletUnavailable(
                "Production credit requires independent evidence and accounting."
            )
        live_card = bool(topup.card_digest and live_manual_cards_enabled())
        if live_card:
            if (
                actor is None
                or actor.pk == account.primary_user_id
                or topup.settlement_id != f"libyana:card:{topup.card_digest}"
                or observation is not None
                or topup.channel != TransferTopup.Channel.LIBYANA
                or topup.carrier_evidence_required
                or topup.sms_credit_allowed
                or topup.evidence_required
                or not _card_revealed(topup, actor if topup.status == "pending" else None)
                or approval_mode
                not in (
                    TransferTopup.ApprovalMode.MANUAL,
                    TransferTopup.ApprovalMode.TELEGRAM,
                )
            ):
                raise WalletUnavailable(
                    "Card credit requires an authorized redemption confirmation."
                )
            if approval_mode == TransferTopup.ApprovalMode.TELEGRAM:
                if topup.status != TransferTopup.Status.PENDING or topup.reviewed_by_id:
                    raise WalletUnavailable("Card is no longer awaiting direct confirmation.")
            elif not topup.reviewed_by_id or topup.reviewed_by_id == actor.pk:
                raise WalletUnavailable("Reviewed card needs a distinct approver.")
            if topup.card_digest is None:
                raise WalletUnavailable("Card digest missing.")
            _live_card_available(topup.card_digest)
        elif approval_mode == TransferTopup.ApprovalMode.MANUAL:
            if (
                actor is None
                or topup.reviewed_by_id is None
                or actor.pk in (topup.reviewed_by_id, account.primary_user_id)
            ):
                raise WalletUnavailable("Production credit requires an independent approver.")
        elif (
            approval_mode != TransferTopup.ApprovalMode.AUTOMATIC
            or topup.channel != TransferTopup.Channel.LIBYANA
            or actor is not None
            or observation is None
            or observation.state != GatewayObservation.State.MATCHED
            or observation.sender_digest != topup.sender_digest
            or observation.device.recipient_digest != topup.carrier_recipient_digest
            or observation.amount_millimes != topup.amount_millimes
            or not getattr(settings, "LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED", False)
        ):
            raise WalletUnavailable(
                "Production automatic credit requires a matched carrier receipt."
            )
        if live_card:
            pass  # Merchant confirms physical redemption, never provider settlement evidence.
        elif topup.channel == TransferTopup.Channel.LIBYANA:
            if topup.sms_credit_allowed and approval_mode == TransferTopup.ApprovalMode.AUTOMATIC:
                if (
                    observation is None
                    or not sms_credit_eligible(
                        topup=topup, observation=observation, now=timezone.now()
                    )
                    or topup.settlement_id != f"libyana:sms:{observation.transfer_digest}"
                ):
                    raise WalletUnavailable(
                        "SMS credit requires a unique eligible signed observation."
                    )
            else:
                require_libyana_evidence(topup, topup.settlement_id)
        else:
            require_bank_evidence(topup, topup.settlement_id)
    if topup.status == TransferTopup.Status.CREDITED and topup.entry_id is not None:
        if topup.entry is None:
            raise WalletUnavailable("Transfer credit entry missing.")
        return topup.entry
    if (
        not topup.settlement_id
        or not FundingReference.objects.filter(
            pk=topup.settlement_id,
            purpose=FundingReference.Purpose.TOPUP,
        ).exists()
    ):
        raise WalletUnavailable("Settlement reservation invalid.")
    wallet, _ = Wallet.objects.get_or_create(account=account)
    wallet = Wallet.objects.select_for_update().get(pk=wallet.pk)
    if wallet.frozen:
        raise WalletUnavailable("Wallet unavailable.")
    balance = next_balance(assert_wallet_reconciled(wallet), topup.amount_millimes, "credit")
    entry = WalletEntry.objects.create(
        wallet=wallet,
        direction=WalletEntry.Direction.CREDIT,
        source=WalletEntry.Source.TRANSFER,
        source_reference=topup.settlement_id,
        amount_millimes=topup.amount_millimes,
        balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    topup.entry = entry
    topup.approved_by = actor
    topup.approval_mode = approval_mode
    topup.matched_observation = observation
    topup.card_ciphertext = ""
    topup.status = TransferTopup.Status.CREDITED
    topup.save(
        update_fields=(
            "settlement",
            "entry",
            "approved_by",
            "approval_mode",
            "matched_observation",
            "card_ciphertext",
            "status",
            "evidence_required",
        )
    )
    post_event(JournalEntry.Kind.TRANSFER, topup.pk)
    notify_wallet(account.primary_user_id, "topup_credited", topup.pk)
    from .night_mode import resolve_card

    resolve_card(topup, actor)
    return entry


def live_manual_cards_enabled() -> bool:
    return production_libyana_sms_environment()


def _live_card_available(digest: str) -> None:
    # Serialize wallet and legacy claims for the same physical card.
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            [f"libyana-card:{digest}"],
        )
    active = ("pending", "approved")
    if (
        ManualRechargeCode.objects.filter(digest=digest, submission__status__in=active).exists()
        or ManualRechargeSubmission.objects.filter(
            recharge_code_digest=digest, status__in=active
        ).exists()
    ):
        raise WalletUnavailable("Card already claimed by a legacy payment.")


def _card_revealed(topup: TransferTopup, actor: User | None = None) -> bool:
    records = AuditRecord.objects.filter(
        action="wallet3.manual_card_revealed", target_id=str(topup.pk)
    )
    if actor is not None:
        records = records.filter(actor=actor)
    return records.exists()


def _manual_card_key(namespace: bytes) -> bytes:
    material = getattr(settings, "WALLET2_CODE_HMAC_KEY", "")
    if not isinstance(material, str) or len(material.encode()) < 32:
        raise WalletUnavailable("Card review key unavailable.")
    return hmac.digest(material.encode(), b"lockin/wallet/manual-card/v1/" + namespace, "sha256")


@sensitive_variables("code", "nonce", "ciphertext")
@transaction.atomic
def request_libyana_card(
    *,
    account_id: UUID,
    authenticated_user_id: UUID,
    code: str,
    amount_millimes: int,
    idempotency_key: str,
) -> TransferTopup:
    """Encrypted card submission; never credits a wallet or contacts the carrier."""
    _enabled()
    live = wallet_production_environment()
    if (live and not live_manual_cards_enabled()) or (
        not live and not getattr(settings, "WALLET2_LIBYANA_DEMO_CARDS_ENABLED", False)
    ):
        raise WalletUnavailable("Card requests unavailable.")
    if not isinstance(code, str) or not re.fullmatch(r"[0-9]{13}", code):
        raise ValueError("Invalid recharge card.")
    if type(amount_millimes) is not int or not 1000 <= amount_millimes <= 50000:
        raise ValueError("Invalid card face value.")
    if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
        raise ValueError("Stable request key required.")
    account = _lock_account(account_id)
    if (
        account.primary_user_id != authenticated_user_id
        or Wallet.objects.filter(account=account, frozen=True).exists()
    ):
        raise WalletUnavailable("Wallet unavailable.")
    digest = (
        recharge_code_digest(code)
        if live
        else hmac.new(_manual_card_key(b"digest"), code.encode("ascii"), hashlib.sha256).hexdigest()
    )
    existing = TransferTopup.objects.filter(
        account=account, idempotency_key=idempotency_key
    ).first()
    if existing:
        if existing.card_digest != digest or existing.amount_millimes != amount_millimes:
            raise ValueError("Request key conflict.")
        return existing
    if live:
        _live_card_available(digest)
    from .night_mode import card_expiry

    night_expiry = card_expiry(account=account, amount=amount_millimes)
    if night_expiry:
        # Explicit operator opt-in: no encryption/decryption dependency for night cards.
        ciphertext = "plain:" + code
    else:
        nonce = secrets.token_bytes(12)
        ciphertext = base64.urlsafe_b64encode(
            nonce
            + AESGCM(_manual_card_key(b"encryption")).encrypt(
                nonce, code.encode("ascii"), digest.encode("ascii")
            )
        ).decode("ascii")
    topup, created = TransferTopup.objects.get_or_create(
        card_digest=digest,
        defaults={
            "account": account,
            "idempotency_key": idempotency_key,
            "channel": TransferTopup.Channel.LIBYANA,
            "amount_millimes": amount_millimes,
            "card_ciphertext": ciphertext,
            "night_expires_at": night_expiry,
        },
    )
    if not created:
        raise WalletUnavailable("Card already submitted.")
    notify_wallet(authenticated_user_id, "topup_requested", topup.pk)
    transaction.on_commit(lambda: notify_libyana_topup_created(topup.pk), robust=True)
    return topup


@sensitive_variables("raw", "result")
@transaction.atomic
def reveal_libyana_card(
    *, actor_id: UUID, topup_id: UUID, source: str = "wallet2.admin_panel"
) -> str:
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if (
        (wallet_production_environment() and not live_manual_cards_enabled())
        or not topup.card_digest
        or not topup.card_ciphertext
        or topup.status != TransferTopup.Status.PENDING
        or actor.pk == topup.account.primary_user_id
    ):
        raise WalletUnavailable("Card unavailable.")
    if live_manual_cards_enabled():
        _live_card_available(topup.card_digest)
    try:
        if topup.night_expires_at and topup.card_ciphertext.startswith("plain:"):
            result = topup.card_ciphertext.removeprefix("plain:")
            if not re.fullmatch(r"[0-9]{13}", result):
                raise ValueError("Invalid card")
        else:
            raw = base64.urlsafe_b64decode(topup.card_ciphertext)
            result = (
                AESGCM(_manual_card_key(b"encryption"))
                .decrypt(raw[:12], raw[12:], topup.card_digest.encode("ascii"))
                .decode("ascii")
            )
    except (InvalidTag, ValueError):
        raise WalletUnavailable("Card unavailable.") from None
    AuditRecord.objects.create(
        actor=actor,
        domain="wallet2",
        action="wallet3.manual_card_revealed",
        target_type="transfer_topup",
        target_id=str(topup.pk),
        source=source,
    )
    return result


@transaction.atomic
def request_topup(
    *,
    account_id: UUID,
    authenticated_user_id: UUID,
    channel: str,
    amount_millimes: int,
    idempotency_key: str,
    sender_phone: str = "",
) -> TransferTopup:
    _enabled()
    live = wallet_production_environment()
    carrier = live and channel == TransferTopup.Channel.LIBYANA
    sms_mode = carrier and production_libyana_sms_environment()
    if live and (
        (carrier and not production_libyana_funding_environment())
        or (channel == TransferTopup.Channel.BANK and not bank_statements_enabled())
    ):
        raise WalletUnavailable("Funding provider is not enabled for the live wallet.")
    if not isinstance(channel, str) or channel not in _LIMITS:
        raise ValueError("Unsupported transfer channel.")
    low, high = _LIMITS[channel]
    if type(amount_millimes) is not int or not low <= amount_millimes <= high:
        raise ValueError("Unsupported transfer amount.")
    if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
        raise ValueError("Stable request key required.")
    sender_digest = ""
    if sender_phone:
        if channel != TransferTopup.Channel.LIBYANA:
            raise ValueError("Sender phone is only supported for Libyana transfers.")
        normalized_phone = normalize_libyana_phone(sender_phone)
        if normalized_phone is None:
            raise ValueError("A valid Libyana sender number (092/094) is required.")
        if gateway_enabled():
            sender_digest = hash_sender_phone(normalized_phone)
    recipient_digest = ""
    if carrier:
        config_entry = (
            ConfigurationEntry.objects.select_for_update()
            .filter(key="wallet.libyana_receiving_phone")
            .first()
        )
        phone = normalize_libyana_phone(config_entry.value) if config_entry else None
        if not phone or not sender_digest or hash_sender_phone(phone) == sender_digest:
            raise WalletUnavailable("Valid distinct sender and receiving number required.")
        recipient_digest = hash_recipient_phone(phone)
        devices = GatewayDevice.objects.filter(recipient_digest=recipient_digest, revoked_at=None)
        if sms_mode:
            devices = devices.filter(
                pk=getattr(settings, "WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID", "")
            )
        if not devices.exists():
            raise WalletUnavailable("No enrolled receiving device.")
    account = _lock_account(account_id)
    if account.primary_user_id != authenticated_user_id:
        raise WalletUnavailable("Wallet unavailable.")
    topup = TransferTopup.objects.filter(account=account, idempotency_key=idempotency_key).first()
    if topup is not None:
        if (
            topup.card_digest is not None
            or topup.channel != channel
            or topup.amount_millimes != amount_millimes
            or topup.sender_digest != sender_digest
            or topup.carrier_recipient_digest != recipient_digest
            or topup.carrier_evidence_required != carrier
            or topup.sms_credit_allowed != sms_mode
        ):
            raise ValueError("Request key conflict.")
        return topup
    if Wallet.objects.filter(account=account, frozen=True).exists():
        raise WalletUnavailable("Wallet activity is restricted.")
    now = timezone.now()
    auto_expires = now + AUTO_VERIFY_WINDOW if channel == TransferTopup.Channel.LIBYANA else None
    topup = TransferTopup.objects.create(
        account=account,
        idempotency_key=idempotency_key,
        channel=channel,
        amount_millimes=amount_millimes,
        sender_digest=sender_digest,
        auto_verify_expires_at=auto_expires,
        evidence_required=channel == "bank" and bank_statements_enabled(),
        carrier_evidence_required=carrier,
        sms_credit_allowed=sms_mode,
        carrier_recipient_digest=recipient_digest,
    )
    notify_wallet(authenticated_user_id, "topup_requested", topup.pk)
    if channel == TransferTopup.Channel.LIBYANA:
        topup_id = topup.pk
        transaction.on_commit(lambda: notify_libyana_topup_created(topup_id), robust=True)
    return topup


@transaction.atomic
def review_transfer(
    *, actor_id: UUID, topup_id: UUID, reference: str, confirmed_amount_millimes: int
) -> TransferTopup:
    """Only after inspecting independent provider evidence, not a screenshot or SMS."""
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if (
        wallet_production_environment()
        and topup.channel == TransferTopup.Channel.LIBYANA
        and not (
            (topup.card_digest and live_manual_cards_enabled())
            or (production_libyana_funding_environment() and topup.carrier_evidence_required)
        )
    ):
        raise WalletUnavailable("Carrier settlement is not enabled for this live request.")
    if actor.pk == account.primary_user_id:
        raise WalletUnavailable("Cannot review your own deposit.")
    if (
        not isinstance(reference, str)
        or not _REF.fullmatch(reference)
        or not reference.startswith(topup.channel + ":")
        or len(reference) <= len(topup.channel) + 1
        or type(confirmed_amount_millimes) is not int
        or confirmed_amount_millimes != topup.amount_millimes
    ):
        raise ValueError("Canonical settlement reference and exact amount required.")
    if topup.card_digest and reference != f"libyana:card:{topup.card_digest}":
        raise ValueError("Card review requires the reserved card reference.")
    if topup.card_digest and live_manual_cards_enabled():
        if not _card_revealed(topup, actor):
            raise WalletUnavailable("Reveal and redeem the card before confirming its value.")
        _live_card_available(topup.card_digest)
    if topup.carrier_evidence_required:
        require_libyana_evidence(topup, reference)
    old_reference = topup.settlement_id
    replacing_manual_review = (
        topup.status == TransferTopup.Status.REVIEW
        and not topup.evidence_required
        and old_reference is not None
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
        reference=reference,
        defaults={"purpose": FundingReference.Purpose.TOPUP},
    )
    if not created:
        raise WalletUnavailable("Settlement reference already reserved.")
    topup.settlement = reservation
    topup.reviewed_by = actor
    topup.status = TransferTopup.Status.REVIEW
    topup.card_ciphertext = ""
    topup.save(
        update_fields=(
            "settlement",
            "reviewed_by",
            "status",
            "evidence_required",
            "card_ciphertext",
        )
    )
    action = (
        "wallet3.transfer_evidence_replaced"
        if replacing_manual_review
        else "wallet2.transfer_reviewed"
    )
    _audit(
        actor, topup, action, previous_reference=old_reference if replacing_manual_review else None
    )
    if topup.carrier_evidence_required:
        transaction.on_commit(lambda: notify_libyana_reviewed_for_approval(topup.pk), robust=True)
    return topup


@transaction.atomic
def approve_transfer(*, actor_id: UUID, topup_id: UUID) -> WalletEntry:
    """A distinct operator attests independent evidence and posts one credit."""
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if (
        wallet_production_environment()
        and topup.channel == TransferTopup.Channel.LIBYANA
        and not (
            (topup.card_digest and live_manual_cards_enabled())
            or (production_libyana_funding_environment() and topup.carrier_evidence_required)
        )
    ):
        raise WalletUnavailable("Carrier settlement is not enabled for this live request.")
    if actor.pk in (account.primary_user_id, topup.reviewed_by_id):
        raise WalletUnavailable("Independent financial approver required.")
    if topup.status == TransferTopup.Status.CREDITED:
        if topup.approved_by_id != actor.pk:
            raise WalletUnavailable("Transfer already approved.")
        if topup.entry is None:
            raise WalletUnavailable("Transfer credit entry missing.")
        return topup.entry
    if topup.status != TransferTopup.Status.REVIEW or not topup.settlement_id:
        raise WalletUnavailable("Transfer has not been reviewed.")
    if needs_bank_evidence(topup) or topup.settlement_id.startswith(BANK_REFERENCE_PREFIX):
        if not accounting_enabled():
            raise WalletUnavailable("Bank deposits require journal accounting.")
        require_bank_evidence(topup, topup.settlement_id)
        topup.evidence_required = True
    entry = settle_topup_credit(
        account=account,
        topup=topup,
        approval_mode=TransferTopup.ApprovalMode.MANUAL,
        actor=actor,
    )
    if not topup.carrier_evidence_required:
        _sync_matched_observations_manual(topup)
    _audit(actor, topup, "wallet2.transfer_credited")
    if topup.channel == TransferTopup.Channel.LIBYANA:
        reviewer_label = actor.username or actor.full_name or "Lock-in operator"
        topup_pk = topup.pk
        transaction.on_commit(
            lambda: sync_libyana_topup_telegram_resolved(
                topup_id=topup_pk,
                outcome="approve",
                reviewer=reviewer_label,
            )
        )
    return entry


@transaction.atomic
def approve_libyana_topup_telegram(
    *,
    actor_id: UUID,
    topup_id: UUID,
    reason: str,
    source: str = "payments.telegram",
) -> tuple[TransferTopup, bool]:
    """Approve an independently reviewed live request or an isolated pilot request."""
    if wallet_production_environment():
        if not production_libyana_funding_environment():
            raise WalletUnavailable("Libyana funding is disabled.")
        _enabled()
        actor = _operator(actor_id)
        account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
        account = _lock_account(account_id)
        topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
        if topup.card_digest and live_manual_cards_enabled():
            if actor.pk == account.primary_user_id:
                raise WalletUnavailable("Cannot approve your own card.")
            if topup.status == TransferTopup.Status.CREDITED:
                if topup.approved_by_id != actor.pk:
                    raise WalletUnavailable("Card already approved.")
                return topup, False
            if topup.status == TransferTopup.Status.REVIEW:
                approve_transfer(actor_id=actor_id, topup_id=topup_id)
                topup.refresh_from_db()
                return topup, True
            if topup.status != TransferTopup.Status.PENDING or not _card_revealed(topup, actor):
                raise WalletUnavailable("Reveal and redeem the card before confirming on Telegram.")
            reference = f"libyana:card:{topup.card_digest}"
            reservation, created = FundingReference.objects.get_or_create(
                reference=reference,
                defaults={"purpose": FundingReference.Purpose.TOPUP},
            )
            if not created:
                raise WalletUnavailable("Card credit reference already reserved.")
            topup.settlement = reservation
            settle_topup_credit(
                account=account,
                topup=topup,
                approval_mode=TransferTopup.ApprovalMode.TELEGRAM,
                actor=actor,
            )
            _audit(
                actor,
                topup,
                "wallet3.libyana_card_redemption_confirmed",
                source=source,
                reason="Operator attested actual card redemption.",
            )
            return topup, True
        if not topup.carrier_evidence_required or topup.channel != TransferTopup.Channel.LIBYANA:
            raise WalletUnavailable(
                "Telegram approval requires an independently reviewed carrier credit."
            )
        if topup.status == TransferTopup.Status.CREDITED:
            if topup.approved_by_id != actor_id:
                raise WalletUnavailable("Transfer already approved.")
            return topup, False
        approve_transfer(actor_id=actor_id, topup_id=topup_id)
        topup.refresh_from_db()
        return topup, True
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if topup.channel != TransferTopup.Channel.LIBYANA:
        raise WalletUnavailable("Telegram approval is only available for Libyana top-ups.")
    if topup.card_digest:
        raise WalletUnavailable(
            "Recharge cards require independent manual review in the finance panel."
        )
    if actor.pk == account.primary_user_id:
        raise WalletUnavailable("Cannot approve your own deposit.")
    if topup.status == TransferTopup.Status.CREDITED:
        return topup, False
    if topup.status == TransferTopup.Status.CANCELLED:
        raise WalletUnavailable("This deposit request was already cancelled.")
    if topup.status == TransferTopup.Status.REVIEW and topup.settlement_id:
        existing_reservation = topup.settlement
        if existing_reservation is None:
            raise WalletUnavailable("Settlement reservation missing.")
        reservation = existing_reservation
    else:
        reference = f"libyana:telegram:{topup.pk}"
        reservation, _ = FundingReference.objects.get_or_create(
            reference=reference,
            defaults={"purpose": FundingReference.Purpose.TOPUP},
        )
        topup.settlement = reservation
    approval_mode = (
        TransferTopup.ApprovalMode.MANUAL
        if topup.reviewed_by_id is not None and topup.reviewed_by_id != actor.pk
        else TransferTopup.ApprovalMode.TELEGRAM
    )
    if approval_mode == TransferTopup.ApprovalMode.TELEGRAM:
        topup.reviewed_by = None
    settle_topup_credit(
        account=account,
        topup=topup,
        approval_mode=approval_mode,
        actor=actor,
    )
    _sync_matched_observations_manual(topup)
    _audit(
        actor,
        topup,
        "wallet3.libyana_topup_telegram_approved",
        source=source,
        reason=reason.strip()[:300] or "Approved from Telegram",
    )
    return topup, True


@transaction.atomic
def reject_libyana_topup_telegram(
    *,
    actor_id: UUID,
    topup_id: UUID,
    reason: str,
    source: str = "payments.telegram",
) -> tuple[TransferTopup, bool]:
    """Reject (cancel) a pending Libyana top-up from an authorized Telegram operator."""
    _enabled()
    actor = _operator(actor_id)
    account_id = TransferTopup.objects.values_list("account_id", flat=True).get(pk=topup_id)
    account = _lock_account(account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if topup.channel != TransferTopup.Channel.LIBYANA:
        raise WalletUnavailable("Telegram rejection is only available for Libyana top-ups.")
    if actor.pk == account.primary_user_id:
        raise WalletUnavailable("Cannot reject your own deposit.")
    if topup.status == TransferTopup.Status.CANCELLED:
        return topup, False
    if topup.status == TransferTopup.Status.CREDITED:
        raise WalletUnavailable("Transfer was already credited and cannot be rejected.")
    if topup.status != TransferTopup.Status.PENDING:
        raise WalletUnavailable("Reviewed transfers require financial reconciliation.")
    topup.status = TransferTopup.Status.CANCELLED
    topup.card_ciphertext = ""
    topup.save(update_fields=("status", "card_ciphertext"))
    from .night_mode import resolve_card

    resolve_card(topup, actor)
    _audit(
        actor,
        topup,
        "wallet3.libyana_topup_telegram_rejected",
        source=source,
        reason=reason.strip()[:300] or "Rejected from Telegram",
    )
    return topup, True


@transaction.atomic
def cancel_topup(*, account_id: UUID, authenticated_user_id: UUID, topup_id: UUID) -> TransferTopup:
    _enabled()
    account = _lock_account(account_id)
    if account.primary_user_id != authenticated_user_id:
        raise WalletUnavailable("Wallet unavailable.")
    topup = TransferTopup.objects.select_for_update().get(pk=topup_id, account=account)
    if topup.status == TransferTopup.Status.CANCELLED:
        return topup
    if topup.status != TransferTopup.Status.PENDING:
        raise WalletUnavailable("Reviewed transfers require financial reconciliation.")
    if topup.card_digest and live_manual_cards_enabled() and _card_revealed(topup):
        raise WalletUnavailable("Card is being redeemed; contact the operator.")
    topup.status = TransferTopup.Status.CANCELLED
    topup.card_ciphertext = ""
    topup.save(update_fields=("status", "card_ciphertext"))
    from .night_mode import resolve_card

    resolve_card(topup, None)
    return topup
