import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.product_catalog.models import PlanVersion


class EntitlementDefinition(models.Model):
    class ValueType(models.TextChoices):
        BOOLEAN = "boolean", "Boolean access"
        QUANTITY = "quantity", "Quantity limit"
        CONFIGURATION = "configuration", "Configuration"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=80, unique=True)
    title = models.CharField(max_length=120)
    description = models.CharField(max_length=320, blank=True)
    value_type = models.CharField(
        max_length=16, choices=ValueType.choices, default=ValueType.BOOLEAN
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("code",)

    def __str__(self) -> str:
        return self.code


class PlanEntitlementRule(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    plan_version = models.ForeignKey(
        PlanVersion, on_delete=models.PROTECT, related_name="entitlement_rules"
    )
    entitlement = models.ForeignKey(
        EntitlementDefinition, on_delete=models.PROTECT, related_name="plan_rules"
    )
    quantity_limit = models.PositiveBigIntegerField(null=True, blank=True)
    configuration = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("plan_version", "entitlement"),
                name="entitlement_plan_rule_unique",
            )
        ]
        indexes = [
            models.Index(fields=("plan_version", "entitlement"), name="entitlement_plan_lookup_idx")
        ]

    def __str__(self) -> str:
        return f"{self.plan_version_id}:{self.entitlement.code}"


