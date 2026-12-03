"""Parse the observed Libyana recipient SMS template, without trusting it.

A parsed message is evidence for shadow matching only, never settlement.
"""
from dataclasses import dataclass
import re

from .libyana_pilot import valid_amount, valid_phone

_TEMPLATE = re.compile(
    r"تم تحويل ([0-9]{1,2})\.([0-9]{3}) دينار من الرقم "
    r"(0?9[24][0-9]{7}) إلى رصيدك بنجاح\.",
    re.ASCII,
)
_ALLOWED_WHITESPACE = str.maketrans({"\n": " ", "\r": " ", "\t": " "})


@dataclass(frozen=True)
class ParsedTransfer:
    amount_millimes: int
    sender: str


def parse_recipient_sms(body: str) -> ParsedTransfer | None:
    """Accept only the observed Arabic template; fail closed on new variants.

    The originating address, SIM identity, timestamp, transport authentication,
    replay detection and independent carrier reconciliation are separate checks.
    """
    if not isinstance(body, str) or not 1 <= len(body) <= 512:
        return None
    normalized = " ".join(body.translate(_ALLOWED_WHITESPACE).strip(" ").split(" "))
    normalized = " ".join(part for part in normalized.split(" ") if part)
    match = _TEMPLATE.fullmatch(normalized)
    if not match:
        return None
    dinars, fraction, sender = match.groups()
    amount = int(dinars) * 1000 + int(fraction)
    if not sender.startswith("0"):
        sender = "0" + sender
    if not valid_amount(amount) or not valid_phone(sender):
        return None
    return ParsedTransfer(amount, sender)
