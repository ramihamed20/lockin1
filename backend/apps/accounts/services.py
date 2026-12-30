import hashlib
import math
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth import login, logout
from django.contrib.sessions.models import Session
from django.core.exceptions import ValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import salted_hmac

from apps.audit.services import record_audit
from apps.education.models import StudentCohort
from platform_core.events import publish_after_commit

from .events import UserEmailVerified, UserRegistered, UserStatusChanged
from .middleware import (
    SESSION_IDLE_EXPIRES_AT,
    SESSION_REMEMBER,
    SESSION_SLID_AT,
    SESSION_STARTED_AT,
    session_windows,
)
from .models import (
    AccountDeletionRequest,
    AccountSecurityEvent,
    AccountSession,
    AuthAttempt,
    OneTimeToken,
    User,
)


class AccountTokenError(ValueError):
    """A code or link that cannot be used, and -- where it is safe to say -- why.

    ``reason`` is "invalid" unless the caller has proved possession of the
    secret itself: only someone holding the exact code or link can learn that
    it expired, was replaced, or was burned by wrong guesses. A wrong guess
    reads "invalid" whether or not the account exists.
    """

    def __init__(self, message: str, *, reason: str = "invalid") -> None:
        super().__init__(message)
        self.reason = reason


class AccountStateError(ValueError):
    pass


def _lock_current_identity(user: User) -> User:
    """Recheck a preauthenticated snapshot while holding the account lock."""
    current = User.objects.select_for_update().get(id=user.id)
    if (
        not current.is_active
        or current.status != User.Status.ACTIVE
        or current.password != user.password
        or current.email != user.email
    ):
        raise AccountStateError("The account changed. Sign in again before continuing.")
    return current


@transaction.atomic
def set_account_status(*, target: User, actor: User, status: str, reason: str) -> User:
    from .roles import Role, user_has_role

    if status not in {User.Status.ACTIVE, User.Status.SUSPENDED}:
        raise AccountStateError(
            "Only active and suspended account states are operationally managed."
        )
    reason = reason.strip()
    if len(reason) < 8:
        raise AccountStateError("A reason of at least 8 characters is required.")
    target = User.objects.select_for_update().get(id=target.id)
    if target.status == User.Status.DELETED:
        raise AccountStateError("Deleted accounts cannot be reactivated operationally.")
    if target.status == status:
        return target
    if status == User.Status.SUSPENDED and user_has_role(target, Role.ADMINISTRATOR):
        other_admin_exists = (
            User.objects.filter(status=User.Status.ACTIVE, groups__name=Role.ADMINISTRATOR.value)
            .exclude(id=target.id)
            .exists()
            or User.objects.filter(status=User.Status.ACTIVE, is_superuser=True)
            .exclude(id=target.id)
            .exists()
        )
        if not other_admin_exists:
            raise AccountStateError("The final active administrator cannot be suspended.")
    previous = target.status
    target.status = status
    target.save(update_fields=("status", "is_active", "updated_at"))
    if status == User.Status.SUSPENDED:
        session_keys = list(target.account_sessions.values_list("session_key", flat=True))
        Session.objects.filter(session_key__in=session_keys).delete()
        target.account_sessions.all().delete()
    AccountSecurityEvent.objects.create(
        user=target,
        actor=actor,
        event_type=AccountSecurityEvent.EventType.STATUS_CHANGED,
        metadata={"from_status": previous, "to_status": status, "reason": reason},
    )
    publish_after_commit(
        UserStatusChanged(
            user_id=target.id,
            from_status=previous,
            to_status=status,
            reason=reason,
            actor_id=actor.id,
        )
    )
    return target


@dataclass(frozen=True, slots=True)
class IssuedToken:
    raw_token: str
    expires_at: datetime


def normalize_email(email: str) -> str:
    return User.objects.normalize_email(email).strip().lower()


def available_username_for_email(email: str) -> str:
    """Create a stable non-secret username for non-social registration compatibility."""
    local_part = normalize_email(email).split("@", 1)[0]
    base = "".join(
        character for character in local_part.lower() if character.isascii() and character.isalnum()
    )[:20]
    base = base if len(base) >= 3 else "student"
    candidate = base
    suffix = hashlib.sha256(normalize_email(email).encode("utf-8")).hexdigest()[:6]
    if User.objects.filter(username__iexact=candidate).exists():
        candidate = f"{base[:23]}_{suffix}"
    return candidate


def _token_digest(raw_token: str, *, scope: str = "") -> str:
    """Hash a one-time value, optionally inside a scope.

    A 32-byte link token is unguessable on its own, so it is hashed bare and can
    be looked up globally. A six-digit code is not: there are only a million of
    them, several accounts can hold the same one at the same time, and
    `token_digest` is unique. Hashing the code together with the account it was
    issued for keeps the column unique and makes the lookup what it should be
    anyway -- this account's code, not anyone's.
    """

    return salted_hmac(
        "lockin.accounts.one-time-token",
        f"{scope}:{raw_token}" if scope else raw_token,
        secret=settings.SECRET_KEY,
        algorithm="sha256",
    ).hexdigest()


