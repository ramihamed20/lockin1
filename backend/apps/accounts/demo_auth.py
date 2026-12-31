"""Isolated demo student account provisioning and restore service.

Every tester receives an independent demo account assigned strictly to the
``Lock-in Demo`` cohort (``is_demo=True``), granted free access to demo content,
and seeded with simulated non-monetary Lock Coin demo points. Demo provisioning
is fail-closed in Production and rate-limited against abuse.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.education.models import StudentCohort
from platform_core.demo_environment import (
    DEMO_COHORT_CODE,
    DEMO_PROGRAM_CODE,
    is_demo_provisioning_allowed,
)

from .mobile_auth import hash_mobile_token
from .models import AccountDeletionRequest, AccountSecurityEvent, User
from .rate_limits import AttemptBudget, reserve_attempts
from .services import auth_attempt_fingerprint

DEMO_RESTORE_TOKEN_PREFIX = "lkd_"  # noqa: S105
DEMO_ENTITLEMENT_CODES = (
    "content.premium",
    "focus.workspace",
    "files.download",
    "questions.access",
)
DEMO_INITIAL_LOCK_COINS = 1500
DEMO_ENTITLEMENT_TTL_DAYS = 90


class DemoAuthError(Exception):
    """Base error for demo account provisioning/restoration."""

    def __init__(self, message: str, *, code: str = "demo_unavailable") -> None:
        super().__init__(message)
        self.code = code


class DemoUnavailableError(DemoAuthError):
    """Raised when demo provisioning is disabled or running in Production."""

    def __init__(self, message: str = "Demo access is unavailable in this environment.") -> None:
        super().__init__(message, code="demo_unavailable")


class DemoCatalogNotReadyError(DemoAuthError):
    """Raised when the Lock-in Demo cohort has not been seeded yet."""

    def __init__(
        self, message: str = "The Lock-in Demo track is not ready yet. Please try again shortly."
    ) -> None:
        super().__init__(message, code="demo_catalog_not_ready")


class DemoRateLimitedError(DemoAuthError):
    """Raised when demo account provisioning exceeds the per-IP rate limit."""

    def __init__(
        self, message: str = "Too many demo sessions requested. Please wait a few minutes."
    ) -> None:
        super().__init__(message, code="rate_limited")


@dataclass(frozen=True)
class DemoAccountResult:
    user: User
    restore_token: str
    restored: bool


def get_active_demo_cohort() -> StudentCohort | None:
    """Return the active isolated Lock-in Demo cohort, if seeded."""
    return (
        StudentCohort.objects.select_related("program")
        .filter(
            code=DEMO_COHORT_CODE,
            program__code=DEMO_PROGRAM_CODE,
            is_demo=True,
            is_active=True,
            program__is_active=True,
        )
        .first()
    )


def is_demo_login_ready() -> bool:
    """Return True when demo login is allowed AND the Lock-in Demo cohort is seeded."""
    if not is_demo_provisioning_allowed():
        return False
    return get_active_demo_cohort() is not None


def _normalize_language(preferred_language: str) -> str:
    cleaned = str(preferred_language or "").strip().lower()
    if cleaned.startswith("ar"):
        return User.Language.ARABIC
    return User.Language.ENGLISH


def _grant_demo_entitlements(user: User) -> None:
    from apps.entitlements.models import EntitlementDefinition, EntitlementGrant

    now = timezone.now()
    ends_at = now + timedelta(days=DEMO_ENTITLEMENT_TTL_DAYS)
    for code in DEMO_ENTITLEMENT_CODES:
        definition, _ = EntitlementDefinition.objects.get_or_create(
            code=code,
            defaults={
                "title": code.replace(".", " ").title(),
                "description": f"Demo access entitlement for {code}",
                "value_type": EntitlementDefinition.ValueType.BOOLEAN,
                "is_active": True,
            },
        )
        EntitlementGrant.objects.update_or_create(
            user=user,
            entitlement=definition,
            source_type=EntitlementGrant.SourceType.MANUAL,
            source_id=user.id,
            defaults={
                "status": EntitlementGrant.Status.ACTIVE,
                "starts_at": now - timedelta(minutes=1),
                "ends_at": ends_at,
                "configuration": {"demo": True},
                "revoked_at": None,
            },
        )


def _seed_demo_store_coins(user: User) -> None:
    """Credit simulated non-monetary Lock Coins so demo users can test the Store."""
    try:
        from apps.cosmetics.lock_coin_services import (
            ensure_store_v1_catalog,
            get_active_policy,
            study_day_and_week,
        )
        from apps.cosmetics.models import LockCoinAccount, LockCoinLedgerEntry
    except Exception:
        return

    dedupe_key = f"demo_welcome_coins:{user.id}"
    if LockCoinLedgerEntry.objects.filter(user=user, dedupe_key=dedupe_key).exists():
        return
    ensure_store_v1_catalog()
    policy = get_active_policy()
    now = timezone.now()
    study_date, study_week = study_day_and_week(now, policy.timezone_name)
    account, _ = LockCoinAccount.objects.select_for_update().get_or_create(user=user)
    account.balance += DEMO_INITIAL_LOCK_COINS
    account.lifetime_earned += DEMO_INITIAL_LOCK_COINS
    account.revision += 1
    account.save(update_fields=("balance", "lifetime_earned", "revision", "updated_at"))
    LockCoinLedgerEntry.objects.create(
        user=user,
        entry_type=LockCoinLedgerEntry.EntryType.DEMO_SEED,
        source=LockCoinLedgerEntry.Source.DEMO_SEED,
        amount=DEMO_INITIAL_LOCK_COINS,
        balance_after=account.balance,
        event_id=f"demo-welcome-{user.id}",
        dedupe_key=dedupe_key,
        evidence_key="",
        policy=policy,
        policy_version=policy.version,
        study_date=study_date,
        study_week=study_week,
        metadata={"simulated": True, "label": "Lock-in Demo simulated points"},
    )


def _seed_demo_notifications(user: User) -> None:
    """Seed starter demo notifications so the Notifications center is testable."""
    try:
        from apps.notifications.models import Notification
    except Exception:
        return

    if Notification.objects.filter(recipient=user).exists():
        return

    is_ar = user.preferred_language == User.Language.ARABIC
    Notification.objects.create(
        recipient=user,
        category=Notification.Category.PLATFORM,
        template_key="demo.welcome",
        title="مرحباً بك في تجربة Lock-in" if is_ar else "Welcome to Lock-in Demo",
        body=(
            "أنت تستخدم حساباً تجريبياً مستقلاً ضمن مسار Lock-in Demo مع وصول مجاني كامل "
            "للمواد والأسئلة والامتحانات والمتجر التجريبي."
            if is_ar
            else "You are signed in with an isolated Lock-in Demo account with full free access "
            "to demo subjects, PDF sheets, Active Study, exams, and simulated Store points."
        ),
        target_route="/materials",
        deduplication_key=f"demo-welcome:{user.id}",
    )
    Notification.objects.create(
        recipient=user,
        category=Notification.Category.LEARNING,
        template_key="demo.active_study_tip",
        title="جرّب المذاكرة النشطة والامتحانات" if is_ar else "Try Active Study & Exams",
        body=(
            "افتح أي شيت PDF لتجربة القراءة والتظليل والبطاقات والمذاكرة النشطة."
            if is_ar
            else "Open any demo PDF sheet to try annotations, note cards, Active Study, and exams."
        ),
        target_route="/questions",
        deduplication_key=f"demo-active-study-tip:{user.id}",
    )


def _try_restore_demo_user(
    *,
    restore_token: str,
    demo_cohort: StudentCohort,
    preferred_language: str,
) -> DemoAccountResult | None:
    cleaned = str(restore_token or "").strip()
    if not cleaned.startswith(DEMO_RESTORE_TOKEN_PREFIX) or len(cleaned) < 24:
        return None
    digest = hash_mobile_token(cleaned)
    user = (
        User.objects.select_related("cohort__program")
        .filter(
            is_demo=True,
            is_active=True,
            status=User.Status.ACTIVE,
            demo_restore_token_hash=digest,
        )
        .first()
    )
    if user is None:
        return None
    update_fields: list[str] = []
    if user.cohort_id != demo_cohort.id:
        user.cohort = demo_cohort
        update_fields.append("cohort")
    if preferred_language and user.preferred_language != preferred_language:
        user.preferred_language = preferred_language
        update_fields.append("preferred_language")
    if update_fields:
        user.save(update_fields=[*update_fields, "updated_at"])
    _grant_demo_entitlements(user)
    return DemoAccountResult(user=user, restore_token=cleaned, restored=True)


def provision_or_restore_demo_user(
    *,
    preferred_language: str = "en",
    restore_token: str = "",
    remote_address: str = "",
) -> DemoAccountResult:
    """Create a fresh isolated demo student account or restore an existing one.

    Strictly refuses to run in Production. Each new tester receives a unique
    account assigned to the ``Lock-in Demo`` cohort with full free access to
    demo educational content and simulated Lock Coin store points.
    """
    if not is_demo_provisioning_allowed():
        raise DemoUnavailableError()

    demo_cohort = get_active_demo_cohort()
    if demo_cohort is None:
        raise DemoCatalogNotReadyError()

    lang = _normalize_language(preferred_language)
    if restore_token:
        restored = _try_restore_demo_user(
            restore_token=restore_token,
            demo_cohort=demo_cohort,
            preferred_language=lang,
        )
        if restored is not None:
            return restored

    window = int(getattr(settings, "DEMO_PROVISION_WINDOW_SECONDS", 900))
    limit = int(getattr(settings, "DEMO_PROVISION_ATTEMPT_LIMIT", 20))
    source_fingerprint = auth_attempt_fingerprint(
        scope="demo_provision",
        identifier="demo_account",
        remote_address=remote_address or "unknown",
    )
    attempts = reserve_attempts(
        [AttemptBudget("demo_provision", source_fingerprint, window, limit)]
    )
    if attempts is None:
        raise DemoRateLimitedError()

    now = timezone.now()
    suffix = secrets.token_hex(6)
    raw_restore_token = f"{DEMO_RESTORE_TOKEN_PREFIX}{secrets.token_urlsafe(36)}"
    email = f"demo.{suffix}@demo.lockin.local"
    username = f"demo_{suffix}"
    full_name = "طالب تجريبي" if lang == User.Language.ARABIC else "Demo Student"

    with transaction.atomic():
        user = User(
            email=email,
            username=username,
            full_name=full_name,
            preferred_language=lang,
            cohort=demo_cohort,
            is_demo=True,
            demo_restore_token_hash=hash_mobile_token(raw_restore_token),
            status=User.Status.ACTIVE,
            is_active=True,
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=str(getattr(settings, "ACCOUNT_POLICY_VERSION", "demo-v1")),
            welcome_completed_at=now,
            profile_completion_required=False,
            avatar_default=User.AvatarDefault.MALE_GRAYBLUE,
            mascot_preference=User.MascotPreference.WHITE,
            theme_preference=User.ThemePreference.NIGHT,
        )
        user.set_unusable_password()
        user.save()

        _grant_demo_entitlements(user)
        _seed_demo_store_coins(user)
        _seed_demo_notifications(user)

        AccountSecurityEvent.objects.create(
            user=user,
            actor=user,
            event_type=AccountSecurityEvent.EventType.LOGIN_SUCCEEDED,
            metadata={"method": "demo_account", "cohort": DEMO_COHORT_CODE},
        )

    user = User.objects.select_related("cohort__program").get(pk=user.pk)
    return DemoAccountResult(user=user, restore_token=raw_restore_token, restored=False)


def delete_demo_account(*, user: User) -> AccountDeletionRequest:
    """Immediately soft-delete an isolated demo account and revoke all its sessions.

    Strictly refuses to operate on non-demo accounts so regular student deletion
    continues to enforce password/Google re-authentication and email confirmation.
    """
    from django.contrib.sessions.models import Session

    from .models import AccountDeletionRequest, AccountSession, MobileSessionToken
    from .services import request_account_deletion

    if not user.is_demo:
        raise DemoAuthError("Only demo accounts support immediate demo deletion.", code="not_demo")

    with transaction.atomic():
        deletion_request, _token = request_account_deletion(user=user)
        token_record = deletion_request.confirmation_token
        now = max(timezone.now(), token_record.created_at)
        token_record.used_at = now
        token_record.save(update_fields=("used_at",))

        deletion_request.status = AccountDeletionRequest.Status.COMPLETED
        deletion_request.confirmed_at = now
        deletion_request.processing_started_at = now
        deletion_request.completed_at = now
        deletion_request.policy_version = str(
            getattr(settings, "ACCOUNT_POLICY_VERSION", "demo-v1")
        )
        deletion_request.processing_note = (
            "Isolated Lock-in Demo account deleted immediately at tester request."
        )
        deletion_request.save(
            update_fields=(
                "status",
                "confirmed_at",
                "processing_started_at",
                "completed_at",
                "policy_version",
                "processing_note",
            )
        )

        session_keys = list(
            AccountSession.objects.filter(user=user).values_list("session_key", flat=True)
        )
        if session_keys:
            Session.objects.filter(session_key__in=session_keys).delete()
        AccountSession.objects.filter(user=user).delete()
        MobileSessionToken.objects.filter(user=user, revoked_at__isnull=True).update(revoked_at=now)

        user.status = User.Status.DELETED
        user.is_active = False
        user.demo_restore_token_hash = ""
        user.save(update_fields=("status", "is_active", "demo_restore_token_hash", "updated_at"))

        AccountSecurityEvent.objects.create(
            user=user,
            actor=user,
            event_type=AccountSecurityEvent.EventType.DELETION_CONFIRMED,
            metadata={"method": "demo_immediate_delete"},
        )

    return deletion_request
