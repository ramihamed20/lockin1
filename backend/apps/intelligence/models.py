"""P1 Lock-in Intelligence models: WP-01 Events/Outbox, WP-02B Content Quality, WP-03 Memory.

All models are strictly Expand-Only and explicitly classified in
`apps.accounts.personal_data`:
- Personal (erased on user deletion, readable post-expiry D20):
  `LearnerMemoryProfile`, `LearningEvent`, `LearningOutboxEvent`,
  `ProcessedEvent`, `LearningEvidence`, `LearnerConceptState`
- Non-personal (operator/scientific metadata, never wiped by student deletion):
  `BackfillJobCursor`, `ContentQualityFlag`
"""

from __future__ import annotations

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class LearnerMemoryProfile(models.Model):
    """Per-student learning memory settings, privacy reset tombstone, and epoch fence."""

    class StarmoMode(models.TextChoices):
        QUIET = "quiet", "Quiet"
        BALANCED = "balanced", "Balanced"
        PROACTIVE = "proactive", "Proactive"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        primary_key=True,
        on_delete=models.CASCADE,
        related_name="learning_memory_profile",
    )
    personalization_enabled = models.BooleanField(default=True)
    starmo_mode = models.CharField(
        max_length=16,
        choices=StarmoMode.choices,
        default=StarmoMode.BALANCED,
    )
    active_reading_enabled = models.BooleanField(default=False)
    ai_personal_content_opt_in = models.BooleanField(default=False)
    memory_reset_at = models.DateTimeField(null=True, blank=True, db_index=True)
    memory_epoch = models.PositiveIntegerField(default=1)
    consent_policy_version = models.CharField(max_length=64, blank=True, default="")
    consent_accepted_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"MemoryProfile(user={self.user_id}, epoch={self.memory_epoch})"