def _new_token_value() -> str:
    return secrets.token_urlsafe(32)


VERIFICATION_CODE_LENGTH = 6
# How many wrong guesses one code survives. A million codes and a ten-minute
# life make guessing hopeless only if guessing is bounded; five is enough for
# a reader mistyping what they can see in front of them.
VERIFICATION_CODE_ATTEMPT_LIMIT = 5


def _new_verification_code() -> str:
    """A six-digit code, uniformly random including the ones that start with 0."""

    return f"{secrets.randbelow(10**VERIFICATION_CODE_LENGTH):0{VERIFICATION_CODE_LENGTH}d}"


@transaction.atomic
def issue_token(
    *,
    user: User,
    kind: str,
    lifetime: timedelta,
    payload: dict[str, str] | None = None,
    value: str = "",
    scope: str = "",
) -> IssuedToken:
    # Lock an existing parent even when no token exists yet. Locking/revoking
    # only token rows cannot serialize two simultaneous first issuances.
    User.objects.select_for_update().only("id").get(id=user.id)
    now = timezone.now()
    OneTimeToken.objects.filter(user=user, kind=kind, used_at__isnull=True).update(used_at=now)
    raw_token = value or _new_token_value()
    expires_at = now + lifetime
    OneTimeToken.objects.create(
        user=user,
        kind=kind,
        token_digest=_token_digest(raw_token, scope=scope),
        payload=payload or {},
        expires_at=expires_at,
    )
    return IssuedToken(raw_token=raw_token, expires_at=expires_at)


def issue_verification_code(*, user: User) -> IssuedToken:
    """Replace this account's verification code with a fresh one."""

    return issue_token(
        user=user,
        kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
        lifetime=_token_lifetime("ACCOUNT_EMAIL_VERIFICATION_TTL_SECONDS", 600),
        value=_new_verification_code(),
        scope=str(user.id),
    )


def _get_usable_token(*, raw_token: str, kind: str) -> OneTimeToken:
    try:
        digest = _token_digest(raw_token)
        user_id = OneTimeToken.objects.values_list("user_id", flat=True).get(
            token_digest=digest, kind=kind
        )
        # Every token flow locks the account before its token. This prevents
        # issuance and consumption from taking those locks in opposite orders.
        User.objects.select_for_update().only("id").get(id=user_id)
        token = (
            OneTimeToken.objects.select_for_update(of=("self",))
            .select_related("user")
            .get(token_digest=digest, kind=kind)
        )
    except (OneTimeToken.DoesNotExist, User.DoesNotExist) as error:
        raise AccountTokenError("This link is invalid or has expired.") from error
    if not token.is_usable:
        # The caller holds the link itself, so naming why it stopped working
        # tells them nothing about anyone else's account.
        raise AccountTokenError(
            "This link is invalid or has expired.",
            reason="used" if token.used_at is not None else "expired",
        )
    return token


def _token_lifetime(setting_name: str, default_seconds: int) -> timedelta:
    return timedelta(seconds=int(getattr(settings, setting_name, default_seconds)))


@transaction.atomic
def register_user(
    *,
    email: str,
    full_name: str,
    password: str,
    preferred_language: str,
    cohort: StudentCohort,
    username: str | None = None,
) -> tuple[User, IssuedToken]:
    now = timezone.now()
    user = User.objects.create_user(
        email=email,
        username=username or available_username_for_email(email),
        full_name=full_name,
        password=password,
        preferred_language=preferred_language,
        cohort=cohort,
        policy_accepted_at=now,
        policy_version=settings.ACCOUNT_POLICY_VERSION,
    )
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.REGISTERED,
        metadata={"policy_version": settings.ACCOUNT_POLICY_VERSION},
    )
    token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
        lifetime=_token_lifetime("ACCOUNT_EMAIL_VERIFICATION_TTL_SECONDS", 600),
        value=_new_verification_code(),
        scope=str(user.id),
    )
    publish_after_commit(UserRegistered(user_id=user.id, actor_id=user.id))
    return user, token


