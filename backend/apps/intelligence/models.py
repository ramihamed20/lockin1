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
from typing import Any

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


# ---------------------------------------------------------------------------
# P2 Deterministic Intelligence Models (WP-04, Adaptive Strategy, WP-05B)
# ---------------------------------------------------------------------------


def default_decision_policy_config() -> dict[str, Any]:
    """Approved P2 deterministic Decision Engine defaults (Master Plan §9 / Addendum)."""
    return {
        "priority_weights": {
            "need": 0.35,
            "exam_urgency": 0.25,
            "expected_value": 0.20,
            "confidence": 0.10,
            "prereq_value": 0.10,
        },
        "dismissal_cooldown_hours": 48,
        "intervention_cooldown_hours": 48,
        "starmo_daily_caps": {
            "quiet": 0,
            "balanced": 2,
            "proactive": 4,
        },
        "balanced_min_priority": 0.72,
        "proactive_min_priority": 0.45,
        "evidence_window_days": 14,
        "min_errors_for_weakness": 2,
        "min_distinct_items_for_diagnosis": 2,
        "high_priority_min_errors": 3,
        "high_priority_min_sessions_or_sources": 2,
        "weak_score_threshold": 0.55,
        "strong_score_threshold": 0.80,
        "stale_days_threshold": 30,
        "prereq_max_depth": 2,
        "max_failed_remediations_before_escalation": 2,
        "verification_delay_days_min": 3,
        "verification_delay_days_max": 7,
        "strategy_min_samples": 4,
        "strategy_max_weight_shift": 0.25,
        "preventive_exam_window_days": 14,
    }


class DecisionPolicyVersion(models.Model):
    """Versioned, audited P2 Decision Engine policy configuration (non-personal metadata)."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PUBLISHED = "published", "Published"
        ROLLED_BACK = "rolled_back", "Rolled back"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version_number = models.PositiveIntegerField(unique=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.DRAFT)
    config = models.JSONField(default=default_decision_policy_config)
    notes = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_decision_policies",
    )
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="published_decision_policies",
    )
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-version_number",)
        indexes = [
            models.Index(
                fields=("status", "-version_number"),
                name="intel_decpol_status_ver_idx",
            )
        ]

    def __str__(self) -> str:
        return f"DecisionPolicy(v{self.version_number}, {self.status})"


class DirtyConceptQueue(models.Model):
    """Coalesced queue of `(user, concept)` pairs awaiting deterministic decision evaluation."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="dirty_intelligence_concepts",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="dirty_queue_entries",
    )
    reason = models.CharField(max_length=64, default="evidence_updated")
    dirty_since = models.DateTimeField(db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("user", "concept"),
                name="intel_dirty_concept_user_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("dirty_since",),
                name="intel_dirty_since_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"DirtyConcept({self.user_id}, {self.concept_id})"


class DiagnosticHypothesis(models.Model):
    """Cautious, evidence-backed deterministic hypothesis for one `(user, concept)` (WP-04)."""

    class HypothesisType(models.TextChoices):
        CONCEPTUAL_GAP = "conceptual_gap", "Conceptual gap"
        PREREQUISITE_GAP = "prerequisite_gap", "Prerequisite gap"
        FORGETTING_DECAY = "forgetting_decay", "Forgetting decay"
        APPLICATION_GAP = "application_gap", "Application gap"
        INSUFFICIENT_EVIDENCE = "insufficient_evidence", "Insufficient evidence"
        NEEDS_VERIFICATION = "needs_verification", "Needs verification"
        CONTENT_DEFECT_SUSPECTED = "content_defect_suspected", "Content defect suspected"
        PREVENTIVE_READINESS = "preventive_readiness", "Preventive readiness"
        ON_TRACK = "on_track", "On track"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        VERIFIED_RESOLVED = "verified_resolved", "Verified resolved"
        SUPERSEDED = "superseded", "Superseded"
        INVALIDATED = "invalidated", "Invalidated"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="diagnostic_hypotheses",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="diagnostic_hypotheses",
    )
    hypothesis_type = models.CharField(max_length=32, choices=HypothesisType.choices)
    status = models.CharField(
        max_length=24, choices=Status.choices, default=Status.ACTIVE, db_index=True
    )
    confidence = models.FloatField(default=0.0)
    root_prerequisite = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="root_prerequisite_hypotheses",
    )
    prerequisite_depth = models.PositiveSmallIntegerField(default=0)
    evidence_summary = models.JSONField(default=dict)
    explanation_en = models.TextField(blank=True, default="")
    explanation_ar = models.TextField(blank=True, default="")
    policy_version = models.ForeignKey(
        DecisionPolicyVersion,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="hypotheses",
    )
    memory_epoch = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(
                fields=("user", "concept", "status"),
                name="intel_hyp_user_concept_idx",
            )
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(confidence__gte=0.0) & Q(confidence__lte=1.0),
                name="intel_hyp_confidence_range",
            )
        ]

    def __str__(self) -> str:
        return f"Hypothesis({self.user_id}, {self.concept_id}, {self.hypothesis_type})"


