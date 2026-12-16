"""Authenticated Libyana observation intake for the isolated wallet pilot."""

import hashlib
import hmac
import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.audit.models import AuditRecord
from platform_core.wallet_environment import (
    production_gateway_environment,
    production_libyana_funding_environment,
    staging_wallet_environment,
)

from .libyana_autopay import AUTO_VERIFY_WINDOW, process_gateway_observation
from .libyana_sms import normalize_libyana_phone
from .models import GatewayDevice, GatewayObservation

_PHONE = re.compile(r"09[24][0-9]{7}", re.ASCII)
_CARRIER_REF = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{3,63}", re.ASCII)
_SECONDS = re.compile(r"[1-9][0-9]{9}", re.ASCII)
_SIGNATURE = re.compile(r"(?:[0-9a-f]{2}){8,72}", re.ASCII)
_PUBLIC_KEY = re.compile(r"04[0-9a-f]{128}", re.ASCII)
MAX_BODY_BYTES = 768
HEARTBEAT_TIMEOUT = timedelta(minutes=5)


class GatewayRejected(ValueError):
    pass


def heartbeat_timeout() -> timedelta:
    seconds = getattr(settings, "WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS", None)
    if type(seconds) is int and 300 <= seconds <= 3600:
        return timedelta(seconds=seconds)
    return HEARTBEAT_TIMEOUT


def gateway_enabled() -> bool:
    key = _privacy_key()
    return (
        (getattr(settings, "WALLET2_ENABLED", False) is True or production_gateway_environment())
        and connection.vendor == "postgresql"
        and isinstance(key, str)
        and len(key.encode()) >= 32
    )


def _privacy_key() -> str:
    if production_gateway_environment():
        return getattr(settings, "WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY", "")
    if getattr(settings, "ENVIRONMENT", "") == "testing":
        if getattr(settings, "WALLET3_GATEWAY_ENABLED", False) is True:
            return getattr(settings, "WALLET3_GATEWAY_PRIVACY_KEY", "")
    elif (
        getattr(settings, "LIBYANA_STAGING_GATEWAY_PROBES_ENABLED", False) is True
        and staging_wallet_environment()
    ):
        return getattr(settings, "LIBYANA_STAGING_GATEWAY_PRIVACY_KEY", "")
    return ""


@sensitive_variables("key", "value")
def _digest(namespace: str, value: bytes) -> str:
    key = _privacy_key()
    if not isinstance(key, str) or len(key.encode()) < 32:
        raise GatewayRejected("Gateway privacy key is unavailable.")
    return hmac.new(key.encode(), namespace.encode() + b"\0" + value, hashlib.sha256).hexdigest()


@sensitive_variables("normalized_phone")
def hash_sender_phone(normalized_phone: str) -> str:
    """Compute keyed HMAC-SHA256 digest of a normalized Libyana sender number."""
    if not _PHONE.fullmatch(normalized_phone):
        raise GatewayRejected("Invalid Libyana sender number.")
    return _digest("sender", normalized_phone.encode("ascii"))


@sensitive_variables("normalized_phone")
def hash_recipient_phone(normalized_phone: str) -> str:
    if not _PHONE.fullmatch(normalized_phone):
        raise GatewayRejected("Invalid Libyana recipient number.")
    return _digest("recipient", normalized_phone.encode("ascii"))


def record_gateway_error(*, device_id: UUID, code: str) -> None:
    """Record a non-sensitive gateway rejection code for Admin Panel diagnostics."""
    safe_code = re.sub(r"[^a-z0-9_.-]", "", code.lower())[:64] or "rejected"
    updated = GatewayDevice.objects.filter(pk=device_id, revoked_at=None).update(
        last_error_at=timezone.now(),
        last_error_code=safe_code,
    )
    if updated:
        AuditRecord.objects.create(
            action="wallet3.gateway_device_error",
            domain="wallet2",
            target_type="gateway_device",
            target_id=str(device_id),
            reason=safe_code,
            source="wallet2.gateway",
            metadata={"error_code": safe_code},
        )


def _public_key(encoded: str) -> ec.EllipticCurvePublicKey:
    if not _PUBLIC_KEY.fullmatch(encoded):
        raise GatewayRejected("Invalid gateway public key.")
    try:
        return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), bytes.fromhex(encoded))
    except ValueError:
        raise GatewayRejected("Invalid gateway public key.") from None


