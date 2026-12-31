import uuid
from typing import Any

from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.core.validators import RegexValidator
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone

from .managers import UserManager


class User(AbstractBaseUser, PermissionsMixin):
    class Language(models.TextChoices):
        ENGLISH = "en", "English"
        ARABIC = "ar", "Arabic"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        SUSPENDED = "suspended", "Suspended"
        DELETED = "deleted", "Deleted"

    class AvatarDefault(models.TextChoices):
        MALE_GRAYBLUE = "cat-male-grayblue", "Gray-blue cat"
        FEMALE_CALICO = "cat-female-calico", "Calico cat"
        MALE_ORANGE = "cat-male-orange", "Orange cat"
        MALE_TUXEDO = "cat-male-tuxedo", "Tuxedo cat"
        FEMALE_LAVENDER = "cat-female-lavender", "Lavender cat"
        FEMALE_PINK = "cat-female-pink", "Pink cat"

    class MascotPreference(models.TextChoices):
        BLACK = "black", "Black cat"
        WHITE = "white", "White cat"
        NONE = "none", "No mascot"

    class ThemePreference(models.TextChoices):
        DAWN = "dawn", "Dawn"
        DAY = "day", "Day"
        SUNSET = "sunset", "Sunset"
        NIGHT = "night", "Night"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True, max_length=254)
    username = models.CharField(
        max_length=30,
        null=True,
        blank=True,
        validators=[
            RegexValidator(
                regex=r"^[a-z0-9][a-z0-9_]{2,29}$",
                message=(
                    "Use 3–30 lowercase letters, numbers, or underscores, "
                    "starting with a letter or number."
                ),
            )
        ],
    )
    full_name = models.CharField(max_length=150, blank=True)
    preferred_language = models.CharField(
        max_length=2, choices=Language.choices, default=Language.ENGLISH
    )
    cohort = models.ForeignKey(
        "education.StudentCohort",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="students",
    )
    # An explicit Google unlink must not be undone by email-based auto-linking.
    google_auto_link_disabled = models.BooleanField(default=False)
    profile_completion_required = models.BooleanField(default=False)
    welcome_completed_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    phone_number = models.CharField(max_length=24, blank=True)
    phone_verified_at = models.DateTimeField(null=True, blank=True)
    phone_source = models.CharField(max_length=32, blank=True)
    policy_accepted_at = models.DateTimeField(null=True, blank=True)
    policy_version = models.CharField(max_length=64, blank=True)
    avatar_default = models.CharField(max_length=32, choices=AvatarDefault.choices, blank=True)
    mascot_preference = models.CharField(
        max_length=8, choices=MascotPreference.choices, default=MascotPreference.WHITE
    )
    theme_preference = models.CharField(
        max_length=8, choices=ThemePreference.choices, default=ThemePreference.NIGHT
    )
    dynamic_theme = models.BooleanField(default=False)
    profile_image = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="profile_image_users",
    )
    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=False, db_index=True)
    demo_restore_token_hash = models.CharField(
        max_length=64, blank=True, default="", db_index=True
    )
    memory_epoch = models.PositiveIntegerField(default=1)
    date_joined = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]
    EMAIL_FIELD = "email"

    class Meta:
        ordering = ("-date_joined",)
        constraints = [
            models.UniqueConstraint(Lower("email"), name="accounts_user_email_ci_unique"),
            models.UniqueConstraint(
                Lower("username"),
                condition=models.Q(username__isnull=False),
                name="accounts_user_username_ci_unique",
            ),
        ]

    def clean(self) -> None:
        super().clean()
        self.email = self.__class__.objects.normalize_email(self.email).strip().lower()
        self.username = self.username.strip().lower() if self.username else None
        self.full_name = self.full_name.strip()
        self.is_active = self.status == self.Status.ACTIVE

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.email = self.__class__.objects.normalize_email(self.email).strip().lower()
        self.username = self.username.strip().lower() if self.username else None
        self.full_name = self.full_name.strip()
        self.is_active = self.status == self.Status.ACTIVE
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.email

    @property
    def is_email_verified(self) -> bool:
        return self.email_verified_at is not None


