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

from .models import GatewayDevice, GatewayObservation

_PHONE = re.compile(r"09[24][0-9]{7}", re.ASCII)
_SECONDS = re.compile(r"[1-9][0-9]{9}", re.ASCII)
_SIGNATURE = re.compile(r"(?:[0-9a-f]{2}){8,72}", re.ASCII)
_PUBLIC_KEY = re.compile(r"04[0-9a-f]{128}", re.ASCII)
MAX_BODY_BYTES = 768
HEARTBEAT_TIMEOUT = timedelta(minutes=5)


class GatewayRejected(ValueError):
    pass


def gateway_enabled() -> bool:
    return (
        getattr(settings, "ENVIRONMENT", "") == "testing"
        and getattr(settings, "WALLET2_ENABLED", False) is True
        and getattr(settings, "WALLET3_GATEWAY_ENABLED", False) is True
        and connection.vendor == "postgresql"
    )


@sensitive_variables("key", "value")
def _digest(namespace: str, value: bytes) -> str:
    key = getattr(settings, "WALLET3_GATEWAY_PRIVACY_KEY", "")
    if not isinstance(key, str) or len(key.encode()) < 32:
        raise GatewayRejected("Gateway privacy key is unavailable.")
    return hmac.new(key.encode(), namespace.encode() + b"\0" + value, hashlib.sha256).hexdigest()


def _public_key(encoded: str) -> ec.EllipticCurvePublicKey:
    if not _PUBLIC_KEY.fullmatch(encoded):
        raise GatewayRejected("Invalid gateway public key.")
    try:
        return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), bytes.fromhex(encoded))
    except ValueError:
        raise GatewayRejected("Invalid gateway public key.") from None


@sensitive_variables("recipient")
def enroll_device(*, label: str, public_key: str, recipient: str) -> GatewayDevice:
    if not gateway_enabled():
        raise GatewayRejected("Gateway is disabled.")
    _public_key(public_key)
    if not _PHONE.fullmatch(recipient) or not 1 <= len(label.strip()) <= 80:
        raise GatewayRejected("Invalid gateway enrollment.")
    return GatewayDevice.objects.create(
        label=label.strip(),
        public_key=public_key,
        recipient_digest=_digest("recipient", recipient.encode("ascii")),
    )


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

    if set(payload) != {"type", "event_id", "sender", "amount_millimes", "occurred_at"}:
        raise GatewayRejected("Unexpected gateway fields.")
    identifier, sender, amount, occurred_at = (
        payload["event_id"],
        payload["sender"],
        payload["amount_millimes"],
        payload["occurred_at"],
    )
    if (
        payload["type"] != "transfer"
        or not isinstance(identifier, str)
        or len(identifier) != 36
        or not isinstance(sender, str)
        or not _PHONE.fullmatch(sender)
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

    sender_digest = _digest("sender", sender.encode("ascii"))
    transfer_tuple = f"{device.recipient_digest}:{sender_digest}:{amount}:{occurred_at}".encode(
        "ascii"
    )
    transfer_digest = _digest("transfer", transfer_tuple)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [transfer_digest])
    state = GatewayObservation.State.UNMATCHED
    if GatewayObservation.objects.filter(transfer_digest=transfer_digest).exists():
        state = GatewayObservation.State.DUPLICATE
    elif not timedelta(0) <= now - observation_at <= timedelta(minutes=10):
        state = GatewayObservation.State.REVIEW
    GatewayObservation.objects.create(
        device=device,
        event_id=event_id,
        payload_digest=payload_digest,
        transfer_digest=transfer_digest,
        sender_digest=sender_digest,
        observation_at=observation_at,
        amount_millimes=amount,
        state=state,
    )
    return state, True
