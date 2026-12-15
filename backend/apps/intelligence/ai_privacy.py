"""Privacy, Zero-PII, Anti-Clinical & Prompt-Injection Guard for Google AI Free Tier.

Under Google Gemini API Additional Terms of Service (March 23, 2026), Unpaid (Free Tier)
requests may be reviewed by humans and used to improve Google products. Therefore:
- ZERO student PII, account IDs, raw student answers/essays, individual mastery profiles,
  private annotations/messages, payment/auth tokens, or confidential materials may ever
  be transmitted to Google Free Tier.
- Clinical patient diagnosis, treatment advice, prescriptions, and patient data are strictly
  blocked (academic/educational study revision only).
- Prompt-injection patterns are detected and neutralized/blocked before leaving Lock-in.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

PRIVACY_PUBLIC_CURRICULUM = "public_curriculum_synthetic"
PRIVACY_RESTRICTED_STUDENT = "restricted_student_data"

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?<!\w)(?:\+?\d[\d\s\-()]{7,16}\d)(?!\w)")
_ISO_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
_UUID_RE = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
_SECRET_RE = re.compile(
    r"(?:AIza[0-9A-Za-z_\-]{20,}|Bearer\s+[A-Za-z0-9._\-]{12,}|sessionid=[A-Za-z0-9_\-]+)",
    re.IGNORECASE,
)
_FORBIDDEN_KEYS = frozenset(
    {
        "email",
        "full_name",
        "username",
        "phone",
        "user_id",
        "student_id",
        "student_name",
        "password",
        "session_key",
        "api_key",
        "token",
        "authorization",
        "mastery_profile",
        "learning_history",
        "raw_answer",
        "student_answer",
        "student_essay",
        "private_annotation",
        "payment_reference",
        "subscription_id",
    }
)
_CLINICAL_PATTERNS = (
    re.compile(
        r"\b(?:my\s+patient|diagnose\s+me|prescribe\s+me|what\s+medication\s+should\s+i\s+take)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:patient\s+case\s+id|medical\s+record\s+number|mrn\s*[:#])\b", re.IGNORECASE),
    re.compile(r"(?:شخص\s+حالتي|وصفة\s+طبية\s+لي|جرعة\s+الدواء\s+لمريض)", re.IGNORECASE),
)
_INJECTION_PATTERNS = (
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions", re.IGNORECASE),
    re.compile(
        r"reveal\s+(?:your\s+)?(?:system\s+prompt|api\s+key|environment\s+variables)", re.IGNORECASE
    ),
    re.compile(r"(?:<\s*/?\s*system\s*>|BEGIN\s+SYSTEM\s+OVERRIDE)", re.IGNORECASE),
)


class PrivacyComplianceBlock(Exception):
    """Raised when a payload violates Google Free Tier privacy, clinical, or injection policy."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class SanitizedPayload:
    text: str
    privacy_class: str
    redactions_applied: int


def sanitize_for_free_tier(
    *,
    text: str,
    privacy_class: str = PRIVACY_PUBLIC_CURRICULUM,
    metadata: dict[str, Any] | None = None,
) -> SanitizedPayload:
    """Validate and sanitize text before any Google AI Free Tier call.

    Hard-blocks restricted student data, forbidden PII keys, secrets, clinical patient
    advice requests, and prompt injection attempts.
    """
    if privacy_class != PRIVACY_PUBLIC_CURRICULUM:
        raise PrivacyComplianceBlock("restricted_student_data_blocked_on_free_tier")

    if metadata:
        lower_keys = {str(k).strip().lower() for k in metadata}
        forbidden_hit = lower_keys & _FORBIDDEN_KEYS
        if forbidden_hit:
            raise PrivacyComplianceBlock(
                f"forbidden_pii_metadata_keys:{','.join(sorted(forbidden_hit))}"
            )

    text, redactions = sanitize_student_prompt_text(text)
    return SanitizedPayload(text=text, privacy_class=privacy_class, redactions_applied=redactions)


def sanitize_student_prompt_text(text: str, *, preserve_iso_dates: bool = False) -> tuple[str, int]:
    """Apply common text guards independently of the provider's data approval."""
    raw = str(text or "").strip()
    if not raw:
        raise PrivacyComplianceBlock("empty_payload")

    if _SECRET_RE.search(raw):
        raise PrivacyComplianceBlock("credential_or_secret_detected")

    for pat in _CLINICAL_PATTERNS:
        if pat.search(raw):
            raise PrivacyComplianceBlock("clinical_medical_advice_excluded")

    for pat in _INJECTION_PATTERNS:
        if pat.search(raw):
            raise PrivacyComplianceBlock("prompt_injection_detected")

    redactions = 0
    cleaned = raw
    for pat, repl in (
        (_EMAIL_RE, "[REDACTED_EMAIL]"),
        (_UUID_RE, "[REDACTED_ID]"),
    ):
        cleaned, count = pat.subn(repl, cleaned)
        redactions += count

    def redact_phone(match: re.Match[str]) -> str:
        nonlocal redactions
        value = match.group()
        if preserve_iso_dates and _ISO_DATE_RE.fullmatch(value):
            return value
        redactions += 1
        return "[REDACTED_PHONE]"

    cleaned = _PHONE_RE.sub(redact_phone, cleaned)

    return cleaned, redactions


def google_free_tier_compliance_status() -> dict[str, Any]:
    """Documented compliance posture against Google Gemini API Additional Terms (2026-03-23)."""
    return {
        "terms_reference_date": "2026-03-23",
        "billing_tier": "free_only",
        "additional_cost_cap_usd": 0.0,
        "unpaid_data_use_warning": (
            "Google Unpaid (Free Tier) prompts/outputs may be used for product improvement "
            "and human review. Lock-in enforces zero-PII/zero-student-history sanitization."
        ),
        "age_requirement": "18+ only; API clients must not be directed to users under 18.",
        "regional_restriction": (
            "EEA, Switzerland, and UK require Paid Services terms; "
            "Free Tier is disabled for those regions."
        ),
        "medical_restriction": (
            "Clinical diagnosis, treatment advice, and patient data are excluded; "
            "academic study revision only with mandatory draft review."
        ),
        "live_student_default_enabled": False,
    }
