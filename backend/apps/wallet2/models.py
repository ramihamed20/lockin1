import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone as django_timezone


class Wallet(models.Model):
    """One restricted-use LYD wallet per subscription account.

    Integer millimes; the cached balance must reconcile with the journal.
    Only the posting service may mutate it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.OneToOneField(
        "subscriptions.SubscriptionAccount",
        on_delete=models.PROTECT,
        related_name="prepaid_wallet",
    )
    balance_millimes = models.PositiveBigIntegerField(default=0)
    frozen = models.BooleanField(default=False)
    restriction_revision = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(balance_millimes__gte=0), name="wallet2_balance_nonnegative"
            ),
        ]

    def __str__(self) -> str:
        return f"Wallet ({self.pk})"


class WalletRestrictionEvent(models.Model):
    """Append-only approval history for a wallet restriction."""

    class Kind(models.TextChoices):
        FREEZE = "freeze", "Frozen"
        REQUEST_RELEASE = "request_release", "Release requested"
        RELEASE = "release", "Released"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="restriction_events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    kind = models.CharField(max_length=16, choices=Kind.choices)
    revision = models.PositiveBigIntegerField()
    idempotency_key = models.CharField(max_length=100)
    reason = models.CharField(max_length=300)
    occurred_at = models.DateTimeField(default=django_timezone.now)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("wallet", "revision"), name="wallet3_restriction_revision_once"
            ),
            models.UniqueConstraint(
                fields=("wallet", "idempotency_key"), name="wallet3_restriction_request_once"
            ),
            models.CheckConstraint(
                condition=Q(revision__gt=0), name="wallet3_restriction_revision_positive"
            ),
            models.CheckConstraint(
                condition=Q(kind__in=("freeze", "request_release", "release")),
                name="wallet3_restriction_kind_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"WalletRestrictionEvent ({self.pk})"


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
        PEER = "peer_transfer", "Wallet transfer"
        OVERPAYMENT = "overpayment", "Payment overpayment"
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
            models.UniqueConstraint(
                fields=("source", "source_reference"), name="wallet2_source_once"
            ),
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0), name="wallet2_entry_positive"
            ),
            models.CheckConstraint(
                condition=Q(balance_after_millimes__gte=0), name="wallet2_entry_nonnegative"
            ),
            models.CheckConstraint(
                condition=Q(
                    source__in=("prepaid_code", "transfer", "overpayment"), direction="credit"
                )
                | Q(source="purchase", direction="debit")
                | Q(source__in=("reversal", "peer_transfer"), direction__in=("credit", "debit")),
                name="wallet2_entry_valid_kind",
            ),
        ]
        indexes = [models.Index(fields=("wallet", "-created_at"), name="wallet2_entry_history_idx")]

    def __str__(self) -> str:
        return f"WalletEntry ({self.pk})"


class PeerTransfer(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sender = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="outgoing_transfers")
    recipient = models.ForeignKey(
        Wallet, on_delete=models.PROTECT, related_name="incoming_transfers"
    )
    debit = models.OneToOneField(
        WalletEntry, on_delete=models.PROTECT, related_name="sent_transfer"
    )
    credit = models.OneToOneField(
        WalletEntry, on_delete=models.PROTECT, related_name="received_transfer"
    )
    idempotency_key = models.CharField(max_length=100)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("sender", "idempotency_key"), name="wallet2_peer_key_once"
            ),
            models.CheckConstraint(
                condition=~Q(sender=models.F("recipient")), name="wallet2_peer_distinct_wallets"
            ),
        ]

    def __str__(self) -> str:
        return f"PeerTransfer ({self.pk})"


class PrepaidCode(models.Model):
    """A single-use, already funded voucher, not a promotional discount.

    Only its keyed digest is retained here. Issuance, funding reconciliation,
    secure distribution and operator controls are not part of this pilot.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    hmac_key_id = models.CharField(max_length=24, default="legacy")
    digest = models.CharField(max_length=64, unique=True, editable=False)
    amount_millimes = models.PositiveBigIntegerField()
    funding_reference = models.CharField(max_length=160, unique=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    redeemed_entry = models.OneToOneField(
        WalletEntry,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="redeemed_code",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0), name="wallet2_code_positive"
            ),
            models.CheckConstraint(
                condition=~Q(funding_reference=""), name="wallet2_code_funded_ref"
            ),
        ]

    def __str__(self) -> str:
        return f"PrepaidCode ({self.pk})"


