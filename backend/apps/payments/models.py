import uuid
from typing import Any

from django.db import models
from django.db.models import Q
from django.utils import timezone

from apps.product_catalog.models import Price
from apps.subscriptions.models import Subscription, SubscriptionAccount

# A rejected card order that still collected money. The collection stays a
# SUCCEEDED payment so it carries an invoice and a refund right, but it bought
# nothing: it is not a purchase, an installment or a used introductory offer.
PARTIAL_COLLECTION_FAILURE_CODE = "manual_rejected_partial_collection"


class Payment(models.Model):
    class Method(models.TextChoices):
        PROVIDER = "provider", "Online provider"
        LIBYANA = "libyana", "Libyana recharge card"
        WALLET = "wallet", "Lock-in prepaid wallet"

    class Status(models.TextChoices):
        INITIATED = "initiated", "Initiated"
        PENDING = "pending", "Pending"
        SUCCEEDED = "succeeded", "Succeeded"
        FAILED = "failed", "Failed"
        CANCELLED = "cancelled", "Cancelled"
        PARTIALLY_REFUNDED = "partially_refunded", "Partially refunded"
        REFUNDED = "refunded", "Refunded"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        SubscriptionAccount, on_delete=models.PROTECT, related_name="payments"
    )
    subscription = models.ForeignKey(
        Subscription, on_delete=models.PROTECT, related_name="payments"
    )
    price = models.ForeignKey(Price, on_delete=models.PROTECT, related_name="payments")
    amount_minor = models.PositiveBigIntegerField()
    currency = models.CharField(max_length=3)
    currency_exponent = models.PositiveSmallIntegerField(default=2)
    refunded_amount_minor = models.PositiveBigIntegerField(default=0)
    method = models.CharField(max_length=16, choices=Method.choices, default=Method.PROVIDER)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.INITIATED)
    idempotency_key = models.CharField(max_length=180)
    price_snapshot = models.JSONField()
    failure_code = models.CharField(max_length=80, blank=True)
    initiated_at = models.DateTimeField()
    succeeded_at = models.DateTimeField(null=True, blank=True)
    failed_at = models.DateTimeField(null=True, blank=True)
    installment_agreement = models.ForeignKey(
        "InstallmentAgreement",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="payments",
    )
    # 1-based position in the agreement's schedule.
    installment_number = models.PositiveSmallIntegerField(null=True, blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("account", "idempotency_key"), name="payment_account_idempotent"
            ),
            # One installment can be awaiting review or paid once; a rejected
            # attempt (failed) leaves room for the next one.
            models.UniqueConstraint(
                fields=("installment_agreement", "installment_number"),
                condition=Q(status__in=("pending", "succeeded")),
                name="payment_installment_once",
            ),
            models.CheckConstraint(
                condition=Q(installment_agreement__isnull=True, installment_number__isnull=True)
                | Q(installment_agreement__isnull=False, installment_number__gte=1),
                name="payment_installment_numbered",
            ),
            models.CheckConstraint(condition=Q(amount_minor__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(
                condition=Q(refunded_amount_minor__lte=models.F("amount_minor")),
                name="payment_refund_not_over_amount",
            ),
            models.CheckConstraint(
                condition=Q(currency_exponent__lte=4), name="payment_currency_exponent_valid"
            ),
        ]
        indexes = [
            models.Index(
                fields=("account", "status", "-created_at"), name="payment_account_state_idx"
            ),
            models.Index(
                fields=("subscription", "status", "-created_at"),
                name="payment_subscription_state_idx",
            ),
            models.Index(fields=("status", "created_at"), name="payment_state_time_idx"),
            models.Index(
                fields=("succeeded_at",),
                condition=Q(status__in=("succeeded", "partially_refunded", "refunded")),
                name="payment_revenue_time_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.id}:{self.status}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.currency = self.currency.upper()
        super().save(*args, **kwargs)


class InstallmentAgreement(models.Model):
    """A term plan bought in parts.

    The whole term is granted when the first installment is submitted; each
    later installment falls due a month after the previous one. What a reader
    owes and whether access is held back are derived from the schedule and the
    payments attached here (see ``apps.payments.installments``), never stored
    twice.
    """

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        COMPLETED = "completed", "Paid in full"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        SubscriptionAccount, on_delete=models.PROTECT, related_name="installment_agreements"
    )
    subscription = models.ForeignKey(
        Subscription, on_delete=models.PROTECT, related_name="installment_agreements"
    )
    price = models.ForeignKey(
        Price, on_delete=models.PROTECT, related_name="installment_agreements"
    )
    total_amount_minor = models.PositiveBigIntegerField()
    currency = models.CharField(max_length=3)
    currency_exponent = models.PositiveSmallIntegerField(default=3)
    installment_amounts_minor = models.JSONField()
    anchor_at = models.DateTimeField()
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ACTIVE)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("account",),
                condition=Q(status="active"),
                name="installment_one_active_per_account",
            ),
            models.CheckConstraint(
                condition=Q(total_amount_minor__gt=0), name="installment_total_positive"
            ),
        ]
        indexes = [
            models.Index(fields=("subscription", "status"), name="installment_subscription_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.account_id}:{self.status}"


class ManualRechargeSubmission(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending review"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    payment = models.OneToOneField(
        Payment, on_delete=models.PROTECT, related_name="manual_submission"
    )
    user = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="manual_payment_submissions"
    )
    recharge_code_ciphertext = models.TextField()
    # Indexed, not unique. A globally unique digest meant the first submission of
    # a card number consumed it permanently: a card rejected by mistake could
    # never be re-sent, and a genuine second attempt was refused by the schema
    # before a human ever saw it. Approval here is manual, so a repeat is
    # evidence for the reviewer rather than grounds for automatic rejection.
    recharge_code_digest = models.CharField(max_length=64, db_index=True, editable=False)
    recharge_code_last4 = models.CharField(max_length=4, editable=False)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    submitted_at = models.DateTimeField(default=timezone.now, db_index=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="manual_payments_reviewed",
    )
    rejection_reason = models.CharField(max_length=500, blank=True)
    subscription_period_started_at = models.DateTimeField()
    subscription_period_ends_at = models.DateTimeField()
    previous_subscription_state = models.JSONField(default=dict)
    is_early_renewal = models.BooleanField(default=False)
    previous_subscription_end_at = models.DateTimeField(null=True, blank=True)
    extension_started_at = models.DateTimeField(null=True, blank=True)
    extension_ends_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-submitted_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user",),
                condition=Q(status="pending"),
                name="manual_payment_one_pending_per_user",
            ),
            models.CheckConstraint(
                condition=Q(
                    subscription_period_ends_at__gt=models.F("subscription_period_started_at")
                ),
                name="manual_payment_period_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("status", "submitted_at"), name="manual_payment_review_idx"),
            models.Index(fields=("user", "-submitted_at"), name="manual_payment_user_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.payment_id}:{self.status}:••••{self.recharge_code_last4}"


class ManualRechargeCode(models.Model):
    """One encrypted recharge code belonging to a manual payment submission.

    The legacy fields on ``ManualRechargeSubmission`` remain as a compatibility
    mirror for the first code.  New application code reads this related model,
    which permits a future increase in the permitted number of cards without a
    schema redesign.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    submission = models.ForeignKey(
        ManualRechargeSubmission, on_delete=models.PROTECT, related_name="recharge_codes"
    )
    position = models.PositiveSmallIntegerField()
    ciphertext = models.TextField()
    # Indexed rather than unique; see ManualRechargeSubmission.recharge_code_digest.
    digest = models.CharField(max_length=64, db_index=True, editable=False)
    last4 = models.CharField(max_length=4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("position", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("submission", "position"), name="manual_recharge_code_position_unique"
            )
        ]
        indexes = [
            models.Index(fields=("submission", "position"), name="manual_recharge_code_order_idx")
        ]

    def __str__(self) -> str:
        return f"{self.submission_id}:{self.position}:••••{self.last4}"


class TelegramPaymentOperator(models.Model):
    """A Lock-in account that may review manual payments from Telegram.

    Approving from Telegram must not invent an actor. The reviewer is a real
    administrator who already holds ``payments.manage``; this row is only the
    link between the Telegram account they click with and the Lock-in account
    the audit trail records. It deliberately mirrors ``accounts.SocialIdentity``:
    an external subject bound to one internal user.

    Capability is not stored here. It is read from the linked user at the moment
    of the action, so revoking ``payments.manage`` in the operations console
    revokes the Telegram button too, with no second place to remember.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        "accounts.User",
        on_delete=models.CASCADE,
        related_name="telegram_payment_operator",
    )
    # Telegram user ids are 64-bit integers; stored as text so the value is
    # compared exactly as it arrives rather than through integer coercion.
    telegram_user_id = models.CharField(max_length=32, unique=True)
    label = models.CharField(max_length=120, blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="telegram_payment_operators_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("telegram_user_id",)
        indexes = [
            models.Index(
                fields=("telegram_user_id", "is_active"), name="telegram_operator_active_idx"
            )
        ]

    def __str__(self) -> str:
        return f"telegram:{self.telegram_user_id}"


class PaymentTransition(models.Model):
    class Source(models.TextChoices):
        SYSTEM = "system", "System"
        PROVIDER = "provider", "Verified provider event"
        MANUAL_REVIEW = "manual_review", "Manual payment review"
        REFUND = "refund", "Refund"
        RECONCILIATION = "reconciliation", "Reconciliation"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    payment = models.ForeignKey(Payment, on_delete=models.PROTECT, related_name="transitions")
    from_status = models.CharField(max_length=24, choices=Payment.Status.choices, blank=True)
    to_status = models.CharField(max_length=24, choices=Payment.Status.choices)
    source = models.CharField(max_length=16, choices=Source.choices)
    reason_code = models.CharField(max_length=80)
    idempotency_key = models.CharField(max_length=180)
    source_reference = models.CharField(max_length=180, blank=True)
    effective_at = models.DateTimeField()
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("effective_at", "created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("payment", "idempotency_key"), name="payment_transition_idempotent"
            )
        ]
        indexes = [
            models.Index(fields=("payment", "-effective_at"), name="payment_transition_time_idx"),
            models.Index(
                fields=("source", "source_reference"), name="payment_transition_source_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.payment_id}:{self.from_status}->{self.to_status}"


LOCKIN_DISCOUNT_PERCENTAGES = (25, 50, 75)


class LockinCode(models.Model):
    """Administrator-issued Lock-in promotional or free-subscription code.

    Supports two authoritative modes:
    - ``discount``: applies a 25%, 50%, or 75% percentage discount to an
      eligible full-payment Libyana checkout.
    - ``free_subscription``: directly activates a verified subscription for the
      configured ``plan`` (and optional ``duration_days`` override) without
      requiring a recharge card.
    """

    class Kind(models.TextChoices):
        DISCOUNT = "discount", "Discount percentage"
        FREE_SUBSCRIPTION = "free_subscription", "Free subscription"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        DISABLED = "disabled", "Disabled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=40, unique=True)
    kind = models.CharField(max_length=24, choices=Kind.choices)
    discount_percent = models.PositiveSmallIntegerField(null=True, blank=True)
    plan = models.ForeignKey(
        "product_catalog.Plan",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lockin_codes",
    )
    duration_days = models.PositiveSmallIntegerField(null=True, blank=True)
    max_uses = models.PositiveIntegerField(default=1)
    uses_count = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    expires_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=240, blank=True)
    created_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lockin_codes_created",
    )
    disabled_at = models.DateTimeField(null=True, blank=True)
    disabled_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lockin_codes_disabled",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(
                        kind="discount",
                        discount_percent__in=LOCKIN_DISCOUNT_PERCENTAGES,
                        duration_days__isnull=True,
                    )
                    | Q(
                        kind="free_subscription",
                        discount_percent__isnull=True,
                        plan__isnull=False,
                    )
                ),
                name="lockin_code_kind_fields_valid",
            ),
            models.CheckConstraint(
                condition=Q(max_uses__gte=1),
                name="lockin_code_max_uses_positive",
            ),
            models.CheckConstraint(
                condition=Q(uses_count__lte=models.F("max_uses")),
                name="lockin_code_uses_within_max",
            ),
            models.CheckConstraint(
                condition=Q(duration_days__isnull=True) | Q(duration_days__gte=1),
                name="lockin_code_duration_positive",
            ),
        ]
        indexes = [
            models.Index(fields=("status", "-created_at"), name="lockin_code_status_created_idx"),
            models.Index(fields=("kind", "status"), name="lockin_code_kind_status_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.code}:{self.kind}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.code = self.code.strip().upper()
        super().save(*args, **kwargs)


class LockinCodeRedemption(models.Model):
    """Records each student redemption of a ``LockinCode``."""

    class Status(models.TextChoices):
        APPLIED = "applied", "Applied"
        RELEASED = "released", "Released"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    lockin_code = models.ForeignKey(
        LockinCode, on_delete=models.PROTECT, related_name="redemptions"
    )
    user = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="lockin_code_redemptions"
    )
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.APPLIED)
    payment = models.OneToOneField(
        Payment,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lockin_code_redemption",
    )
    subscription = models.ForeignKey(
        Subscription,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="lockin_code_redemptions",
    )
    discount_percent = models.PositiveSmallIntegerField(null=True, blank=True)
    original_amount_minor = models.PositiveBigIntegerField(default=0)
    discount_amount_minor = models.PositiveBigIntegerField(default=0)
    final_amount_minor = models.PositiveBigIntegerField(default=0)
    idempotency_key = models.CharField(max_length=180, blank=True)
    redeemed_at = models.DateTimeField(default=timezone.now)
    released_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-redeemed_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("lockin_code", "user"),
                condition=Q(status="applied"),
                name="lockin_redemption_one_active_per_user_code",
            ),
            models.UniqueConstraint(
                fields=("user", "idempotency_key"),
                condition=~Q(idempotency_key=""),
                name="lockin_redemption_idempotent",
            ),
        ]
        indexes = [
            models.Index(fields=("user", "-redeemed_at"), name="lockin_redemption_user_idx"),
            models.Index(
                fields=("lockin_code", "status", "-redeemed_at"),
                name="lockin_redemption_code_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.lockin_code_id}:{self.user_id}:{self.status}"

