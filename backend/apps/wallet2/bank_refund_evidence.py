"""Ingest signed bank debit evidence with a separate key and payload context."""

import hashlib
import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from apps.payments.models import Payment
from apps.refunds.models import Refund, RefundClaim

from .bank_refunds import bank_refunds_enabled
from .checkout import to_millimes
from .models import BankRefundEvidence, WalletRefundConsent
from .settlements import MAX_STATEMENT_BYTES, StatementRejected, _unique_keys


def _uuid(value: object) -> UUID:
    if not isinstance(value, str) or len(value) != 36:
        raise ValueError("Invalid identifier.")
    parsed = UUID(value)
    if str(parsed) != value:
        raise ValueError("Noncanonical identifier.")
    return parsed


@transaction.atomic
@sensitive_variables("body", "payload", "signature")
def import_bank_refund_evidence(*, body: bytes, key_id: str, signature: bytes) -> bool:
    """True for a new debit. False for an identical replay, including after completion."""
    if not bank_refunds_enabled():
        raise StatementRejected("Bank refund evidence intake is disabled.")
    keys = getattr(settings, "WALLET3_BANK_REFUND_KEYS", {})
    public_key = keys.get(key_id) if isinstance(keys, dict) else None
    if (
        not 0 < len(body) <= MAX_STATEMENT_BYTES
        or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", key_id, re.ASCII)
        or not isinstance(public_key, str)
        or not re.fullmatch(r"[0-9a-f]{64}", public_key, re.ASCII)
        or not re.fullmatch(rb"[0-9a-f]{128}", signature, re.ASCII)
    ):
        raise StatementRejected("Invalid bank refund signature metadata.")
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key)).verify(
            bytes.fromhex(signature.decode("ascii")),
            f"lockin-settlement/bank-refund/v1\n{key_id}\n".encode("ascii") + body,
        )
        payload = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_keys)
        if not isinstance(payload, dict) or set(payload) != {
            "claim_id",
            "refund_id",
            "destination",
            "reference",
            "amount_millimes",
            "occurred_at",
            "currency",
            "direction",
            "status",
        }:
            raise ValueError("Invalid statement fields.")
        claim_id = _uuid(payload["claim_id"])
        refund_id = _uuid(payload["refund_id"])
        destination = _uuid(payload["destination"])
        reference, amount, epoch = (
            payload[key] for key in ("reference", "amount_millimes", "occurred_at")
        )
        if (
            destination.version != 4
            or not isinstance(reference, str)
            or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,79}", reference, re.ASCII)
            or type(amount) is not int
            or not 0 < amount <= 9_000_000_000_000_000
            or type(epoch) is not int
            or not 1_000_000_000 <= epoch <= 9_999_999_999
            or (payload["currency"], payload["direction"], payload["status"])
            != ("LYD", "debit", "settled")
        ):
            raise ValueError("Invalid statement values.")
        occurred = datetime.fromtimestamp(epoch, UTC)
        if occurred > timezone.now() + timedelta(seconds=30):
            raise ValueError("Future settlement.")
    except (InvalidSignature, ValueError, RecursionError, OSError):
        raise StatementRejected("Invalid bank debit signature or payload.") from None

    claim = RefundClaim.objects.select_for_update().filter(pk=claim_id).first()
    if claim is None:
        raise StatementRejected("Bank debit has no matching approved reservation.")
    existing = BankRefundEvidence.objects.filter(refund_id=refund_id).first()
    if existing is not None:
        if (
            existing.claim_id,
            existing.destination,
            existing.reference,
            existing.amount_millimes,
            existing.occurred_at,
        ) == (
            claim_id,
            destination,
            reference,
            amount,
            occurred,
        ):
            return False
        raise StatementRejected("Bank debit conflicts with recorded evidence.")
    consent = (
        WalletRefundConsent.objects.filter(
            claim=claim,
            bank_destination=destination,
            user_id=claim.user_id,
            amount_minor=claim.approved_amount_minor,
            withdrawn_at__isnull=True,
            accepted_at__lte=occurred,
        ).first()
        if claim.approved_amount_minor is not None
        else None
    )
    refund = (
        Refund.objects.select_related("payment")
        .filter(
            pk=refund_id,
            status=Refund.Status.REQUESTED,
            payment__method=Payment.Method.WALLET,
        )
        .first()
    )
    if (
        claim.status != RefundClaim.Status.APPROVED
        or claim.reviewed_at is None
        or occurred < claim.reviewed_at
        or consent is None
        or refund is None
        or refund.idempotency_key != f"claim:{claim.pk}:{refund.payment_id}"
        or to_millimes(refund.amount_minor, refund.currency_exponent, refund.currency) != amount
    ):
        raise StatementRejected("Bank debit has no matching approved reservation.")
    _, created = BankRefundEvidence.objects.get_or_create(
        reference=reference,
        defaults={
            "refund": refund,
            "claim": claim,
            "destination": destination,
            "amount_millimes": amount,
            "occurred_at": occurred,
            "signing_key_id": key_id,
            "statement_digest": hashlib.sha256(body).hexdigest(),
        },
    )
    if not created:
        raise StatementRejected("Bank debit reference is already recorded.")
    return True
