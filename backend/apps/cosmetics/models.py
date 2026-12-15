"""Dormant catalogue and ownership foundation; not a checkout implementation."""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone


class CosmeticProduct(models.Model):
    class Kind(models.TextChoices):
        THEME = "theme", "Theme"
        FRAME = "frame", "Profile frame"
        BANNER = "banner", "Profile banner"
        AVATAR = "avatar", "Avatar"
        ICON = "icon", "App icon"
        EFFECT = "effect", "Visual effect"
        SCENE = "scene", "Focus scene"
        TIMER = "timer", "Timer skin"
        COMPANION = "companion", "Companion skin"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ACTIVE = "active", "Active"
        RETIRED = "retired", "Retired"

    class ColorScheme(models.TextChoices):
        DARK = "dark", "Dark"
        LIGHT = "light", "Light"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.SlugField(max_length=80, unique=True)
    kind = models.CharField(max_length=16, choices=Kind.choices)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    title_en = models.CharField(max_length=120)
    title_ar = models.CharField(max_length=120)
    description_en = models.CharField(max_length=320, blank=True)
    description_ar = models.CharField(max_length=320, blank=True)
    price_coins = models.PositiveIntegerField(default=0)
    sort_order = models.PositiveIntegerField(default=0)
    color_scheme = models.CharField(
        max_length=8, choices=ColorScheme.choices, default=ColorScheme.DARK
    )
    default_palette = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("sort_order", "code")
        indexes = [
            models.Index(fields=("status", "kind", "code"), name="cosmetic_catalog_lookup_idx")
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    kind__in=(
                        "theme",
                        "frame",
                        "banner",
                        "avatar",
                        "icon",
                        "effect",
                        "scene",
                        "timer",
                        "companion",
                    )
                ),
                name="cosmetic_product_kind_valid",
            ),
            models.CheckConstraint(
                condition=Q(status__in=("draft", "active", "retired")),
                name="cosmetic_product_status_valid",
            ),
            models.CheckConstraint(
                condition=Q(color_scheme__in=("dark", "light")),
                name="cosmetic_product_color_scheme_valid",
            ),
            models.CheckConstraint(
                condition=~Q(code="") & ~Q(title_en="") & ~Q(title_ar=""),
                name="cosmetic_product_identity_set",
            ),
        ]

    def __str__(self) -> str:
        return self.code


class CosmeticOwnership(models.Model):
    """One permanent ownership record per student and product.

    No subscription expiry is stored. Retiring a product must not delete
    ownership. Future audited grant/purchase services own writes; this
    foundation exposes no student API, automatic grant, or payment operation.
    """

    class Source(models.TextChoices):
        GRANT = "grant", "Grant"
        PURCHASE = "purchase", "Purchase"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="cosmetic_ownerships"
    )
    product = models.ForeignKey(
        CosmeticProduct, on_delete=models.PROTECT, related_name="ownerships"
    )
    source = models.CharField(max_length=12, choices=Source.choices)
    source_reference = models.CharField(max_length=160)
    granted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-granted_at", "id")
        constraints = [
            models.UniqueConstraint(fields=("user", "product"), name="cosmetic_user_product_once"),
            models.UniqueConstraint(
                fields=("source", "source_reference", "product"),
                name="cosmetic_grant_product_once",
            ),
            models.CheckConstraint(
                condition=Q(source__in=("grant", "purchase")),
                name="cosmetic_ownership_source_valid",
            ),
            models.CheckConstraint(
                condition=~Q(source_reference=""), name="cosmetic_ownership_ref_set"
            ),
        ]
        indexes = [models.Index(fields=("user", "-granted_at"), name="cosmetic_inventory_time_idx")]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.product_id}"


class CosmeticGrant(models.Model):
    """Audit provenance for an explicit, non-financial administrative grant."""

    ownership = models.OneToOneField(
        CosmeticOwnership, on_delete=models.PROTECT, related_name="manual_grant"
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="cosmetic_grants_issued"
    )
    reason = models.CharField(max_length=300)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=~Q(reason=""), name="cosmetic_grant_reason_set")
        ]

    def __str__(self) -> str:
        return str(self.ownership_id)