class LearningDecision(models.Model):
    """Authoritative decision record produced by the central DecisionEngine (WP-04)."""

    class DecisionType(models.TextChoices):
        NO_ACTION = "no_action", "No action"
        SHORT_DIAGNOSTIC_CHECK = "short_diagnostic_check", "Short diagnostic check"
        TARGETED_RECOVERY = "targeted_recovery", "Targeted recovery"
        PREREQUISITE_RECOVERY = "prerequisite_recovery", "Prerequisite recovery"
        PREVENTIVE_REVIEW = "preventive_review", "Preventive review"
        DELAYED_VERIFICATION = "delayed_verification", "Delayed verification"
        PERSONAL_BUNDLE = "personal_bundle", "Personal bundle"
        ESCALATE_CONTENT_QUALITY = "escalate_content_quality", "Escalate content quality"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learning_decisions",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="learning_decisions",
    )
    hypothesis = models.ForeignKey(
        DiagnosticHypothesis,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="decisions",
    )
    decision_type = models.CharField(max_length=32, choices=DecisionType.choices)
    priority_score = models.FloatField(default=0.0)
    score_breakdown = models.JSONField(default=dict)
    rationale_en = models.TextField(blank=True, default="")
    rationale_ar = models.TextField(blank=True, default="")
    policy_version = models.ForeignKey(
        DecisionPolicyVersion,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="decisions",
    )
    memory_epoch = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(
                fields=("user", "concept", "-created_at"),
                name="intel_dec_user_concept_idx",
            )
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(priority_score__gte=0.0) & Q(priority_score__lte=1.0),
                name="intel_dec_priority_range",
            )
        ]

    def __str__(self) -> str:
        return f"Decision({self.user_id}, {self.decision_type}, p={self.priority_score:.2f})"


