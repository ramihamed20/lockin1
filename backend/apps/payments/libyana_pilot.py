"""Shadow-only Libyana transfer matching. Never posts a payment or grants access.

Inputs are internal, server-normalized records, NOT a public request schema.
No SMS parser is assumed until genuine recipient messages are collected.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum
import re

PHONE = re.compile(r"09[24][0-9]{7}", re.ASCII)
MIN_MILLIMES = 1000
MAX_MILLIMES = 50000
MAX_INTENT_AGE = timedelta(minutes=30)
MAX_INGEST_DELAY = timedelta(minutes=10)


class Outcome(str, Enum):
    CANDIDATE = "shadow_candidate"
    DUPLICATE = "duplicate"
    REVIEW = "review"
    UNMATCHED = "unmatched"


@dataclass(frozen=True)
class Intent:
    intent_id: str
    verified_sender: str
    recipient: str
    amount_millimes: int
    created_at: datetime
    expires_at: datetime
    pending: bool


@dataclass(frozen=True)
class TransferObservation:
    event_id: str
    sender: str
    recipient: str
    amount_millimes: int
    occurred_at: datetime
    received_at: datetime
    # These are set only by the server's future authenticated ingress.
    # Authentication does not establish the authenticity of a carrier SMS.
    gateway_authenticated: bool
    carrier_sender_allowlisted: bool


@dataclass(frozen=True)
class Match:
    outcome: Outcome
    reason: str
    intent_id: str | None = None


def valid_amount(value: int) -> bool:
    return type(value) is int and MIN_MILLIMES <= value <= MAX_MILLIMES


def valid_phone(value: str) -> bool:
    return isinstance(value, str) and PHONE.fullmatch(value) is not None


def aware(value: datetime) -> bool:
    return isinstance(value, datetime) and value.utcoffset() is not None


def match_observation(
    observation: TransferObservation,
    intents: list[Intent],
    seen_event_ids: set[str],
    *,
    now: datetime,
) -> Match:
    """Suggest a match only; durable deduplication and settlement are separate.

    Even CANDIDATE must not be interpreted as successful payment.
    """
    e = observation
    if not e.gateway_authenticated or not e.carrier_sender_allowlisted:
        return Match(Outcome.REVIEW, "untrusted_ingress")
    if not isinstance(e.event_id, str) or not e.event_id or len(e.event_id) > 128:
        return Match(Outcome.REVIEW, "invalid_event_id")
    if e.event_id in seen_event_ids:
        return Match(Outcome.DUPLICATE, "event_already_seen")
    if not valid_phone(e.sender) or not valid_phone(e.recipient) or e.sender == e.recipient:
        return Match(Outcome.REVIEW, "invalid_phone")
    if not valid_amount(e.amount_millimes):
        return Match(Outcome.REVIEW, "invalid_amount")
    if not all(aware(t) for t in (now, e.occurred_at, e.received_at)):
        return Match(Outcome.REVIEW, "invalid_timestamp")
    if not e.occurred_at <= e.received_at <= now:
        return Match(Outcome.REVIEW, "invalid_timestamp_order")
    if e.received_at - e.occurred_at > MAX_INGEST_DELAY or now - e.received_at > MAX_INGEST_DELAY:
        return Match(Outcome.REVIEW, "late_observation")
    matches = []
    for intent in intents:
        if not intent.pending or not intent.intent_id:
            continue
        if not all(aware(t) for t in (intent.created_at, intent.expires_at)):
            continue
        if not timedelta(0) < intent.expires_at - intent.created_at <= MAX_INTENT_AGE:
            continue
        if not intent.created_at <= e.occurred_at < intent.expires_at:
            continue
        if not valid_amount(intent.amount_millimes):
            continue
        if (intent.verified_sender, intent.recipient, intent.amount_millimes) == (
            e.sender, e.recipient, e.amount_millimes
        ):
            matches.append(intent)
    if len(matches) > 1:
        return Match(Outcome.REVIEW, "ambiguous_intent")
    if not matches:
        return Match(Outcome.UNMATCHED, "no_eligible_intent")
    return Match(Outcome.CANDIDATE, "requires_independent_settlement_verification", matches[0].intent_id)
