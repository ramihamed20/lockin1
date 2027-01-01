"""Mobile Bearer token lifecycle integrated with Lock-in AccountSession.

Tokens are opaque high-entropy secrets stored strictly as keyed SHA-256 HMAC
digests in PostgreSQL. Every token pair owns a matching ``AccountSession`` row
so existing device management, ``logout-all``, password changes, suspensions,
and account erasure revoke mobile sessions immediately by cascade.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import AccountSecurityEvent, AccountSession, MobileSessionToken, User
from .play_distribution import pin_play_version
from .services import AccountStateError

ACCESS_TOKEN_PREFIX = "lka_"  # noqa: S105
REFRESH_TOKEN_PREFIX = "lkr_"  # noqa: S105
MOBILE_SESSION_KEY_PREFIX = "mob:"

DEFAULT_ACCESS_TTL_SECONDS = 24 * 60 * 60  # 24 hours
DEFAULT_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60  # 30 days
REMEMBERED_REFRESH_TTL_SECONDS = 90 * 24 * 60 * 60  # 90 days
TOUCH_INTERVAL_SECONDS = 300


class MobileAuthError(Exception):
    """Raised when a mobile token operation cannot proceed."""

    def __init__(self, message: str, *, code: str = "mobile_auth_invalid") -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class IssuedMobileTokens:
    session: AccountSession
    token_record: MobileSessionToken
    access_token: str
    refresh_token: str


def hash_mobile_token(raw_token: str) -> str:
    """Return a keyed SHA-256 HMAC digest for a mobile access/refresh token."""
    key = str(settings.SECRET_KEY).encode("utf-8")
    return hmac.new(key, raw_token.encode("utf-8"), hashlib.sha256).hexdigest()


def _generate_access_token() -> str:
    return f"{ACCESS_TOKEN_PREFIX}{secrets.token_urlsafe(48)}"


def _generate_refresh_token() -> str:
    return f"{REFRESH_TOKEN_PREFIX}{secrets.token_urlsafe(48)}"


def _generate_mobile_session_key() -> str:
    return f"{MOBILE_SESSION_KEY_PREFIX}{secrets.token_hex(16)}"


def _normalize_platform(platform: str) -> str:
    cleaned = str(platform or "").strip().lower()
    if cleaned == MobileSessionToken.Platform.IOS:
        return MobileSessionToken.Platform.IOS
    return MobileSessionToken.Platform.ANDROID


def _format_device_label(platform: str, device_name: str) -> str:
    prefix = "iOS" if platform == MobileSessionToken.Platform.IOS else "Android"
    cleaned = " ".join(str(device_name or "").split()).strip()[:80]
    if cleaned:
        return f"Lock-in {prefix} · {cleaned}"[:120]
    return f"Lock-in {prefix} App"


def _ttl_windows(*, remember_me: bool) -> tuple[timedelta, timedelta]:
    access_seconds = int(
        getattr(settings, "MOBILE_ACCESS_TOKEN_TTL_SECONDS", DEFAULT_ACCESS_TTL_SECONDS)
    )
    refresh_seconds = int(
        getattr(
            settings,
            "MOBILE_REMEMBERED_REFRESH_TTL_SECONDS"
            if remember_me
            else "MOBILE_REFRESH_TOKEN_TTL_SECONDS",
            REMEMBERED_REFRESH_TTL_SECONDS if remember_me else DEFAULT_REFRESH_TTL_SECONDS,
        )
    )
    return timedelta(seconds=access_seconds), timedelta(seconds=refresh_seconds)


@transaction.atomic
def issue_mobile_session_tokens(
    *,
    user: User,
    platform: str = MobileSessionToken.Platform.ANDROID,
    device_name: str = "",
    app_version: str = "",
    remember_me: bool = True,
    event_type: str = AccountSecurityEvent.EventType.LOGIN_SUCCEEDED,
    metadata: dict[str, str] | None = None,
) -> IssuedMobileTokens:
    """Create an AccountSession + hashed MobileSessionToken pair for an eligible user."""
    locked_user = User.objects.select_for_update().get(pk=user.pk)
    if (
        not locked_user.is_active
        or locked_user.status != User.Status.ACTIVE
        or not locked_user.is_email_verified
    ):
        raise AccountStateError("This account cannot sign in.")

    now = timezone.now()
    norm_platform = _normalize_platform(platform)
    access_ttl, refresh_ttl = _ttl_windows(remember_me=bool(remember_me))
    access_expires_at = now + access_ttl
    refresh_expires_at = now + refresh_ttl

    session_key = _generate_mobile_session_key()
    account_session = AccountSession.objects.create(
        user=locked_user,
        session_key=session_key,
        device_label=_format_device_label(norm_platform, device_name),
        last_seen_at=now,
        expires_at=refresh_expires_at,
    )

    raw_access = _generate_access_token()
    raw_refresh = _generate_refresh_token()
    token_record = MobileSessionToken.objects.create(
        user=locked_user,
        account_session=account_session,
        platform=norm_platform,
        device_name=str(device_name or "").strip()[:120],
        app_version=str(app_version or "").strip()[:32],
        access_token_hash=hash_mobile_token(raw_access),
        refresh_token_hash=hash_mobile_token(raw_refresh),
        remember_me=bool(remember_me),
        access_expires_at=access_expires_at,
        refresh_expires_at=refresh_expires_at,
        rotated_at=now,
        last_used_at=now,
    )

    event_meta = {"transport": "mobile_bearer", "platform": norm_platform}
    if metadata:
        event_meta.update(metadata)
    AccountSecurityEvent.objects.create(
        user=locked_user,
        actor=locked_user,
        event_type=event_type,
        metadata=event_meta,
    )
    return IssuedMobileTokens(
        session=account_session,
        token_record=token_record,
        access_token=raw_access,
        refresh_token=raw_refresh,
    )


def authenticate_mobile_access_token(raw_token: str) -> tuple[User, MobileSessionToken] | None:
    """Validate an opaque mobile Bearer access token and return ``(user, token_record)``."""
    token = str(raw_token or "").strip()
    if not token.startswith(ACCESS_TOKEN_PREFIX) or len(token) < 32:
        return None
    digest = hash_mobile_token(token)
    now = timezone.now()
    record = (
        MobileSessionToken.objects.select_related("user__cohort__program", "account_session")
        .filter(
            access_token_hash=digest,
            revoked_at__isnull=True,
            access_expires_at__gt=now,
            refresh_expires_at__gt=now,
            account_session__expires_at__gt=now,
        )
        .first()
    )
    if record is None:
        return None
    user = record.user
    if not user.is_active or user.status != User.Status.ACTIVE:
        return None

    interval = int(
        getattr(settings, "ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS", TOUCH_INTERVAL_SECONDS)
    )
    if (now - record.last_used_at).total_seconds() >= interval:
        MobileSessionToken.objects.filter(pk=record.pk).update(last_used_at=now)
        AccountSession.objects.filter(pk=record.account_session_id).update(last_seen_at=now)
    return user, record


@transaction.atomic
def rotate_mobile_session_tokens(
    *,
    raw_refresh_token: str,
    app_version: str = "",
) -> IssuedMobileTokens:
    """Atomically rotate a mobile refresh + access token pair."""
    token = str(raw_refresh_token or "").strip()
    if not token.startswith(REFRESH_TOKEN_PREFIX) or len(token) < 32:
        raise MobileAuthError("Invalid refresh token.", code="invalid_refresh_token")

    digest = hash_mobile_token(token)
    now = timezone.now()
    record = (
        MobileSessionToken.objects.select_for_update(of=("self",))
        .select_related("user__cohort__program", "account_session")
        .filter(refresh_token_hash=digest)
        .first()
    )
    if record is None:
        raise MobileAuthError("Invalid or expired refresh token.", code="invalid_refresh_token")

    if (
        record.revoked_at is not None
        or record.refresh_expires_at <= now
        or record.account_session.expires_at <= now
    ):
        raise MobileAuthError("Session has expired. Sign in again.", code="session_expired")

    user = record.user
    if not user.is_active or user.status != User.Status.ACTIVE:
        record.account_session.delete()
        raise MobileAuthError("This account cannot continue.", code="account_inactive")

    access_ttl, refresh_ttl = _ttl_windows(remember_me=record.remember_me)
    next_access = _generate_access_token()
    next_refresh = _generate_refresh_token()
    next_access_exp = now + access_ttl
    next_refresh_exp = now + refresh_ttl

    record.access_token_hash = hash_mobile_token(next_access)
    record.refresh_token_hash = hash_mobile_token(next_refresh)
    record.access_expires_at = next_access_exp
    record.refresh_expires_at = next_refresh_exp
    record.rotated_at = now
    record.last_used_at = now
    if app_version:
        record.app_version = pin_play_version(record.app_version, app_version)
    record.save(
        update_fields=(
            "access_token_hash",
            "refresh_token_hash",
            "access_expires_at",
            "refresh_expires_at",
            "rotated_at",
            "last_used_at",
            "app_version",
        )
    )
    AccountSession.objects.filter(pk=record.account_session_id).update(
        last_seen_at=now,
        expires_at=next_refresh_exp,
    )
    record.account_session.last_seen_at = now
    record.account_session.expires_at = next_refresh_exp
    return IssuedMobileTokens(
        session=record.account_session,
        token_record=record,
        access_token=next_access,
        refresh_token=next_refresh,
    )


@transaction.atomic
def revoke_mobile_session(*, token_record: MobileSessionToken) -> None:
    """Revoke a mobile token and delete its AccountSession (cascading push tokens)."""
    user = token_record.user
    User.objects.select_for_update().only("id").get(pk=user.pk)
    AccountSession.objects.filter(pk=token_record.account_session_id, user=user).delete()
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.LOGOUT,
        metadata={"transport": "mobile_bearer", "platform": token_record.platform},
    )


def serialize_mobile_token_payload(issued: IssuedMobileTokens) -> dict[str, object]:
    """Build the standard JSON response shape for mobile auth endpoints."""
    return {
        "session_id": str(issued.session.id),
        "token_type": "Bearer",
        "access_token": issued.access_token,
        "refresh_token": issued.refresh_token,
        "access_expires_at": issued.token_record.access_expires_at.isoformat(),
        "refresh_expires_at": issued.token_record.refresh_expires_at.isoformat(),
    }