@sensitive_variables("recipient")
@transaction.atomic
def enroll_device(*, label: str, public_key: str, recipient: str = "") -> GatewayDevice:
    if not gateway_enabled():
        raise GatewayRejected("Gateway is disabled.")
    _public_key(public_key)
    if not 1 <= len(label.strip()) <= 80:
        raise GatewayRejected("Invalid gateway enrollment.")
    if production_gateway_environment() or getattr(settings, "ENVIRONMENT", "") == "testing":
        if not _PHONE.fullmatch(recipient):
            raise GatewayRejected("Invalid recipient.")
        recipient_digest = _digest("recipient", recipient.encode("ascii"))
    else:
        if recipient:
            raise GatewayRejected("The staging probe does not use a recipient number.")
        recipient_digest = _digest("recipient", b"staging-synthetic-gateway")
    device = GatewayDevice.objects.create(
        label=label.strip(),
        public_key=public_key,
        recipient_digest=recipient_digest,
    )
    AuditRecord.objects.create(
        action="wallet3.gateway_device_enrolled",
        domain="wallet2",
        target_type="gateway_device",
        target_id=str(device.pk),
        source="isolated_gateway_command",
    )
    return device


@transaction.atomic
def rotate_device(*, device_id: UUID, public_key: str, reason: str) -> GatewayDevice:
    _public_key(public_key)
    if not revoke_device(device_id=device_id, reason=reason):
        raise GatewayRejected("Only an active device can be rotated.")
    previous = GatewayDevice.objects.get(pk=device_id)
    replacement = GatewayDevice.objects.create(
        label=previous.label, public_key=public_key, recipient_digest=previous.recipient_digest
    )
    AuditRecord.objects.create(
        action="wallet3.gateway_device_rotated",
        domain="wallet2",
        target_type="gateway_device",
        target_id=str(replacement.pk),
        reason=reason.strip(),
        source="isolated_gateway_command",
        metadata={"previous_device_id": str(previous.pk)},
    )
    return replacement


@transaction.atomic
def revoke_device(*, device_id: UUID, reason: str) -> bool:
    if not gateway_enabled() or not 8 <= len(reason.strip()) <= 160:
        raise GatewayRejected("Gateway revocation requires an active pilot and an audit reason.")
    device = GatewayDevice.objects.select_for_update().filter(pk=device_id).first()
    if device is None:
        raise GatewayRejected("Device unavailable.")
    if device.revoked_at is not None:
        return False
    device.revoked_at = timezone.now()
    device.save(update_fields=("revoked_at",))
    AuditRecord.objects.create(
        action="wallet3.gateway_device_revoked",
        domain="wallet2",
        target_type="gateway_device",
        target_id=str(device.pk),
        reason=reason.strip(),
        source="isolated_gateway_command",
    )
    return True


def _unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise GatewayRejected("Repeated event field.")
    return result