def verify_email_code(*, user: User, code: str) -> User:
    """Spend this account's verification code.

    The code is compared against the one active token for the account, and each
    wrong guess is counted on that token: after
    `VERIFICATION_CODE_ATTEMPT_LIMIT` the code is burned, so a guesser gets five
    tries per issued code rather than five tries per minute forever.

    The failure is raised after the transaction commits, not inside it. Raising
    from within would roll the attempt count back with everything else, and a
    counter that resets on every wrong guess counts nothing.
    """

    verified: User | None = None
    with transaction.atomic():
        User.objects.select_for_update().only("id").get(id=user.id)
        token = (
            OneTimeToken.objects.select_for_update(of=("self",))
            .select_related("user")
            .filter(
                user=user,
                kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
                used_at__isnull=True,
            )
            .order_by("-created_at")
            .first()
        )
        usable = token is not None and token.is_usable
        matched = (
            usable
            and token is not None
            and secrets.compare_digest(
                token.token_digest,
                _token_digest(code.strip(), scope=str(user.id)),
            )
        )
        if token is not None and usable and not matched:
            attempts = int(token.payload.get("attempts", 0)) + 1
            token.payload = {**token.payload, "attempts": attempts}
            fields = ["payload"]
            if attempts >= VERIFICATION_CODE_ATTEMPT_LIMIT:
                token.used_at = timezone.now()
                fields.append("used_at")
            token.save(update_fields=fields)
        elif matched and token is not None:
            now = timezone.now()
            verified = token.user
            verified.email_verified_at = now
            verified.save(update_fields=("email_verified_at", "updated_at"))
            token.used_at = now
            token.save(update_fields=("used_at",))
            AccountSecurityEvent.objects.create(
                user=verified,
                actor=verified,
                event_type=AccountSecurityEvent.EventType.EMAIL_VERIFIED,
            )
            publish_after_commit(UserEmailVerified(user_id=verified.id, actor_id=verified.id))
    if verified is None:
        raise AccountTokenError(
            "This code is invalid or has expired.",
            reason=verification_code_failure_reason(user=user, code=code),
        )
    return verified


def verification_code_failure_reason(*, user: User, code: str) -> str:
    """Why a submitted code failed, said only to someone who holds that code.

    A code that matches one actually issued to this account proves the reader
    received it, so its fate (expired, replaced by a newer one, burned after
    too many wrong tries) is theirs to know. Anything else is "invalid" -- the
    same answer an address with no account at all receives.
    """

    issued = (
        OneTimeToken.objects.filter(
            user=user,
            kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
            token_digest=_token_digest(code.strip(), scope=str(user.id)),
        )
        .order_by("-created_at")
        .first()
    )
    if issued is None:
        return "invalid"
    if issued.used_at is not None:
        if int(issued.payload.get("attempts", 0)) >= VERIFICATION_CODE_ATTEMPT_LIMIT:
            return "attempts_exceeded"
        return "used"
    if issued.expires_at <= timezone.now():
        return "expired"
    return "invalid"


@transaction.atomic
def resend_verification(*, user: User) -> IssuedToken | None:
    # Check eligibility and cooldown under the same account lock used to issue
    # a token. Two HTTP requests must not both pass an unlocked cooldown read.
    user = User.objects.select_for_update().get(id=user.id)
    if user.status != User.Status.ACTIVE or user.is_email_verified:
        return None
    if verification_code_resend_wait(user=user):
        return None
    return issue_verification_code(user=user)


def verification_code_resend_wait(*, user: User) -> int:
    """Seconds still to wait before this account may be sent another code.

    The screen offers the button again after a minute; the server keeps the same
    minute, so holding the button down, reloading, or calling the endpoint
    directly cannot turn one mailbox into a mail flood.
    """

    latest = (
        OneTimeToken.objects.filter(
            user=user,
            kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
        )
        .order_by("-created_at")
        .values_list("created_at", flat=True)
        .first()
    )
    if latest is None:
        return 0
    cooldown = int(getattr(settings, "ACCOUNT_VERIFICATION_RESEND_COOLDOWN_SECONDS", 60))
    elapsed = (timezone.now() - latest).total_seconds()
    return max(0, math.ceil(cooldown - elapsed))


_ARABIC_DIGIT_MAP = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def normalize_otp_digits(value: str) -> str:
    """Normalize Arabic-Indic and Extended Arabic-Indic digits to ASCII 0-9."""
    return str(value or "").translate(_ARABIC_DIGIT_MAP).strip()


@transaction.atomic
def request_password_reset(*, email: str) -> tuple[User, IssuedToken] | None:
    # The email predicate and token creation must share the identity lock.
    # Otherwise a concurrent email change can revoke tokens before this request
    # creates a new recovery link for the old mailbox.
    user = (
        User.objects.select_for_update()
        .filter(
            email=normalize_email(email), status=User.Status.ACTIVE, email_verified_at__isnull=False
        )
        .first()
    )
    if user is None:
        return None
    token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.PASSWORD_RESET,
        lifetime=_token_lifetime("ACCOUNT_PASSWORD_RESET_TTL_SECONDS", 3_600),
    )
    return user, token


