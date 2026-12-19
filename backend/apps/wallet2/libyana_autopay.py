"""Libyana Hybrid AutoPay 1.0 matching, verification, emergency switch, and Telegram sync.

Core invariants:
- SMS observations are not independent carrier settlement evidence.
- The explicit production SMS-only mode accepts this risk, with its own provenance.
- Automatic financial credit requires ALL of:
  1. Server setting ``LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = True`` (default False).
  2. Runtime emergency switch ``wallet.libyana_autopay_enabled = True`` (default False).
  3. Unambiguous single pending Libyana top-up within the 30-minute automatic window.
  4. Independent ``ProviderSettlement`` or an explicitly opted-in eligible SMS credit.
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
from django.db.models import Q

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.subscriptions.models import SubscriptionAccount
from apps.system_configuration.models import ConfigurationEntry
from apps.system_configuration.services import get_configuration_value, update_configuration
from platform_core.wallet_environment import (
    production_libyana_funding_environment,
    production_libyana_sms_environment,
    staging_wallet_environment,
    wallet_production_environment,
)

from .models import (
    FundingReference,
    GatewayObservation,
    ProviderSettlement,
    TransferTopup,
    Wallet,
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
        return get_configuration_value(EMERGENCY_SWITCH_KEY) is True
    except Exception:
        return False


def auto_credit_effective_enabled() -> bool:
    """True only when both server gate and emergency switch allow automatic credit."""
    return (
        auto_credit_server_enabled()
        and auto_credit_runtime_enabled()
        and connection.vendor == "postgresql"
    )


def staging_test_auto_credit_configured() -> bool:
    """An explicit single-account/device pilot, never independent settlement."""
    if (
        not staging_wallet_environment()
        or connection.vendor != "postgresql"
        or not getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
        or auto_credit_server_enabled()
        or not getattr(settings, "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False)
        or not getattr(settings, "LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED", False)
    ):
        return False
    try:
        UUID(str(getattr(settings, "LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID", None)))
        UUID(str(getattr(settings, "LIBYANA_STAGING_SMS_TEST_DEVICE_ID", None)))
    except (AttributeError, ValueError, TypeError):
        return False
    return True


def staging_test_auto_credit_enabled() -> bool:
    return staging_test_auto_credit_configured() and auto_credit_runtime_enabled()


def _lock_enabled_switch() -> bool:
    switch = ConfigurationEntry.objects.select_for_update().filter(key=EMERGENCY_SWITCH_KEY).first()
    return switch is not None and switch.value is True


def get_autopay_switch_state() -> dict[str, Any]:
    """Return current emergency switch and server-gate status for Admin Panel 3.0."""
    entry = ConfigurationEntry.objects.filter(key=EMERGENCY_SWITCH_KEY).first()
    runtime_enabled = entry is not None and entry.value is True
    version = entry.version if entry is not None else 1
    server_enabled = auto_credit_server_enabled()
    return {
        "server_enabled": server_enabled,
        "runtime_enabled": runtime_enabled,
        "effective_enabled": server_enabled
        and runtime_enabled
        and connection.vendor == "postgresql",
        "staging_test_configured": staging_test_auto_credit_configured(),
        "staging_test_enabled": staging_test_auto_credit_configured() and runtime_enabled,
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
        "effective_enabled": auto_credit_server_enabled()
        and bool(updated.value)
        and connection.vendor == "postgresql",
        "staging_test_configured": staging_test_auto_credit_configured(),
        "staging_test_enabled": staging_test_auto_credit_configured() and bool(updated.value),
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

    if topup.carrier_evidence_required:
        from .settlements import lock_bank_intent

        lock_bank_intent(topup.pk)
        queryset = queryset.filter(intent_reference=topup.pk, occurred_at__gte=topup.created_at)
        if observation.carrier_reference:
            queryset = queryset.filter(
                reference=f"{LIBYANA_CARRIER_REF_PREFIX}{observation.carrier_reference.lower()}"
            )
    elif observation.carrier_reference:
        expected_ref = f"{LIBYANA_CARRIER_REF_PREFIX}{observation.carrier_reference}"
        queryset = queryset.filter(
            Q(intent_reference__isnull=True) | Q(intent_reference=topup.pk),
            reference=expected_ref,
        )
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
        return "\n".join(
            (
                "🔔 طلب شحن بكرت ليبيانا — قبول ليلي مؤقت"
                if topup.night_expires_at
                else "🔔 طلب شحن بكرت ليبيانا",
                f"Account: {topup.account.display_name}",
                f"القيمة المصرح بها: {topup.amount_millimes // 1000}."
                f"{topup.amount_millimes % 1000:03d} LYD",
                f"Request: #{topup.pk}",
                (
                    "اضغط عرض رقم الكرت، واشحنه فعليًا وتحقق من قيمته، ثم أكد النجاح هنا."
                    if production_libyana_sms_environment()
                    else "بانتظار التحقق اليدوي في المركز المالي. رمز الكرت محفوظ وليس في Telegram."
                ),
            )
        )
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
            (
                "🟡 الحالة: بانتظار مطابقة SMS (دون إثبات تسوية مستقل)"
                if topup.sms_credit_allowed
                else "🟡 الحالة: بانتظار التحقق التلقائي (30 دقيقة) أو الاعتماد اليدوي"
            ),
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
            allow_buttons=(bool(topup.card_digest) and production_libyana_sms_environment())
            or (not topup.card_digest and not wallet_production_environment()),
            card=bool(topup.card_digest),
        )
        if message_id is not None:
            TransferTopup.objects.filter(pk=topup.pk).update(
                telegram_chat_id=chat_id,
                telegram_message_id=message_id,
                telegram_message_text=text,
            )
    except Exception:
        logger.warning("Best-effort Telegram notification failed for topup %s", topup_id)


def notify_libyana_reviewed_for_approval(topup_id: UUID) -> None:
    """A second operator can approve a reviewed, independently verified live credit."""
    from apps.payments.telegram import configured_chat_id, send_hybrid_topup_notification

    try:
        reviewed = TransferTopup.objects.filter(
            pk=topup_id, status=TransferTopup.Status.REVIEW, carrier_evidence_required=True
        )
        topup = reviewed.first()
        chat_id = configured_chat_id()
        if topup is None or not chat_id:
            return
        text = (
            "Libyana verified credit — awaiting independent second approval.\n"
            f"Amount: {topup.amount_millimes // 1000}.{topup.amount_millimes % 1000:03d} LYD\n"
            f"Request: {topup.pk}"
        )
        message_id = send_hybrid_topup_notification(
            topup_id=topup.pk, chat_id=chat_id, text=text, allow_buttons=True, approval_only=True
        )
        if message_id is not None:
            reviewed.update(
                telegram_chat_id=chat_id,
                telegram_message_id=message_id,
                telegram_message_text=text,
            )
    except Exception:
        logger.warning("Best-effort Libyana approval notification failed for %s", topup_id)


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
        if topup is None:
            return
        if not topup.telegram_chat_id or topup.telegram_message_id is None:
            if topup.carrier_evidence_required and topup.status == TransferTopup.Status.CREDITED:
                from apps.payments.telegram import notify_wallet_financial_event

                source = "SMS-based" if topup.sms_credit_allowed else "Verified"
                notify_wallet_financial_event(
                    text=f"{source} Libyana credit approved — Request: {topup.pk}"
                )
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
        topup = TransferTopup.objects.filter(
            pk=topup_id, status=TransferTopup.Status.PENDING
        ).first()
        if topup:
            amount = f"{topup.amount_millimes // 1000}.{topup.amount_millimes % 1000:03d}"
            notify_wallet_financial_event(
                text=(
                    "📱 وصل تحويل ليبيانا وتمت مطابقة الرسالة\n"
                    f"المبلغ: {amount} LYD\nالطلب: {topup.pk}\n"
                    "بانتظار المراجعة المالية — لم تتم إضافة الرصيد."
                ),
                pending=True,
            )
    except Exception:
        logger.warning("Best-effort Libyana match notification failed for %s", topup_id)


def notify_staging_test_credit(topup_id: UUID) -> None:
    """Explicitly label synthetic credit; no approval callbacks."""
    from apps.payments.telegram import notify_wallet_financial_event

    try:
        notify_wallet_financial_event(
            text=f"STAGING TEST ONLY: 1 LYD synthetic credit. Request: {topup_id}. "
            "No independent provider settlement verified.",
        )
    except Exception:
        logger.warning("Staging test credit notification failed for %s", topup_id)


def _credit_staging_sms_test(
    *,
    account: SubscriptionAccount,
    topup: TransferTopup,
    observation: GatewayObservation,
    now: datetime,
) -> bool:
    """Called only for a freshly matched signed event under gateway/account locks."""
    from .transfers import settle_topup_credit

    if not staging_test_auto_credit_configured():
        return False
    if (
        account.pk != UUID(str(getattr(settings, "LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID", "")))
        or observation.device_id
        != UUID(str(getattr(settings, "LIBYANA_STAGING_SMS_TEST_DEVICE_ID", "")))
        or topup.amount_millimes != 1000
        or observation.amount_millimes != 1000
        or observation.state != GatewayObservation.State.MATCHED
        or topup.status != TransferTopup.Status.PENDING
        or topup.channel != TransferTopup.Channel.LIBYANA
        or topup.card_digest
        or topup.evidence_required
        or topup.matched_observation_id is not None
        or not observation.sender_digest
        or topup.sender_digest != observation.sender_digest
        or not observation.transfer_digest
        or topup.auto_verify_expires_at is None
        or not topup.created_at - CLOCK_SKEW_TOLERANCE
        <= observation.observation_at
        <= observation.received_at
        <= topup.auto_verify_expires_at
        or not timedelta(0) <= now - observation.observation_at <= AUTO_VERIFY_WINDOW
        or observation.received_at > now + CLOCK_SKEW_TOLERANCE
    ):
        return False
    # A locked read of the existing emergency switch avoids stale cached flags.
    if not _lock_enabled_switch():
        return False
    # Include historical/credited requests: never guess between competing matches.
    matches = TransferTopup.objects.filter(
        channel=TransferTopup.Channel.LIBYANA,
        sender_digest=observation.sender_digest,
        amount_millimes=1000,
        created_at__lt=observation.observation_at + timedelta(seconds=1),
        auto_verify_expires_at__gte=observation.received_at,
    )
    if list(matches.values_list("pk", flat=True)[:2]) != [topup.pk]:
        return False
    if (
        GatewayObservation.objects.filter(
            transfer_digest=observation.transfer_digest,
        )
        .exclude(pk=observation.pk)
        .exists()
    ):
        return False
    if TransferTopup.objects.filter(matched_observation=observation).exists():
        return False
    if Wallet.objects.filter(account=account, frozen=True).exists():
        return False

    # Hard lifetime cap: at most ten 1-LYD synthetic credits per test account,
    # including the earlier explicit replay. Account lock serializes the count.
    prefix = "staging:libyana-sms-test:"
    if (
        TransferTopup.objects.filter(
            account=account,
            status=TransferTopup.Status.CREDITED,
            settlement__reference__startswith=prefix,
        ).count()
        >= 10
    ):
        return False
    reservation, created = FundingReference.objects.get_or_create(
        reference=prefix + observation.transfer_digest,
        defaults={"purpose": FundingReference.Purpose.TOPUP},
    )
    if not created:
        return False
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
        action="wallet3.libyana_staging_test_credit",
        domain="wallet2",
        target_type="transfer_topup",
        target_id=str(topup.pk),
        reason="Synthetic staging SMS pilot; no independent provider settlement verified.",
        source="wallet2.staging_sms_autopay",
        new_state={
            "test_only": True,
            "amount_millimes": 1000,
            "event_id": str(observation.event_id),
            "reference": reservation.reference,
        },
    )
    transaction.on_commit(lambda: notify_staging_test_credit(topup.pk), robust=True)
    transaction.on_commit(
        lambda: sync_libyana_topup_telegram_resolved(
            topup_id=topup.pk,
            outcome="auto_approve",
            reviewer="STAGING TEST ONLY",
        ),
        robust=True,
    )
    return True


def sms_credit_eligible(
    *, topup: TransferTopup, observation: GatewayObservation, now: datetime
) -> bool:
    """Check the exact matched request under existing transaction and row locks."""
    if (
        not production_libyana_sms_environment()
        or not auto_credit_server_enabled()
        or not _lock_enabled_switch()
        or not topup.sms_credit_allowed
        or not topup.carrier_evidence_required
        or topup.status != TransferTopup.Status.PENDING
        or topup.channel != TransferTopup.Channel.LIBYANA
        or topup.card_digest
        or topup.evidence_required
        or topup.matched_observation_id is not None
        or str(observation.device_id)
        != getattr(settings, "WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID", "")
        or observation.device.revoked_at is not None
        or observation.event_id.version not in (3, 4)
        or observation.state != GatewayObservation.State.MATCHED
        or observation.device.recipient_digest != topup.carrier_recipient_digest
        or not observation.sender_digest
        or topup.sender_digest != observation.sender_digest
        or observation.amount_millimes != topup.amount_millimes
        or not 1000 <= observation.amount_millimes <= 50000
        or not observation.transfer_digest
        or topup.auto_verify_expires_at is None
        or not topup.created_at - timedelta(seconds=1)
        <= observation.observation_at
        <= observation.received_at
        <= topup.auto_verify_expires_at
        or observation.received_at < topup.created_at
        or not timedelta(0) <= now - observation.observation_at <= AUTO_VERIFY_WINDOW
        or now > topup.auto_verify_expires_at
    ):
        return False

    # Include previously credited and cancelled requests: never guess ownership
    # when the same sender and amount were requested by another account.
    overlapping = TransferTopup.objects.filter(
        channel=TransferTopup.Channel.LIBYANA,
        sender_digest=observation.sender_digest,
        amount_millimes=observation.amount_millimes,
        created_at__lt=observation.observation_at + timedelta(seconds=1),
        auto_verify_expires_at__gte=observation.received_at,
    )
    if list(overlapping.values_list("pk", flat=True)[:2]) != [topup.pk]:
        return False
    if (
        GatewayObservation.objects.filter(transfer_digest=observation.transfer_digest)
        .exclude(pk=observation.pk)
        .exists()
    ):
        return False
    if TransferTopup.objects.filter(matched_observation=observation).exists():
        return False
    # The installed v1 APK uses random UUIDs and receipt time rather than the
    # original SMS timestamp. Conservatively defer repeated same-sender/amount
    # credits within 24 hours when either observation lacks a carrier reference.
    # This reduces, but cannot eliminate, legacy SMS replay risk.
    recent_credits = GatewayObservation.objects.filter(
        device__recipient_digest=topup.carrier_recipient_digest,
        sender_digest=observation.sender_digest,
        amount_millimes=observation.amount_millimes,
        received_at__gte=observation.received_at - timedelta(hours=24),
        received_at__lte=observation.received_at,
        matched_topup__status=TransferTopup.Status.CREDITED,
    ).exclude(pk=observation.pk)
    if observation.event_id.version == 4:
        if observation.carrier_reference:
            recent_credits = recent_credits.filter(
                Q(carrier_reference="") | Q(carrier_reference=observation.carrier_reference)
            )
        if recent_credits.exists():
            return False
    return not Wallet.objects.filter(account_id=topup.account_id, frozen=True).exists()


def _credit_production_sms(
    *,
    account: SubscriptionAccount,
    topup: TransferTopup,
    observation: GatewayObservation,
    now: datetime,
) -> bool:
    from .transfers import settle_topup_credit

    if not sms_credit_eligible(topup=topup, observation=observation, now=now):
        return False
    reference = f"libyana:sms:{observation.transfer_digest}"
    reservation, created = FundingReference.objects.get_or_create(
        reference=reference, defaults={"purpose": FundingReference.Purpose.TOPUP}
    )
    if not created:
        return False
    topup.settlement = reservation
    settle_topup_credit(
        account=account,
        topup=topup,
        approval_mode=TransferTopup.ApprovalMode.AUTOMATIC,
        observation=observation,
    )
    observation.state = GatewayObservation.State.AUTO_APPROVED
    observation.save(update_fields=("state",))
    AuditRecord.objects.create(
        action="wallet3.libyana_sms_auto_credit",
        domain="wallet2",
        target_type="transfer_topup",
        target_id=str(topup.pk),
        source="wallet2.libyana_sms_autopay",
        reason="Merchant-authorized SMS-based credit; no independent provider settlement.",
        new_state={
            "amount_millimes": topup.amount_millimes,
            "event_id": str(observation.event_id),
            "settlement_reference": reference,
            "independent_evidence": False,
        },
    )
    transaction.on_commit(
        lambda: sync_libyana_topup_telegram_resolved(
            topup_id=topup.pk, outcome="auto_approve", reviewer="Libyana SMS AutoPay"
        ),
        robust=True,
    )
    return True


def process_gateway_observation(
    *,
    observation: GatewayObservation,
    now: datetime,
) -> str:
    """Match a verified-signature gateway transfer observation against pending Libyana top-ups.

    Must be called inside the caller's ``transaction.atomic()`` block.
    Returns the resulting observation state string.
    """
    from .services import WalletUnavailable
    from .transfers import _lock_account, settle_topup_credit

    fresh = observation.state == GatewayObservation.State.UNMATCHED
    if observation.state not in (
        GatewayObservation.State.UNMATCHED,
        GatewayObservation.State.MATCHED,
    ):
        return observation.state

    # Serialize live request creation and matching on the receiving-number row.
    # request_topup takes this lock before the account lock as well.
    if production_libyana_sms_environment():
        config = (
            ConfigurationEntry.objects.select_for_update()
            .filter(key="wallet.libyana_receiving_phone")
            .first()
        )
        if config is None:
            observation.state = GatewayObservation.State.REVIEW
            observation.save(update_fields=("state",))
            return observation.state

    # The gateway timestamp is rounded down to whole seconds. Also require that
    # the request existed when this SMS reached Lock-in, including on reprocessing.
    occurred_before = observation.observation_at + timedelta(seconds=1)
    candidates_query = TransferTopup.objects.filter(
        channel=TransferTopup.Channel.LIBYANA,
        status__in=(TransferTopup.Status.PENDING, TransferTopup.Status.REVIEW),
        sender_digest=observation.sender_digest,
        amount_millimes=observation.amount_millimes,
        matched_observation__isnull=True,
        created_at__lt=occurred_before,
        created_at__lte=observation.received_at,
        auto_verify_expires_at__gte=max(observation.observation_at, now),
    )
    candidates_query = candidates_query.exclude(sender_digest="")
    if production_libyana_funding_environment():
        if (
            observation.device.revoked_at is not None
            or not timedelta(0) <= now - observation.observation_at <= AUTO_VERIFY_WINDOW
        ):
            observation.state = GatewayObservation.State.REVIEW
            observation.save(update_fields=("state",))
            return observation.state
        candidates_query = candidates_query.filter(
            carrier_evidence_required=True,
            carrier_recipient_digest=observation.device.recipient_digest,
        )
    candidates = list(candidates_query.order_by("created_at", "id")[:2])

    if len(candidates) == 0:
        if production_libyana_funding_environment():
            observation.state = GatewayObservation.State.REVIEW
            observation.save(update_fields=("state",))
            return observation.state
        # Check whether a matching Libyana top-up was already manually approved.
        already_credited = (
            TransferTopup.objects.filter(
                channel=TransferTopup.Channel.LIBYANA,
                status=TransferTopup.Status.CREDITED,
                sender_digest=observation.sender_digest,
                amount_millimes=observation.amount_millimes,
                created_at__lt=occurred_before,
                created_at__lte=observation.received_at,
                created_at__gte=observation.observation_at - AUTO_VERIFY_WINDOW,
            )
            .exclude(sender_digest="")
            .exists()
        )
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
    try:
        account = _lock_account(candidate.account_id)
    except WalletUnavailable:
        observation.state = GatewayObservation.State.REVIEW
        observation.save(update_fields=("state",))
        return observation.state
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
    if fresh and _credit_staging_sms_test(
        account=account,
        topup=topup,
        observation=observation,
        now=now,
    ):
        return observation.state

    if fresh:
        transaction.on_commit(lambda: notify_matched_libyana_transfer(topup.pk), robust=True)

    if (
        not auto_credit_server_enabled()
        or connection.vendor != "postgresql"
        or not getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
        or not _lock_enabled_switch()
    ):
        return observation.state
    if Wallet.objects.filter(account=account, frozen=True).exists():
        return observation.state

    if topup.carrier_evidence_required:
        # Same sender/amount with a distinct observed transfer is ambiguous.
        competing = (
            GatewayObservation.objects.filter(
                device__recipient_digest=topup.carrier_recipient_digest,
                sender_digest=topup.sender_digest,
                amount_millimes=topup.amount_millimes,
                observation_at__gte=topup.created_at - CLOCK_SKEW_TOLERANCE,
                observation_at__lte=topup.auto_verify_expires_at,
            )
            .exclude(pk=observation.pk)
            .exclude(state__in=(GatewayObservation.State.TEST, GatewayObservation.State.DUPLICATE))
        )
        if competing.exists():
            observation.state = GatewayObservation.State.REVIEW
            observation.save(update_fields=("state",))
            return observation.state
    if topup.sms_credit_allowed and production_libyana_sms_environment():
        if _credit_production_sms(account=account, topup=topup, observation=observation, now=now):
            return observation.state
        observation.state = GatewayObservation.State.REVIEW
        observation.save(update_fields=("state",))
        return observation.state
    settlement = verify_independent_libyana_settlement(topup=topup, observation=observation)
    if settlement is not None and topup.carrier_evidence_required:
        from .settlements import require_libyana_evidence

        try:
            require_libyana_evidence(topup, settlement.reference)
        except WalletUnavailable:
            settlement = None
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
        ),
        robust=True,
    )
    return observation.state