class CosmeticEquipment(models.Model):
    """A selected cosmetic per user and slot.

    Cross-table ownership and slot checks are enforced by services and read
    selectors. Never expose this model through an unrestricted CRUD endpoint.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="cosmetic_equipment"
    )
    slot = models.CharField(max_length=16, choices=CosmeticProduct.Kind.choices)
    ownership = models.OneToOneField(
        CosmeticOwnership, on_delete=models.CASCADE, related_name="equipment"
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("user", "slot"), name="cosmetic_slot_once"),
            models.CheckConstraint(
                condition=Q(
                    slot__in=(
                        "theme",
                        "frame",
                        "banner",
                        "avatar",
                        "icon",
                        "effect",
                        "scene",
                        "timer",
                        "companion",
                    )
                ),
                name="cosmetic_slot_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.slot}"


class ThemeRelease(models.Model):
    """Published theme preview palette. Publication service owns all writes."""

    product = models.ForeignKey(
        CosmeticProduct, on_delete=models.PROTECT, related_name="theme_releases"
    )
    version = models.PositiveIntegerField()
    palette = models.JSONField()
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="theme_releases_published"
    )
    published_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version",)
        constraints = [
            models.UniqueConstraint(
                fields=("product", "version"), name="cosmetic_theme_version_once"
            ),
            models.CheckConstraint(condition=Q(version__gt=0), name="cosmetic_theme_version_gt0"),
        ]

    def __str__(self) -> str:
        return f"{self.product_id}:v{self.version}"


class LockCoinPolicy(models.Model):
    """Versioned, admin-managed Lock Coin earning and Store 1.0 pricing policy."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version = models.PositiveIntegerField(unique=True)
    is_active = models.BooleanField(default=False)
    effective_from = models.DateTimeField(default=timezone.now)
    timezone_name = models.CharField(max_length=64, default="Africa/Tripoli")
    daily_cap = models.PositiveIntegerField(default=80)
    task_daily_cap = models.PositiveIntegerField(default=45)
    off_plan_daily_cap = models.PositiveIntegerField(default=30)
    login_reward = models.PositiveIntegerField(default=10)
    reading_task_reward = models.PositiveIntegerField(default=15)
    practice_task_reward = models.PositiveIntegerField(default=15)
    off_plan_practice_reward = models.PositiveIntegerField(default=15)
    off_plan_review_reward = models.PositiveIntegerField(default=10)
    daily_goal_reward = models.PositiveIntegerField(default=10)
    weekly_5day_reward = models.PositiveIntegerField(default=50)
    weekly_days_required = models.PositiveIntegerField(default=5)
    default_theme_price = models.PositiveIntegerField(default=750)
    # Unverified automatic reading tracking remains closed for Lock Coin rewards by default.
    auto_reading_rewards_enabled = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lock_coin_policies_created",
    )
    change_reason = models.CharField(max_length=300, default="Initial Lock Coin v1 policy")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version",)
        constraints = [
            models.UniqueConstraint(
                fields=("is_active",),
                condition=Q(is_active=True),
                name="lock_coin_single_active_policy",
            ),
            models.CheckConstraint(condition=Q(version__gt=0), name="lock_coin_policy_version_gt0"),
            models.CheckConstraint(
                condition=Q(weekly_days_required__gte=1) & Q(weekly_days_required__lte=7),
                name="lock_coin_policy_weekly_days_valid",
            ),
            models.CheckConstraint(
                condition=~Q(change_reason=""),
                name="lock_coin_policy_reason_set",
            ),
        ]

    def __str__(self) -> str:
        return f"LockCoinPolicy v{self.version}"


