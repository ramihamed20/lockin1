import uuid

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
