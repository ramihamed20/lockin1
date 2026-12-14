"""Authoritative Lock Coin economy, Store 1.0 theme purchasing, and Appearance theme application.

All balances, reward eligibility, daily/weekly caps, and theme ownership are
enforced server-side inside PostgreSQL atomic transactions with row locking.
Lock Coin is strictly non-monetary and completely isolated from wallet2 and XP.
"""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.roles import Role, user_has_role
from apps.audit.services import record_audit

from .feature_flags import (
    is_lock_coin_rewards_enabled,
    is_paid_themes_enabled,
    is_store_v1_enabled,
)
from .models import (
    CosmeticOwnership,
    CosmeticProduct,
    LockCoinAccount,
    LockCoinLedgerEntry,
    LockCoinPolicy,
    ThemePurchase,
)
from .publication import validate_palette
from .services import equip_cosmetic, equipped_cosmetics, unequip_cosmetic
from .theme_catalog import (
    BUILTIN_FREE_THEME_CODES,
    BUILTIN_FREE_THEMES,
    STORE_V1_THEMES,
)

DAILY_CAP_SOURCES: frozenset[str] = frozenset(
    {
        LockCoinLedgerEntry.Source.DAILY_LOGIN,
        LockCoinLedgerEntry.Source.READING_TASK,
        LockCoinLedgerEntry.Source.PRACTICE_TASK,
        LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
        LockCoinLedgerEntry.Source.DAILY_GOAL,
    }
)
TASK_CAP_SOURCES: frozenset[str] = frozenset(
    {
        LockCoinLedgerEntry.Source.READING_TASK,
        LockCoinLedgerEntry.Source.PRACTICE_TASK,
    }
)
OFF_PLAN_CAP_SOURCES: frozenset[str] = frozenset(
    {
        LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
    }
)
STUDY_ACTIVITY_SOURCES: frozenset[str] = frozenset(
    {
        LockCoinLedgerEntry.Source.READING_TASK,
        LockCoinLedgerEntry.Source.PRACTICE_TASK,
        LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
    }
)