class EntitlementGrant(models.Model):
    class SourceType(models.TextChoices):
        SUBSCRIPTION = "subscription", "Subscription"
        TRIAL_REMAINDER = "trial_remainder", "Remaining converted trial"
        MANUAL = "manual", "Administrator override"
        PROMOTION = "promotion", "Promotion (future)"
        FAMILY = "family", "Family (future)"
        ORGANIZATION = "organization", "Organization (future)"
        INSTITUTION = "institution", "Institution (future)"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        REVOKED = "revoked", "Revoked"
        EXPIRED = "expired", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="entitlement_grants"
    )
    entitlement = models.ForeignKey(
        EntitlementDefinition, on_delete=models.PROTECT, related_name="grants"
    )
    source_type = models.CharField(max_length=16, choices=SourceType.choices)
    source_id = models.UUIDField()
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ACTIVE)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True, blank=True)
    quantity_limit = models.PositiveBigIntegerField(null=True, blank=True)
    configuration = models.JSONField(default=dict, blank=True)
    granted_at = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ("entitlement__code", "-granted_at")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "entitlement", "source_type", "source_id"),
                name="entitlement_grant_source_unique",
            ),
            models.CheckConstraint(
                condition=Q(ends_at__isnull=True) | Q(ends_at__gt=models.F("starts_at")),
                name="entitlement_grant_window_valid",
            ),
        ]
        indexes = [
            models.Index(
                fields=("user", "entitlement", "status", "ends_at"),
                name="entitlement_access_check_idx",
            ),
            models.Index(
                fields=("user", "ends_at"),
                condition=Q(status="active"),
                name="entitlement_user_active_idx",
            ),
            models.Index(
                fields=("source_type", "source_id", "status"),
                name="entitlement_source_state_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.entitlement.code}:{self.status}"


class EntitlementGrantAudit(models.Model):
    class Action(models.TextChoices):
        GRANTED = "granted", "Granted"
        UPDATED = "updated", "Updated"
        REVOKED = "revoked", "Revoked"
        EXPIRED = "expired", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    grant = models.ForeignKey(
        EntitlementGrant, on_delete=models.PROTECT, related_name="audit_entries"
    )
    action = models.CharField(max_length=12, choices=Action.choices)
    reason_code = models.CharField(max_length=80)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="entitlement_grant_actions",
    )
    source_reference = models.CharField(max_length=160, blank=True)
    snapshot = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        indexes = [models.Index(fields=("grant", "created_at"), name="entitlement_audit_time_idx")]

    def __str__(self) -> str:
        return f"{self.grant_id}:{self.action}"


class SubjectFreeAccessPolicy(models.Model):
    class Mode(models.TextChoices):
        AUTOMATIC = "automatic", "Automatic (first published sheet)"
        MANUAL = "manual", "Manual (single selected sheet)"
        MULTIPLE = "multiple", "Multiple free sheets"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    subject = models.OneToOneField(
        "content.CatalogSubject",
        on_delete=models.CASCADE,
        related_name="free_access_policy",
    )
    mode = models.CharField(max_length=16, choices=Mode.choices, default=Mode.AUTOMATIC)
    enabled = models.BooleanField(default=True)
    past_years_enabled = models.BooleanField(default=True)
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("subject_id",)
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(starts_at__isnull=True)
                    | models.Q(ends_at__isnull=True)
                    | models.Q(ends_at__gt=models.F("starts_at"))
                ),
                name="free_access_policy_window_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("enabled", "mode"), name="free_policy_enabled_mode_idx"),
            models.Index(fields=("starts_at", "ends_at"), name="free_policy_window_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.subject_id}:{self.mode}:{'on' if self.enabled else 'off'}"


class FreeSheetRule(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    policy = models.ForeignKey(
        SubjectFreeAccessPolicy,
        on_delete=models.CASCADE,
        related_name="sheet_rules",
    )
    learning_object = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.CASCADE,
        related_name="free_sheet_rules",
    )
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("policy", "learning_object"),
                name="free_sheet_rule_policy_sheet_unique",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(starts_at__isnull=True)
                    | models.Q(ends_at__isnull=True)
                    | models.Q(ends_at__gt=models.F("starts_at"))
                ),
                name="free_sheet_rule_window_valid",
            ),
        ]
        indexes = [
            models.Index(
                fields=("learning_object", "starts_at", "ends_at"), name="free_sheet_rule_obj_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.policy_id}:{self.learning_object_id}"


class FreePastExamRule(models.Model):
    """Subject-level free past-year exam selection (independent of sheet-linked past years)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    policy = models.ForeignKey(
        SubjectFreeAccessPolicy,
        on_delete=models.CASCADE,
        related_name="past_exam_rules",
    )
    learning_object = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="free_past_exam_rules",
    )
    quiz = models.ForeignKey(
        "assessments.Quiz",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="free_past_exam_rules",
    )
    exam_label = models.CharField(max_length=120, blank=True)
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(learning_object__isnull=False)
                    | models.Q(quiz__isnull=False)
                    | ~models.Q(exam_label="")
                ),
                name="free_past_exam_target_present",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(starts_at__isnull=True)
                    | models.Q(ends_at__isnull=True)
                    | models.Q(ends_at__gt=models.F("starts_at"))
                ),
                name="free_past_exam_window_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("policy", "learning_object"), name="free_past_exam_lo_idx"),
            models.Index(fields=("policy", "quiz"), name="free_past_exam_quiz_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.policy_id}:{self.learning_object_id or self.quiz_id or self.exam_label}"


class FreeAccessConfig(models.Model):
    """Singleton admin-configurable limits for Free Access written AI grading."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    written_ai_enabled = models.BooleanField(default=True)
    written_ai_per_user_daily_limit = models.PositiveIntegerField(default=10)
    written_ai_global_daily_limit = models.PositiveIntegerField(default=500)
    written_ai_cost_millicents_per_call = models.PositiveIntegerField(default=150)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Free Access Configuration"

    def __str__(self) -> str:
        return f"FreeAccessConfig(written_ai={'on' if self.written_ai_enabled else 'off'})"


class FreeAccessEvent(models.Model):
    class EventType(models.TextChoices):
        STUDY_SESSION = "study_session", "Free study session"
        QUESTION_ANSWERED = "question_answered", "Free question answered"
        LOCKED_ATTEMPT = "locked_attempt", "Locked content attempt"
        PAYWALL_OPENED = "paywall_opened", "Paywall modal opened"
        CONVERTED_TO_PAID = "converted_to_paid", "Converted from free to paid"
        WRITTEN_AI_GRADED = "written_ai_graded", "Free written AI graded"

    class AccessTier(models.TextChoices):
        FREE = "free", "Free Access"
        FREE_WINDOW = "free_access_window", "Free Access Window"
        TRIAL = "trialing", "Legacy Trial"
        PAID = "paid", "Paid Subscriber"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event_type = models.CharField(max_length=32, choices=EventType.choices)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="free_access_events",
    )
    subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="free_access_events",
    )
    learning_object = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="free_access_events",
    )
    access_tier = models.CharField(
        max_length=24, choices=AccessTier.choices, default=AccessTier.FREE
    )
    dedupe_key = models.CharField(max_length=180, blank=True)
    cost_millicents = models.PositiveIntegerField(default=0)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("event_type", "dedupe_key"),
                condition=~models.Q(dedupe_key=""),
                name="free_access_event_dedupe_unique",
            ),
        ]
        indexes = [
            models.Index(fields=("event_type", "created_at"), name="free_event_type_time_idx"),
            models.Index(
                fields=("user", "event_type", "created_at"), name="free_event_user_type_idx"
            ),
            models.Index(
                fields=("subject", "event_type", "created_at"), name="free_event_subj_type_idx"
            ),
            models.Index(fields=("access_tier", "event_type"), name="free_event_tier_type_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.event_type}:{self.user_id}"
