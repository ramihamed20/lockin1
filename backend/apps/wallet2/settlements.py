"""Verify independent credit statements and match specific wallet intents."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from django.conf import settings
from django.db import connection, models, transaction
from django.db.models.functions import TruncSecond
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables

from platform_core.wallet_environment import (
    production_libyana_funding_environment,
    wallet_production_environment,
)

from .models import ProviderSettlement, TransferTopup
from .services import WalletUnavailable

MAX_STATEMENT_BYTES = 65_536
BANK_REFERENCE_PREFIX = "bank:statement:"
LIBYANA_REFERENCE_PREFIX = "libyana:carrier:"
BANK_MATCH_WINDOW = timedelta(days=3)
_ALIAS = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}", re.ASCII)
_KEY_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}", re.ASCII)
_PROVIDER_REFERENCE = re.compile(r"[a-z0-9][a-z0-9._-]{0,79}", re.ASCII)
_PUBLIC_KEY = re.compile(r"[0-9a-f]{64}", re.ASCII)
_SIGNATURE = re.compile(rb"[0-9a-f]{128}", re.ASCII)


class StatementRejected(ValueError):
    pass


def bank_statements_enabled() -> bool:
    return (
        (getattr(settings, "ENVIRONMENT", "") == "testing" or wallet_production_environment())
        and getattr(settings, "WALLET2_ENABLED", False) is True
        and getattr(settings, "WALLET3_BANK_STATEMENTS_ENABLED", False) is True
        and connection.vendor == "postgresql"
    )


def libyana_statements_enabled() -> bool:
    return (
        getattr(settings, "SETTINGS_MODULE", "") == "config.settings.production"
        and getattr(settings, "DEPLOYMENT_ENVIRONMENT", "production") == "production"
        and getattr(settings, "ENVIRONMENT", "") == "production"
        and getattr(settings, "DEBUG", True) is False
        and getattr(settings, "WALLET_PRODUCTION_SCHEMA_ENABLED", False) is True
        and getattr(settings, "WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED", False) is True
        and bool(getattr(settings, "WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS", {}))
        and connection.vendor == "postgresql"
    )


def require_libyana_evidence(topup: TransferTopup, reference: str) -> None:
    """Use the importer's intent lock and require one exact signed carrier credit."""
    if (
        not production_libyana_funding_environment()
        or not libyana_statements_enabled()
        or not topup.carrier_evidence_required
        or topup.channel != TransferTopup.Channel.LIBYANA
        or not reference.startswith(LIBYANA_REFERENCE_PREFIX)
    ):
        raise WalletUnavailable("Verified Libyana settlement is unavailable.")
    lock_bank_intent(topup.pk)
    matches = list(
        ProviderSettlement.objects.filter(
            provider="libyana",
            purpose="topup",
            intent_reference=topup.pk,
            amount_millimes=topup.amount_millimes,
            occurred_at__gte=topup.created_at,
            occurred_at__lt=topup.created_at + BANK_MATCH_WINDOW,
        )[:2]
    )
    keys = getattr(settings, "WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS", {})
    if len(matches) != 1 or matches[0].reference != reference:
        raise WalletUnavailable("A unique independent Libyana credit is required.")
    item = matches[0]
    if item.signing_key_id not in keys or keys[item.signing_key_id][0] != item.recipient:
        raise WalletUnavailable("Libyana settlement signer or recipient mismatch.")


def needs_bank_evidence(topup: TransferTopup) -> bool:
    return topup.evidence_required or (topup.channel == "bank" and bank_statements_enabled())


def bank_review_rows(topups: models.QuerySet[TransferTopup]) -> models.QuerySet[TransferTopup]:
    topups = topups.annotate(
        statement_match_start=TruncSecond("created_at"),
        statement_match_end=models.F("created_at") + BANK_MATCH_WINDOW,
    )
    eligible = (
        ProviderSettlement.objects.filter(
            provider="bank",
            purpose="topup",
            intent_reference=models.OuterRef("pk"),
            amount_millimes=models.OuterRef("amount_millimes"),
            occurred_at__gte=models.OuterRef("statement_match_start"),
            occurred_at__lt=models.OuterRef("statement_match_end"),
        )
        .order_by("reference")
        .values("reference")
    )
    return topups.annotate(
        evidence_match=models.Subquery(eligible[:1]),
        evidence_ambiguous=models.Exists(eligible[1:2]),
    )


def carrier_review_rows(topups: models.QuerySet[TransferTopup]) -> models.QuerySet[TransferTopup]:
    eligible = (
        ProviderSettlement.objects.filter(
            provider="libyana",
            purpose="topup",
            intent_reference=models.OuterRef("pk"),
            amount_millimes=models.OuterRef("amount_millimes"),
            occurred_at__gte=models.OuterRef("created_at"),
            occurred_at__lt=models.OuterRef("created_at") + BANK_MATCH_WINDOW,
        )
        .order_by("reference")
        .values("reference")
    )
    return topups.annotate(
        carrier_match=models.Subquery(eligible[:1]),
        carrier_ambiguous=models.Exists(eligible[1:2]),
    )