class VoucherFunding(models.Model):
    """One independently reviewed external funding record for one paid voucher."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=160, unique=True)
    amount_millimes = models.PositiveBigIntegerField()
    batch = models.ForeignKey(
        "VoucherBatch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="fundings",
    )
    batch_position = models.PositiveSmallIntegerField(null=True, blank=True)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="wallet2_funding_requested",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="wallet2_funding_approved",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    voucher = models.OneToOneField(
        PrepaidCode,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="verified_funding",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("batch", "batch_position"), name="wallet3_batch_position_once"
            ),
            models.CheckConstraint(
                condition=Q(batch__isnull=True, batch_position__isnull=True)
                | Q(batch__isnull=False, batch_position__isnull=False, batch_position__gt=0),
                name="wallet3_batch_position_valid",
            ),
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0), name="wallet2_funding_positive"
            ),
            models.CheckConstraint(condition=~Q(reference=""), name="wallet2_funding_ref_present"),
            models.CheckConstraint(
                condition=Q(approved_by__isnull=True, approved_at__isnull=True)
                | (
                    Q(approved_by__isnull=False, approved_at__isnull=False)
                    & ~Q(approved_by=models.F("requested_by"))
                ),
                name="wallet2_funding_two_actors",
            ),
            models.CheckConstraint(
                condition=Q(voucher__isnull=True) | Q(approved_at__isnull=False),
                name="wallet2_funding_approved_first",
            ),
        ]

    def __str__(self) -> str:
        return f"VoucherFunding ({self.pk})"


class FundingReference(models.Model):
    """Shared exact-reference reservation across voucher funding and top-ups."""

    class Purpose(models.TextChoices):
        VOUCHER = "voucher", "Voucher"
        TOPUP = "topup", "Top-up"
        BATCH = "batch", "Voucher batch"

    reference = models.CharField(max_length=160, primary_key=True)
    purpose = models.CharField(max_length=7, choices=Purpose.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(purpose__in=("voucher", "topup", "batch")),
                name="wallet2_ref_purpose_valid",
            ),
            models.CheckConstraint(condition=~Q(reference=""), name="wallet2_ref_not_empty"),
        ]

    def __str__(self) -> str:
        return "FundingReference"


class NightPurchase(models.Model):
    """Unsettled study access; never a wallet ledger movement."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey("subscriptions.SubscriptionAccount", on_delete=models.PROTECT)
    idempotency_key = models.CharField(max_length=100)
    quote = models.JSONField()
    expires_at = models.DateTimeField()
    status = models.CharField(max_length=16, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("account", "idempotency_key"), name="wallet_night_purchase_key"
            ),
            models.UniqueConstraint(
                fields=("account",),
                condition=Q(status="pending"),
                name="wallet_night_pending_once",
            ),
            models.CheckConstraint(
                condition=Q(status__in=("pending", "paid", "rejected", "review_needed")),
                name="wallet_night_status_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("status", "expires_at"), name="wallet_night_status_exp_idx"),
        ]

    def __str__(self) -> str:
        return f"Night purchase ({self.pk})"


