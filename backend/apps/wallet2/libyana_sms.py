"""Real Libyana incoming balance-transfer SMS parser.

Parsing an SMS observation is evidence only — never authoritative proof of
financial settlement. Genuine Libyana balance-transfer messages supplied by
the owner carry no unique carrier transaction reference; independent settlement
verification is always required before automatic financial credit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

MIN_AMOUNT_MILLIMES = 1_000
MAX_AMOUNT_MILLIMES = 50_000
MAX_SMS_LENGTH = 512

_ARABIC_DIGITS = str.maketrans(
    "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫",
    "01234567890123456789.",
)
_BIDI_MARKS = re.compile(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]")
_WHITESPACE = re.compile(r"\s+")

# Genuine incoming Libyana balance-transfer template:
#   تم تحويل 50.000 دينار من الرقم 94XXXXXXX إلى رصيدك بنجاح.
#   تم تحويل 10.000 دينار من الرقم 94XXXXXXX إلى رصيدك بنجاح.
# Optionally followed by a carrier transaction reference if Libyana introduces one.
_INCOMING_TRANSFER_RE = re.compile(
    r"^تم تحويل "
    r"(?P<amount>[0-9]{1,3}(?:\.[0-9]{1,3})?) "
    r"دينار من الرقم "
    r"(?P<sender>(?:\+|00)?218\s*0?9[24][0-9]{7}|0?9[24][0-9]{7}) "
    r"[إا]لى رصيدك بنجاح\.?"
    r"(?:\s*(?:رقم العملية|المرجع|رقم المرجع|Ref|Reference)\s*[:：#]?\s*"
    r"(?P<carrier_ref>[A-Za-z0-9._-]{4,64})\.?)?$",
    re.UNICODE,
)
_NORMALIZED_PHONE_RE = re.compile(r"^09[24][0-9]{7}$", re.ASCII)
_CARRIER_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{3,63}$", re.ASCII)


@dataclass(frozen=True, slots=True)
class ParsedLibyanaSms:
    """Structured transfer extracted from a genuine incoming Libyana SMS."""

    amount_lyd: Decimal
    amount_millimes: int
    sender_phone: str
    received_at: datetime
    carrier_reference: str | None = None

    @property
    def masked_sender(self) -> str:
        return f"{self.sender_phone[:3]}•••••{self.sender_phone[-2:]}"


def normalize_libyana_digits(text: str) -> str:
    """Convert Arabic-Indic and Eastern Arabic digits and decimal marks to ASCII."""
    cleaned = _BIDI_MARKS.sub("", text)
    return cleaned.translate(_ARABIC_DIGITS)


def normalize_libyana_phone(raw: object) -> str | None:
    """Normalize a Libyana subscriber number to local 10-digit form (09[24]XXXXXXX)."""
    if not isinstance(raw, str):
        return None
    digits = normalize_libyana_digits(raw).strip()
    digits = re.sub(r"[\s\-()]+", "", digits)
    if digits.startswith("+218"):
        digits = digits[4:]
    elif digits.startswith("00218"):
        digits = digits[5:]
    elif digits.startswith("218") and len(digits) in (12, 13):
        digits = digits[3:]
    if len(digits) == 9 and digits.startswith(("92", "94")):
        digits = "0" + digits
    if not _NORMALIZED_PHONE_RE.fullmatch(digits):
        return None
    return digits


def parse_exact_amount_millimes(raw_amount: str) -> tuple[Decimal, int] | None:
    """Parse a LYD decimal string into exact Decimal and integer millimes."""
    try:
        amount = Decimal(raw_amount)
    except InvalidOperation:
        return None
    if not amount.is_finite() or amount <= 0:
        return None
    scaled = amount * Decimal("1000")
    if scaled != scaled.to_integral_value():
        return None
    millimes = int(scaled)
    if not MIN_AMOUNT_MILLIMES <= millimes <= MAX_AMOUNT_MILLIMES:
        return None
    return amount.quantize(Decimal("0.001")), millimes


def parse_libyana_sms(
    *,
    origin: object,
    body: object,
    received_at: object,
) -> ParsedLibyanaSms | None:
    """Parse an incoming Libyana balance-transfer SMS.

    Returns ``None`` for unrelated messages, promotional texts, account
    suspension notices, outgoing transfers, wrong origin, or malformed amounts.
    """
    if not isinstance(origin, str) or not isinstance(body, str):
        return None
    cleaned_origin = _BIDI_MARKS.sub("", origin).strip()
    if cleaned_origin != "Libyana":
        return None
    if not body or len(body) > MAX_SMS_LENGTH:
        return None
    if not isinstance(received_at, datetime) or received_at.tzinfo is None:
        return None

    normalized = _WHITESPACE.sub(" ", normalize_libyana_digits(body)).strip()
    match = _INCOMING_TRANSFER_RE.fullmatch(normalized)
    if match is None:
        return None

    parsed_amount = parse_exact_amount_millimes(match.group("amount"))
    if parsed_amount is None:
        return None
    amount_lyd, amount_millimes = parsed_amount

    sender_phone = normalize_libyana_phone(match.group("sender"))
    if sender_phone is None:
        return None

    carrier_ref_raw = match.group("carrier_ref")
    carrier_reference: str | None = None
    if carrier_ref_raw is not None:
        candidate = carrier_ref_raw.strip()
        if not _CARRIER_REF_RE.fullmatch(candidate):
            return None
        carrier_reference = candidate

    return ParsedLibyanaSms(
        amount_lyd=amount_lyd,
        amount_millimes=amount_millimes,
        sender_phone=sender_phone,
        received_at=received_at.astimezone(UTC),
        carrier_reference=carrier_reference,
    )