@transaction.atomic
def request_password_reset_code(*, email: str) -> tuple[User, IssuedToken, IssuedToken] | None:
    """Issue a 6-digit in-app reset OTP alongside a fallback single-use reset link."""
    user = (
        User.objects.select_for_update()
        .filter(
            email=normalize_email(email), status=User.Status.ACTIVE, email_verified_at__isnull=False
        )
        .first()
    )
    if user is None:
        return None
    code_token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.PASSWORD_RESET_CODE,
        lifetime=_token_lifetime("ACCOUNT_PASSWORD_RESET_CODE_TTL_SECONDS", 600),
        value=_new_verification_code(),
        scope=str(user.id),
    )
    link_token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.PASSWORD_RESET,
        lifetime=_token_lifetime("ACCOUNT_PASSWORD_RESET_TTL_SECONDS", 3_600),
    )
    return user, code_token, link_token


def password_reset_code_failure_reason(*, user: User, code: str) -> str:
    normalized = normalize_otp_digits(code)
    issued = (
        OneTimeToken.objects.filter(
            user=user,
            kind=OneTimeToken.Kind.PASSWORD_RESET_CODE,
            token_digest=_token_digest(normalized, scope=str(user.id)),
        )
        .order_by("-created_at")
        .first()
    )
    if issued is None:
        return "invalid"
    if issued.used_at is not None:
        if int(issued.payload.get("attempts", 0)) >= VERIFICATION_CODE_ATTEMPT_LIMIT:
            return "attempts_exceeded"
        return "used"
    if issued.expires_at <= timezone.now():
        return "expired"
    return "invalid"


def confirm_password_reset_code(*, email: str, code: str, new_password: str) -> User:
    """Verify a 6-digit password-reset code (5-attempt burn) and reset the password."""
    normalized_email = normalize_email(email)
    normalized_code = normalize_otp_digits(code)
    user = User.objects.filter(
        email=normalized_email,
        status=User.Status.ACTIVE,
        email_verified_at__isnull=False,
    ).first()
    if user is None:
        raise AccountTokenError("This code is invalid or has expired.", reason="invalid")

    reset_user: User | None = None
    with transaction.atomic():
        locked_user = User.objects.select_for_update().get(id=user.id)
        token = (
            OneTimeToken.objects.select_for_update(of=("self",))
            .select_related("user")
            .filter(
                user=locked_user,
                kind=OneTimeToken.Kind.PASSWORD_RESET_CODE,
                used_at__isnull=True,
            )
            .order_by("-created_at")
            .first()
        )
        usable = token is not None and token.is_usable
        matched = (
            usable
            and token is not None
            and secrets.compare_digest(
                token.token_digest,
                _token_digest(normalized_code, scope=str(locked_user.id)),
            )
        )
        if token is not None and usable and not matched:
            attempts = int(token.payload.get("attempts", 0)) + 1
            token.payload = {**token.payload, "attempts": attempts}
            fields = ["payload"]
            if attempts >= VERIFICATION_CODE_ATTEMPT_LIMIT:
                token.used_at = timezone.now()
                fields.append("used_at")
            token.save(update_fields=fields)
        elif matched and token is not None:
            now = timezone.now()
            locked_user.set_password(new_password)
            locked_user.save(update_fields=("password", "updated_at"))
            token.used_at = now
            token.save(update_fields=("used_at",))
            OneTimeToken.objects.filter(user=locked_user, used_at__isnull=True).update(used_at=now)
            invalidate_sessions(user=locked_user)
            AccountSecurityEvent.objects.create(
                user=locked_user,
                actor=locked_user,
                event_type=AccountSecurityEvent.EventType.PASSWORD_RESET,
                metadata={"method": "otp_code"},
            )
            reset_user = locked_user
    if reset_user is None:
        raise AccountTokenError(
            "This code is invalid or has expired.",
            reason=password_reset_code_failure_reason(user=user, code=normalized_code),
        )
    return reset_user