class TransferTopup(models.Model):
    """Requested deposit; supports manual approval and verified hybrid AutoPay."""

    class Channel(models.TextChoices):
        LIBYANA = "libyana", "Libyana"
        BANK = "bank", "Bank transfer"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        REVIEW = "review", "Review"
        CREDITED = "credited", "Credited"
        CANCELLED = "cancelled", "Cancelled"

    class ApprovalMode(models.TextChoices):
        MANUAL = "manual", "Manual"
        TELEGRAM = "telegram", "Manual (Telegram)"
        AUTOMATIC = "automatic", "Automatic"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        "subscriptions.SubscriptionAccount",
        on_delete=models.PROTECT,
        related_name="wallet_topups",
    )
    channel = models.CharField(max_length=12, choices=Channel.choices)
    amount_millimes = models.PositiveBigIntegerField()
    idempotency_key = models.CharField(max_length=100)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    approval_mode = models.CharField(
        max_length=12, choices=ApprovalMode.choices, blank=True, default=""
    )
    sender_digest = models.CharField(max_length=64, blank=True, default="", db_index=True)
    card_digest = models.CharField(
        max_length=64, null=True, blank=True, unique=True, editable=False
    )
    card_ciphertext = models.TextField(blank=True, default="", editable=False)
    night_expires_at = models.DateTimeField(null=True, blank=True)
    night_purchase = models.ForeignKey(
        NightPurchase, null=True, blank=True, on_delete=models.PROTECT, related_name="cards"
    )
    auto_verify_expires_at = models.DateTimeField(null=True, blank=True)
    evidence_required = models.BooleanField(default=False)
    carrier_evidence_required = models.BooleanField(default=False, db_default=False)
    sms_credit_allowed = models.BooleanField(default=False, db_default=False)
    carrier_recipient_digest = models.CharField(
        max_length=64, blank=True, default="", db_default=""
    )
    settlement = models.OneToOneField(
        FundingReference,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="transfer_topup",
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="wallet2_topup_reviewed",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="wallet2_topup_approved",
    )
    entry = models.OneToOneField(
        WalletEntry,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="transfer_topup",
    )
    matched_observation = models.OneToOneField(
        "GatewayObservation",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="matched_topup",
    )
    telegram_chat_id = models.CharField(max_length=32, blank=True, default="")
    telegram_message_id = models.BigIntegerField(null=True, blank=True)
    telegram_message_text = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("account", "idempotency_key"), name="wallet2_topup_request_once"
            ),
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0), name="wallet2_topup_amount_positive"
            ),
            models.CheckConstraint(
                condition=Q(channel__in=("libyana", "bank")), name="wallet2_topup_channel_valid"
            ),
            models.CheckConstraint(
                condition=Q(approval_mode__in=("", "manual", "telegram", "automatic")),
                name="wallet3_topup_approval_mode_valid",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        status__in=("pending", "cancelled"),
                        settlement__isnull=True,
                        reviewed_by__isnull=True,
                        approved_by__isnull=True,
                        entry__isnull=True,
                        approval_mode="",
                    )
                    | Q(
                        status="review",
                        settlement__isnull=False,
                        reviewed_by__isnull=False,
                        approved_by__isnull=True,
                        entry__isnull=True,
                        approval_mode="",
                    )
                    | (
                        Q(
                            status="credited",
                            approval_mode__in=("", "manual"),
                            settlement__isnull=False,
                            reviewed_by__isnull=False,
                            approved_by__isnull=False,
                            entry__isnull=False,
                        )
                        & ~Q(reviewed_by=models.F("approved_by"))
                    )
                    | Q(
                        status="credited",
                        approval_mode="telegram",
                        settlement__isnull=False,
                        reviewed_by__isnull=True,
                        approved_by__isnull=False,
                        entry__isnull=False,
                    )
                    | Q(
                        status="credited",
                        approval_mode="automatic",
                        settlement__isnull=False,
                        reviewed_by__isnull=True,
                        approved_by__isnull=True,
                        entry__isnull=False,
                        matched_observation__isnull=False,
                    )
                ),
                name="wallet2_topup_state_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("status", "created_at"), name="wallet2_topup_review_idx"),
            models.Index(
                fields=("channel", "status", "sender_digest", "amount_millimes"),
                name="wallet3_topup_automatch_idx",
            ),
            models.Index(
                fields=("account", "-created_at"),
                name="wallet2_topup_account_hist_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"TransferTopup ({self.pk})"


class ProviderSettlement(models.Model):
    """Credit verified by a separately authorized provider statement importer."""

    reference = models.CharField(max_length=160, primary_key=True)
    intent_reference = models.UUIDField(null=True, blank=True, db_index=True)
    provider = models.CharField(max_length=24)
    recipient = models.CharField(max_length=40)
    amount_millimes = models.PositiveBigIntegerField()
    occurred_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True, db_index=True)
    signing_key_id = models.CharField(max_length=32)
    statement_digest = models.CharField(max_length=64)
    purpose = models.CharField(max_length=16, default="topup")

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0), name="wallet3_settlement_amount_positive"
            ),
            models.CheckConstraint(
                condition=Q(purpose="topup")
                | Q(purpose="voucher_batch", intent_reference__isnull=True),
                name="wallet3_provider_credit_purpose_valid",
            ),
        ]

    def __str__(self) -> str:
        return "ProviderSettlement"


