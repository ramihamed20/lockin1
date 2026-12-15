"""Expand-Only PostgreSQL models for the Unified Lock-in AI Gateway & Google AI Free Tier.

All models are registered in `apps.accounts.personal_data` as non-personal operator/metadata
tables (zero student PII, zero raw student answers, zero API keys stored in DB).
"""

from __future__ import annotations

import uuid

from django.conf import settings
from django.db import models


class AIModelRegistry(models.Model):
    """Authoritative registry of Google AI & Cloudflare Workers AI models and local limits."""

    class Provider(models.TextChoices):
        GOOGLE_AI = "google_ai", "Google AI Studio (Free Tier)"
        CLOUDFLARE_WORKERS_AI = "cloudflare_workers_ai", "Cloudflare Workers AI"

    class CircuitState(models.TextChoices):
        CLOSED = "closed", "Closed (Healthy)"
        OPEN = "open", "Open (Tripped)"
        HALF_OPEN = "half_open", "Half-Open (Probing)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=32, choices=Provider.choices, db_index=True)
    model_id = models.CharField(max_length=128, unique=True)
    display_name = models.CharField(max_length=128)
    capabilities = models.JSONField(default=list, blank=True)
    task_roles = models.JSONField(default=list, blank=True)
    rpm_limit = models.PositiveIntegerField(default=5)
    tpm_limit = models.PositiveIntegerField(default=16000)
    rpd_limit = models.PositiveIntegerField(default=20)
    safety_reserve_pct = models.PositiveSmallIntegerField(default=15)
    shared_quota_group = models.CharField(max_length=64, blank=True, default="")
    max_input_tokens = models.PositiveIntegerField(default=32768)
    max_output_tokens = models.PositiveIntegerField(default=4096)
    free_tier_verified = models.BooleanField(default=False)
    is_enabled = models.BooleanField(default=False)
    is_deprecated = models.BooleanField(default=False)
    circuit_state = models.CharField(
        max_length=16,
        choices=CircuitState.choices,
        default=CircuitState.CLOSED,
    )
    circuit_opened_at = models.DateTimeField(null=True, blank=True)
    consecutive_failures = models.PositiveSmallIntegerField(default=0)
    last_verified_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=256, blank=True, default="")
    avg_latency_ms = models.FloatField(default=0.0)
    quality_score = models.FloatField(default=0.0)
    notes = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["provider", "model_id"]
        indexes = [
            models.Index(fields=["provider", "is_enabled", "free_tier_verified"]),
        ]

    def __str__(self) -> str:
        return f"{self.provider}:{self.model_id} (enabled={self.is_enabled})"


class AIQuotaLedger(models.Model):
    """Atomic PostgreSQL quota reservation bucket (RPM/TPM minute, Pacific RPD, Tripoli user)."""

    class WindowType(models.TextChoices):
        MINUTE = "minute", "Minute (RPM / TPM)"
        DAY_PACIFIC = "day_pacific", "Daily RPD (Midnight America/Los_Angeles)"
        DAY_TRIPOLI_USER = "day_tripoli_user", "Per-User Daily (Midnight Africa/Tripoli)"

    class QuotaSource(models.TextChoices):
        LOCAL_ESTIMATE = "local_estimate", "Local Estimate"
        PROVIDER_CONFIRMED = "provider_confirmed", "Provider Confirmed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=32, db_index=True)
    quota_scope_key = models.CharField(max_length=160)
    window_type = models.CharField(max_length=24, choices=WindowType.choices)
    window_key = models.CharField(max_length=32)
    requests_reserved = models.PositiveIntegerField(default=0)
    requests_completed = models.PositiveIntegerField(default=0)
    input_tokens_reserved = models.PositiveBigIntegerField(default=0)
    input_tokens_actual = models.PositiveBigIntegerField(default=0)
    output_tokens_actual = models.PositiveBigIntegerField(default=0)
    retries_count = models.PositiveIntegerField(default=0)
    provider_429_count = models.PositiveIntegerField(default=0)
    estimated_cost_usd = models.DecimalField(max_digits=10, decimal_places=4, default=0)
    quota_source = models.CharField(
        max_length=24,
        choices=QuotaSource.choices,
        default=QuotaSource.LOCAL_ESTIMATE,
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "quota_scope_key", "window_type", "window_key"],
                name="uniq_ai_quota_ledger_bucket",
            )
        ]
        indexes = [
            models.Index(fields=["provider", "window_type", "window_key"]),
        ]

    def __str__(self) -> str:
        return f"Quota({self.provider}:{self.quota_scope_key} {self.window_type}={self.window_key})"