def verify_password_reset_code(*, email: str, code: str) -> tuple[User, IssuedToken]:
    """Verify a 6-digit reset OTP (5-attempt burn), consume it, and issue a single-use grant."""
    normalized_email = normalize_email(email)
    normalized_code = normalize_otp_digits(code)
    user = User.objects.filter(
        email=normalized_email,
        status=User.Status.ACTIVE,
        email_verified_at__isnull=False,
    ).first()
    if user is None:
        raise AccountTokenError("This code is invalid or has expired.", reason="invalid")

    grant_result: tuple[User, IssuedToken] | None = None
    with transaction.atomic():
        locked_user = User.objects.select_for_update().get(id=user.id)
        token = (
            OneTimeToken.objects.select_for_update(of=("self",))
            .select_related("user")
            .filter(
                user=locked_user,
                kind=OneTimeToken.Kind.PASSWORD_RESET_CODE,
                used_at__isnull=True,
            )
            .order_by("-created_at")
            .first()
        )
        usable = token is not None and token.is_usable
        matched = (
            usable
            and token is not None
            and secrets.compare_digest(
                token.token_digest,
                _token_digest(normalized_code, scope=str(locked_user.id)),
            )
        )
        if token is not None and usable and not matched:
            attempts = int(token.payload.get("attempts", 0)) + 1
            token.payload = {**token.payload, "attempts": attempts}
            fields = ["payload"]
            if attempts >= VERIFICATION_CODE_ATTEMPT_LIMIT:
                token.used_at = timezone.now()
                fields.append("used_at")
            token.save(update_fields=fields)
        elif matched and token is not None:
            now = timezone.now()
            token.used_at = now
            token.save(update_fields=("used_at",))
            grant = issue_token(
                user=locked_user,
                kind=OneTimeToken.Kind.PASSWORD_RESET,
                lifetime=_token_lifetime("ACCOUNT_PASSWORD_RESET_GRANT_TTL_SECONDS", 600),
                payload={
                    "via": "otp_grant",
                    "email": locked_user.email,
                    "code_token_id": str(token.id),
                },
            )
            grant_result = (locked_user, grant)
    if grant_result is None:
        raise AccountTokenError(
            "This code is invalid or has expired.",
            reason=password_reset_code_failure_reason(user=user, code=normalized_code),
        )
    return grant_result


def inspect_password_reset_grant(*, raw_token: str) -> User | None:
    """Return the active user for a valid unused OTP reset grant cookie, or None."""
    cleaned = raw_token.strip()
    if not cleaned:
        return None
    token = (
        OneTimeToken.objects.select_related("user")
        .filter(
            kind=OneTimeToken.Kind.PASSWORD_RESET,
            token_digest=_token_digest(cleaned),
            used_at__isnull=True,
            expires_at__gt=timezone.now(),
        )
        .first()
    )
    if token is None or token.payload.get("via") != "otp_grant":
        return None
    bound_email = token.payload.get("email")
    if isinstance(bound_email, str) and bound_email and bound_email != token.user.email:
        return None
    if token.user.status != User.Status.ACTIVE:
        return None
    return token.user


@transaction.atomic
def revoke_password_reset_grant(*, raw_token: str) -> None:
    """Consume an unused OTP reset grant when the user cancels or changes email."""
    cleaned = raw_token.strip()
    if not cleaned:
        return
    OneTimeToken.objects.filter(
        kind=OneTimeToken.Kind.PASSWORD_RESET,
        token_digest=_token_digest(cleaned),
        used_at__isnull=True,
    ).update(used_at=timezone.now())


@transaction.atomic
def confirm_password_reset_grant(
    *, raw_token: str, new_password: str, expected_email: str = ""
) -> User:
    """Consume a single-use OTP reset grant, set the new password, and revoke sessions."""
    token = _get_usable_token(raw_token=raw_token, kind=OneTimeToken.Kind.PASSWORD_RESET)
    if token.payload.get("via") != "otp_grant":
        raise AccountTokenError("This reset session is invalid or has expired.", reason="invalid")
    user = token.user
    bound_email = token.payload.get("email")
    if isinstance(bound_email, str) and bound_email and bound_email != user.email:
        raise AccountTokenError("This reset session is invalid or has expired.", reason="invalid")
    if expected_email and normalize_email(expected_email) != user.email:
        raise AccountTokenError("This reset session is invalid or has expired.", reason="invalid")
    now = timezone.now()
    user.set_password(new_password)
    user.save(update_fields=("password", "updated_at"))
    token.used_at = now
    token.save(update_fields=("used_at",))
    OneTimeToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
    invalidate_sessions(user=user)
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PASSWORD_RESET,
        metadata={"method": "otp_grant"},
    )
    return user


@transaction.atomic
def confirm_password_reset(*, raw_token: str, new_password: str) -> User:
    token = _get_usable_token(raw_token=raw_token, kind=OneTimeToken.Kind.PASSWORD_RESET)
    now = timezone.now()
    user = token.user
    user.set_password(new_password)
    user.save(update_fields=("password", "updated_at"))
    token.used_at = now
    token.save(update_fields=("used_at",))
    OneTimeToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
    invalidate_sessions(user=user)
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PASSWORD_RESET,
    )
    return user


@transaction.atomic
def request_email_change(*, user: User, new_email: str) -> IssuedToken:
    user = _lock_current_identity(user)
    normalized = normalize_email(new_email)
    if User.objects.filter(email=normalized).exclude(id=user.id).exists():
        raise AccountStateError("That email address is already in use.")
    return issue_token(
        user=user,
        kind=OneTimeToken.Kind.EMAIL_CHANGE,
        lifetime=_token_lifetime("ACCOUNT_EMAIL_CHANGE_TTL_SECONDS", 3_600),
        payload={"new_email": normalized},
    )


