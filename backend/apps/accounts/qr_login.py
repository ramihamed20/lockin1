"""Secure cross-device QR login service.

Protocol summary:
1. Requesting device calls `create_qr_challenge`:
   - Generates a 32-byte public challenge token (encoded in the QR URL fragment)
     and a separate 32-byte private requester secret (stored only in an HttpOnly
     cookie on the requesting device).
   - Only domain-separated SHA-256 hashes are persisted in PostgreSQL.
2. Authenticated device scans the QR code and calls `inspect_qr_challenge`:
   - Verifies the challenge exists, is pending/scanned, and has not expired.
   - Transitions `pending -> scanned` without authenticating anyone.
   - Returns coarse, informational requester metadata for explicit review.
3. Authenticated device explicitly calls `approve_qr_challenge` or `deny_qr_challenge`:
   - Verifies the approving account is active, verified, and eligible to sign in.
   - Never transfers the approving device's session cookie/token.
4. Requesting device polls `get_qr_challenge_status` (authenticated by its HttpOnly
   requester secret cookie) and calls `complete_qr_challenge` once approved:
   - Locks the challenge row (`select_for_update()`, no outer join) in an atomic
     transaction, proves possession of the private requester secret, verifies
     single-use + non-expiry + user eligibility, marks `consumed`, and issues a
     brand-new independent Django session via `establish_account_session`.
"""

from __future__ import annotations

import hmac
import logging
import secrets
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone

from .models import AccountSecurityEvent, QrLoginChallenge, User
from .services import (
    AccountStateError,
    _coarse_device_label,
    _token_digest,
    establish_account_session,
)

logger = logging.getLogger("lockin.auth")

QR_REQUESTER_COOKIE_PATH = "/"
QR_HASH_NAMESPACE_PUBLIC = "qr_login_public"
QR_HASH_NAMESPACE_REQUESTER = "qr_login_requester"
_TERMINAL_STATUSES = frozenset(
    {
        QrLoginChallenge.Status.DENIED,
        QrLoginChallenge.Status.EXPIRED,
        QrLoginChallenge.Status.CONSUMED,
        QrLoginChallenge.Status.CANCELLED,
    }
)


class QrLoginError(ValueError):
    def __init__(self, message: str, *, code: str = "qr_challenge_invalid") -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class QrChallengeCreated:
    challenge: QrLoginChallenge
    qr_url: str
    requester_secret: str
    expires_in: int
    poll_interval_ms: int


def qr_requester_cookie_name() -> str:
    return "lockin_qr_req" if settings.DEBUG else "__Host-lockin_qr_req"


def qr_challenge_ttl_seconds() -> int:
    return max(30, min(600, int(getattr(settings, "QR_LOGIN_CHALLENGE_TTL_SECONDS", 120))))


def qr_poll_interval_ms() -> int:
    return max(1500, min(10000, int(getattr(settings, "QR_LOGIN_POLL_INTERVAL_MS", 2500))))


def _hash_public_token(raw_token: str) -> str:
    return _token_digest(raw_token, scope=QR_HASH_NAMESPACE_PUBLIC)


def _hash_requester_secret(raw_secret: str) -> str:
    return _token_digest(raw_secret, scope=QR_HASH_NAMESPACE_REQUESTER)


def _public_app_origin(request: HttpRequest) -> str:
    configured = str(getattr(settings, "PUBLIC_APP_URL", "") or "").strip().rstrip("/")
    if configured:
        parsed = urlsplit(configured)
        if parsed.scheme in {"http", "https"} and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    scheme = "https" if request.is_secure() else "http"
    host = request.get_host().strip()
    return f"{scheme}://{host}" if host else "http://127.0.0.1:5173"