class StoreError(Exception):
    """Base error with machine-readable code and HTTP status."""

    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class FeatureDisabledError(StoreError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(code=code, message=message, status_code=403)


class InsufficientCoinsError(StoreError):
    def __init__(self, balance: int, price: int) -> None:
        super().__init__(
            code="insufficient_lock_coins",
            message=f"Insufficient Lock Coin balance ({balance} < {price}).",
            status_code=409,
        )
        self.balance = balance
        self.price = price


class AlreadyOwnedError(StoreError):
    def __init__(self) -> None:
        super().__init__(
            code="theme_already_owned",
            message="This theme is already owned.",
            status_code=409,
        )


class PurchaseConflictError(StoreError):
    def __init__(self, message: str) -> None:
        super().__init__(code="purchase_conflict", message=message, status_code=409)


@dataclass(frozen=True, slots=True)
class AwardResult:
    awarded: int
    balance: int
    deduplicated: bool = False
    capped: bool = False
    skipped_reason: str = ""
    entry_id: UUID | None = None
    bonus_awarded: int = 0


@dataclass(frozen=True, slots=True)
class PurchaseResult:
    purchase: ThemePurchase
    ownership: CosmeticOwnership
    ledger_entry: LockCoinLedgerEntry
    balance: int
    idempotent: bool = False


def study_day_and_week(dt: datetime, tz_name: str = "Africa/Tripoli") -> tuple[date, str]:
    """Compute the canonical student study day and ISO week in the platform timezone."""
    zone = ZoneInfo(tz_name or "Africa/Tripoli")
    local_dt = timezone.localtime(dt, zone)
    iso = local_dt.isocalendar()
    return local_dt.date(), f"{iso.year}-W{iso.week:02d}"


def get_active_policy() -> LockCoinPolicy:
    """Return the active versioned Lock Coin policy, creating default v1 if absent."""
    policy = LockCoinPolicy.objects.filter(is_active=True).order_by("-version").first()
    if policy is not None:
        return policy
    with transaction.atomic():
        policy = (
            LockCoinPolicy.objects.select_for_update()
            .filter(is_active=True)
            .order_by("-version")
            .first()
        )
        if policy is not None:
            return policy
        try:
            return LockCoinPolicy.objects.create(
                version=1,
                is_active=True,
                effective_from=timezone.now(),
                change_reason="Initial Lock Coin v1 policy",
            )
        except IntegrityError:
            return LockCoinPolicy.objects.filter(is_active=True).order_by("-version").first()  # type: ignore[return-value]


@transaction.atomic
def create_policy_version(
    *,
    actor: User,
    reason: str,
    overrides: dict[str, Any],
) -> LockCoinPolicy:
    """Create and activate a new versioned Lock Coin policy with full audit logging."""
    if not (actor.is_active and actor.status == User.Status.ACTIVE and actor.is_superuser):
        raise PermissionDenied("Updating Lock Coin policy requires an active superuser.")
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 8 or len(cleaned_reason) > 300:
        raise ValidationError("A change reason between 8 and 300 characters is required.")

    current = (
        LockCoinPolicy.objects.select_for_update()
        .filter(is_active=True)
        .order_by("-version")
        .first()
    )
    if current is None:
        current = get_active_policy()

    allowed_fields = {
        "effective_from",
        "timezone_name",
        "daily_cap",
        "task_daily_cap",
        "off_plan_daily_cap",
        "login_reward",
        "reading_task_reward",
        "practice_task_reward",
        "off_plan_practice_reward",
        "off_plan_review_reward",
        "daily_goal_reward",
        "weekly_5day_reward",
        "weekly_days_required",
        "default_theme_price",
        "auto_reading_rewards_enabled",
    }
    unknown = set(overrides) - allowed_fields
    if unknown:
        raise ValidationError(f"Unsupported policy fields: {', '.join(sorted(unknown))}")

    data: dict[str, Any] = {field: getattr(current, field) for field in allowed_fields}
    data.update(overrides)
    if "timezone_name" in data:
        try:
            ZoneInfo(str(data["timezone_name"]))
        except Exception as exc:
            raise ValidationError("Invalid timezone_name.") from exc

    LockCoinPolicy.objects.filter(is_active=True).update(is_active=False)
    new_policy = LockCoinPolicy.objects.create(
        version=current.version + 1,
        is_active=True,
        created_by=actor,
        change_reason=cleaned_reason,
        **data,
    )
    record_audit(
        domain="cosmetics",
        action="lock_coin.policy.updated",
        actor=actor,
        reason=cleaned_reason,
        source="admin_api",
        target_type="lock_coin_policy",
        target_id=str(new_policy.id),
        metadata={
            "previous_version": current.version,
            "new_version": new_policy.version,
            "overrides": {k: str(v) for k, v in overrides.items()},
        },
    )
    return new_policy


def ensure_store_v1_catalog() -> list[CosmeticProduct]:
    """Idempotently ensure the 15 Store 1.0 purchasable themes exist at 750 Lock Coin each."""
    products: list[CosmeticProduct] = []
    for spec in STORE_V1_THEMES:
        validate_palette(spec.palette)
        product, created = CosmeticProduct.objects.get_or_create(
            code=spec.code,
            defaults={
                "kind": CosmeticProduct.Kind.THEME,
                "status": CosmeticProduct.Status.ACTIVE,
                "title_en": spec.title_en,
                "title_ar": spec.title_ar,
                "description_en": spec.description_en,
                "description_ar": spec.description_ar,
                "price_coins": spec.price_coins,
                "sort_order": spec.sort_order,
                "color_scheme": spec.color_scheme,
                "default_palette": dict(spec.palette),
            },
        )
        if not created:
            update_fields: list[str] = []
            if product.kind == CosmeticProduct.Kind.THEME and not product.default_palette:
                product.default_palette = dict(spec.palette)
                update_fields.append("default_palette")
            if product.price_coins == 0:
                product.price_coins = spec.price_coins
                update_fields.append("price_coins")
            if product.sort_order == 0:
                product.sort_order = spec.sort_order
                update_fields.append("sort_order")
            if update_fields:
                product.save(update_fields=[*update_fields, "updated_at"])
        products.append(product)
    return products


def is_reward_eligible_user(user: User | None) -> bool:
    """Only active non-admin student accounts may earn Lock Coin rewards."""
    if user is None or not user.is_active or user.status != User.Status.ACTIVE:
        return False
    if user.is_staff or user.is_superuser or user_has_role(user, Role.ADMINISTRATOR):
        return False
    return not user.email.lower().endswith(".invalid")


def _get_or_lock_account(user: User) -> LockCoinAccount:
    try:
        return LockCoinAccount.objects.select_for_update().get(user=user)
    except LockCoinAccount.DoesNotExist:
        try:
            with transaction.atomic():
                LockCoinAccount.objects.create(user=user)
        except IntegrityError:
            pass
        return LockCoinAccount.objects.select_for_update().get(user=user)


def _policy_reward_for_source(policy: LockCoinPolicy, source: str) -> int:
    mapping: dict[str, int] = {
        LockCoinLedgerEntry.Source.DAILY_LOGIN: policy.login_reward,
        LockCoinLedgerEntry.Source.READING_TASK: policy.reading_task_reward,
        LockCoinLedgerEntry.Source.PRACTICE_TASK: policy.practice_task_reward,
        LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE: policy.off_plan_practice_reward,
        LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW: policy.off_plan_review_reward,
        LockCoinLedgerEntry.Source.DAILY_GOAL: policy.daily_goal_reward,
        LockCoinLedgerEntry.Source.WEEKLY_5DAY: policy.weekly_5day_reward,
    }
    return int(mapping.get(source, 0))


def _insert_earn_entry(
    *,
    user: User,
    account: LockCoinAccount,
    policy: LockCoinPolicy,
    source: str,
    event_id: str,
    dedupe_key: str,
    evidence_key: str,
    amount: int,
    study_date: date,
    study_week: str,
    entry_type: str = LockCoinLedgerEntry.EntryType.EARN,
    metadata: dict[str, Any] | None = None,
) -> LockCoinLedgerEntry:
    account.balance += amount
    account.lifetime_earned += amount
    account.revision += 1
    account.save(update_fields=["balance", "lifetime_earned", "revision", "updated_at"])
    return LockCoinLedgerEntry.objects.create(
        user=user,
        amount=amount,
        balance_after=account.balance,
        entry_type=entry_type,
        source=source,
        event_id=event_id[:160],
        dedupe_key=dedupe_key[:200],
        evidence_key=evidence_key[:160],
        policy=policy,
        policy_version=policy.version,
        study_date=study_date,
        study_week=study_week,
        metadata=metadata or {},
    )


def _daily_earned_total(user: User, study_date: date, sources: frozenset[str]) -> int:
    total = (
        LockCoinLedgerEntry.objects.filter(
            user=user,
            study_date=study_date,
            source__in=sources,
            amount__gt=0,
        ).aggregate(total=Sum("amount"))["total"]
        or 0
    )
    return int(total)


def _maybe_award_weekly_bonus(
    *,
    user: User,
    account: LockCoinAccount,
    policy: LockCoinPolicy,
    study_date: date,
    study_week: str,
) -> int:
    if policy.weekly_5day_reward <= 0:
        return 0
    weekly_dedupe = f"{LockCoinLedgerEntry.Source.WEEKLY_5DAY}:{study_week}"
    if LockCoinLedgerEntry.objects.filter(user=user, dedupe_key=weekly_dedupe).exists():
        return 0
    distinct_days = (
        LockCoinLedgerEntry.objects.filter(
            user=user,
            study_week=study_week,
            source__in=STUDY_ACTIVITY_SOURCES,
            amount__gt=0,
        )
        .values("study_date")
        .distinct()
        .count()
    )
    if distinct_days < policy.weekly_days_required:
        return 0
    _insert_earn_entry(
        user=user,
        account=account,
        policy=policy,
        source=LockCoinLedgerEntry.Source.WEEKLY_5DAY,
        event_id=f"weekly:{study_week}",
        dedupe_key=weekly_dedupe,
        evidence_key="",
        amount=policy.weekly_5day_reward,
        study_date=study_date,
        study_week=study_week,
        metadata={"distinct_study_days": distinct_days},
    )
    return int(policy.weekly_5day_reward)


@transaction.atomic
def award_lock_coin(
    *,
    user_id: UUID,
    source: str,
    event_id: str,
    evidence_key: str = "",
    occurred_at: datetime | None = None,
    metadata: dict[str, Any] | None = None,
    bypass_feature_flag: bool = False,
    allow_before_effective: bool = False,
) -> AwardResult:
    """Award Lock Coin idempotently with daily, category, and weekly cap enforcement."""
    if not bypass_feature_flag and not is_lock_coin_rewards_enabled():
        return AwardResult(awarded=0, balance=0, skipped_reason="rewards_disabled")

    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not is_reward_eligible_user(user):
        return AwardResult(awarded=0, balance=0, skipped_reason="ineligible_user")

    account = _get_or_lock_account(user)
    policy = get_active_policy()

    timestamp = occurred_at or timezone.now()
    if not allow_before_effective and timestamp < policy.effective_from:
        return AwardResult(
            awarded=0, balance=account.balance, skipped_reason="before_effective_from"
        )

    study_date, study_week = study_day_and_week(timestamp, policy.timezone_name)
    clean_event_id = event_id.strip()
    if not clean_event_id:
        raise ValidationError("event_id is required.")

    if source == LockCoinLedgerEntry.Source.DAILY_LOGIN:
        canonical_event_id = f"login:{study_date.isoformat()}"
        dedupe_key = f"{source}:{study_date.isoformat()}"
    elif source == LockCoinLedgerEntry.Source.DAILY_GOAL:
        canonical_event_id = f"daily_goal:{study_date.isoformat()}"
        dedupe_key = f"{source}:{study_date.isoformat()}"
    elif source == LockCoinLedgerEntry.Source.WEEKLY_5DAY:
        canonical_event_id = f"weekly:{study_week}"
        dedupe_key = f"{source}:{study_week}"
    else:
        canonical_event_id = clean_event_id
        dedupe_key = f"{source}:{clean_event_id}"

    clean_evidence_key = evidence_key.strip()
    if LockCoinLedgerEntry.objects.filter(user=user, dedupe_key=dedupe_key).exists():
        return AwardResult(awarded=0, balance=account.balance, deduplicated=True)
    if (
        clean_evidence_key
        and LockCoinLedgerEntry.objects.filter(user=user, evidence_key=clean_evidence_key).exists()
    ):
        return AwardResult(awarded=0, balance=account.balance, deduplicated=True)

    base_amount = _policy_reward_for_source(policy, source)
    if base_amount <= 0:
        return AwardResult(awarded=0, balance=account.balance, skipped_reason="zero_policy_reward")

    if source == LockCoinLedgerEntry.Source.WEEKLY_5DAY:
        award_amount = base_amount
    else:
        daily_earned = _daily_earned_total(user, study_date, DAILY_CAP_SOURCES)
        remaining_daily = max(0, policy.daily_cap - daily_earned)
        if source in TASK_CAP_SOURCES:
            cat_earned = _daily_earned_total(user, study_date, TASK_CAP_SOURCES)
            remaining_cat = max(0, policy.task_daily_cap - cat_earned)
        elif source in OFF_PLAN_CAP_SOURCES:
            cat_earned = _daily_earned_total(user, study_date, OFF_PLAN_CAP_SOURCES)
            remaining_cat = max(0, policy.off_plan_daily_cap - cat_earned)
        else:
            remaining_cat = base_amount
        award_amount = min(base_amount, remaining_cat, remaining_daily)
        if award_amount <= 0:
            return AwardResult(awarded=0, balance=account.balance, capped=True)

    entry = _insert_earn_entry(
        user=user,
        account=account,
        policy=policy,
        source=source,
        event_id=canonical_event_id,
        dedupe_key=dedupe_key,
        evidence_key=clean_evidence_key,
        amount=award_amount,
        study_date=study_date,
        study_week=study_week,
        metadata=metadata,
    )

    bonus = 0
    if source in STUDY_ACTIVITY_SOURCES:
        bonus += _maybe_award_weekly_bonus(
            user=user,
            account=account,
            policy=policy,
            study_date=study_date,
            study_week=study_week,
        )

    return AwardResult(
        awarded=award_amount,
        balance=account.balance,
        entry_id=entry.id,
        bonus_awarded=bonus,
    )


@transaction.atomic
def purchase_theme(
    *,
    user_id: UUID,
    product_id: UUID,
    idempotency_key: str,
) -> PurchaseResult:
    """Atomically purchase a Store 1.0 theme with Lock Coin without auto-equipping."""
    if not is_store_v1_enabled():
        raise FeatureDisabledError("store_disabled", "Lock-in Store is not enabled.")
    if not is_paid_themes_enabled():
        raise FeatureDisabledError(
            "theme_purchases_disabled", "Theme purchases are currently paused."
        )

    clean_key = idempotency_key.strip()
    if not clean_key or len(clean_key) > 160:
        raise StoreError("invalid_idempotency_key", "A valid idempotency_key is required.", 400)

    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not user.is_active or user.status != User.Status.ACTIVE:
        raise PermissionDenied("Account is unavailable.")

    account = _get_or_lock_account(user)
    product = CosmeticProduct.objects.select_for_update().filter(pk=product_id).first()
    if (
        product is None
        or product.kind != CosmeticProduct.Kind.THEME
        or product.status != CosmeticProduct.Status.ACTIVE
        or product.price_coins <= 0
    ):
        raise StoreError("theme_not_found", "This theme is unavailable for purchase.", 404)

    existing_purchase = (
        ThemePurchase.objects.select_related("ownership", "ledger_entry")
        .filter(user=user, idempotency_key=clean_key)
        .first()
    )
    if existing_purchase is not None:
        if existing_purchase.product_id == product.id:
            return PurchaseResult(
                purchase=existing_purchase,
                ownership=existing_purchase.ownership,
                ledger_entry=existing_purchase.ledger_entry,
                balance=account.balance,
                idempotent=True,
            )
        raise PurchaseConflictError("Idempotency key was already used for another theme.")

    if CosmeticOwnership.objects.filter(user=user, product=product).exists():
        raise AlreadyOwnedError()

    price = int(product.price_coins)
    if account.balance < price:
        raise InsufficientCoinsError(balance=account.balance, price=price)

    policy = get_active_policy()
    study_date, study_week = study_day_and_week(timezone.now(), policy.timezone_name)

    account.balance -= price
    account.lifetime_spent += price
    account.revision += 1
    account.save(update_fields=["balance", "lifetime_spent", "revision", "updated_at"])

    ledger_entry = LockCoinLedgerEntry.objects.create(
        user=user,
        amount=-price,
        balance_after=account.balance,
        entry_type=LockCoinLedgerEntry.EntryType.PURCHASE,
        source=LockCoinLedgerEntry.Source.THEME_PURCHASE,
        event_id=f"theme:{product.code}:{clean_key}"[:160],
        dedupe_key=f"purchase:{product.id}:{clean_key}"[:200],
        evidence_key="",
        policy=policy,
        policy_version=policy.version,
        study_date=study_date,
        study_week=study_week,
        metadata={
            "product_id": str(product.id),
            "theme_code": product.code,
            "title_en": product.title_en,
            "title_ar": product.title_en,
        },
    )
    ownership = CosmeticOwnership.objects.create(
        user=user,
        product=product,
        source=CosmeticOwnership.Source.PURCHASE,
        source_reference=f"lock_coin:{clean_key}"[:160],
    )
    purchase = ThemePurchase.objects.create(
        user=user,
        product=product,
        ownership=ownership,
        ledger_entry=ledger_entry,
        price_coins=price,
        idempotency_key=clean_key,
        policy=policy,
    )
    return PurchaseResult(
        purchase=purchase,
        ownership=ownership,
        ledger_entry=ledger_entry,
        balance=account.balance,
        idempotent=False,
    )


@transaction.atomic
def apply_theme(
    *,
    user_id: UUID,
    theme_code: str,
    auto_theme: bool = False,
) -> dict[str, Any]:
    """Apply a built-in or owned Store theme. Owned themes stay usable if purchases pause."""
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not user.is_active or user.status != User.Status.ACTIVE:
        raise PermissionDenied("Account is unavailable.")

    code = theme_code.strip().lower()
    if code == "light":
        code = "day"

    if code == "default" or code in BUILTIN_FREE_THEME_CODES:
        unequip_cosmetic(user_id=user.pk, slot=CosmeticProduct.Kind.THEME)
        user.theme_preference = User.ThemePreference.NIGHT if code == "default" else code
        user.dynamic_theme = bool(auto_theme) if code != "default" else False
        user.save(update_fields=["theme_preference", "dynamic_theme"])
        return get_active_theme_payload(user)

    ownership = (
        CosmeticOwnership.objects.select_related("product")
        .filter(
            user=user,
            product__code=code,
            product__kind=CosmeticProduct.Kind.THEME,
            product__status__in=(
                CosmeticProduct.Status.ACTIVE,
                CosmeticProduct.Status.RETIRED,
            ),
        )
        .first()
    )
    if ownership is None:
        raise PermissionDenied("You do not own this theme.")

    equip_cosmetic(
        user_id=user.pk,
        ownership_id=ownership.pk,
        expected_slot=CosmeticProduct.Kind.THEME,
    )
    if user.dynamic_theme:
        user.dynamic_theme = False
        user.save(update_fields=["dynamic_theme"])
    return get_active_theme_payload(user)


def get_active_theme_payload(user: User) -> dict[str, Any]:
    """Return the user's authoritative active theme state (free or owned Store theme)."""
    equipped = (
        equipped_cosmetics(user_id=user.pk)
        .filter(slot=CosmeticProduct.Kind.THEME)
        .select_related("ownership__product")
        .first()
    )
    if equipped is not None:
        product = equipped.ownership.product
        return {
            "source": "store",
            "code": product.code,
            "ownership_id": str(equipped.ownership_id),
            "product_id": str(product.id),
            "title_en": product.title_en,
            "title_ar": product.title_en,
            "color_scheme": product.color_scheme,
            "palette": product.default_palette,
            "auto_theme": False,
            "fallback_theme": user.theme_preference,
        }
    return {
        "source": "builtin",
        "code": user.theme_preference,
        "ownership_id": None,
        "product_id": None,
        "title_en": user.theme_preference.title(),
        "title_ar": user.theme_preference.title(),
        "color_scheme": "dark" if user.theme_preference == "night" else "light",
        "palette": next(
            (
                item["palette"]
                for item in BUILTIN_FREE_THEMES
                if item["code"] == user.theme_preference
            ),
            BUILTIN_FREE_THEMES[0]["palette"],
        ),
        "auto_theme": bool(user.dynamic_theme),
        "fallback_theme": user.theme_preference,
    }


def get_store_summary(user: User) -> dict[str, Any]:
    """Return Lock Coin balance, daily/weekly progress, owned theme codes, and flags."""
    policy = get_active_policy()
    account = LockCoinAccount.objects.filter(user=user).first()
    balance = account.balance if account else 0
    lifetime_earned = account.lifetime_earned if account else 0
    lifetime_spent = account.lifetime_spent if account else 0

    study_date, study_week = study_day_and_week(timezone.now(), policy.timezone_name)
    daily_earned = _daily_earned_total(user, study_date, DAILY_CAP_SOURCES)
    task_earned = _daily_earned_total(user, study_date, TASK_CAP_SOURCES)
    off_plan_earned = _daily_earned_total(user, study_date, OFF_PLAN_CAP_SOURCES)
    weekly_study_days = (
        LockCoinLedgerEntry.objects.filter(
            user=user,
            study_week=study_week,
            source__in=STUDY_ACTIVITY_SOURCES,
            amount__gt=0,
        )
        .values("study_date")
        .distinct()
        .count()
    )
    weekly_bonus_awarded = LockCoinLedgerEntry.objects.filter(
        user=user,
        dedupe_key=f"{LockCoinLedgerEntry.Source.WEEKLY_5DAY}:{study_week}",
    ).exists()
    owned_theme_codes = list(
        CosmeticOwnership.objects.filter(
            user=user,
            product__kind=CosmeticProduct.Kind.THEME,
            product__status__in=(CosmeticProduct.Status.ACTIVE, CosmeticProduct.Status.RETIRED),
        ).values_list("product__code", flat=True)
    )
    return {
        "currency_name": "Lock Coin",
        "balance": balance,
        "lifetime_earned": lifetime_earned,
        "lifetime_spent": lifetime_spent,
        "policy_version": policy.version,
        "timezone": policy.timezone_name,
        "study_date": study_date.isoformat(),
        "study_week": study_week,
        "daily_earned_today": daily_earned,
        "daily_cap": policy.daily_cap,
        "task_earned_today": task_earned,
        "task_daily_cap": policy.task_daily_cap,
        "off_plan_earned_today": off_plan_earned,
        "off_plan_daily_cap": policy.off_plan_daily_cap,
        "weekly_study_days": weekly_study_days,
        "weekly_days_required": policy.weekly_days_required,
        "weekly_bonus_awarded": weekly_bonus_awarded,
        "weekly_5day_reward": policy.weekly_5day_reward,
        "owned_theme_codes": owned_theme_codes,
        "active_theme": get_active_theme_payload(user),
        "flags": {
            "store_v1_enabled": is_store_v1_enabled(),
            "lock_coin_rewards_enabled": is_lock_coin_rewards_enabled(),
            "paid_themes_enabled": is_paid_themes_enabled(),
        },
    }


def get_policy_rules_payload(policy: LockCoinPolicy | None = None) -> dict[str, Any]:
    """Return live server-configured earning rules for the 'How to earn Lock Coin?' UI."""
    active = policy or get_active_policy()
    return {
        "currency_name": "Lock Coin",
        "policy_version": active.version,
        "effective_from": active.effective_from.isoformat(),
        "timezone": active.timezone_name,
        "daily_cap": active.daily_cap,
        "task_daily_cap": active.task_daily_cap,
        "off_plan_daily_cap": active.off_plan_daily_cap,
        "weekly_5day_reward": active.weekly_5day_reward,
        "weekly_days_required": active.weekly_days_required,
        "default_theme_price": active.default_theme_price,
        "auto_reading_rewards_enabled": active.auto_reading_rewards_enabled,
        "rules": [
            {
                "source": LockCoinLedgerEntry.Source.DAILY_LOGIN,
                "amount": active.login_reward,
                "cap_group": "daily_login",
                "title_en": "Daily sign-in or first verified session",
                "title_ar": "تسجيل الدخول أو أول جلسة موثقة في اليوم",
                "limit_en": "Once per day",
                "limit_ar": "مرة واحدة يوميًا",
            },
            {
                "source": LockCoinLedgerEntry.Source.READING_TASK,
                "amount": active.reading_task_reward,
                "cap_group": "tasks",
                "title_en": "Complete a verified reading or Active Study task",
                "title_ar": "إكمال مهمة قراءة أو Active Study موثقة",
                "limit_en": f"Up to {active.task_daily_cap} Lock Coin/day across tasks",
                "limit_ar": f"ضمن حد مكافآت المهام ({active.task_daily_cap} يوميًا)",
            },
            {
                "source": LockCoinLedgerEntry.Source.PRACTICE_TASK,
                "amount": active.practice_task_reward,
                "cap_group": "tasks",
                "title_en": "Complete a verified questions, written, or review task",
                "title_ar": "إكمال مهمة أسئلة أو أسئلة كتابية أو مراجعة موثقة",
                "limit_en": f"Up to {active.task_daily_cap} Lock Coin/day across tasks",
                "limit_ar": f"ضمن حد مكافآت المهام نفسه ({active.task_daily_cap} يوميًا)",
            },
            {
                "source": LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
                "amount": active.off_plan_practice_reward,
                "cap_group": "off_plan",
                "title_en": "Complete a qualified off-plan question session or exam",
                "title_ar": "إكمال جلسة أسئلة مؤهلة خارج الخطة أو اختبار شامل",
                "limit_en": f"Up to {active.off_plan_daily_cap} Lock Coin/day off-plan",
                "limit_ar": f"ضمن حد الأنشطة خارج الخطة ({active.off_plan_daily_cap} يوميًا)",
            },
            {
                "source": LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
                "amount": active.off_plan_review_reward,
                "cap_group": "off_plan",
                "title_en": "Complete a due off-plan review set",
                "title_ar": "إكمال مجموعة مراجعة مستحقة خارج الخطة",
                "limit_en": f"Up to {active.off_plan_daily_cap} Lock Coin/day off-plan",
                "limit_ar": f"ضمن حد الأنشطة خارج الخطة ({active.off_plan_daily_cap} يوميًا)",
            },
            {
                "source": LockCoinLedgerEntry.Source.DAILY_GOAL,
                "amount": active.daily_goal_reward,
                "cap_group": "daily_goal",
                "title_en": "Reach your verified daily study goal",
                "title_ar": "تحقيق هدف دراسة يومي موثق",
                "limit_en": "Once per day; rest days are respected",
                "limit_ar": "مرة واحدة يوميًا؛ لا يُشترط الدراسة في يوم الراحة",
            },
            {
                "source": LockCoinLedgerEntry.Source.WEEKLY_5DAY,
                "amount": active.weekly_5day_reward,
                "cap_group": "weekly",
                "title_en": f"Study on {active.weekly_days_required} distinct days in a week",
                "title_ar": f"الدراسة في {active.weekly_days_required} أيام مختلفة خلال أسبوع",
                "limit_en": "Once per week (in addition to daily cap); not a streak",
                "limit_ar": "مرة واحدة أسبوعيًا إضافة للحد اليومي؛ ليست سلسلة متصلة",
            },
        ],
    }