@transaction.atomic
def confirm_email_change(*, raw_token: str) -> User:
    token = _get_usable_token(raw_token=raw_token, kind=OneTimeToken.Kind.EMAIL_CHANGE)
    new_email = token.payload.get("new_email")
    if not isinstance(new_email, str) or not new_email:
        raise AccountTokenError("This link is invalid or has expired.")
    user = token.user
    try:
        user.email = normalize_email(new_email)
        user.email_verified_at = timezone.now()
        user.full_clean(exclude={"password"})
        user.save(update_fields=("email", "email_verified_at", "updated_at"))
    except ValidationError as error:
        # The address may have been claimed since the link was issued. Model
        # validation detects that before the database's unique constraint does.
        if "email" not in error.message_dict:
            raise
        raise AccountStateError("That email address is already in use.") from error
    except IntegrityError as error:
        raise AccountStateError("That email address is already in use.") from error
    token.used_at = timezone.now()
    token.save(update_fields=("used_at",))
    # Old-mailbox recovery/deletion links and existing devices must lose
    # authority at the same commit that changes the account's email identity.
    OneTimeToken.objects.filter(user=user, used_at__isnull=True).update(used_at=timezone.now())
    invalidate_sessions(user=user)
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.EMAIL_CHANGED,
    )
    return user


def account_deletion_status(*, user: User) -> AccountDeletionRequest | None:
    return user.deletion_requests.exclude(status=AccountDeletionRequest.Status.CANCELLED).first()


@transaction.atomic
def request_account_deletion(*, user: User) -> tuple[AccountDeletionRequest, IssuedToken]:
    user = _lock_current_identity(user)
    existing = account_deletion_status(user=user)
    if existing is not None and existing.status in {
        AccountDeletionRequest.Status.CONFIRMED,
        AccountDeletionRequest.Status.PROCESSING,
    }:
        raise AccountStateError("This account already has a confirmed deletion request.")
    now = timezone.now()
    pending = user.deletion_requests.filter(
        status=AccountDeletionRequest.Status.PENDING_CONFIRMATION
    )
    pending.update(status=AccountDeletionRequest.Status.CANCELLED, cancelled_at=now)
    token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.ACCOUNT_DELETION,
        lifetime=_token_lifetime("ACCOUNT_DELETION_CONFIRM_TTL_SECONDS", 86_400),
    )
    token_record = OneTimeToken.objects.get(
        user=user,
        kind=OneTimeToken.Kind.ACCOUNT_DELETION,
        token_digest=_token_digest(token.raw_token),
    )
    deletion_request = AccountDeletionRequest.objects.create(
        user=user,
        confirmation_token=token_record,
    )
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.DELETION_REQUESTED,
    )
    record_audit(
        actor=user,
        action="account.deletion.requested",
        domain="accounts",
        target_type="accounts.account_deletion_request",
        target_id=str(deletion_request.id),
        reason="User requested a verified account deletion workflow.",
        source="accounts.self_service",
        new_state={"status": deletion_request.status},
    )
    return deletion_request, token


@transaction.atomic
def confirm_account_deletion(*, raw_token: str) -> AccountDeletionRequest:
    token = _get_usable_token(raw_token=raw_token, kind=OneTimeToken.Kind.ACCOUNT_DELETION)
    try:
        deletion_request = AccountDeletionRequest.objects.select_for_update().get(
            confirmation_token=token,
            status=AccountDeletionRequest.Status.PENDING_CONFIRMATION,
        )
    except AccountDeletionRequest.DoesNotExist as error:
        raise AccountTokenError("This link is invalid or has expired.") from error
    now = timezone.now()
    deletion_request.status = AccountDeletionRequest.Status.CONFIRMED
    deletion_request.confirmed_at = now
    deletion_request.policy_version = str(getattr(settings, "ACCOUNT_DELETION_POLICY_VERSION", ""))
    deletion_request.save(update_fields=("status", "confirmed_at", "policy_version"))
    token.used_at = now
    token.save(update_fields=("used_at",))
    AccountSecurityEvent.objects.create(
        user=token.user,
        actor=token.user,
        event_type=AccountSecurityEvent.EventType.DELETION_CONFIRMED,
    )
    record_audit(
        actor=token.user,
        action="account.deletion.confirmed",
        domain="accounts",
        target_type="accounts.account_deletion_request",
        target_id=str(deletion_request.id),
        reason="User confirmed the request using a single-use email token.",
        source="accounts.self_service",
        previous_state={"status": AccountDeletionRequest.Status.PENDING_CONFIRMATION},
        new_state={
            "status": deletion_request.status,
            "policy_version": deletion_request.policy_version,
        },
    )
    return deletion_request