class LearningEvent(models.Model):
    """Immutable, structured, PII-free authoritative learning event (WP-01)."""

    class EventType(models.TextChoices):
        QUESTION_ANSWERED = "question_answered", "Question answered"
        QUESTION_RETRIED = "question_retried", "Question retried"
        QUIZ_QUESTION_ANSWERED = "quiz_question_answered", "Quiz question answered"
        ACTIVE_STUDY_ANSWERED = "active_study_answered", "Active Study answered"
        WRITTEN_SUBMITTED = "written_submitted", "Written submitted"
        GRADE_FINALIZED = "grade_finalized", "Grade finalized"
        REVIEW_RECALLED = "review_recalled", "Review recalled"
        EXPLAIN_SELF_REVIEWED = "explain_self_reviewed", "Explain self-reviewed"
        READING_PROGRESS = "reading_progress", "Reading progress"
        VIDEO_SEGMENT_VIEWED = "video_segment_viewed", "Video segment viewed"
        INTERACTION_ANSWERED = "interaction_answered", "Interaction answered"
        INTERACTION_SKIPPED = "interaction_skipped", "Interaction skipped"
        SUMMARY_SUBMITTED = "summary_submitted", "Summary submitted"
        SESSION_COMPLETED = "session_completed", "Session completed"
        PLAN_TASK_COMPLETED = "plan_task_completed", "Plan task completed"
        EVIDENCE_INVALIDATED = "evidence_invalidated", "Evidence invalidated"
        GRADE_CORRECTED = "grade_corrected", "Grade corrected"

    class Provenance(models.TextChoices):
        LIVE = "live", "Live"
        OFFLINE_REPLAY = "offline_replay", "Offline replay"
        BACKFILL = "backfill", "Backfill"
        CORRECTION = "correction", "Correction"

    event_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    schema_version = models.PositiveSmallIntegerField(default=1)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learning_events",
        db_index=False,
    )
    memory_epoch = models.PositiveIntegerField(default=1)
    event_type = models.CharField(max_length=32, choices=EventType.choices)
    occurred_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    source_system = models.CharField(max_length=32)
    source_record_id = models.CharField(max_length=128)
    content_version_id = models.UUIDField(null=True, blank=True)
    session_id = models.UUIDField(null=True, blank=True)
    idempotency_key = models.CharField(max_length=160)
    payload_digest = models.CharField(max_length=64)
    # Strictly structured numeric/enum fields only — NO raw student free text or PII.
    payload = models.JSONField(default=dict)
    provenance = models.CharField(
        max_length=16,
        choices=Provenance.choices,
        default=Provenance.LIVE,
    )

    class Meta:
        indexes = []
        constraints = [
            models.UniqueConstraint(
                fields=("source_system", "source_record_id", "event_type"),
                name="intel_event_source_record_unique",
            ),
            models.UniqueConstraint(
                fields=("user", "idempotency_key"),
                name="intel_event_user_idempotency_unique",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.event_type}:{self.source_system}:{self.source_record_id}"


class LearningOutboxEvent(models.Model):
    """Transactional outbox entry claimed via PostgreSQL `SELECT FOR UPDATE SKIP LOCKED`."""

    class Priority(models.IntegerChoices):
        MEMORY = 1, "Memory projection"
        RECOMPUTE = 2, "Recompute / Backfill"
        COLLECTIVE = 3, "Collective analytics"
        AI_JOB = 4, "AI job"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        PROCESSING = "processing", "Processing"
        DONE = "done", "Done"
        DEAD_LETTER = "dead_letter", "Dead letter"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.OneToOneField(
        LearningEvent,
        on_delete=models.CASCADE,
        related_name="outbox_entry",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learning_outbox_events",
        db_index=False,
        db_constraint=False,
    )
    memory_epoch = models.PositiveIntegerField(default=1)
    priority = models.PositiveSmallIntegerField(
        choices=Priority.choices,
        default=Priority.MEMORY,
    )
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.PENDING,
    )
    attempts = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    next_attempt_at = models.DateTimeField()
    locked_until = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    processed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("priority", "next_attempt_at", "created_at"),
                condition=Q(status="pending"),
                name="intel_outbox_pending_poll_idx",
            ),
            models.Index(
                fields=("locked_until",),
                condition=Q(status="processing", locked_until__isnull=False),
                name="intel_outbox_lease_partial_idx",
            ),
            models.Index(
                fields=("status", "created_at"),
                condition=Q(status="dead_letter"),
                name="intel_outbox_dlq_partial_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"Outbox({self.event_id}, {self.status}, p={self.priority})"


class ProcessedEvent(models.Model):
    """Per-consumer idempotency log guaranteeing safe replay."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    consumer = models.CharField(max_length=64)
    event = models.ForeignKey(
        LearningEvent,
        on_delete=models.CASCADE,
        related_name="processed_records",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="processed_learning_events",
    )
    processed_at = models.DateTimeField(auto_now_add=True)
    result_summary = models.JSONField(default=dict)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("consumer", "event"),
                name="intel_processed_consumer_event_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.consumer}:{self.event_id}"


class BackfillJobCursor(models.Model):
    """Resumable cursor state for idempotent historical backfill (non-personal metadata)."""

    class Status(models.TextChoices):
        IDLE = "idle", "Idle"
        RUNNING = "running", "Running"
        COMPLETED = "completed", "Completed"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    source_name = models.CharField(max_length=64, unique=True)
    last_cursor_ts = models.DateTimeField(null=True, blank=True)
    last_cursor_id = models.CharField(max_length=128, blank=True, default="")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.IDLE)
    total_scanned = models.PositiveBigIntegerField(default=0)
    total_emitted = models.PositiveBigIntegerField(default=0)
    total_skipped_suppressed = models.PositiveBigIntegerField(default=0)
    total_skipped_unversioned = models.PositiveBigIntegerField(default=0)
    total_duplicates = models.PositiveBigIntegerField(default=0)
    last_error = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"BackfillCursor({self.source_name}, {self.status})"


class ContentQualityFlag(models.Model):
    """WP-02B foundational defect quarantine & evidence invalidation tracker (non-personal)."""

    class TargetType(models.TextChoices):
        QUESTION_VERSION = "question_version", "Question version"
        ACTIVE_STUDY_KEY = "active_study_key", "Active Study key"
        WRITTEN_QUESTION = "written_question", "Written question"
        EXPLAIN_QUESTION = "explain_question", "Explain question"
        SHEET_PAGE = "sheet_page", "Sheet page"
        CONTENT_ANCHOR = "content_anchor", "Content anchor"

    class Severity(models.TextChoices):
        LOW = "low", "Low"
        MEDIUM = "medium", "Medium"
        HIGH = "high", "High"
        CRITICAL = "critical", "Critical"

    class ReasonCode(models.TextChoices):
        FAULTY_ANSWER_KEY = "faulty_answer_key", "Faulty answer key"
        AMBIGUOUS_WORDING = "ambiguous_wording", "Ambiguous wording"
        OUTDATED_SCIENCE = "outdated_science", "Outdated science"
        WRONG_EXPLANATION = "wrong_explanation", "Incorrect explanation"
        CORRUPT_MEDIA = "corrupt_media", "Corrupt media"
        DUPLICATE_ITEM = "duplicate_item", "Duplicate item"
        OTHER = "other", "Other"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        QUARANTINED = "quarantined", "Quarantined"
        FIXED = "fixed", "Fixed"
        DISMISSED = "dismissed", "Dismissed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    target_type = models.CharField(max_length=32, choices=TargetType.choices, db_index=True)
    target_id = models.CharField(max_length=255, db_index=True)
    content_version_id = models.UUIDField(null=True, blank=True, db_index=True)
    severity = models.CharField(max_length=16, choices=Severity.choices, default=Severity.HIGH)
    reason_code = models.CharField(
        max_length=32,
        choices=ReasonCode.choices,
        default=ReasonCode.FAULTY_ANSWER_KEY,
    )
    notes = models.TextField(blank=True, default="")
    quarantined_from_personalization = models.BooleanField(default=False, db_index=True)
    linked_issue_report = models.ForeignKey(
        "assessments.QuestionIssueReport",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="quality_flags",
    )
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.OPEN,
        db_index=True,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_quality_flags",
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="reviewed_quality_flags",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    resolved_new_version_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("target_type", "target_id", "status"),
                name="intel_qflag_target_status_idx",
            ),
            models.Index(
                fields=("quarantined_from_personalization", "content_version_id"),
                name="intel_qflag_quarantine_ver_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"QualityFlag({self.target_type}:{self.target_id}, {self.status})"


class LearningEvidence(models.Model):
    """Structured per-concept evidence projected from LearningEvent (WP-03)."""

    class Dimension(models.TextChoices):
        UNDERSTANDING = "understanding", "Understanding"
        RETENTION = "retention", "Retention"
        APPLICATION = "application", "Application"
        RECALL = "recall", "Recall"
        EXPOSURE = "exposure", "Exposure"

    class EvidenceKind(models.TextChoices):
        OBJECTIVE = "objective", "Objective"
        RUBRIC_GRADED = "rubric_graded", "Rubric graded"
        SELF_REPORTED = "self_reported", "Self reported"
        EXPOSURE_ONLY = "exposure_only", "Exposure only"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learning_evidences",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="learning_evidences",
    )
    event = models.ForeignKey(
        LearningEvent,
        on_delete=models.CASCADE,
        related_name="evidences",
    )
    anchor = models.ForeignKey(
        "knowledge.ContentAnchor",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="learning_evidences",
    )
    content_version_id = models.UUIDField(null=True, blank=True, db_index=True)
    dimension = models.CharField(max_length=20, choices=Dimension.choices)
    evidence_kind = models.CharField(max_length=20, choices=EvidenceKind.choices)
    outcome = models.FloatField(null=True, blank=True)
    weight = models.FloatField(default=0.0)
    difficulty = models.CharField(max_length=16, default="medium")
    item_type = models.CharField(max_length=24, default="single_choice")
    item_key = models.CharField(max_length=180, db_index=True)
    session_day = models.DateField(db_index=True)
    is_valid = models.BooleanField(default=True, db_index=True)
    invalidated_reason = models.CharField(max_length=120, blank=True, default="")
    invalidated_at = models.DateTimeField(null=True, blank=True)
    occurred_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("user", "concept", "is_valid", "occurred_at"),
                name="intel_evid_rebuild_idx",
            ),
            models.Index(
                fields=("user", "item_key", "occurred_at"),
                name="intel_evid_item_repeat_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=("event", "concept", "dimension"),
                name="intel_evidence_event_concept_dim_unique",
            ),
            models.CheckConstraint(
                condition=Q(outcome__isnull=True) | (Q(outcome__gte=0.0) & Q(outcome__lte=1.0)),
                name="intel_evidence_outcome_range",
            ),
            models.CheckConstraint(
                condition=Q(weight__gte=0.0),
                name="intel_evidence_weight_nonneg",
            ),
        ]

    def __str__(self) -> str:
        return (
            f"Evidence({self.user_id}, {self.concept_id}, {self.dimension}, valid={self.is_valid})"
        )


class LearnerConceptState(models.Model):
    """Rebuildable 4D deterministic mastery projection (`beta_v1`) per `(user, concept)`.

    `NULL` score strictly means unassessed — NEVER `0.0`!
    """

    class Status(models.TextChoices):
        UNASSESSED = "unassessed", "Unassessed"
        INSUFFICIENT_DATA = "insufficient_data", "Insufficient data"
        NEEDS_PRACTICE = "needs_practice", "Needs practice"
        IMPROVING = "improving", "Improving"
        GOOD_EVIDENCE = "good_evidence", "Good evidence"
        NEEDS_VERIFICATION = "needs_verification", "Needs verification"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="concept_memory_states",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="learner_states",
    )
    understanding_score = models.FloatField(null=True, blank=True)
    retention_score = models.FloatField(null=True, blank=True)
    application_score = models.FloatField(null=True, blank=True)
    recall_score = models.FloatField(null=True, blank=True)

    alpha_understanding = models.FloatField(default=1.0)
    beta_understanding = models.FloatField(default=1.0)
    alpha_retention = models.FloatField(default=1.0)
    beta_retention = models.FloatField(default=1.0)
    alpha_application = models.FloatField(default=1.0)
    beta_application = models.FloatField(default=1.0)
    alpha_recall = models.FloatField(default=1.0)
    beta_recall = models.FloatField(default=1.0)

    status = models.CharField(
        max_length=24,
        choices=Status.choices,
        default=Status.UNASSESSED,
        db_index=True,
    )
    evidence_count = models.PositiveIntegerField(default=0)
    distinct_items = models.PositiveIntegerField(default=0)
    distinct_sessions = models.PositiveIntegerField(default=0)
    confidence = models.FloatField(default=0.0)
    last_practiced_at = models.DateTimeField(null=True, blank=True)
    last_assessed_at = models.DateTimeField(null=True, blank=True)
    next_review_at = models.DateTimeField(null=True, blank=True)
    review_interval_days = models.PositiveIntegerField(default=1)
    consecutive_independent_passes = models.PositiveIntegerField(default=0)
    model_version = models.CharField(max_length=32, default="beta_v1")
    memory_epoch = models.PositiveIntegerField(default=1)
    recomputed_at = models.DateTimeField()

    class Meta:
        indexes = [
            models.Index(
                fields=("user", "status"),
                name="intel_state_user_status_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=("user", "concept"),
                name="intel_concept_state_user_concept_unique",
            ),
            models.CheckConstraint(
                condition=Q(confidence__gte=0.0) & Q(confidence__lte=1.0),
                name="intel_state_confidence_range",
            ),
        ]

    def __str__(self) -> str:
        return f"ConceptState({self.user_id}, {self.concept_id}, {self.status})"


class PrivacySuppressionLedgerReceipt(models.Model):
    """Durable external suppression ledger acknowledgement (pseudonymized personal-linked).

    Records fsync-verified delivery of each `accounts.PrivacySuppressionRecord` to the
    independent append-only hash-chained external ledger outside PostgreSQL backups.
    NOTE: `subject_user_id` is pseudonymized personal-linked data — NEVER anonymous.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    suppression_record_id = models.UUIDField(unique=True)
    subject_user_id = models.UUIDField(db_index=True)
    ledger_seq = models.PositiveBigIntegerField()
    prev_hash = models.CharField(max_length=64)
    entry_hash = models.CharField(max_length=64)
    ledger_path = models.CharField(max_length=255)
    classification = models.CharField(
        max_length=64,
        default="pseudonymized_personal_linked_not_anonymous",
    )
    acked_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("ledger_seq",),
                name="intel_supp_receipt_seq_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"LedgerReceipt(seq={self.ledger_seq}, rec={self.suppression_record_id})"