def parse_requester_metadata(request: HttpRequest) -> dict[str, str]:
    """Extract coarse, informational device metadata without storing raw PII."""
    ua = (request.headers.get("User-Agent", "") or "")[:512]
    lower = ua.lower()

    if "ipad" in lower or ("macintosh" in lower and "mobile" in lower):
        device_type = "Tablet"
        os_name = "iPadOS"
    elif "iphone" in lower:
        device_type = "Phone"
        os_name = "iOS"
    elif "android" in lower:
        device_type = "Phone" if "mobile" in lower else "Tablet"
        os_name = "Android"
    elif "mac os x" in lower or "macintosh" in lower:
        device_type = "Desktop"
        os_name = "macOS"
    elif "windows" in lower:
        device_type = "Desktop"
        os_name = "Windows"
    elif "cros" in lower:
        device_type = "Desktop"
        os_name = "ChromeOS"
    elif "linux" in lower:
        device_type = "Desktop"
        os_name = "Linux"
    else:
        device_type = "Device"
        os_name = "Unknown OS"

    browser = "Browser"
    for marker, label in (
        ("edgios/", "Edge"),
        ("edga/", "Edge"),
        ("edg/", "Edge"),
        ("fxios/", "Firefox"),
        ("crios/", "Chrome"),
        ("samsungbrowser/", "Samsung Internet"),
        ("firefox/", "Firefox"),
        ("chrome/", "Chrome"),
        ("safari/", "Safari"),
    ):
        if marker in lower:
            browser = label
            break

    metadata: dict[str, str] = {
        "device_type": device_type,
        "os": os_name,
        "browser": browser,
        "device_label": _coarse_device_label(ua),
    }

    # Include approximate country/region only if a trusted reverse proxy provides it.
    country = (request.headers.get("CF-IPCountry", "") or "").strip().upper()
    if len(country) == 2 and country.isalpha() and country not in {"XX", "T1"}:
        metadata["location"] = country

    return metadata


def purge_expired_qr_challenges(*, retention_hours: int = 24) -> int:
    """Remove expired/terminal QR challenges older than the retention window."""
    cutoff = timezone.now() - timedelta(hours=max(1, retention_hours))
    deleted, _ = QrLoginChallenge.objects.filter(expires_at__lt=cutoff).delete()
    return deleted


def _verify_requester_secret(challenge: QrLoginChallenge, requester_secret: str) -> bool:
    if not requester_secret or len(requester_secret) < 16:
        return False
    candidate_hash = _hash_requester_secret(requester_secret)
    return hmac.compare_digest(challenge.requester_secret_hash, candidate_hash)


def _sync_expiry(challenge: QrLoginChallenge, now: Any) -> QrLoginChallenge:
    if challenge.status not in _TERMINAL_STATUSES and challenge.expires_at <= now:
        challenge.status = QrLoginChallenge.Status.EXPIRED
        challenge.save(update_fields=["status"])
    return challenge


def _seconds_remaining(expires_at: Any, now: Any) -> int:
    return max(0, int((expires_at - now).total_seconds()))


def _assert_user_eligible(user: User) -> None:
    if not user.is_active or user.status != User.Status.ACTIVE:
        raise QrLoginError(
            "This account is not eligible to sign in.",
            code="account_restricted",
        )
    if not user.is_email_verified:
        raise QrLoginError(
            "Verify your email before signing in on another device.",
            code="email_not_verified",
        )


@transaction.atomic
def create_qr_challenge(
    *,
    request: HttpRequest,
    remember_me: bool = True,
) -> QrChallengeCreated:
    """Create a fresh, single-use, time-bounded QR login challenge."""
    now = timezone.now()
    ttl = qr_challenge_ttl_seconds()
    poll_ms = qr_poll_interval_ms()

    # Opportunistic bounded cleanup of stale challenges (>24h old).
    purge_expired_qr_challenges(retention_hours=24)

    public_token = secrets.token_urlsafe(32)
    requester_secret = secrets.token_urlsafe(32)

    challenge = QrLoginChallenge.objects.create(
        token_hash=_hash_public_token(public_token),
        requester_secret_hash=_hash_requester_secret(requester_secret),
        status=QrLoginChallenge.Status.PENDING,
        remember_me=bool(remember_me),
        expires_at=now + timedelta(seconds=ttl),
        requester_metadata=parse_requester_metadata(request),
    )

    # Encode the public token in the URL fragment (#t=...) so it is never sent
    # to HTTP access logs, proxies, CDNs, or Referer headers when opened from a
    # native mobile camera app.
    origin = _public_app_origin(request)
    qr_url = f"{origin}/qr-login#t={public_token}"

    return QrChallengeCreated(
        challenge=challenge,
        qr_url=qr_url,
        requester_secret=requester_secret,
        expires_in=ttl,
        poll_interval_ms=poll_ms,
    )


@transaction.atomic
def get_qr_challenge_status(
    *,
    challenge_id: UUID,
    requester_secret: str,
) -> dict[str, Any]:
    """Return the current state of a challenge to its originating browser."""
    challenge = QrLoginChallenge.objects.select_for_update().filter(id=challenge_id).first()
    if challenge is None or not _verify_requester_secret(challenge, requester_secret):
        raise QrLoginError("This QR sign-in request is invalid or expired.", code="qr_invalid")

    now = timezone.now()
    _sync_expiry(challenge, now)

    return {
        "challenge_id": str(challenge.id),
        "status": challenge.status,
        "expires_at": challenge.expires_at.isoformat(),
        "expires_in": _seconds_remaining(challenge.expires_at, now),
        "poll_interval_ms": qr_poll_interval_ms(),
    }


