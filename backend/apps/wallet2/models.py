import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class Wallet(models.Model):
    """One restricted-use LYD wallet per subscription account.

    Integer millimes; the cached balance must reconcile with the journal.
    Only the posting service may mutate it.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.OneToOneField(
        "subscriptions.SubscriptionAccount", on_delete=models.PROTECT,
        related_name="prepaid_wallet",
    )
    balance_millimes = models.PositiveBigIntegerField(default=0)
    frozen = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(balance_millimes__gte=0), name="wallet2_balance_nonnegative"),
        ]


class WalletEntry(models.Model):
    """Restricted-use liability movements; not a general ledger or revenue report.

    No update/delete API. Database immutability protections must be added
    before deployment. Reversals are separate entries, never edits.
    """
    class Direction(models.TextChoices):
        CREDIT = "credit", "Credit"
        DEBIT = "debit", "Debit"

    class Source(models.TextChoices):
        CODE = "prepaid_code", "Prepaid code"
        TRANSFER = "transfer", "Verified transfer"
        PURCHASE = "purchase", "Purchase"
        REVERSAL = "reversal", "Reversal"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="entries")
    direction = models.CharField(max_length=6, choices=Direction.choices)
    source = models.CharField(max_length=16, choices=Source.choices)
    source_reference = models.CharField(max_length=160)
    amount_millimes = models.PositiveBigIntegerField()
    balance_after_millimes = models.PositiveBigIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("source", "source_reference"), name="wallet2_source_once"),
            models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_entry_positive"),
            models.CheckConstraint(condition=Q(balance_after_millimes__gte=0), name="wallet2_entry_nonnegative"),
            models.CheckConstraint(
                condition=Q(source__in=("prepaid_code", "transfer"), direction="credit")
                | Q(source="purchase", direction="debit")
                | Q(source="reversal", direction__in=("credit", "debit")),
                name="wallet2_entry_valid_kind",
            ),
        ]
        indexes = [models.Index(fields=("wallet", "-created_at"), name="wallet2_entry_history_idx")]


class PrepaidCode(models.Model):
    """A single-use, already funded voucher, not a promotional discount.

    Only its keyed digest is retained here. Issuance, funding reconciliation,
    secure distribution and operator controls are not part of this pilot.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    digest = models.CharField(max_length=64, unique=True, editable=False)
    amount_millimes = models.PositiveBigIntegerField()
    funding_reference = models.CharField(max_length=160, unique=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    redeemed_entry = models.OneToOneField(
        WalletEntry, on_delete=models.PROTECT, null=True, blank=True,
        related_name="redeemed_code",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_code_positive"),
            models.CheckConstraint(condition=~Q(funding_reference=""), name="wallet2_code_funded_ref"),
        ]


class VoucherFunding(models.Model):
    """One independently reviewed external funding record for one paid voucher."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=160, unique=True)
    amount_millimes = models.PositiveBigIntegerField()
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT,
        related_name="wallet2_funding_requested",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name="wallet2_funding_approved",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    voucher = models.OneToOneField(
        PrepaidCode, on_delete=models.PROTECT, null=True, blank=True,
        related_name="verified_funding",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_funding_positive"),
            models.CheckConstraint(condition=~Q(reference=""), name="wallet2_funding_ref_present"),
            models.CheckConstraint(
                condition=Q(approved_by__isnull=True, approved_at__isnull=True)
                | (Q(approved_by__isnull=False, approved_at__isnull=False)
                   & ~Q(approved_by=models.F("requested_by"))),
                name="wallet2_funding_two_actors",
            ),
            models.CheckConstraint(
                condition=Q(voucher__isnull=True) | Q(approved_at__isnull=False),
                name="wallet2_funding_approved_first",
            ),
        ]


class FundingReference(models.Model):
    """Shared exact-reference reservation across voucher funding and top-ups."""
    class Purpose(models.TextChoices):
        VOUCHER = "voucher", "Voucher"
        TOPUP = "topup", "Top-up"

    reference = models.CharField(max_length=160, primary_key=True)
    purpose = models.CharField(max_length=7, choices=Purpose.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(purpose__in=("voucher", "topup")), name="wallet2_ref_purpose_valid"),
            models.CheckConstraint(condition=~Q(reference=""), name="wallet2_ref_not_empty"),
        ]


class TransferTopup(models.Model):
    """Requested deposit; review is manual and separate from settlement."""
    class Channel(models.TextChoices):
        LIBYANA = "libyana", "Libyana"
        BANK = "bank", "Bank transfer"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        REVIEW = "review", "Review"
        CREDITED = "credited", "Credited"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        "subscriptions.SubscriptionAccount", on_delete=models.PROTECT,
        related_name="wallet_topups",
    )
    channel = models.CharField(max_length=12, choices=Channel.choices)
    amount_millimes = models.PositiveBigIntegerField()
    idempotency_key = models.CharField(max_length=100)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    settlement = models.OneToOneField(
        FundingReference, on_delete=models.PROTECT, null=True, blank=True,
        related_name="transfer_topup",
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name="wallet2_topup_reviewed",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name="wallet2_topup_approved",
    )
    entry = models.OneToOneField(
        WalletEntry, on_delete=models.PROTECT, null=True, blank=True,
        related_name="transfer_topup",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("account", "idempotency_key"), name="wallet2_topup_request_once"),
            models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_topup_amount_positive"),
            models.CheckConstraint(condition=Q(channel__in=("libyana", "bank")), name="wallet2_topup_channel_valid"),
            models.CheckConstraint(
                condition=(
                    Q(status__in=("pending", "cancelled"), settlement__isnull=True,
                      reviewed_by__isnull=True, approved_by__isnull=True, entry__isnull=True)
                    | Q(status="review", settlement__isnull=False, reviewed_by__isnull=False,
                        approved_by__isnull=True, entry__isnull=True)
                    | (Q(status="credited", settlement__isnull=False, reviewed_by__isnull=False,
                         approved_by__isnull=False, entry__isnull=False)
                       & ~Q(reviewed_by=models.F("approved_by")))
                ),
                name="wallet2_topup_state_valid",
            ),
        ]
        indexes = [models.Index(fields=("status", "created_at"), name="wallet2_topup_review_idx")]


class WalletRefundConsent(models.Model):
    """Explicit owner choice to receive the approved claim into the wallet."""
    claim = models.OneToOneField("refunds.RefundClaim", on_delete=models.PROTECT,
                                primary_key=True, related_name="wallet_consent")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    amount_minor = models.PositiveBigIntegerField()
    accepted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount_minor__gt=0), name="wallet2_consent_amount_positive"),
        ]