class VoucherBatch(models.Model):
    """An independently funded group of single-use paid codes."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider_receipt = models.OneToOneField(ProviderSettlement, on_delete=models.PROTECT)
    amount_millimes = models.PositiveBigIntegerField()
    quantity = models.PositiveSmallIntegerField()
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="wallet3_batch_requests",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="wallet3_batch_approvals",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    issued_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="wallet3_batch_issuances",
    )
    issued_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    amount_millimes__in=(5000, 10000, 20000, 25000, 50000, 100000),
                    quantity__gte=1,
                    quantity__lte=50,
                ),
                name="wallet3_batch_face_value_valid",
            ),
            models.CheckConstraint(
                condition=Q(approved_by__isnull=True, approved_at__isnull=True)
                | (
                    Q(approved_by__isnull=False, approved_at__isnull=False)
                    & ~Q(approved_by=models.F("requested_by"))
                ),
                name="wallet3_batch_independent_approval",
            ),
            models.CheckConstraint(
                condition=Q(issued_by__isnull=True, issued_at__isnull=True)
                | (
                    Q(
                        issued_by__isnull=False,
                        issued_at__gte=models.F("approved_at"),
                        issued_at__isnull=False,
                        approved_at__isnull=False,
                    )
                    & ~Q(issued_by=models.F("requested_by"))
                ),
                name="wallet3_batch_independent_issue",
            ),
        ]

    def __str__(self) -> str:
        return f"VoucherBatch ({self.pk})"


class WalletRefundConsent(models.Model):
    """Owner choice for the exact approved claim amount and destination."""

    claim = models.OneToOneField(
        "refunds.RefundClaim",
        on_delete=models.PROTECT,
        primary_key=True,
        related_name="wallet_consent",
    )
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    amount_minor = models.PositiveBigIntegerField()
    accepted_at = models.DateTimeField(auto_now_add=True)
    withdrawn_at = models.DateTimeField(null=True, blank=True)
    bank_destination = models.UUIDField(null=True, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(amount_minor__gt=0), name="wallet2_consent_amount_positive"
            ),
            models.CheckConstraint(
                condition=Q(bank_destination__isnull=True) | Q(withdrawn_at__isnull=True),
                name="wallet3_bank_selection_not_withdrawn",
            ),
        ]

    def __str__(self) -> str:
        return f"WalletRefundConsent ({self.pk})"


class BankRefundEvidence(models.Model):
    """An independently signed, already settled outgoing bank debit."""

    refund = models.OneToOneField("refunds.Refund", on_delete=models.PROTECT, primary_key=True)
    claim = models.ForeignKey("refunds.RefundClaim", on_delete=models.PROTECT)
    reference = models.CharField(max_length=80, unique=True)
    destination = models.UUIDField()
    amount_millimes = models.PositiveBigIntegerField()
    occurred_at = models.DateTimeField()
    signing_key_id = models.CharField(max_length=32)
    statement_digest = models.CharField(max_length=64)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0),
                name="wallet3_bank_refund_positive",
            )
        ]

    def __str__(self) -> str:
        return f"BankRefundEvidence ({self.pk})"


class LedgerAccount(models.Model):
    class Kind(models.TextChoices):
        ASSET = "asset", "Asset"
        LIABILITY = "liability", "Liability"
        REVENUE = "revenue", "Revenue"
        EXPENSE = "expense", "Expense"

    code = models.CharField(primary_key=True, max_length=32)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    label = models.CharField(max_length=80)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(kind__in=("asset", "liability", "revenue", "expense")),
                name="wallet3_account_kind_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"LedgerAccount ({self.pk})"


class JournalEntry(models.Model):
    """LYD journal. Once sealed, correction requires a new entry."""

    class Kind(models.TextChoices):
        VOUCHER_ISSUE = "voucher_issue", "Voucher issuance"
        VOUCHER_REDEEM = "voucher_redeem", "Voucher redemption"
        TRANSFER = "transfer", "Reviewed transfer"
        PEER = "peer_transfer", "Wallet transfer"
        OVERPAYMENT = "overpayment", "Payment overpayment"
        PURCHASE = "purchase", "Subscription payment"
        REFUND = "refund", "Subscription refund"
        BANK_REFUND = "bank_refund", "Bank-settled subscription refund"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kind = models.CharField(max_length=16, choices=Kind.choices)
    source_id = models.UUIDField()
    wallet_entry = models.OneToOneField(
        WalletEntry,
        on_delete=models.PROTECT,
        null=True,
        related_name="accounting_entry",
    )
    reverses = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        related_name="reversals",
    )
    posted_at = models.DateTimeField(auto_now_add=True)
    sealed = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("kind", "source_id"), name="wallet3_journal_source_once"
            ),
            models.UniqueConstraint(
                fields=("source_id",),
                condition=Q(kind__in=("refund", "bank_refund")),
                name="wallet3_journal_refund_channel_once",
            ),
            models.CheckConstraint(
                condition=(
                    Q(kind="voucher_issue", wallet_entry__isnull=True, reverses__isnull=True)
                    | Q(
                        kind__in=(
                            "voucher_redeem",
                            "transfer",
                            "purchase",
                            "peer_transfer",
                            "overpayment",
                        ),
                        wallet_entry__isnull=False,
                        reverses__isnull=True,
                    )
                    | Q(kind="refund", wallet_entry__isnull=False, reverses__isnull=False)
                    | Q(kind="bank_refund", wallet_entry__isnull=True, reverses__isnull=False)
                ),
                name="wallet3_journal_links_valid",
            ),
        ]
        indexes = [models.Index(fields=("-posted_at", "-id"), name="wallet3_journal_history_idx")]

    def __str__(self) -> str:
        return f"JournalEntry ({self.pk})"


class JournalLine(models.Model):
    class Side(models.TextChoices):
        DEBIT = "D", "Debit"
        CREDIT = "C", "Credit"

    entry = models.ForeignKey(JournalEntry, on_delete=models.PROTECT, related_name="lines")
    account = models.ForeignKey(LedgerAccount, on_delete=models.PROTECT, related_name="lines")
    side = models.CharField(max_length=1, choices=Side.choices)
    amount_millimes = models.PositiveBigIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("entry", "account"), name="wallet3_line_account_once"),
            models.CheckConstraint(
                condition=Q(amount_millimes__gt=0, side__in=("D", "C")),
                name="wallet3_line_positive_valid_side",
            ),
        ]

    def __str__(self) -> str:
        return f"JournalLine ({self.pk})"


class GatewayDevice(models.Model):
    """Enrolled signing key for a Libyana Android gateway."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    label = models.CharField(max_length=80)
    public_key = models.CharField(max_length=130, unique=True)
    recipient_digest = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    last_heartbeat_at = models.DateTimeField(null=True)
    last_error_at = models.DateTimeField(null=True, blank=True)
    last_error_code = models.CharField(max_length=64, blank=True, default="")
    revoked_at = models.DateTimeField(null=True)

    def __str__(self) -> str:
        return f"GatewayDevice ({self.pk})"