@transaction.atomic
def inspect_qr_challenge(*, token: str, user: User) -> dict[str, Any]:
    """Validate a scanned QR token for an authenticated user and mark it scanned."""
    _assert_user_eligible(user)
    clean_token = token.strip()
    if not clean_token:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    challenge = (
        QrLoginChallenge.objects.select_for_update()
        .filter(token_hash=_hash_public_token(clean_token))
        .first()
    )
    if challenge is None:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    now = timezone.now()
    _sync_expiry(challenge, now)

    if challenge.status == QrLoginChallenge.Status.EXPIRED:
        raise QrLoginError(
            "This QR code has expired. Generate a new one on the other device.", code="qr_expired"
        )
    if challenge.status not in {
        QrLoginChallenge.Status.PENDING,
        QrLoginChallenge.Status.SCANNED,
    }:
        raise QrLoginError("This QR code is no longer active.", code="qr_not_pending")

    if challenge.status == QrLoginChallenge.Status.PENDING:
        challenge.status = QrLoginChallenge.Status.SCANNED
        challenge.scanned_at = now
        challenge.save(update_fields=["status", "scanned_at"])

    metadata = (
        challenge.requester_metadata if isinstance(challenge.requester_metadata, dict) else {}
    )
    return {
        "status": challenge.status,
        "expires_at": challenge.expires_at.isoformat(),
        "expires_in": _seconds_remaining(challenge.expires_at, now),
        "device": {
            "device_type": str(metadata.get("device_type") or "Device"),
            "os": str(metadata.get("os") or "Unknown OS"),
            "browser": str(metadata.get("browser") or "Browser"),
            "device_label": str(metadata.get("device_label") or "Browser on Device"),
            "location": str(metadata.get("location") or ""),
        },
    }


@transaction.atomic
def approve_qr_challenge(*, token: str, user: User) -> dict[str, Any]:
    """Explicitly approve a scanned QR challenge on behalf of an authenticated user."""
    clean_token = token.strip()
    if not clean_token:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    # Always acquire QrLoginChallenge lock before User lock to match
    # complete_qr_challenge and prevent AB-BA deadlocks under concurrent load.
    challenge = (
        QrLoginChallenge.objects.select_for_update()
        .filter(token_hash=_hash_public_token(clean_token))
        .first()
    )
    if challenge is None:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    locked_user = User.objects.select_for_update().get(id=user.id)
    _assert_user_eligible(locked_user)

    now = timezone.now()
    _sync_expiry(challenge, now)

    if challenge.status == QrLoginChallenge.Status.EXPIRED:
        raise QrLoginError(
            "This QR code has expired. Generate a new one on the other device.", code="qr_expired"
        )
    if challenge.status not in {
        QrLoginChallenge.Status.PENDING,
        QrLoginChallenge.Status.SCANNED,
    }:
        raise QrLoginError("This QR code has already been handled.", code="qr_not_pending")

    challenge.status = QrLoginChallenge.Status.APPROVED
    challenge.approved_user = locked_user
    challenge.approved_at = now
    challenge.save(update_fields=["status", "approved_user", "approved_at"])

    metadata = (
        challenge.requester_metadata if isinstance(challenge.requester_metadata, dict) else {}
    )
    AccountSecurityEvent.objects.create(
        user=locked_user,
        actor=locked_user,
        event_type=AccountSecurityEvent.EventType.QR_LOGIN_APPROVED,
        metadata={
            "challenge_id": str(challenge.id),
            "device_label": str(metadata.get("device_label") or "")[:120],
        },
    )
    logger.info(
        "QR login approved",
        extra={"event": "auth.qr.approved", "challenge_id": str(challenge.id)},
    )
    return {
        "status": challenge.status,
        "approved_at": now.isoformat(),
    }