@transaction.atomic
def cancel_account_deletion(*, user: User) -> AccountDeletionRequest:
    _lock_current_identity(user)
    try:
        deletion_request = (
            AccountDeletionRequest.objects.select_for_update()
            .filter(
                user=user,
                status__in=(
                    AccountDeletionRequest.Status.PENDING_CONFIRMATION,
                    AccountDeletionRequest.Status.CONFIRMED,
                ),
            )
            .latest("requested_at")
        )
    except AccountDeletionRequest.DoesNotExist as error:
        raise AccountStateError("There is no cancellable account deletion request.") from error
    now = timezone.now()
    previous = deletion_request.status
    deletion_request.status = AccountDeletionRequest.Status.CANCELLED
    deletion_request.cancelled_at = now
    deletion_request.save(update_fields=("status", "cancelled_at"))
    OneTimeToken.objects.filter(
        id=deletion_request.confirmation_token_id,
        used_at__isnull=True,
    ).update(used_at=now)
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.DELETION_CANCELLED,
    )
    record_audit(
        actor=user,
        action="account.deletion.cancelled",
        domain="accounts",
        target_type="accounts.account_deletion_request",
        target_id=str(deletion_request.id),
        reason="User cancelled the account deletion request before processing.",
        source="accounts.self_service",
        previous_state={"status": previous},
        new_state={"status": deletion_request.status},
    )
    return deletion_request


@transaction.atomic
def change_password(*, user: User, new_password: str, keep_session_key: str | None) -> None:
    _lock_current_identity(user)
    if (
        keep_session_key
        and not Session.objects.filter(
            session_key=keep_session_key, expire_date__gt=timezone.now()
        ).exists()
    ):
        raise AccountStateError("The account changed. Sign in again before continuing.")
    user.set_password(new_password)
    user.save(update_fields=("password", "updated_at"))
    invalidate_sessions(user=user, keep_session_key=keep_session_key)
    OneTimeToken.objects.filter(user=user, used_at__isnull=True).update(used_at=timezone.now())
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PASSWORD_CHANGED,
    )


def _coarse_device_label(user_agent: str) -> str:
    value = user_agent.lower()
    # Store only a coarse browser/device name, never the full user agent.
    if "ipad" in value:
        device = "iPad"
    elif "iphone" in value or "ipod" in value:
        device = "iPhone"
    elif "android" in value:
        device = "Android phone" if "mobile" in value else "Android tablet"
    elif "mobile" in value:
        device = "Mobile device"
    elif "macintosh" in value or "mac os" in value:
        device = "Mac"
    elif "windows" in value:
        device = "Windows computer"
    elif "cros" in value:
        device = "Chromebook"
    else:
        device = "Computer"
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
        if marker in value:
            browser = label
            break
    return f"{browser} on {device}"


def _session_expires_at(request: HttpRequest) -> datetime:
    idle_expires_at = request.session.get(SESSION_IDLE_EXPIRES_AT)
    if isinstance(idle_expires_at, int | float):
        return datetime.fromtimestamp(idle_expires_at, tz=timezone.get_default_timezone())
    return request.session.get_expiry_date()


def register_account_session(*, request: HttpRequest, user: User) -> AccountSession:
    if request.session.session_key is None:
        request.session.save()
    session_key = request.session.session_key
    if session_key is None:
        raise AccountStateError("The session could not be created.")
    expires_at = _session_expires_at(request)
    return AccountSession.objects.update_or_create(
        session_key=session_key,
        defaults={
            "user": user,
            "device_label": _coarse_device_label(request.headers.get("User-Agent", "")),
            "last_seen_at": timezone.now(),
            "expires_at": expires_at,
        },
    )[0]


@transaction.atomic
def establish_account_session(
    *,
    request: HttpRequest,
    user: User,
    remember_me: bool,
    event_type: str = AccountSecurityEvent.EventType.LOGIN_SUCCEEDED,
    metadata: dict[str, str] | None = None,
) -> None:
    """Create the same rotated Django session for password and social login."""

    current = _lock_current_identity(user)
    if not current.is_email_verified:
        raise AccountStateError("The account changed. Sign in again before continuing.")
    login(request, user, backend=settings.AUTHENTICATION_BACKENDS[0])
    remember = bool(remember_me)
    idle_seconds, _ = session_windows(remember=remember)
    now = time.time()
    # Stamped at sign-in and never rewritten: SlidingSessionMiddleware measures
    # the absolute ceiling from here, and reads the remember flag to know which
    # pair of windows applies.
    request.session[SESSION_STARTED_AT] = now
    request.session[SESSION_SLID_AT] = now
    request.session[SESSION_IDLE_EXPIRES_AT] = now + idle_seconds
    request.session[SESSION_REMEMBER] = remember
    # Remembered sessions use a persistent cookie with Max-Age=idle_seconds;
    # non-remembered sessions use a browser-length cookie (set_expiry(0)) so
    # restarting the browser clears the session cookie, while server-side
    # idle and absolute deadlines remain enforced by SlidingSessionMiddleware.
    request.session.set_expiry(idle_seconds if remember else 0)
    request.session.save()
    register_account_session(request=request, user=user)
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=event_type,
        metadata=metadata or {},
    )