class GatewayObservation(models.Model):
    """Durable transfer evidence awaiting independent review or verified settlement."""

    class State(models.TextChoices):
        UNMATCHED = "unmatched", "Unmatched"
        REVIEW = "review", "Review required"
        DUPLICATE = "duplicate", "Potential duplicate"
        TEST = "test", "Synthetic device test"
        MATCHED = "matched", "Matched awaiting verification"
        AUTO_APPROVED = "auto_approved", "Automatically approved"
        MANUAL_APPROVED = "manual_approved", "Manually approved"

    device = models.ForeignKey(GatewayDevice, on_delete=models.PROTECT, related_name="observations")
    event_id = models.UUIDField()
    payload_digest = models.CharField(max_length=64)
    transfer_digest = models.CharField(max_length=64, db_index=True)
    sender_digest = models.CharField(max_length=64)
    carrier_reference = models.CharField(max_length=64, blank=True, default="")
    observation_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    amount_millimes = models.PositiveIntegerField()
    state = models.CharField(max_length=16, choices=State.choices)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("device", "event_id"), name="wallet3_gateway_event_once"
            ),
            models.CheckConstraint(
                condition=Q(amount_millimes__gte=1000, amount_millimes__lte=50000),
                name="wallet3_gateway_amount_range",
            ),
            models.CheckConstraint(
                condition=Q(
                    state__in=(
                        "unmatched",
                        "review",
                        "duplicate",
                        "test",
                        "matched",
                        "auto_approved",
                        "manual_approved",
                    )
                ),
                name="wallet3_gateway_state_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("state", "-received_at"), name="wallet3_gateway_review_idx")
        ]

    def __str__(self) -> str:
        return f"GatewayObservation ({self.pk})"