class AIGatewayAuditLog(models.Model):
    """Zero-PII operational audit telemetry for every AI Gateway invocation."""

    class Status(models.TextChoices):
        OK = "ok", "OK"
        FALLBACK_DETERMINISTIC = "fallback_deterministic", "Fallback (Deterministic)"
        QUOTA_DENIED = "quota_denied", "Quota Denied"
        PRIVACY_BLOCKED = "privacy_blocked", "Privacy Blocked"
        CIRCUIT_OPEN = "circuit_open", "Circuit Open"
        RATE_LIMITED_429 = "rate_limited_429", "Provider 429"
        PROVIDER_ERROR = "provider_error", "Provider Error"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request_id = models.UUIDField(default=uuid.uuid4, db_index=True)
    provider = models.CharField(max_length=32, db_index=True)
    model_id = models.CharField(max_length=128, blank=True, default="")
    task_type = models.CharField(max_length=64, db_index=True)
    feature_key = models.CharField(max_length=64, db_index=True)
    cache_hit = models.BooleanField(default=False)
    status = models.CharField(max_length=32, choices=Status.choices, db_index=True)
    input_tokens_est = models.PositiveIntegerField(default=0)
    input_tokens_actual = models.PositiveIntegerField(default=0)
    output_tokens_actual = models.PositiveIntegerField(default=0)
    latency_ms = models.PositiveIntegerField(default=0)
    retry_count = models.PositiveSmallIntegerField(default=0)
    fallback_reason = models.CharField(max_length=128, blank=True, default="")
    cost_usd = models.DecimalField(max_digits=10, decimal_places=4, default=0)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["provider", "status", "created_at"]),
            models.Index(fields=["feature_key", "created_at"]),
        ]

    def __str__(self) -> str:
        return f"AIAudit({self.provider}:{self.model_id} {self.status})"


class AIResponseCache(models.Model):
    """Deterministic SHA-256 response cache to minimize free-tier token & RPD consumption."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cache_key = models.CharField(max_length=64, unique=True)
    provider = models.CharField(max_length=32)
    model_id = models.CharField(max_length=128)
    task_type = models.CharField(max_length=64)
    prompt_version = models.CharField(max_length=32, default="v1")
    response_json = models.JSONField(default=dict)
    hit_count = models.PositiveIntegerField(default=0)
    expires_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["task_type", "expires_at"]),
        ]

    def __str__(self) -> str:
        return f"AICache({self.task_type}:{self.cache_key[:10]})"


class AIGeneratedArtifact(models.Model):
    """Scientifically quarantined AI-generated educational drafts (never auto-published)."""

    class ArtifactType(models.TextChoices):
        PERSONAL_SHEET = "personal_sheet", "Personal Revision Sheet"
        PERSONAL_QUESTION = "personal_question", "Personal MCQ / True-False"
        PERSONAL_FLASHCARD = "personal_flashcard", "Personal Flashcard"
        CONCEPT_MAPPING = "concept_mapping", "Concept Mapping Suggestion"
        DUPLICATE_FLAG = "duplicate_flag", "Duplicate Question Candidate"

    class ValidationStatus(models.TextChoices):
        DRAFT = "draft", "Draft (Pending Review)"
        VALIDATED = "validated", "Scientifically Validated"
        REJECTED = "rejected", "Rejected"
        PUBLISHED = "published", "Published"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="owned_ai_artifacts",
    )
    artifact_type = models.CharField(max_length=32, choices=ArtifactType.choices, db_index=True)
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="ai_artifacts",
    )
    source_learning_object_id = models.UUIDField(null=True, blank=True, db_index=True)
    source_version_id = models.UUIDField(null=True, blank=True)
    academic_node_id = models.UUIDField(null=True, blank=True, db_index=True)
    language = models.CharField(max_length=16, default="en")
    model_id = models.CharField(max_length=128)
    prompt_version = models.CharField(max_length=32, default="v1")
    payload_json = models.JSONField(default=dict)
    validation_status = models.CharField(
        max_length=16,
        choices=ValidationStatus.choices,
        default=ValidationStatus.DRAFT,
        db_index=True,
    )
    quality_checks_json = models.JSONField(default=dict, blank=True)
    memory_epoch_at_request = models.PositiveIntegerField(default=1)
    is_ai_generated = models.BooleanField(default=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reviewed_ai_artifacts",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["artifact_type", "validation_status"]),
        ]

    def __str__(self) -> str:
        return f"AIArtifact({self.artifact_type}:{self.validation_status})"


class ContentSemanticEmbedding(models.Model):
    """PostgreSQL-compatible semantic embedding index (zero external vector DB)."""

    class TargetType(models.TextChoices):
        SHEET_VERSION = "sheet_version", "Sheet Version"
        QUESTION_VERSION = "question_version", "Question Version"
        COMPANION_CARD = "companion_card", "Study Companion Card"
        CONCEPT = "concept", "Canonical Concept"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    target_type = models.CharField(max_length=32, choices=TargetType.choices, db_index=True)
    target_id = models.CharField(max_length=128)
    academic_node_id = models.UUIDField(null=True, blank=True, db_index=True)
    title_preview = models.CharField(max_length=255, blank=True, default="")
    language = models.CharField(max_length=16, default="en")
    model_id = models.CharField(max_length=128)
    dimensions = models.PositiveSmallIntegerField(default=0)
    vector_json = models.JSONField(default=list)
    content_hash = models.CharField(max_length=64)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["target_type", "target_id", "model_id"],
                name="uniq_content_semantic_embedding_target",
            )
        ]
        indexes = [
            models.Index(fields=["target_type", "academic_node_id"]),
        ]

    def __str__(self) -> str:
        return f"Embedding({self.target_type}:{self.target_id})"