@sensitive_variables("body", "payload", "sender", "transfer_tuple")
@transaction.atomic
def receive_event(
    *,
    device_id: UUID,
    issued_at: str,
    signature: str,
    body: bytes,
) -> tuple[str, bool]:
    if not gateway_enabled():
        raise GatewayRejected("Gateway is disabled.")
    if not 0 < len(body) <= MAX_BODY_BYTES:
        raise GatewayRejected("Invalid event length.")
    if not _SECONDS.fullmatch(issued_at) or not _SIGNATURE.fullmatch(signature):
        raise GatewayRejected("Invalid event credentials.")
    now = timezone.now()
    signed_at = datetime.fromtimestamp(int(issued_at), UTC)
    if not now - timedelta(minutes=5) <= signed_at <= now + timedelta(seconds=30):
        raise GatewayRejected("Event signature expired.")

    device = GatewayDevice.objects.select_for_update().filter(pk=device_id, revoked_at=None).first()
    if device is None:
        raise GatewayRejected("Device unavailable.")
    framing = f"lockin-gateway/v1\n{device_id}\n{issued_at}\n".encode("ascii")
    try:
        _public_key(device.public_key).verify(
            bytes.fromhex(signature),
            framing + body,
            ec.ECDSA(hashes.SHA256()),
        )
        payload = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_keys)
    except (InvalidSignature, UnicodeDecodeError, json.JSONDecodeError):
        raise GatewayRejected("Invalid event signature or payload.") from None
    if not isinstance(payload, dict):
        raise GatewayRejected("Invalid gateway event.")
    if payload == {"type": "heartbeat"}:
        if device.last_heartbeat_at is None or device.last_heartbeat_at < signed_at:
            device.last_heartbeat_at = signed_at
            device.save(update_fields=("last_heartbeat_at",))
            return "heartbeat", True
        return "heartbeat", False

    kind = payload.get("type")
    required_fields = {"type", "event_id", "amount_millimes", "occurred_at"}
    optional_fields: set[str] = set()
    synthetic = kind == "test_transfer"
    isolated_test = getattr(settings, "ENVIRONMENT", "") == "testing"
    staging_transfers = (
        getattr(settings, "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED", False) is True
        and staging_wallet_environment()
    )
    live_observation = production_gateway_environment()
    live_funding = production_libyana_funding_environment()
    if synthetic:
        if live_observation:
            raise GatewayRejected("Synthetic events are forbidden in production.")
        if (
            isolated_test
            and getattr(settings, "WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED", False) is not True
        ):
            raise GatewayRejected("Synthetic device observations are disabled.")
    elif kind == "transfer" and (isolated_test or staging_transfers or live_observation):
        required_fields.add("sender")
        optional_fields.add("carrier_reference")
    else:
        raise GatewayRejected("Unexpected gateway event type.")
    payload_keys = set(payload)
    if not required_fields <= payload_keys or not payload_keys <= (
        required_fields | optional_fields
    ):
        raise GatewayRejected("Unexpected gateway fields.")
    identifier, raw_sender, amount, occurred_at = (
        payload["event_id"],
        payload.get("sender"),
        payload["amount_millimes"],
        payload["occurred_at"],
    )
    normalized_sender: str | None = None
    if not synthetic:
        if not isinstance(raw_sender, str):
            raise GatewayRejected("Invalid transfer fields.")
        normalized_sender = normalize_libyana_phone(raw_sender)
        if normalized_sender is None:
            raise GatewayRejected("Invalid transfer fields.")
    carrier_ref_raw = payload.get("carrier_reference", "")
    carrier_reference = ""
    if carrier_ref_raw:
        if not isinstance(carrier_ref_raw, str) or not _CARRIER_REF.fullmatch(carrier_ref_raw):
            raise GatewayRejected("Invalid carrier reference.")
        carrier_reference = carrier_ref_raw
    if (
        not isinstance(identifier, str)
        or len(identifier) != 36
        or type(amount) is not int
        or not 1000 <= amount <= 50000
        or type(occurred_at) is not int
        or not 1_000_000_000 <= occurred_at <= 9_999_999_999
    ):
        raise GatewayRejected("Invalid transfer fields.")
    try:
        event_id = UUID(identifier)
    except ValueError:
        raise GatewayRejected("Invalid event identifier.") from None
    observation_at = datetime.fromtimestamp(occurred_at, UTC)
    if not now - timedelta(days=7) <= observation_at <= now + timedelta(seconds=30):
        raise GatewayRejected("Transfer outside the observation window.")
    payload_digest = _digest("gateway-payload", body)
    existing = GatewayObservation.objects.filter(device=device, event_id=event_id).first()
    if existing is not None:
        if not hmac.compare_digest(existing.payload_digest, payload_digest):
            raise GatewayRejected("Event identifier conflict.")
        return existing.state, False

    sender_digest = (
        _digest("test-sender", b"android-probe")
        if synthetic
        else hash_sender_phone(normalized_sender or "")
    )
    transfer_tuple = f"{device.recipient_digest}:{sender_digest}:{amount}:{occurred_at}".encode(
        "ascii"
    )
    transfer_digest = _digest("test-transfer" if synthetic else "transfer", transfer_tuple)
    state: str = GatewayObservation.State.TEST
    if not synthetic:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [transfer_digest]
            )
            # Serialize a provider reference across devices enrolled to the same
            # receiving number, even when the SMS is redelivered with a new timestamp.
            if carrier_reference:
                reference_lock = _digest(
                    "gateway-carrier-reference",
                    f"{device.recipient_digest}:{carrier_reference}".encode("ascii"),
                )
                cursor.execute(
                    "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                    [reference_lock],
                )
        repeated_reference = (
            bool(carrier_reference)
            and GatewayObservation.objects.filter(
                device__recipient_digest=device.recipient_digest,
                carrier_reference=carrier_reference,
            ).exists()
        )
        state = GatewayObservation.State.UNMATCHED
        outside_window = not timedelta(0) <= now - observation_at <= AUTO_VERIFY_WINDOW
        if (
            repeated_reference
            or GatewayObservation.objects.filter(transfer_digest=transfer_digest).exists()
        ):
            state = GatewayObservation.State.DUPLICATE
        elif outside_window or (live_observation and not live_funding):
            state = GatewayObservation.State.REVIEW
    observation = GatewayObservation.objects.create(
        device=device,
        event_id=event_id,
        payload_digest=payload_digest,
        transfer_digest=transfer_digest,
        sender_digest=sender_digest,
        carrier_reference=carrier_reference,
        observation_at=observation_at,
        amount_millimes=amount,
        state=state,
    )
    if live_observation and state == GatewayObservation.State.REVIEW:
        transaction.on_commit(
            lambda: notify_production_observation(observation.event_id, amount), robust=True
        )
    if not synthetic and state == GatewayObservation.State.UNMATCHED:
        state = process_gateway_observation(observation=observation, now=now)
    return state, True


def notify_production_observation(event_id: UUID, amount: int) -> None:
    """Notify operators of an observation without implying settlement or approval."""
    from apps.payments.telegram import notify_wallet_financial_event

    notify_wallet_financial_event(
        text=(
            "Libyana SMS received — observation only; no wallet credit.\n"
            f"Amount: {amount // 1000}.{amount % 1000:03d} LYD\n"
            f"Event: {event_id}"
        ),
        pending=True,
    )