class Intervention(models.Model):
    """Deduplicated, cooldown-aware student intervention with effectiveness tracking (WP-04)."""

    class InterventionType(models.TextChoices):
        TARGETED_RECOVERY = "targeted_recovery", "Targeted recovery"
        PREREQUISITE_RECOVERY = "prerequisite_recovery", "Prerequisite recovery"
        SHORT_DIAGNOSTIC_CHECK = "short_diagnostic_check", "Short diagnostic check"
        PREVENTIVE_REVIEW = "preventive_review", "Preventive review"
        DELAYED_VERIFICATION = "delayed_verification", "Delayed verification"
        PERSONAL_BUNDLE = "personal_bundle", "Personal bundle"
        PLAN_PATCH_SUGGESTION = "plan_patch_suggestion", "Plan patch suggestion"

    class Channel(models.TextChoices):
        MEMORY_PANEL = "memory_panel", "Learning Memory panel"
        STARMO = "starmo", "Starmo / Starsea"
        STUDY_PLAN = "study_plan", "Study Plan"
        BUNDLE = "bundle", "Personal Bundle"

    class Status(models.TextChoices):
        PROPOSED = "proposed", "Proposed"
        ACCEPTED = "accepted", "Accepted"
        DISMISSED = "dismissed", "Dismissed"
        SNOOZED = "snoozed", "Snoozed"
        COMPLETED = "completed", "Completed"
        VERIFIED = "verified", "Verified"
        FAILED_REMEDIATION = "failed_remediation", "Failed remediation"
        ESCALATED_QUALITY = "escalated_quality", "Escalated to content quality"
        EXPIRED = "expired", "Expired"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learning_interventions",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="interventions",
    )
    decision = models.ForeignKey(
        LearningDecision,
        on_delete=models.CASCADE,
        related_name="interventions",
    )
    intervention_type = models.CharField(max_length=32, choices=InterventionType.choices)
    goal = models.CharField(max_length=40, default="mastery_recovery", db_index=True)
    channel = models.CharField(max_length=20, choices=Channel.choices, default=Channel.MEMORY_PANEL)
    status = models.CharField(
        max_length=24, choices=Status.choices, default=Status.PROPOSED, db_index=True
    )
    priority_score = models.FloatField(default=0.0)
    title_en = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200)
    body_en = models.TextField(blank=True, default="")
    body_ar = models.TextField(blank=True, default="")
    payload = models.JSONField(default=dict)
    baseline_score = models.FloatField(null=True, blank=True)
    post_score = models.FloatField(null=True, blank=True)
    effectiveness_delta = models.FloatField(null=True, blank=True)
    unseen_verified_at = models.DateTimeField(null=True, blank=True)
    verification_due_at = models.DateTimeField(null=True, blank=True)
    verification_item_keys = models.JSONField(default=list, blank=True)
    remediation_attempt_count = models.PositiveSmallIntegerField(default=0)
    cooldown_until = models.DateTimeField(null=True, blank=True, db_index=True)
    snoozed_until = models.DateTimeField(null=True, blank=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    memory_epoch = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-priority_score", "-created_at", "-id")
        constraints = [
            # Master Plan §8.2B: DB-enforced active deduplication on (user, concept, goal).
            models.UniqueConstraint(
                fields=("user", "concept", "goal"),
                condition=Q(status__in=("proposed", "accepted", "snoozed")),
                name="intel_interv_active_goal_dedup_unique",
            ),
            models.CheckConstraint(
                condition=Q(priority_score__gte=0.0) & Q(priority_score__lte=1.0),
                name="intel_interv_priority_range",
            ),
        ]
        indexes = [
            models.Index(
                fields=("user", "status", "-priority_score"),
                name="intel_interv_user_status_idx",
            ),
            models.Index(
                fields=("user", "concept", "-created_at"),
                name="intel_interv_user_concept_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"Intervention({self.user_id}, {self.goal}, {self.intervention_type}, {self.status})"


class StarmoNudgeDelivery(models.Model):
    """Atomic Africa/Tripoli daily counter for proactive Starmo/Starsea nudges across workers."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="starmo_nudge_deliveries",
    )
    intervention = models.ForeignKey(
        Intervention,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="nudge_deliveries",
    )
    local_day = models.DateField(db_index=True)
    mode = models.CharField(max_length=16, default="balanced")
    surface = models.CharField(max_length=24, default="focus_companion")
    memory_epoch = models.PositiveIntegerField(default=1)
    delivered_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-delivered_at", "-id")
        indexes = [
            models.Index(
                fields=("user", "local_day"),
                name="intel_starmo_nudge_day_idx",
            )
        ]

    def __str__(self) -> str:
        return f"StarmoNudgeDelivery({self.user_id}, {self.local_day}, {self.mode})"


class StrategyOutcomeRecord(models.Model):
    """Observational delayed-recall outcome by activity type (explicitly rejects VARK myths)."""

    class ActivityType(models.TextChoices):
        SHEET_READING = "sheet_reading", "Sheet reading"
        SUMMARY_REVIEW = "summary_review", "Summary review"
        COMPANION_CARDS = "companion_cards", "Study Companion cards"
        MCQ_PRACTICE = "mcq_practice", "MCQ / TF practice"
        WRITTEN_PRACTICE = "written_practice", "Written rubric practice"
        SPACED_REVIEW = "spaced_review", "Spaced recall review"
        PERSONAL_BUNDLE = "personal_bundle", "Personal recovery bundle"
        PREREQUISITE_BRIDGE = "prerequisite_bridge", "Prerequisite bridge"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="strategy_outcome_records",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="strategy_outcome_records",
    )
    activity_type = models.CharField(max_length=28, choices=ActivityType.choices, db_index=True)
    difficulty = models.CharField(max_length=16, default="medium")
    duration_minutes = models.PositiveSmallIntegerField(default=15)
    baseline_score = models.FloatField(null=True, blank=True)
    delayed_recall_score = models.FloatField(null=True, blank=True)
    recall_gain = models.FloatField(null=True, blank=True)
    delay_hours = models.PositiveIntegerField(default=0)
    remediation_succeeded = models.BooleanField(null=True, blank=True)
    is_exposure_only = models.BooleanField(default=False)
    student_preference_rating = models.SmallIntegerField(null=True, blank=True)
    memory_epoch = models.PositiveIntegerField(default=1)
    recorded_at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ("-recorded_at", "-id")
        indexes = [
            models.Index(
                fields=("user", "activity_type", "-recorded_at"),
                name="intel_strat_user_act_idx",
            )
        ]

    def __str__(self) -> str:
        return f"StrategyOutcome({self.user_id}, {self.activity_type}, gain={self.recall_gain})"


class SharedBundleCache(models.Model):
    """Tier 1 curated, strictly zero-PII shared bundle blueprint (WP-05B, non-personal)."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        APPROVED = "approved", "Approved"
        INVALIDATED = "invalidated", "Invalidated"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="shared_bundle_caches",
    )
    cache_key = models.CharField(max_length=128, unique=True)
    title_en = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200)
    summary_en = models.TextField(blank=True, default="")
    summary_ar = models.TextField(blank=True, default="")
    # Strictly zero student PII: curated references to authorized source targets & versions.
    item_blueprint = models.JSONField(default=list)
    source_manifest = models.JSONField(default=list)
    manifest_checksum = models.CharField(max_length=64, default="")
    status = models.CharField(
        max_length=16, choices=Status.choices, default=Status.DRAFT, db_index=True
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_shared_bundles",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_shared_bundles",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    hit_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at", "-id")
        indexes = [
            models.Index(
                fields=("concept", "status"),
                name="intel_shared_bundle_cs_idx",
            )
        ]

    def __str__(self) -> str:
        return f"SharedBundleCache({self.cache_key}, {self.status})"


class PersonalBundle(models.Model):
    """WP-05B deterministic student recovery/learning bundle (Tier 0 & Tier 1 ONLY in P2)."""

    class Tier(models.TextChoices):
        TIER_0_DETERMINISTIC = "tier_0_deterministic", "Tier 0 deterministic"
        TIER_1_SHARED_CACHE = "tier_1_shared_cache", "Tier 1 shared curated cache"

    class AssemblyTrigger(models.TextChoices):
        AUTO_RECOVERY = "auto_recovery", "Automatic recovery"
        ON_DEMAND = "on_demand", "On-demand"
        STARMO_ACTION = "starmo_action", "Starmo / Starsea action"
        PREVENTIVE = "preventive", "Preventive review"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        COMPLETED = "completed", "Completed"
        STALE = "stale", "Stale (source revised)"
        INVALIDATED = "invalidated", "Invalidated (quarantined/revoked)"
        ARCHIVED = "archived", "Archived"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="personal_bundles",
    )
    concept = models.ForeignKey(
        "knowledge.CanonicalConcept",
        on_delete=models.PROTECT,
        related_name="personal_bundles",
    )
    intervention = models.ForeignKey(
        Intervention,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="personal_bundles",
    )
    shared_cache = models.ForeignKey(
        SharedBundleCache,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="derived_personal_bundles",
    )
    tier = models.CharField(max_length=24, choices=Tier.choices, default=Tier.TIER_0_DETERMINISTIC)
    assembly_trigger = models.CharField(
        max_length=24, choices=AssemblyTrigger.choices, default=AssemblyTrigger.ON_DEMAND
    )
    title_en = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200)
    goal_en = models.TextField(blank=True, default="")
    goal_ar = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=16, choices=Status.choices, default=Status.ACTIVE, db_index=True
    )
    revision = models.PositiveIntegerField(default=1)
    source_manifest = models.JSONField(default=list)
    manifest_checksum = models.CharField(max_length=64, default="")
    estimated_minutes = models.PositiveSmallIntegerField(default=15)
    baseline_mastery = models.FloatField(null=True, blank=True)
    post_mastery = models.FloatField(null=True, blank=True)
    effectiveness_delta = models.FloatField(null=True, blank=True)
    invalidation_reason = models.CharField(max_length=160, blank=True, default="")
    memory_epoch = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(
                fields=("user", "status", "-created_at"),
                name="intel_pbundle_user_status_idx",
            ),
            models.Index(
                fields=("user", "concept", "status"),
                name="intel_pbundle_user_con_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"PersonalBundle({self.user_id}, {self.concept_id}, {self.tier}, {self.status})"


class BundleItem(models.Model):
    """Single authorized provenance-tracked step inside a PersonalBundle (WP-05B)."""

    class ItemKind(models.TextChoices):
        SHEET_PAGES = "sheet_pages", "Sheet pages"
        SHEET_SUMMARY = "sheet_summary", "Sheet summary"
        COMPANION_CARD = "companion_card", "Study Companion card"
        REVIEW_ITEM = "review_item", "Spaced review item"
        UNSEEN_MCQ = "unseen_mcq", "Unseen MCQ / TF"
        WRITTEN_QUESTION = "written_question", "Written question"
        PREREQUISITE_CONCEPT = "prerequisite_concept", "Prerequisite bridge"
        VERIFICATION_CHECK = "verification_check", "Delayed verification check"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    bundle = models.ForeignKey(
        PersonalBundle,
        on_delete=models.CASCADE,
        related_name="items",
    )
    position = models.PositiveSmallIntegerField(default=0)
    item_kind = models.CharField(max_length=28, choices=ItemKind.choices)
    target_type = models.CharField(max_length=40)
    target_id = models.CharField(max_length=255)
    content_version_id = models.UUIDField(null=True, blank=True)
    academic_node_id = models.UUIDField(null=True, blank=True)
    required_entitlement = models.CharField(max_length=40, default="content.premium")
    title_en = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200)
    provenance = models.JSONField(default=dict)
    estimated_minutes = models.PositiveSmallIntegerField(default=5)
    is_completed = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)
    is_quarantined = models.BooleanField(default=False)

    class Meta:
        ordering = ("position", "id")
        indexes = [
            models.Index(
                fields=("bundle", "position"),
                name="intel_bitem_bundle_pos_idx",
            )
        ]

    def __str__(self) -> str:
        return f"BundleItem({self.bundle_id}, {self.item_kind}, pos={self.position})"


from .ai_models import (  # noqa: E402, F401, I001
    AIGatewayAuditLog as AIGatewayAuditLog,
    AIGeneratedArtifact as AIGeneratedArtifact,
    AIModelRegistry as AIModelRegistry,
    AIQuotaLedger as AIQuotaLedger,
    AIResponseCache as AIResponseCache,
    ContentSemanticEmbedding as ContentSemanticEmbedding,
)