class LockCoinAccount(models.Model):
    """Authoritative non-negative integer Lock Coin balance per student.

    Strictly separate from XP and from real-money financial wallets (wallet2).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="lock_coin_account",
    )
    balance = models.PositiveIntegerField(default=0)
    lifetime_earned = models.PositiveIntegerField(default=0)
    lifetime_spent = models.PositiveIntegerField(default=0)
    revision = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(balance__gte=0),
                name="lock_coin_balance_non_negative",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.balance}"


class LockCoinLedgerEntry(models.Model):
    """Immutable, auditable Lock Coin ledger. Never reused for real-money accounting."""

    class EntryType(models.TextChoices):
        EARN = "earn", "Earn"
        PURCHASE = "purchase", "Purchase"
        ADMIN_GRANT = "admin_grant", "Admin grant"
        DEMO_SEED = "demo_seed", "Demo seed"

    class Source(models.TextChoices):
        DAILY_LOGIN = "daily_login", "Daily login or first verified session"
        READING_TASK = "reading_task", "Verified reading / Active Study task"
        PRACTICE_TASK = "practice_task", "Verified practice / written / review task"
        OFF_PLAN_PRACTICE = "off_plan_practice", "Qualified off-plan practice or exam"
        OFF_PLAN_REVIEW = "off_plan_review", "Qualified off-plan due review set"
        DAILY_GOAL = "daily_goal", "Verified daily study goal"
        WEEKLY_5DAY = "weekly_5day", "5 distinct study days in a week"
        THEME_PURCHASE = "theme_purchase", "Store theme purchase"
        ADMIN_GRANT = "admin_grant", "Administrative grant"
        DEMO_SEED = "demo_seed", "Staging demo seed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="lock_coin_entries",
    )
    amount = models.IntegerField()
    balance_after = models.PositiveIntegerField()
    entry_type = models.CharField(max_length=16, choices=EntryType.choices)
    source = models.CharField(max_length=32, choices=Source.choices)
    event_id = models.CharField(max_length=160)
    dedupe_key = models.CharField(max_length=200)
    evidence_key = models.CharField(max_length=160, blank=True, default="")
    policy = models.ForeignKey(
        LockCoinPolicy,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="ledger_entries",
    )
    policy_version = models.PositiveIntegerField(default=1)
    study_date = models.DateField()
    study_week = models.CharField(max_length=10)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=("user", "-created_at"), name="lock_coin_ledger_user_time_idx"),
            models.Index(fields=("user", "study_date", "source"), name="lock_coin_daily_cap_idx"),
            models.Index(
                fields=("user", "study_week", "study_date"), name="lock_coin_weekly_days_idx"
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=("user", "dedupe_key"),
                name="lock_coin_user_dedupe_once",
            ),
            models.UniqueConstraint(
                fields=("user", "evidence_key"),
                condition=~Q(evidence_key=""),
                name="lock_coin_user_evidence_once",
            ),
            models.CheckConstraint(condition=~Q(amount=0), name="lock_coin_amount_nonzero"),
            models.CheckConstraint(
                condition=Q(balance_after__gte=0),
                name="lock_coin_balance_after_non_negative",
            ),
            models.CheckConstraint(
                condition=~Q(event_id="") & ~Q(dedupe_key=""),
                name="lock_coin_event_identity_set",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.source}:{self.amount}"


class ThemePurchase(models.Model):
    """Idempotent audit record linking a Lock Coin debit to permanent theme ownership."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="theme_purchases",
    )
    product = models.ForeignKey(
        CosmeticProduct,
        on_delete=models.PROTECT,
        related_name="theme_purchases",
    )
    ownership = models.OneToOneField(
        CosmeticOwnership,
        on_delete=models.PROTECT,
        related_name="theme_purchase",
    )
    ledger_entry = models.OneToOneField(
        LockCoinLedgerEntry,
        on_delete=models.PROTECT,
        related_name="theme_purchase",
    )
    price_coins = models.PositiveIntegerField()
    idempotency_key = models.CharField(max_length=160)
    policy = models.ForeignKey(
        LockCoinPolicy,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="theme_purchases",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "product"),
                name="theme_purchase_user_product_once",
            ),
            models.UniqueConstraint(
                fields=("user", "idempotency_key"),
                name="theme_purchase_user_idem_once",
            ),
            models.CheckConstraint(
                condition=Q(price_coins__gt=0),
                name="theme_purchase_price_gt0",
            ),
            models.CheckConstraint(
                condition=~Q(idempotency_key=""),
                name="theme_purchase_idem_set",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.product_id}:{self.price_coins}"