def unclaimed_bank_credits() -> models.QuerySet[ProviderSettlement]:
    claimed = TransferTopup.objects.filter(
        settlement_id=models.OuterRef("reference"),
        status="credited",
    )
    return ProviderSettlement.objects.filter(provider="bank", purpose="topup").exclude(
        models.Exists(claimed)
    )


def lock_bank_intent(intent_id: UUID) -> None:
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            [f"wallet-bank-statement:{intent_id}"],
        )


def require_bank_evidence(topup: TransferTopup, reference: str) -> None:
    # Called after locking the top-up. The importer uses the same advisory lock
    # without needing write access to requests, wallets or subscriptions.
    if not bank_statements_enabled():
        raise WalletUnavailable("Bank statement settlement is disabled.")
    if topup.channel != "bank":
        raise WalletUnavailable("Settlement provider mismatch.")
    lock_bank_intent(topup.pk)
    matches = list(
        ProviderSettlement.objects.filter(
            provider="bank",
            purpose="topup",
            intent_reference=topup.pk,
            amount_millimes=topup.amount_millimes,
            occurred_at__gte=topup.created_at.replace(microsecond=0),
            occurred_at__lt=topup.created_at + BANK_MATCH_WINDOW,
        ).values_list("reference", flat=True)[:2]
    )
    if matches != [reference]:
        raise WalletUnavailable("A unique independent bank credit is required.")


@dataclass(frozen=True, slots=True)
class BankCredit:
    reference: str
    intent_reference: UUID | None
    amount_millimes: int
    occurred_at: datetime
    purpose: str


def _unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise StatementRejected("Repeated statement field.")
    return result


def _bank_credit(row: object, *, recipient: str, now: datetime) -> BankCredit:
    if not isinstance(row, dict) or set(row) - {"purpose"} != {
        "reference",
        "intent_reference",
        "amount_millimes",
        "occurred_at",
        "currency",
        "direction",
    }:
        raise StatementRejected("Invalid bank credit fields.")
    ref, intent, amount, occurred = (
        row[key] for key in ("reference", "intent_reference", "amount_millimes", "occurred_at")
    )
    purpose = row.get("purpose", "topup")
    if (
        not isinstance(ref, str)
        or not _PROVIDER_REFERENCE.fullmatch(ref)
        or type(amount) is not int
        or not 0 < amount <= 9_000_000_000_000_000
        or type(occurred) is not int
        or not 1_000_000_000 <= occurred <= 9_999_999_999
        or row["currency"] != "LYD"
        or row["direction"] != "credit"
        or purpose not in ("topup", "voucher_batch")
        or (purpose == "voucher_batch" and intent is not None)
    ):
        raise StatementRejected("Invalid bank credit values.")
    intent_id = None
    if intent is not None:
        if not isinstance(intent, str) or len(intent) != 36:
            raise StatementRejected("Invalid bank intent reference.")
        try:
            intent_id = UUID(intent)
        except ValueError:
            raise StatementRejected("Invalid bank intent reference.") from None
        if intent != str(intent_id):
            raise StatementRejected("Invalid bank intent reference.")
    occurred_at = datetime.fromtimestamp(occurred, UTC)
    if occurred_at > now + timedelta(seconds=30):
        raise StatementRejected("Bank credit recorded in the future.")
    return BankCredit(
        f"{BANK_REFERENCE_PREFIX}{recipient}:{ref}", intent_id, amount, occurred_at, purpose
    )


class BankStatementAdapter:
    @staticmethod
    @sensitive_variables("body", "payload")
    def verify(*, body: bytes, key_id: str, signature: bytes) -> tuple[str, list[BankCredit]]:
        return _verify_credit_statement(
            body=body,
            key_id=key_id,
            signature=signature,
            provider="bank",
            keys=getattr(settings, "WALLET3_BANK_STATEMENT_KEYS", {}),
        )


class LibyanaStatementAdapter:
    @staticmethod
    @sensitive_variables("body", "payload")
    def verify(*, body: bytes, key_id: str, signature: bytes) -> tuple[str, list[BankCredit]]:
        return _verify_credit_statement(
            body=body,
            key_id=key_id,
            signature=signature,
            provider="libyana",
            keys=getattr(settings, "WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS", {}),
        )


