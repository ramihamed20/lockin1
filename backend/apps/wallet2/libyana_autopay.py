"""Libyana Hybrid AutoPay 1.0 matching, verification, emergency switch, and Telegram sync.

Core invariants:
- SMS observations are NEVER authoritative proof of financial settlement.
- Automatic financial credit requires ALL of:
  1. Server setting ``LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = True`` (default False).
  2. Runtime emergency switch ``wallet.libyana_autopay_enabled = True`` (default False).
  3. Unambiguous single pending Libyana top-up within the 30-minute automatic window.
  4. Unique, unclaimed independent ``ProviderSettlement`` verification record.
- First valid approval wins: manual and automatic approvals share one atomic,
  idempotent settlement service (``settle_topup_credit``) with identical PostgreSQL
  lock ordering (SubscriptionAccount -> TransferTopup -> Wallet).
- Telegram failures never interrupt or roll back payment settlement.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import connection, transaction

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.subscriptions.models import SubscriptionAccount
from apps.system_configuration.models import ConfigurationEntry
from apps.system_configuration.services import get_configuration_value, update_configuration

from .models import (
    FundingReference,
    GatewayObservation,
    ProviderSettlement,
    TransferTopup,
)

logger = logging.getLogger("lockin.wallet2.libyana_autopay")

AUTO_VERIFY_WINDOW = timedelta(minutes=30)
CLOCK_SKEW_TOLERANCE = timedelta(seconds=60)
EMERGENCY_SWITCH_KEY = "wallet.libyana_autopay_enabled"
LIBYANA_CARRIER_REF_PREFIX = "libyana:carrier:"


def auto_credit_server_enabled() -> bool:
    """Server-level hard gate; defaults to False everywhere."""
    return getattr(settings, "LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED", False) is True


def auto_credit_runtime_enabled() -> bool:
    """Admin Panel 3.0 emergency switch; defaults to False."""
    try:
        return bool(get_configuration_value(EMERGENCY_SWITCH_KEY))
    except Exception:
        return False


def auto_credit_effective_enabled() -> bool:
    """True only when both server gate and emergency switch allow automatic credit."""
    return (
        auto_credit_server_enabled()
        and auto_credit_runtime_enabled()
        and connection.vendor == "postgresql"
    )


def get_autopay_switch_state() -> dict[str, Any]:
    """Return current emergency switch and server-gate status for Admin Panel 3.0."""
    entry = ConfigurationEntry.objects.filter(key=EMERGENCY_SWITCH_KEY).first()
    runtime_enabled = bool(entry.value) if entry is not None else False
    version = entry.version if entry is not None else 1
    server_enabled = auto_credit_server_enabled()
    return {
        "server_enabled": server_enabled,
        "runtime_enabled": runtime_enabled,
        "effective_enabled": server_enabled and runtime_enabled,
        "version": version,
        "updated_at": entry.updated_at.isoformat() if entry is not None else None,
    }


@transaction.atomic
def set_autopay_emergency_switch(
    *,
    actor: User,
    enabled: bool,
    reason: str,
    source: str = "wallet2.admin_panel",
) -> dict[str, Any]:
    """Toggle the Admin Panel 3.0 emergency switch without affecting manual payments."""
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 8:
        raise ValueError("A reason of at least 8 characters is required.")
    entry, _ = ConfigurationEntry.objects.select_for_update().get_or_create(
        key=EMERGENCY_SWITCH_KEY,
        defaults={"value_type": "boolean", "value": False},
    )
    previous = bool(entry.value)
    updated = update_configuration(
        key=EMERGENCY_SWITCH_KEY,
        value=bool(enabled),
        expected_version=entry.version,
        actor=actor,
        reason=cleaned_reason,
        source=source,
    )
    AuditRecord.objects.create(
        actor=actor,
        action="wallet3.libyana_autopay_switch_updated",
        domain="wallet2",
        target_type="system_configuration",
        target_id=EMERGENCY_SWITCH_KEY,
        reason=cleaned_reason,
        source=source,
        previous_state={"enabled": previous},
        new_state={"enabled": bool(updated.value)},
    )
    return {
        "server_enabled": auto_credit_server_enabled(),
        "runtime_enabled": bool(updated.value),
        "effective_enabled": auto_credit_server_enabled() and bool(updated.value),
        "version": updated.version,
        "updated_at": updated.updated_at.isoformat(),
    }


def verify_independent_libyana_settlement(
    *,
    topup: TransferTopup,
    observation: GatewayObservation,
) -> ProviderSettlement | None:
    """Require an independent, unclaimed ProviderSettlement record before auto-credit.

    Genuine Libyana balance-transfer SMS messages contain no unique carrier
    transaction reference. Never treat sender, amount, timestamp, or local SMS
    fingerprint alone as proof of settlement.
    """
    window_start = topup.created_at - CLOCK_SKEW_TOLERANCE
    window_end = topup.auto_verify_expires_at or (topup.created_at + AUTO_VERIFY_WINDOW)
    claimed_refs = FundingReference.objects.values_list("reference", flat=True)
    queryset = ProviderSettlement.objects.filter(
        provider="libyana",
        purpose="topup",
        amount_millimes=topup.amount_millimes,
        occurred_at__gte=window_start,
        occurred_at__lte=window_end,
    ).exclude(reference__in=claimed_refs)

    if observation.carrier_reference:
        expected_ref = f"{LIBYANA_CARRIER_REF_PREFIX}{observation.carrier_reference}"
        queryset = queryset.filter(reference=expected_ref)
    else:
        # Without a carrier reference in SMS, independent settlement must
        # explicitly bind to this payment request intent.
        queryset = queryset.filter(intent_reference=topup.pk)

    matches = list(queryset[:2])
    if len(matches) != 1:
        return None
    return matches[0]


def format_libyana_topup_telegram_text(topup: TransferTopup) -> str:
    """Format the Telegram notification message for a Libyana hybrid top-up request."""
    if topup.card_digest:
        return "\n".join(("🔔 طلب شحن بكرت ليبيانا", f"Account: {topup.account.display_name}",
            f"القيمة المصرح بها: {topup.amount_millimes // 1000}.{topup.amount_millimes % 1000:03d} LYD",
            f"Request: #{topup.pk}", "بانتظار التحقق اليدوي في المركز المالي. رمز الكرت محفوظ مشفرًا وليس في Telegram."))
    whole = topup.amount_millimes // 1000
    frac = topup.amount_millimes % 1000
    expires = (
        topup.auto_verify_expires_at.isoformat()
        if topup.auto_verify_expires_at
        else (topup.created_at + AUTO_VERIFY_WINDOW).isoformat()
    )
    return "\n".join(
        (
            "🔔 طلب شحن محفظة ليبيانا (Hybrid AutoPay)",
            f"👤 Account: {topup.account.display_name}",
            f"💰 المبلغ: {whole}.{frac:03d} LYD",
            "💳 الطريقة: تحويل رصيد ليبيانا",
            f"⏱️ نافذة التحقق التلقائي تنتهي: {expires}",
            f"📄 Request: #{topup.pk}",
            "🟡 الحالة: بانتظار التحقق التلقائي (30 دقيقة) أو الاعتماد اليدوي",
        )
    )


def notify_libyana_topup_created(topup_id: UUID) -> None:
    """Best-effort post-commit Telegram notification with manual Approve/Reject buttons."""
    from apps.payments.telegram import (
        configured_chat_id,
        send_hybrid_topup_notification,
    )

    try:
        topup = TransferTopup.objects.select_related("account").filter(pk=topup_id).first()
        if topup is None or topup.status != TransferTopup.Status.PENDING:
            return
        chat_id = configured_chat_id()
        if not chat_id:
            return
        text = format_libyana_topup_telegram_text(topup)
        message_id = send_hybrid_topup_notification(
            topup_id=topup.pk,
            chat_id=chat_id,
            text=text,
            allow_buttons=not bool(topup.card_digest),
        )
        if message_id is not None:
            TransferTopup.objects.filter(pk=topup.pk).update(
                telegram_chat_id=chat_id,
                telegram_message_id=message_id,
                telegram_message_text=text,
            )
    except Exception:
        logger.warning("Best-effort Telegram notification failed for topup %s", topup_id)


def sync_libyana_topup_telegram_resolved(
    *,
    topup_id: UUID,
    outcome: str,
    reviewer: str,
) -> None:
    """Best-effort post-commit Telegram message update removing obsolete buttons."""
    from apps.payments.telegram import resolve_payment_message

    try:
        topup = TransferTopup.objects.filter(pk=topup_id).first()
        if (
            topup is None
            or not topup.telegram_chat_id
            or topup.telegram_message_id is None
        ):
            return
        resolve_payment_message(
            chat_id=topup.telegram_chat_id,
            message_id=int(topup.telegram_message_id),
            original_text=topup.telegram_message_text or format_libyana_topup_telegram_text(topup),
            outcome=outcome,
            reviewer=reviewer,
        )
    except Exception:
        logger.warning("Best-effort Telegram update failed for topup %s", topup_id)


def notify_matched_libyana_transfer(topup_id: UUID) -> None:
    """A matched SMS is a notification, not a settlement or approval."""
    from apps.payments.telegram import notify_wallet_financial_event

    try:
        topup = TransferTopup.objects.filter(pk=topup_id, status=TransferTopup.Status.PENDING).first()
        if topup:
            amount = f"{topup.amount_millimes // 1000}.{topup.amount_millimes % 1000:03d}"
            notify_wallet_financial_event(text=(
                "📱 وصل تحويل ليبيانا وتمت مطابقة الرسالة\n"
                f"المبلغ: {amount} LYD\nالطلب: {topup.pk}\n"
                "بانتظار المراجعة المالية — لم تتم إضافة الرصيد."
            ), pending=True)
    except Exception:
        logger.warning("Best-effort Libyana match notification failed for %s", topup_id)


def process_gateway_observation(
    *,
    observation: GatewayObservation,
    now: datetime,
) -> str:
    """Match a verified-signature gateway transfer observation against pending Libyana top-ups.

    Must be called inside the caller's ``transaction.atomic()`` block.
    Returns the resulting observation state string.
    """
    from .transfers import settle_topup_credit

    if observation.state in (GatewayObservation.State.TEST, GatewayObservation.State.DUPLICATE):
        return observation.state

    # Check candidates within the 30-minute automatic matching window.
    candidates = list(
        TransferTopup.objects.filter(
            channel=TransferTopup.Channel.LIBYANA,
            status=TransferTopup.Status.PENDING,
            sender_digest=observation.sender_digest,
            amount_millimes=observation.amount_millimes,
            matched_observation__isnull=True,
            created_at__lte=observation.observation_at + CLOCK_SKEW_TOLERANCE,
            auto_verify_expires_at__gte=max(observation.observation_at, now),
        )
        .exclude(sender_digest="")
        .order_by("created_at", "id")[:2]
    )

    if len(candidates) == 0:
        # Check whether a matching Libyana top-up was already manually approved.
        already_credited = TransferTopup.objects.filter(
            channel=TransferTopup.Channel.LIBYANA,
            status=TransferTopup.Status.CREDITED,
            sender_digest=observation.sender_digest,
            amount_millimes=observation.amount_millimes,
            created_at__lte=observation.observation_at + CLOCK_SKEW_TOLERANCE,
            created_at__gte=observation.observation_at - AUTO_VERIFY_WINDOW,
        ).exclude(sender_digest="").exists()
        if already_credited:
            observation.state = GatewayObservation.State.MANUAL_APPROVED
            observation.save(update_fields=("state",))
            return observation.state
        if not timedelta(0) <= now - observation.observation_at <= AUTO_VERIFY_WINDOW:
            observation.state = GatewayObservation.State.REVIEW
            observation.save(update_fields=("state",))
        return observation.state

    if len(candidates) > 1:
        # Ambiguous match: multiple pending requests share sender + amount in window.
        observation.state = GatewayObservation.State.REVIEW
        observation.save(update_fields=("state",))
        AuditRecord.objects.create(
            action="wallet3.libyana_observation_ambiguous",
            domain="wallet2",
            target_type="gateway_observation",
            target_id=str(observation.event_id),
            reason=(
                "Multiple pending Libyana top-ups matched sender and amount; "
                "manual review required."
            ),
            source="wallet2.libyana_autopay",
            metadata={
                "candidate_count": len(candidates),
                "amount_millimes": observation.amount_millimes,
            },
        )
        return observation.state

    candidate = candidates[0]
    # Canonical lock order: SubscriptionAccount -> TransferTopup -> Wallet
    account = SubscriptionAccount.objects.select_for_update().get(pk=candidate.account_id)
    topup = TransferTopup.objects.select_for_update().get(pk=candidate.pk, account=account)

    if topup.status == TransferTopup.Status.CREDITED:
        observation.state = GatewayObservation.State.MANUAL_APPROVED
        observation.save(update_fields=("state",))
        return observation.state
    if topup.status != TransferTopup.Status.PENDING or topup.matched_observation_id is not None:
        observation.state = GatewayObservation.State.REVIEW
        observation.save(update_fields=("state",))
        return observation.state

    observation.state = GatewayObservation.State.MATCHED
    observation.save(update_fields=("state",))
    transaction.on_commit(lambda: notify_matched_libyana_transfer(topup.pk), robust=True)

    if not auto_credit_effective_enabled():
        return observation.state

    settlement = verify_independent_libyana_settlement(topup=topup, observation=observation)
    if settlement is None:
        AuditRecord.objects.create(
            action="wallet3.libyana_auto_credit_awaiting_verification",
            domain="wallet2",
            target_type="transfer_topup",
            target_id=str(topup.pk),
            reason=(
                "SMS observation matched but independent settlement verification "
                "is absent or ambiguous."
            ),
            source="wallet2.libyana_autopay",
            metadata={
                "event_id": str(observation.event_id),
                "amount_millimes": topup.amount_millimes,
            },
        )
        return observation.state

    reservation, created = FundingReference.objects.get_or_create(
        reference=settlement.reference,
        defaults={"purpose": FundingReference.Purpose.TOPUP},
    )
    if not created:
        observation.state = GatewayObservation.State.REVIEW
        observation.save(update_fields=("state",))
        return observation.state

    topup.settlement = reservation
    settle_topup_credit(
        account=account,
        topup=topup,
        approval_mode=TransferTopup.ApprovalMode.AUTOMATIC,
        actor=None,
        observation=observation,
    )
    observation.state = GatewayObservation.State.AUTO_APPROVED
    observation.save(update_fields=("state",))

    AuditRecord.objects.create(
        action="wallet3.libyana_topup_auto_approved",
        domain="wallet2",
        target_type="transfer_topup",
        target_id=str(topup.pk),
        reason=(
            "Verified independent settlement matched Android Gateway observation "
            "within 30-minute window."
        ),
        source="wallet2.libyana_autopay",
        new_state={
            "channel": topup.channel,
            "amount_millimes": topup.amount_millimes,
            "status": topup.status,
            "approval_mode": topup.approval_mode,
            "event_id": str(observation.event_id),
            "settlement_reference": reservation.reference,
        },
    )

    topup_id = topup.pk
    transaction.on_commit(
        lambda: sync_libyana_topup_telegram_resolved(
            topup_id=topup_id,
            outcome="auto_approve",
            reviewer="Libyana AutoPay",
        )
    )
    return observation.state