def touch_account_session(*, request: HttpRequest, user: User) -> None:
    mobile_key = getattr(request, "lockin_mobile_session_key", None)
    if isinstance(mobile_key, str) and mobile_key:
        AccountSession.objects.filter(session_key=mobile_key, user=user).update(
            last_seen_at=timezone.now()
        )
        return
    session_key = request.session.session_key
    if session_key is None:
        return
    slid_at = request.session.get(SESSION_SLID_AT)
    interval = int(getattr(settings, "ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS", 300))
    if isinstance(slid_at, int | float) and (time.time() - slid_at) < interval:
        return
    AccountSession.objects.filter(session_key=session_key, user=user).update(
        last_seen_at=timezone.now(), expires_at=_session_expires_at(request)
    )


@transaction.atomic
def invalidate_sessions(*, user: User, keep_session_key: str | None = None) -> int:
    # Serialize the Django session and its account metadata with new logins.
    # Otherwise a login between reading keys and deleting metadata is orphaned.
    User.objects.select_for_update().only("id").get(id=user.id)
    sessions = AccountSession.objects.filter(user=user)
    if keep_session_key:
        sessions = sessions.exclude(session_key=keep_session_key)
    keys = list(sessions.values_list("session_key", flat=True))
    if keys:
        Session.objects.filter(session_key__in=keys).delete()
        sessions.delete()
    return len(keys)


@transaction.atomic
def logout_current_session(*, request: HttpRequest, user: User) -> None:
    User.objects.select_for_update().only("id").get(id=user.id)
    mobile_key = getattr(request, "lockin_mobile_session_key", None)
    if isinstance(mobile_key, str) and mobile_key:
        AccountSession.objects.filter(user=user, session_key=mobile_key).delete()
    session_key = request.session.session_key
    if session_key:
        AccountSession.objects.filter(user=user, session_key=session_key).delete()
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.LOGOUT,
    )
    logout(request)


def auth_attempt_fingerprint(*, scope: str, identifier: str, remote_address: str) -> str:
    value = f"{scope}|{identifier.strip().lower()}|{remote_address}|{settings.SECRET_KEY}"
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def auth_attempt_is_limited(*, key_hash: str, scope: str, window_seconds: int, limit: int) -> bool:
    since = timezone.now() - timedelta(seconds=window_seconds)
    return (
        AuthAttempt.objects.filter(scope=scope, key_hash=key_hash, attempted_at__gte=since).count()
        >= limit
    )


def record_auth_attempt(*, key_hash: str, scope: str) -> None:
    AuthAttempt.objects.create(key_hash=key_hash, scope=scope)


def clear_auth_attempts(*, key_hash: str, scope: str) -> None:
    AuthAttempt.objects.filter(key_hash=key_hash, scope=scope).delete()


def login_fingerprint(*, email: str, remote_address: str) -> str:
    return auth_attempt_fingerprint(
        scope="login", identifier=normalize_email(email), remote_address=remote_address
    )


def login_is_limited(*, key_hash: str) -> bool:
    return auth_attempt_is_limited(
        key_hash=key_hash,
        scope="login",
        window_seconds=int(getattr(settings, "ACCOUNT_LOGIN_WINDOW_SECONDS", 900)),
        limit=int(getattr(settings, "ACCOUNT_LOGIN_ATTEMPT_LIMIT", 5)),
    )


def record_login_failure(*, key_hash: str) -> None:
    record_auth_attempt(key_hash=key_hash, scope="login")


def clear_login_failures(*, key_hash: str) -> None:
    clear_auth_attempts(key_hash=key_hash, scope="login")


def build_account_link(*, path: str, raw_token: str) -> str:
    """Build a single-use client link for ``path`` with its token attached.

    The client is a hash-router single-page application, so the route and its
    query string must live in the URL fragment. A path-style link is answered by
    the static index document instead: the router stays on "/", never sees the
    token, and the recipient lands back on the sign-in screen as though nothing
    was confirmed.
    """

    base_url = str(settings.PUBLIC_APP_URL).rstrip("/")
    route = path if path.startswith("/") else f"/{path}"
    return f"{base_url}/#{route}?{urlencode({'token': raw_token})}"


def send_account_email(*, recipient: str, subject: str, body: str) -> None:
    send_mail(
        subject=subject,
        message=body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[recipient],
        fail_silently=False,
    )