@sensitive_variables("body", "payload")
def _verify_credit_statement(
    *, body: bytes, key_id: str, signature: bytes, provider: str, keys: object
) -> tuple[str, list[BankCredit]]:
    if not _KEY_ID.fullmatch(key_id) or not _SIGNATURE.fullmatch(signature):
        raise StatementRejected("Invalid statement signature metadata.")
    key = keys.get(key_id) if isinstance(keys, dict) else None
    if (
        not isinstance(key, (list, tuple))
        or len(key) != 2
        or not isinstance(key[0], str)
        or not _ALIAS.fullmatch(key[0])
        or not isinstance(key[1], str)
        or not _PUBLIC_KEY.fullmatch(key[1])
    ):
        raise StatementRejected("Bank statement signing key unavailable.")
    recipient, public_key = key
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key)).verify(
            bytes.fromhex(signature.decode("ascii")),
            f"lockin-settlement/{provider}/v1\n{key_id}\n".encode("ascii") + body,
        )
        payload = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_keys)
    except (InvalidSignature, ValueError, RecursionError):
        raise StatementRejected("Invalid bank statement signature or encoding.") from None
    if (
        not isinstance(payload, dict)
        or set(payload) != {"recipient", "credits"}
        or payload["recipient"] != recipient
        or not isinstance(payload["credits"], list)
        or not 1 <= len(payload["credits"]) <= 100
    ):
        raise StatementRejected("Invalid bank statement or recipient.")
    now = timezone.now()
    credits = [_bank_credit(row, recipient=recipient, now=now) for row in payload["credits"]]
    if len({credit.reference for credit in credits}) != len(credits):
        raise StatementRejected("Repeated credit in statement.")
    if provider == "libyana":
        if any(credit.purpose != "topup" or credit.intent_reference is None for credit in credits):
            raise StatementRejected("Libyana evidence must bind an exact top-up intent.")
        prefix = f"{BANK_REFERENCE_PREFIX}{recipient}:"
        credits = [
            BankCredit(
                LIBYANA_REFERENCE_PREFIX + credit.reference.removeprefix(prefix),
                credit.intent_reference,
                credit.amount_millimes,
                credit.occurred_at,
                credit.purpose,
            )
            for credit in credits
        ]
    return recipient, credits


_ADAPTERS: dict[str, BankStatementAdapter | LibyanaStatementAdapter] = {
    "bank": BankStatementAdapter(),
    "libyana": LibyanaStatementAdapter(),
}


@sensitive_variables("body")
def import_statement(
    *, provider: str, body: bytes, key_id: str, signature: bytes
) -> tuple[int, int]:
    adapter = _ADAPTERS.get(provider)
    enabled = libyana_statements_enabled() if provider == "libyana" else bank_statements_enabled()
    if not enabled or adapter is None:
        raise StatementRejected("Provider statement intake is disabled.")
    if not 0 < len(body) <= MAX_STATEMENT_BYTES:
        raise StatementRejected("Statement exceeds the intake size limit.")
    recipient, credits = adapter.verify(body=body, key_id=key_id, signature=signature)
    digest = hashlib.sha256(body).hexdigest()
    inserted = 0
    with transaction.atomic():
        for intent_id in sorted({row.intent_reference for row in credits if row.intent_reference}):
            lock_bank_intent(intent_id)
        for row in sorted(credits, key=lambda item: item.reference):
            if provider == "libyana":
                if row.intent_reference is None:
                    raise StatementRejected("Libyana evidence must bind an exact top-up intent.")
                # The verifier must inspect the original transaction, sender,
                # recipient and exact request before signing.
                matching_intent = TransferTopup.objects.filter(
                    pk=row.intent_reference,
                    channel=TransferTopup.Channel.LIBYANA,
                    amount_millimes=row.amount_millimes,
                    status__in=(TransferTopup.Status.PENDING, TransferTopup.Status.REVIEW),
                    created_at__lte=row.occurred_at,
                    created_at__gt=row.occurred_at - BANK_MATCH_WINDOW,
                ).exists()
                if production_libyana_funding_environment():
                    carrier_intent = TransferTopup.objects.filter(
                        pk=row.intent_reference, carrier_evidence_required=True
                    )
                    matching_intent = matching_intent and carrier_intent.exists()
                known_reference = ProviderSettlement.objects.filter(
                    reference=row.reference, provider="libyana"
                ).exists()
                if not matching_intent and not known_reference:
                    raise StatementRejected("No matching Libyana top-up intent.")
            values = {
                "provider": provider,
                "recipient": recipient,
                "intent_reference": row.intent_reference,
                "purpose": row.purpose,
                "amount_millimes": row.amount_millimes,
                "occurred_at": row.occurred_at,
            }
            item, created = ProviderSettlement.objects.get_or_create(
                reference=row.reference,
                defaults={**values, "signing_key_id": key_id, "statement_digest": digest},
            )
            if not created and any(
                getattr(item, field) != value for field, value in values.items()
            ):
                raise StatementRejected("Statement conflicts with a recorded provider credit.")
            inserted += int(created)
    return inserted, len(credits) - inserted