class OneTimeToken(models.Model):
    class Kind(models.TextChoices):
        EMAIL_VERIFICATION = "email_verification", "Email verification"
        PASSWORD_RESET = "password_reset", "Password reset"
        PASSWORD_RESET_CODE = "password_reset_code", "Password reset code"
        EMAIL_CHANGE = "email_change", "Email change"
        ACCOUNT_DELETION = "account_deletion", "Account deletion"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="one_time_tokens")
    kind = models.CharField(max_length=24, choices=Kind.choices)
    token_digest = models.CharField(max_length=64, unique=True, editable=False)
    payload = models.JSONField(default=dict, blank=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = [models.Index(fields=("user", "kind", "used_at"))]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(used_at__isnull=True)
                | models.Q(used_at__gte=models.F("created_at")),
                name="accounts_token_used_after_created",
            )
        ]

    def __str__(self) -> str:
        return f"{self.kind} token for {self.user_id}"

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class AccountEmailDelivery(models.Model):
    """Durable outbound account email. The worker, never an HTTP view, talks SMTP."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SENDING = "sending", "Sending"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token = models.OneToOneField(
        OneTimeToken, on_delete=models.CASCADE, related_name="email_delivery"
    )
    recipient = models.EmailField(max_length=254)
    subject = models.CharField(max_length=200)
    encrypted_body = models.TextField()
    status = models.CharField(
        max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True
    )
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now, db_index=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    failed_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=240, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=("status", "next_attempt_at"), name="accounts_email_due_idx")
        ]

    def __str__(self) -> str:
        return f"{self.subject} to {self.recipient}: {self.status}"


class AccountSession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="account_sessions")
    session_key = models.CharField(max_length=40, unique=True)
    device_label = models.CharField(max_length=120)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ("-last_seen_at",)
        indexes = [
            models.Index(fields=("user", "expires_at")),
            models.Index(fields=("last_seen_at", "expires_at"), name="acc_session_seen_exp_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.device_label} session for {self.user_id}"


class AuthAttempt(models.Model):
    scope = models.CharField(max_length=32)
    key_hash = models.CharField(max_length=64)
    attempted_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        indexes = [models.Index(fields=("scope", "key_hash", "attempted_at"))]

    def __str__(self) -> str:
        return f"{self.scope} attempt at {self.attempted_at.isoformat()}"


class AccountSecurityEvent(models.Model):
    class EventType(models.TextChoices):
        REGISTERED = "registered", "Registered"
        EMAIL_VERIFIED = "email_verified", "Email verified"
        EMAIL_CHANGED = "email_changed", "Email changed"
        PASSWORD_CHANGED = "password_changed", "Password changed"
        PASSWORD_RESET = "password_reset", "Password reset"
        LOGIN_SUCCEEDED = "login_succeeded", "Login succeeded"
        SOCIAL_IDENTITY_LINKED = "social_identity_linked", "Social identity linked"
        SOCIAL_IDENTITY_UNLINKED = "social_identity_unlinked", "Social identity unlinked"
        SOCIAL_IDENTITY_LINK_REJECTED = (
            "social_identity_link_rejected",
            "Social identity link rejected",
        )
        SOCIAL_LOGIN_SUCCEEDED = "social_login_succeeded", "Social login succeeded"
        PHONE_NUMBER_UPDATED = "phone_number_updated", "Phone number updated"
        LOGOUT = "logout", "Logout"
        ROLE_CHANGED = "role_changed", "Role changed"
        STATUS_CHANGED = "status_changed", "Status changed"
        DELETION_REQUESTED = "deletion_requested", "Deletion requested"
        DELETION_CONFIRMED = "deletion_confirmed", "Deletion confirmed"
        DELETION_CANCELLED = "deletion_cancelled", "Deletion cancelled"
        PASSKEY_REGISTERED = "passkey_registered", "Passkey registered"
        PASSKEY_REMOVED = "passkey_removed", "Passkey removed"
        PASSKEY_LOGIN_SUCCEEDED = "passkey_login_succeeded", "Passkey login succeeded"
        QR_LOGIN_APPROVED = "qr_login_approved", "QR login approved"
        QR_LOGIN_DENIED = "qr_login_denied", "QR login denied"
        QR_LOGIN_SUCCEEDED = "qr_login_succeeded", "QR login succeeded"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="security_events")
    actor = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="account_security_actions",
    )
    event_type = models.CharField(max_length=40, choices=EventType.choices)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=("user", "-created_at"), name="acc_sec_event_user_time_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.event_type} for {self.user_id}"


class SocialIdentity(models.Model):
    class Provider(models.TextChoices):
        GOOGLE = "google", "Google"
        APPLE = "apple", "Apple"
        TELEGRAM = "telegram", "Telegram"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="social_identities")
    provider = models.CharField(max_length=16, choices=Provider.choices)
    issuer = models.CharField(max_length=255, blank=True)
    subject = models.CharField(max_length=255)
    provider_user_id = models.CharField(max_length=128, blank=True)
    provider_email = models.EmailField(max_length=254, blank=True)
    provider_username = models.CharField(max_length=150, blank=True)
    provider_display_name = models.CharField(max_length=150, blank=True)
    email_verified = models.BooleanField(default=False)
    is_private_relay = models.BooleanField(default=False)
    # Future opt-in Telegram Bot API notification extension points.
    # Messaging permission is never requested during default login and remains
    # disabled until a separate explicit user opt-in flow is introduced.
    bot_messaging_enabled = models.BooleanField(default=False)
    notification_preferences = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("provider", "created_at")
        constraints = [
            models.UniqueConstraint(
                fields=("provider", "subject"),
                name="accounts_social_provider_subject_unique",
            ),
            models.UniqueConstraint(
                fields=("user", "provider"),
                name="accounts_social_user_provider_unique",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.provider}:{self.subject}"


class OAuthFlow(models.Model):
    class Intent(models.TextChoices):
        LOGIN = "login", "Login"
        REGISTER = "register", "Register"
        LINK = "link", "Link"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=16, choices=SocialIdentity.Provider.choices)
    intent = models.CharField(max_length=16, choices=Intent.choices)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="oauth_flows",
    )
    state_digest = models.CharField(max_length=64, editable=False)
    nonce_digest = models.CharField(max_length=64, editable=False)
    browser_binding_digest = models.CharField(max_length=64, editable=False)
    code_verifier = models.CharField(max_length=128, blank=True, editable=False)
    request_phone = models.BooleanField(default=False)
    preferred_language = models.CharField(
        max_length=2,
        choices=User.Language.choices,
        default=User.Language.ENGLISH,
    )
    remember_me = models.BooleanField(default=True)
    policy_accepted = models.BooleanField(default=False)
    policy_version = models.CharField(max_length=64, blank=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("provider", "expires_at", "used_at"),
                name="accounts_oauth_flow_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.provider} OAuth flow {self.id}"

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class OAuthPendingSignup(models.Model):
    """Short-lived, single-use, browser-bound verified external identity awaiting signup."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=16, choices=SocialIdentity.Provider.choices)
    issuer = models.CharField(max_length=255)
    subject = models.CharField(max_length=255)
    provider_user_id = models.CharField(max_length=128, blank=True)
    provider_username = models.CharField(max_length=150, blank=True)
    provider_display_name = models.CharField(max_length=150, blank=True)
    phone_number = models.CharField(max_length=24, blank=True)
    phone_verified = models.BooleanField(default=False)
    browser_binding_digest = models.CharField(max_length=64, editable=False)
    preferred_language = models.CharField(
        max_length=2,
        choices=User.Language.choices,
        default=User.Language.ENGLISH,
    )
    remember_me = models.BooleanField(default=True)
    policy_accepted = models.BooleanField(default=False)
    policy_version = models.CharField(max_length=64, blank=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("provider", "expires_at", "used_at"),
                name="accounts_oauth_pending_idx",
            )
        ]

    def __str__(self) -> str:
        return f"Pending {self.provider} signup {self.id}"

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class OAuthUsedToken(models.Model):
    """Tracks consumed OIDC ID tokens by salted digest to prevent token replay."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=16, choices=SocialIdentity.Provider.choices)
    token_digest = models.CharField(max_length=64, unique=True, editable=False)
    expires_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("provider", "expires_at"),
                name="accounts_oauth_used_tok_idx",
            )
        ]

    def __str__(self) -> str:
        return f"Used {self.provider} token {self.id}"


class AccountDeletionRequest(models.Model):
    """Verified deletion request; processing waits for an approved retention policy."""

    class Status(models.TextChoices):
        PENDING_CONFIRMATION = "pending_confirmation", "Pending confirmation"
        CONFIRMED = "confirmed", "Confirmed"
        PROCESSING = "processing", "Processing"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        User,
        on_delete=models.PROTECT,
        related_name="deletion_requests",
    )
    confirmation_token = models.OneToOneField(
        OneTimeToken,
        on_delete=models.PROTECT,
        related_name="account_deletion_request",
    )
    status = models.CharField(
        max_length=24,
        choices=Status.choices,
        default=Status.PENDING_CONFIRMATION,
    )
    policy_version = models.CharField(max_length=80, blank=True)
    requested_at = models.DateTimeField(auto_now_add=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    processing_started_at = models.DateTimeField(null=True, blank=True)
    processing_note = models.CharField(max_length=1000, blank=True)
    retention_reason = models.CharField(max_length=1000, blank=True)
    retained_until = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-requested_at", "-id")
        indexes = [
            models.Index(fields=("status", "requested_at"), name="account_delete_state_idx"),
            models.Index(fields=("user", "status"), name="account_delete_user_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.status}"


class Friendship(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    first = models.ForeignKey(User, on_delete=models.CASCADE, related_name="friendships_first")
    second = models.ForeignKey(User, on_delete=models.CASCADE, related_name="friendships_second")
    requested_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name="friend_requests")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("first", "second"), name="accounts_friend_pair_unique"),
            models.CheckConstraint(
                condition=models.Q(first__lt=models.F("second")),
                name="accounts_friend_pair_ordered",
            ),
            models.CheckConstraint(
                condition=models.Q(requested_by=models.F("first"))
                | models.Q(requested_by=models.F("second")),
                name="accounts_friend_requester_in_pair",
            ),
        ]
        indexes = [
            models.Index(fields=("first", "status"), name="accounts_friend_first_stat_idx"),
            models.Index(fields=("second", "status"), name="accounts_friend_sec_stat_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.first_id}:{self.second_id}:{self.status}"


class PrivacySuppressionRecord(models.Model):
    """Durable suppression ledger keyed by opaque subject UUID to prevent resurrection.

    Never stores PII or foreign keys to personal tables; retained independently so
    post-restore replay can re-suppress erased accounts or reset learning memory.
    """

    class Action(models.TextChoices):
        MEMORY_RESET = "memory_reset", "Memory reset"
        ACCOUNT_ERASURE = "account_erasure", "Account erasure"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    subject_user_id = models.UUIDField(db_index=True)
    action = models.CharField(max_length=32, choices=Action.choices)
    min_memory_epoch = models.PositiveIntegerField()
    effective_at = models.DateTimeField(default=timezone.now)
    reason = models.CharField(max_length=120, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-effective_at", "-created_at")
        indexes = [
            models.Index(
                fields=("subject_user_id", "action", "-min_memory_epoch"),
                name="accounts_priv_supp_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.subject_user_id}:{self.action}:e{self.min_memory_epoch}"


class UserPasskey(models.Model):
    """FIDO2 / WebAuthn public-key credential bound to a Lock-in account."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="passkeys")
    webauthn_user_handle = models.CharField(max_length=128)
    credential_id = models.CharField(max_length=512, unique=True)
    public_key = models.TextField()
    sign_count = models.PositiveIntegerField(default=0)
    transports = models.JSONField(default=list, blank=True)
    backup_eligible = models.BooleanField(default=False)
    backup_state = models.BooleanField(default=False)
    device_label = models.CharField(max_length=120, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-last_used_at", "-created_at")
        indexes = [models.Index(fields=("user", "created_at"), name="accounts_passkey_user_idx")]

    def __str__(self) -> str:
        return f"{self.device_label or 'Passkey'} for {self.user_id}"


class WebAuthnChallenge(models.Model):
    """Single-use, time-bounded WebAuthn ceremony challenge stored in PostgreSQL."""

    class Purpose(models.TextChoices):
        REGISTER = "register", "Register"
        AUTHENTICATE = "authenticate", "Authenticate"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="webauthn_challenges",
    )
    purpose = models.CharField(max_length=16, choices=Purpose.choices)
    challenge = models.CharField(max_length=128, unique=True)
    remember_me = models.BooleanField(default=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("purpose", "expires_at", "used_at"),
                name="accounts_webauthn_chal_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.purpose} challenge {self.id}"

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class QrLoginChallenge(models.Model):
    """Single-use, time-bounded cross-device QR login challenge."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SCANNED = "scanned", "Scanned"
        APPROVED = "approved", "Approved"
        DENIED = "denied", "Denied"
        EXPIRED = "expired", "Expired"
        CONSUMED = "consumed", "Consumed"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token_hash = models.CharField(max_length=64, unique=True, editable=False)
    requester_secret_hash = models.CharField(max_length=64, editable=False)
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    approved_user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="approved_qr_challenges",
    )
    remember_me = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)
    scanned_at = models.DateTimeField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    consumed_at = models.DateTimeField(null=True, blank=True)
    requester_metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=("status", "expires_at"), name="accounts_qr_status_exp_idx"),
            models.Index(fields=("approved_user", "created_at"), name="accounts_qr_user_idx"),
        ]

    def __str__(self) -> str:
        return f"QR login challenge {self.id} ({self.status})"


class MobileSessionToken(models.Model):
    """Hashed access/refresh token pair tied 1-to-1 to an AccountSession."""

    class Platform(models.TextChoices):
        ANDROID = "android", "Android"
        IOS = "ios", "iOS"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="mobile_session_tokens")
    account_session = models.OneToOneField(
        AccountSession,
        on_delete=models.CASCADE,
        related_name="mobile_token",
    )
    platform = models.CharField(
        max_length=16,
        choices=Platform.choices,
        default=Platform.ANDROID,
    )
    device_name = models.CharField(max_length=120, blank=True)
    app_version = models.CharField(max_length=32, blank=True)
    access_token_hash = models.CharField(max_length=64, unique=True, editable=False)
    refresh_token_hash = models.CharField(max_length=64, unique=True, editable=False)
    remember_me = models.BooleanField(default=True)
    access_expires_at = models.DateTimeField(db_index=True)
    refresh_expires_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    rotated_at = models.DateTimeField(default=timezone.now)
    last_used_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta:
        ordering = ("-last_used_at",)
        indexes = [
            models.Index(
                fields=("user", "revoked_at", "refresh_expires_at"),
                name="accounts_mob_tok_active_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"Mobile session token {self.id} ({self.platform})"