@transaction.atomic
def deny_qr_challenge(*, token: str, user: User) -> dict[str, Any]:
    """Explicitly deny a scanned QR challenge."""
    clean_token = token.strip()
    if not clean_token:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    # Always acquire QrLoginChallenge lock before User lock to match
    # complete_qr_challenge and prevent AB-BA deadlocks under concurrent load.
    challenge = (
        QrLoginChallenge.objects.select_for_update()
        .filter(token_hash=_hash_public_token(clean_token))
        .first()
    )
    if challenge is None:
        raise QrLoginError("This QR code is invalid or expired.", code="qr_invalid")

    locked_user = User.objects.select_for_update().get(id=user.id)
    _assert_user_eligible(locked_user)

    now = timezone.now()
    _sync_expiry(challenge, now)

    if challenge.status == QrLoginChallenge.Status.EXPIRED:
        raise QrLoginError("This QR code has already expired.", code="qr_expired")
    if challenge.status not in {
        QrLoginChallenge.Status.PENDING,
        QrLoginChallenge.Status.SCANNED,
    }:
        raise QrLoginError("This QR code has already been handled.", code="qr_not_pending")

    challenge.status = QrLoginChallenge.Status.DENIED
    challenge.save(update_fields=["status"])

    metadata = (
        challenge.requester_metadata if isinstance(challenge.requester_metadata, dict) else {}
    )
    AccountSecurityEvent.objects.create(
        user=locked_user,
        actor=locked_user,
        event_type=AccountSecurityEvent.EventType.QR_LOGIN_DENIED,
        metadata={
            "challenge_id": str(challenge.id),
            "device_label": str(metadata.get("device_label") or "")[:120],
        },
    )
    logger.info(
        "QR login denied",
        extra={"event": "auth.qr.denied", "challenge_id": str(challenge.id)},
    )
    return {"status": challenge.status}


@transaction.atomic
def complete_qr_challenge(
    *,
    request: HttpRequest,
    challenge_id: UUID,
    requester_secret: str,
) -> User:
    """Atomically consume an approved challenge and establish a new session."""
    # Lock QrLoginChallenge without an outer join so PostgreSQL FOR UPDATE
    # always succeeds cleanly.
    challenge = QrLoginChallenge.objects.select_for_update().filter(id=challenge_id).first()
    if challenge is None or not _verify_requester_secret(challenge, requester_secret):
        raise QrLoginError("This QR sign-in request is invalid or expired.", code="qr_invalid")

    now = timezone.now()
    _sync_expiry(challenge, now)

    if challenge.status == QrLoginChallenge.Status.EXPIRED:
        raise QrLoginError("This QR code has expired.", code="qr_expired")
    if challenge.status == QrLoginChallenge.Status.CONSUMED or challenge.consumed_at is not None:
        raise QrLoginError("This QR code has already been used.", code="qr_consumed")
    if challenge.status != QrLoginChallenge.Status.APPROVED or challenge.approved_user_id is None:
        raise QrLoginError("This QR sign-in request has not been approved.", code="qr_not_approved")

    user = User.objects.select_for_update().filter(id=challenge.approved_user_id).first()
    if user is None:
        challenge.status = QrLoginChallenge.Status.CANCELLED
        challenge.save(update_fields=["status"])
        raise QrLoginError("This account is no longer available.", code="account_restricted")

    _assert_user_eligible(user)

    # Mark consumed before establishing the session so concurrent callers fail closed.
    challenge.status = QrLoginChallenge.Status.CONSUMED
    challenge.consumed_at = now
    challenge.save(update_fields=["status", "consumed_at"])

    metadata = (
        challenge.requester_metadata if isinstance(challenge.requester_metadata, dict) else {}
    )
    try:
        establish_account_session(
            request=request,
            user=user,
            remember_me=challenge.remember_me,
            event_type=AccountSecurityEvent.EventType.QR_LOGIN_SUCCEEDED,
            metadata={
                "challenge_id": str(challenge.id),
                "device_label": str(metadata.get("device_label") or "")[:120],
            },
        )
    except AccountStateError as error:
        raise QrLoginError(str(error), code="account_restricted") from error

    logger.info(
        "QR login completed",
        extra={"event": "auth.qr.completed", "challenge_id": str(challenge.id)},
    )
    return user


@transaction.atomic
def cancel_qr_challenge(
    *,
    challenge_id: UUID,
    requester_secret: str,
) -> dict[str, Any]:
    """Cancel an active QR challenge from its originating device."""
    challenge = QrLoginChallenge.objects.select_for_update().filter(id=challenge_id).first()
    if challenge is None or not _verify_requester_secret(challenge, requester_secret):
        raise QrLoginError("This QR sign-in request is invalid or expired.", code="qr_invalid")

    now = timezone.now()
    _sync_expiry(challenge, now)

    if challenge.status not in _TERMINAL_STATUSES:
        challenge.status = QrLoginChallenge.Status.CANCELLED
        challenge.save(update_fields=["status"])

    return {"status": challenge.status}
