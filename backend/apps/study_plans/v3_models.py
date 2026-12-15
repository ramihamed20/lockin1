"""Study Plan 3.0 additive domain models.

All tables are expand-only and preserve v1/v2 StudyPlanProfile, PlannerRun,
StudyPlanItem, and StudyEvidence rows without destructive schema changes.
Admin-owned configuration models intentionally use created_by/updated_by/approved_by
(not `user`) so personal_data.py never sweeps shared config into student erasure.
"""

from __future__ import annotations

import uuid
from typing import Any

from django.conf import settings
from django.db import models
from django.db.models import F, Q

LEGACY_TO_V3_DIFFICULTY: dict[int, str] = {
    1: "easy",
    2: "medium",
    3: "medium",
    4: "advanced",
    5: "hard",
}


def map_legacy_difficulty(level_1_to_5: int) -> str:
    """Map legacy 1..5 sheet difficulty to 4-level Study Plan 3.0 taxonomy."""
    return LEGACY_TO_V3_DIFFICULTY.get(int(level_1_to_5), "medium")


AUTO_REPLAN_INTERVAL_HOURS = 12


def default_planner_config() -> dict[str, Any]:
    return {
        "difficulty_factors": {
            "easy": 0.80,
            "medium": 1.00,
            "advanced": 1.25,
            "hard": 1.45,
        },
        "expected_hard_ratio": {
            "easy": 0.10,
            "medium": 0.25,
            "advanced": 0.45,
            "hard": 0.65,
        },
        "alpha_residual_h": 0.35,
        "min_rated_questions_for_h": 10,
        "base_minutes": {
            "page": 4.5,
            "active_question": 1.8,
            "practice_question": 2.2,
            "written_question": 4.0,
            "review_item": 2.0,
            "companion_card": 1.5,
            "final_review_subject": 90,
        },
        "bayesian_prior_weight_k": 5.0,
        "u_bounds": {"min": 0.55, "max": 1.85},
        "cohort_k_anonymity_min": 20,
        "daily_review_share_pct": 20,
        "post_exam_capacity_pct": 40,
        "rescue_enter_feasibility": 0.90,
        "rescue_exit_feasibility": 1.00,
        "silent_absence_days": 4,
        "welcome_back_day1_pct": 85,
        "active_study_pass_pct": 80,
        "active_study_min_sample": 5,
        "remediation_max_failures": 3,
        "review_base_intervals": [1, 3, 7, 14],
        "review_horizon_compress_ratio": 0.45,
        "question_mix_by_level": {
            "weak": {"easy": 0.60, "medium": 0.30, "hard": 0.10},
            "average": {"easy": 0.25, "medium": 0.50, "hard": 0.25},
            "good": {"easy": 0.10, "medium": 0.40, "hard": 0.50},
            "excellent": {"easy": 0.05, "medium": 0.25, "hard": 0.70},
        },
        "past_years_min_share": 0.50,
        "past_years_rescue_share": 0.75,
        "daily_warning_minutes": 480,
        "daily_technical_cap_minutes": 960,
        "session_max_minutes": 480,
        "max_active_task_pool_size": 80,
        "auto_replan_interval_hours": AUTO_REPLAN_INTERVAL_HOURS,
        "universal_premium_rollout": False,
        "assistant_daily_quota": 5,
        "assistant_retention_days": 90,
        "ai_timeout_seconds": 12,
        "ai_site_daily_analysis_cap": 500,
        "ai_site_daily_assistant_cap": 1000,
        "ai_site_daily_token_cap": 2_000_000,
        "ai_monthly_budget_approved": False,
        "ai_provider": "local_with_google_public_guidance",
        "ai_model": "google_free_tier_router",
    }


class PlannerConfigVersion(models.Model):
    """Versioned, auditable Study Plan 3.0 engine configuration (Draft/Published/Rollback)."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PUBLISHED = "published", "Published"
        ROLLED_BACK = "rolled_back", "Rolled back"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version_number = models.PositiveIntegerField(unique=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.DRAFT)
    config = models.JSONField(default=default_planner_config)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_planner_configs",
    )
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="published_planner_configs",
    )
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-version_number",)
        indexes = [models.Index(fields=("status", "-version_number"), name="sp3_cfg_status_idx")]

    def __str__(self) -> str:
        return f"v{self.version_number} ({self.status})"


class CohortRolloutRule(models.Model):
    """Per-cohort Study Plan 3.0 rollout, shadow mode, and independent AI kill switches."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cohort = models.OneToOneField(
        "education.StudentCohort",
        on_delete=models.PROTECT,
        related_name="study_plan_v3_rollout",
    )
    enabled = models.BooleanField(default=False)
    shadow_mode = models.BooleanField(default=False)
    ai_enabled = models.BooleanField(default=False)
    assistant_enabled = models.BooleanField(default=False)
    config_version = models.ForeignKey(
        PlannerConfigVersion,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cohort_rules",
    )
    reason = models.CharField(max_length=300, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="updated_study_plan_rollouts",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("cohort__program__position", "cohort__position")

    def __str__(self) -> str:
        return f"{self.cohort_id}: enabled={self.enabled} shadow={self.shadow_mode}"


class SheetDifficultyProfile(models.Model):
    """4-level sheet difficulty anchored to sheet/version (distinct from question rating)."""

    class Level(models.TextChoices):
        EASY = "easy", "Easy"
        MEDIUM = "medium", "Medium"
        ADVANCED = "advanced", "Advanced"
        HARD = "hard", "Hard"

    class Source(models.TextChoices):
        AI_PRECOMPUTED = "ai_precomputed", "AI precomputed"
        ADMIN_OVERRIDE = "admin_override", "Admin override"
        MIGRATED_LEGACY = "migrated_legacy", "Migrated from 1-5 rating"
        DEFAULT = "default", "Default"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.CASCADE,
        related_name="difficulty_profiles",
    )
    content_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="difficulty_profiles",
    )
    level = models.CharField(max_length=12, choices=Level.choices, default=Level.MEDIUM)
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.DEFAULT)
    confidence = models.FloatField(default=0.5)
    rationale = models.TextField(blank=True)
    legacy_level_1_to_5 = models.PositiveSmallIntegerField(null=True, blank=True)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_sheet_difficulties",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("sheet", "content_version"),
                condition=Q(content_version__isnull=False),
                name="sp3_sheet_diff_version_unique",
            ),
            models.UniqueConstraint(
                fields=("sheet",),
                condition=Q(content_version__isnull=True),
                name="sp3_sheet_diff_default_unique",
            ),
            models.CheckConstraint(
                condition=Q(legacy_level_1_to_5__isnull=True)
                | Q(legacy_level_1_to_5__gte=1, legacy_level_1_to_5__lte=5),
                name="sp3_sheet_diff_legacy_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.sheet_id}:{self.level}"


class StudyPlan(models.Model):
    """Multi-plan student goal: exam-period or custom-date, sharing one account budget and pool."""

    class Mode(models.TextChoices):
        BEGINNING = "beginning", "Beginning"
        NORMAL = "normal", "Normal"
        CUSTOM = "custom", "Custom"

    class GoalType(models.TextChoices):
        EXAM_PERIOD = "exam_period", "Exam period"
        CUSTOM_DATE = "custom_date", "Custom target date"
        CONTINUOUS = "continuous", "Continuous study"

    class Intensity(models.TextChoices):
        RELAXED = "relaxed", "Relaxed"
        BALANCED = "balanced", "Balanced"
        INTENSIVE = "intensive", "Intensive"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ACTIVE = "active", "Active"
        RESCUE_ACTIVE = "rescue_active", "Rescue active"
        PAUSED = "paused", "Paused"
        COMPLETED = "completed", "Completed"
        ARCHIVED = "archived", "Archived"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="study_plans_v3",
    )
    title = models.CharField(max_length=180)
    mode = models.CharField(max_length=12, choices=Mode.choices, default=Mode.NORMAL)
    goal_type = models.CharField(
        max_length=16, choices=GoalType.choices, default=GoalType.CUSTOM_DATE
    )
    exam_period = models.ForeignKey(
        "study_plans.ExamPeriod",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="student_plans_v3",
    )
    target_date = models.DateField()
    edition = models.CharField(
        max_length=16,
        choices=(("university", "University Sheet"), ("lockin", "Lockin Sheet")),
        default="university",
    )
    intensity = models.CharField(
        max_length=12, choices=Intensity.choices, default=Intensity.BALANCED
    )
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    paused_until = models.DateField(null=True, blank=True)
    rescue_active = models.BooleanField(default=False)
    auto_replan_enabled = models.BooleanField(default=True)
    include_companion = models.BooleanField(default=False)
    include_lockin_summary = models.BooleanField(default=False)
    next_replan_at = models.DateTimeField(null=True, blank=True)
    last_replan_at = models.DateTimeField(null=True, blank=True)
    revision = models.PositiveIntegerField(default=1)
    client_request_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("target_date", "created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(goal_type__in=("custom_date", "continuous"))
                | Q(goal_type="exam_period", exam_period__isnull=False),
                name="sp3_plan_goal_exam_valid",
            ),
            models.UniqueConstraint(
                fields=("user", "client_request_id"),
                condition=Q(client_request_id__isnull=False),
                name="sp3_plan_request_unique",
            ),
        ]
        indexes = [
            models.Index(fields=("user", "status"), name="sp3_plan_user_status_idx"),
            models.Index(fields=("status", "next_replan_at"), name="sp3_plan_due_replan_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.title} ({self.status})"


class PlanScope(models.Model):
    """Authorized subject/sheet scope belonging to one StudyPlan."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    plan = models.ForeignKey(StudyPlan, on_delete=models.CASCADE, related_name="scopes")
    catalog_subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.PROTECT,
        related_name="plan_scopes_v3",
    )
    include_future_sheets = models.BooleanField(default=True)
    priority_order = models.PositiveSmallIntegerField(default=0)
    subject_deadline = models.DateField(null=True, blank=True)
    sheets: Any = models.ManyToManyField("content.LearningObject", blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("priority_order", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("plan", "catalog_subject"),
                name="sp3_plan_scope_subject_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.plan_id}:{self.catalog_subject_id}"


class PlanScopeExclusion(models.Model):
    """Explicit sheet exclusions (e.g. studied outside Lock-in); never implies objective mastery."""

    class Reason(models.TextChoices):
        STUDIED_EXTERNALLY = "studied_externally", "Studied outside platform"
        MANUAL_EXCLUDE = "manual_exclude", "Excluded manually"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    plan = models.ForeignKey(StudyPlan, on_delete=models.CASCADE, related_name="exclusions")
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.PROTECT,
        related_name="plan_exclusions_v3",
    )
    reason = models.CharField(
        max_length=24, choices=Reason.choices, default=Reason.STUDIED_EXTERNALLY
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("plan", "sheet"),
                name="sp3_plan_exclusion_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.plan_id}:exclude:{self.sheet_id}"


class TaskPoolItem(models.Model):
    """Shared canonical work unit across all active plans for an account."""

    class Tier(models.TextChoices):
        URGENT = "urgent", "Urgent"
        CORE = "core", "Core"
        REMEDIAL = "remedial", "Remedial"
        REVIEW = "review", "Review"
        OPTIONAL = "optional", "Optional"

    class Activity(models.TextChoices):
        READING = "reading", "Reading"
        ACTIVE_STUDY = "active_study", "Active Study"
        QUESTIONS = "questions", "Questions"
        WRITTEN = "written", "Written questions"
        COMPREHENSIVE_EXAM = "comprehensive_exam", "Comprehensive exam"
        REVIEW = "review", "Review"
        COMPANION = "companion", "Study Companion"
        MANUAL = "manual", "Manual"

    class State(models.TextChoices):
        POOL_READY = "pool_ready", "Pool ready"
        CURRICULUM_BACKLOG = "curriculum_backlog", "Curriculum backlog"
        SCHEDULED = "scheduled", "Scheduled"
        IN_PROGRESS = "in_progress", "In progress"
        COMPLETED = "completed", "Completed"
        DEFERRED = "deferred", "Deferred"
        DISMISSED = "dismissed", "Dismissed"
        REMEDIATION_CAPPED = "remediation_capped", "Remediation capped"
        ARCHIVED = "archived", "Archived"

    class EvidenceSource(models.TextChoices):
        OBJECTIVE = "objective", "Objective evidence"
        SELF_REPORTED = "self_reported", "Self reported"
        LEGACY = "legacy", "Legacy"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="task_pool_items",
    )
    canonical_key = models.CharField(max_length=240)
    tier = models.CharField(max_length=12, choices=Tier.choices, default=Tier.CORE)
    activity = models.CharField(max_length=20, choices=Activity.choices)
    title = models.CharField(max_length=180)
    catalog_subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    content_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    source_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    catalog_document = models.ForeignKey(
        "content.CatalogDocument",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    quiz_version = models.ForeignKey(
        "assessments.QuizVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    review_item = models.ForeignKey(
        "review.ReviewItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="pool_items",
    )
    edition = models.CharField(max_length=16, default="university")
    page_start = models.PositiveIntegerField(null=True, blank=True)
    page_end = models.PositiveIntegerField(null=True, blank=True)
    completed_page_end = models.PositiveIntegerField(null=True, blank=True)
    question_ids = models.JSONField(default=list, blank=True)
    question_version_ids = models.JSONField(default=dict, blank=True)
    question_source = models.CharField(max_length=16, default="", blank=True)
    bank_revision = models.PositiveIntegerField(null=True, blank=True)
    difficulty = models.CharField(max_length=12, default="medium")
    is_past_years = models.BooleanField(default=False)
    estimated_minutes = models.PositiveSmallIntegerField(default=25)
    remaining_minutes = models.PositiveSmallIntegerField(default=25)
    completed_minutes = models.PositiveSmallIntegerField(default=0)
    state = models.CharField(max_length=20, choices=State.choices, default=State.POOL_READY)
    evidence_source = models.CharField(
        max_length=16, choices=EvidenceSource.choices, default=EvidenceSource.OBJECTIVE
    )
    attempt_count = models.PositiveSmallIntegerField(default=0)
    consecutive_failures = models.PositiveSmallIntegerField(default=0)
    weak_pages = models.JSONField(default=list, blank=True)
    priority_reasons = models.JSONField(default=list, blank=True)
    dismissed_at = models.DateTimeField(null=True, blank=True)
    dismiss_reason = models.CharField(max_length=120, blank=True)
    deferred_until = models.DateField(null=True, blank=True)
    locked_by_user = models.BooleanField(default=False)
    auto_assigned = models.BooleanField(default=True)
    revision = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "canonical_key"),
                condition=~Q(state="archived"),
                name="sp3_pool_user_canonical_active_unique",
            ),
            models.CheckConstraint(
                condition=Q(estimated_minutes__gte=1, estimated_minutes__lte=480),
                name="sp3_pool_est_minutes_valid",
            ),
            models.CheckConstraint(
                condition=Q(page_start__isnull=True, page_end__isnull=True)
                | Q(
                    page_start__isnull=False,
                    page_end__isnull=False,
                    page_start__gte=1,
                    page_end__gte=F("page_start"),
                ),
                name="sp3_pool_page_range_valid",
            ),
        ]
        indexes = [
            models.Index(fields=("user", "state", "tier"), name="sp3_pool_user_state_tier_idx"),
            models.Index(fields=("user", "sheet", "activity"), name="sp3_pool_user_sheet_act_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.canonical_key} ({self.state})"


class PlanTaskLink(models.Model):
    """Many-to-many link associating a shared TaskPoolItem with one or more StudyPlans."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    plan = models.ForeignKey(StudyPlan, on_delete=models.CASCADE, related_name="task_links")
    pool_item = models.ForeignKey(TaskPoolItem, on_delete=models.CASCADE, related_name="plan_links")
    plan_deadline = models.DateField()
    is_required = models.BooleanField(default=True)
    suppressed_for_plan = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("plan", "pool_item"),
                name="sp3_plan_task_link_unique",
            )
        ]
        indexes = [
            models.Index(fields=("plan", "plan_deadline"), name="sp3_link_plan_deadline_idx")
        ]

    def __str__(self) -> str:
        return f"{self.plan_id}:{self.pool_item_id}"


class PlanRevision(models.Model):
    """Immutable schedule change record supporting future-only rollback without erasing evidence."""

    class Trigger(models.TextChoices):
        MANUAL_APPLY = "manual_apply", "Manual apply"
        AUTO_12H = "auto_12h", "Automatic 12h replan"
        AUTO_24H = "auto_24h", "Automatic 24h replan"
        AUTO_48H = "auto_48h", "Automatic 48h replan"
        WELCOME_BACK = "welcome_back", "Welcome-back rebalance"
        ROLLBACK = "rollback", "Rollback"
        ASSISTANT = "assistant", "AI assistant action"
        SETTINGS_CHANGE = "settings_change", "Settings or goal change"
        SHADOW = "shadow", "Shadow comparison"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="plan_revisions",
    )
    trigger = models.CharField(max_length=20, choices=Trigger.choices)
    reason_codes = models.JSONField(default=list, blank=True)
    diff_summary = models.JSONField(default=dict, blank=True)
    future_snapshot = models.JSONField(default=list, blank=True)
    config_version = models.ForeignKey(
        PlannerConfigVersion,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="plan_revisions",
    )
    algorithm_version = models.CharField(max_length=32, default="v3.0")
    rolled_back_from = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="rollbacks"
    )
    client_request_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "client_request_id"),
                condition=Q(client_request_id__isnull=False),
                name="sp3_revision_request_unique",
            )
        ]
        indexes = [
            models.Index(fields=("user", "-created_at"), name="sp3_revision_user_created_idx")
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.trigger}:{self.id}"


class StudentLearningProfile(models.Model):
    """Cross-semester smart student profile separating objective evidence from inferences."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        primary_key=True,
        related_name="learning_profile_v3",
    )
    u_reading = models.FloatField(default=1.0)
    u_practice = models.FloatField(default=1.0)
    u_confidence = models.FloatField(default=0.15)
    sample_counts = models.JSONField(default=dict, blank=True)
    study_hour_profile = models.JSONField(default=dict, blank=True)
    personal_sheet_difficulty = models.JSONField(default=dict, blank=True)
    last_activity_at = models.DateTimeField(null=True, blank=True)
    last_ai_analysis_at = models.DateTimeField(null=True, blank=True)
    next_ai_analysis_at = models.DateTimeField(null=True, blank=True)
    last_ai_input_fingerprint = models.CharField(max_length=64, blank=True)
    ai_opt_in = models.BooleanField(default=True)
    privacy_reset_at = models.DateTimeField(null=True, blank=True)
    retention_policy_version = models.CharField(max_length=24, default="v1")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=("next_ai_analysis_at",), name="sp3_profile_next_ai_idx"),
        ]

    def __str__(self) -> str:
        return f"profile:{self.user_id}"


class MasterySnapshot(models.Model):
    """Point-in-time separated Coverage, Mastery, Readiness (0-100), and Schedule Risk."""

    class SheetState(models.TextChoices):
        NOT_STARTED = "not_started", "Not started"
        IN_PROGRESS = "in_progress", "In progress"
        READING_DONE = "reading_done", "Reading finished"
        PRACTICE_DONE = "practice_done", "Practice finished"
        MASTERED = "mastered", "Mastered"

    class ScheduleRisk(models.TextChoices):
        ON_TRACK = "on_track", "On track"
        TIGHT = "tight", "Tight"
        AT_RISK = "at_risk", "At risk"
        CRITICAL = "critical", "Critical"

    class Confidence(models.TextChoices):
        INSUFFICIENT = "insufficient_data", "Insufficient data"
        LOW = "low", "Low"
        MEDIUM = "medium", "Medium"
        HIGH = "high", "High"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="mastery_snapshots",
    )
    catalog_subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.PROTECT,
        related_name="mastery_snapshots",
    )
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="mastery_snapshots",
    )
    sheet_state = models.CharField(
        max_length=16, choices=SheetState.choices, default=SheetState.NOT_STARTED
    )
    task_completion_pct = models.FloatField(default=0.0)
    verified_coverage_pct = models.FloatField(default=0.0)
    declared_external_pct = models.FloatField(default=0.0)
    mastery_score = models.FloatField(null=True, blank=True)
    readiness_score = models.FloatField(null=True, blank=True)
    schedule_risk = models.CharField(
        max_length=12, choices=ScheduleRisk.choices, default=ScheduleRisk.ON_TRACK
    )
    confidence = models.CharField(
        max_length=20, choices=Confidence.choices, default=Confidence.INSUFFICIENT
    )
    sample_size = models.PositiveIntegerField(default=0)
    student_level = models.CharField(max_length=12, default="average")
    breakdown = models.JSONField(default=dict, blank=True)
    model_version = models.CharField(max_length=24, default="v3.0")
    computed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-computed_at", "id")
        indexes = [
            models.Index(
                fields=("user", "catalog_subject", "-computed_at"),
                name="sp3_mastery_user_subj_idx",
            ),
            models.Index(
                fields=("user", "sheet", "-computed_at"),
                name="sp3_mastery_user_sheet_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.catalog_subject_id}:{self.sheet_state}"


class AnalysisRun(models.Model):
    """48h AI/deterministic analysis run receipt with token/latency telemetry and fallback state."""

    class Status(models.TextChoices):
        RUNNING = "running", "Running"
        SUCCEEDED = "succeeded", "Succeeded"
        FALLBACK = "fallback", "Deterministic fallback"
        FAILED = "failed", "Failed"
        SKIPPED_UNCHANGED = "skipped_unchanged", "Reused unchanged input"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="study_plan_analysis_runs",
    )
    window_key = models.CharField(max_length=64)
    input_fingerprint = models.CharField(max_length=64)
    provider = models.CharField(max_length=40, default="deterministic")
    model_name = models.CharField(max_length=80, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.RUNNING)
    fallback_used = models.BooleanField(default=False)
    prompt_tokens = models.PositiveIntegerField(default=0)
    completion_tokens = models.PositiveIntegerField(default=0)
    latency_ms = models.PositiveIntegerField(default=0)
    output_json = models.JSONField(default=dict, blank=True)
    error_code = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "window_key"),
                name="sp3_analysis_user_window_unique",
            )
        ]
        indexes = [
            models.Index(fields=("user", "status", "-created_at"), name="sp3_analysis_user_idx")
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.window_key}:{self.status}"


class StudyPlanAIBudget(models.Model):
    """Atomic site-wide daily AI budget counter (locked with select_for_update before network)."""

    day = models.DateField(primary_key=True)
    analysis_calls = models.PositiveIntegerField(default=0)
    assistant_calls = models.PositiveIntegerField(default=0)
    total_tokens = models.PositiveBigIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"ai-budget:{self.day}"


class AssistantActionLog(models.Model):
    """Audited typed assistant action with daily account quota and confirmation token binding."""

    class Status(models.TextChoices):
        PROPOSED = "proposed", "Awaiting confirmation"
        EXECUTED = "executed", "Executed"
        REJECTED = "rejected", "Rejected"
        FAILED = "failed", "Failed"
        RATE_LIMITED = "rate_limited", "Rate limited"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="study_plan_assistant_logs",
    )
    local_day = models.DateField()
    client_request_id = models.UUIDField()
    sanitized_intent = models.CharField(max_length=48)
    typed_action = models.CharField(max_length=48, blank=True)
    action_args = models.JSONField(default=dict, blank=True)
    requires_confirmation = models.BooleanField(default=False)
    confirm_token = models.CharField(max_length=64, blank=True)
    confirm_expires_at = models.DateTimeField(null=True, blank=True)
    expected_revision = models.PositiveIntegerField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PROPOSED)
    quota_charged = models.BooleanField(default=False)
    prompt_tokens = models.PositiveIntegerField(default=0)
    completion_tokens = models.PositiveIntegerField(default=0)
    latency_ms = models.PositiveIntegerField(default=0)
    result_summary = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    executed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "client_request_id"),
                name="sp3_assistant_request_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("user", "local_day", "quota_charged"),
                name="sp3_assistant_quota_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.local_day}:{self.typed_action or self.sanitized_intent}"


class PdfPageFingerprint(models.Model):
    """Per-page normalized text + content-structure fingerprint for safe PDF revision mapping."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    managed_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.CASCADE,
        related_name="page_fingerprints",
    )
    page_number = models.PositiveIntegerField()
    text_sha256 = models.CharField(max_length=64)
    visual_structure_sha256 = models.CharField(max_length=64)
    text_char_count = models.PositiveIntegerField(default=0)
    image_count = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("page_number",)
        constraints = [
            models.UniqueConstraint(
                fields=("managed_file", "page_number"),
                name="sp3_pdf_page_fp_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("managed_file", "text_sha256", "visual_structure_sha256"),
                name="sp3_pdf_fp_hash_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.managed_file_id}:p{self.page_number}"


class VersionPageMap(models.Model):
    """Verified 1-to-1 page correspondence across two versions of the same sheet edition."""

    class MatchMethod(models.TextChoices):
        EXACT_TEXT_AND_VISUAL = "exact_text_visual", "Exact text and visual structure"
        UNVERIFIED_AMBIGUOUS = "unverified_ambiguous", "Ambiguous — confirmation required"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    old_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.CASCADE,
        related_name="outgoing_page_maps",
    )
    new_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.CASCADE,
        related_name="incoming_page_maps",
    )
    edition = models.CharField(max_length=16, default="university")
    old_page = models.PositiveIntegerField()
    new_page = models.PositiveIntegerField(null=True, blank=True)
    match_method = models.CharField(
        max_length=24, choices=MatchMethod.choices, default=MatchMethod.UNVERIFIED_AMBIGUOUS
    )
    verified = models.BooleanField(default=False)
    confidence = models.FloatField(default=0.0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("old_version", "new_version", "edition", "old_page"),
                name="sp3_version_page_map_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.old_version_id}:p{self.old_page}->{self.new_page}"


class PlanPatchProposal(models.Model):
    """WP-05 StudyPlanAdapter patch proposal with confirmation token, revision fence, and rollback.

    Owned strictly inside `apps/study_plans` so `apps/intelligence` NEVER mutates
    `TaskPoolItem` or `StudyPlanItem` directly.
    """

    class Scope(models.TextChoices):
        MINOR_WITHIN_BUDGET = "minor_within_budget", "Minor within daily budget"
        MAJOR_REQUIRES_APPROVAL = "major_requires_approval", "Major (explicit approval required)"

    class PatchType(models.TextChoices):
        INJECT_RECOVERY_TASK = "inject_recovery_task", "Inject targeted recovery task"
        INJECT_PREREQUISITE_TASK = "inject_prerequisite_task", "Inject prerequisite bridge task"
        INJECT_VERIFICATION_CHECK = "inject_verification_check", "Inject unseen verification check"
        PROMOTE_REVIEW = "promote_review", "Promote preventive review"
        REBALANCE_WITHIN_BUDGET = "rebalance_within_budget", "Rebalance within budget"

    class Status(models.TextChoices):
        PROPOSED = "proposed", "Proposed"
        APPLIED = "applied", "Applied"
        REJECTED = "rejected", "Rejected"
        ROLLED_BACK = "rolled_back", "Rolled back"
        EXPIRED = "expired", "Expired"
        CANCELLED = "cancelled", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="plan_patch_proposals",
    )
    plan = models.ForeignKey(
        StudyPlan,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="patch_proposals",
    )
    source_intervention_id = models.UUIDField(null=True, blank=True, db_index=True)
    patch_scope = models.CharField(
        max_length=28, choices=Scope.choices, default=Scope.MINOR_WITHIN_BUDGET
    )
    patch_type = models.CharField(
        max_length=32, choices=PatchType.choices, default=PatchType.INJECT_RECOVERY_TASK
    )
    status = models.CharField(
        max_length=16, choices=Status.choices, default=Status.PROPOSED, db_index=True
    )
    confirm_token = models.CharField(max_length=64, blank=True, default="", db_index=True)
    confirm_expires_at = models.DateTimeField(null=True, blank=True)
    expected_revision = models.PositiveIntegerField(default=1)
    proposed_operations = models.JSONField(default=list, blank=True)
    summary_en = models.TextField(blank=True, default="")
    summary_ar = models.TextField(blank=True, default="")
    estimated_minutes_delta = models.SmallIntegerField(default=0)
    before_revision = models.ForeignKey(
        PlanRevision,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="patch_proposals_before",
    )
    applied_revision = models.ForeignKey(
        PlanRevision,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="patch_proposals_applied",
    )
    rollback_revision = models.ForeignKey(
        PlanRevision,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="patch_proposals_rolled_back",
    )
    created_task_pool_ids = models.JSONField(default=list, blank=True)
    client_request_id = models.UUIDField(null=True, blank=True)
    applied_at = models.DateTimeField(null=True, blank=True)
    rolled_back_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "client_request_id"),
                condition=Q(client_request_id__isnull=False),
                name="sp3_patch_proposal_req_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("user", "status", "-created_at"),
                name="sp3_patch_user_status_idx",
            )
        ]

    def __str__(self) -> str:
        return f"PlanPatchProposal({self.user_id}, {self.patch_type}, {self.status})"


class PageLearningEvidence(models.Model):
    """Per-page learning dimensions strictly scoped to (user, version, file, edition, page).

    Maintains independent dimensions so a failed assessment never erases valid reading
    coverage, and page coverage never transfers across editions or unverified versions.
    """

    class ReadingSource(models.TextChoices):
        NONE = "", "Not recorded"
        AUTOMATIC = "automatic", "Automatic reading tracking"
        ACTIVE_STUDY = "active_study", "Active Study evidence"
        VERSION_MAPPED = "version_mapped", "Verified version page map"
        SELF_REPORTED = "self_reported", "Self-reported fallback"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="page_learning_evidence",
    )
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.CASCADE,
        related_name="page_learning_evidence",
    )
    catalog_subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="page_learning_evidence",
    )
    content_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.CASCADE,
        related_name="page_learning_evidence",
    )
    source_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.CASCADE,
        related_name="page_learning_evidence",
    )
    edition = models.CharField(max_length=16, default="university")
    physical_page = models.PositiveIntegerField()
    logical_page_label = models.CharField(max_length=32, blank=True, default="")
    bank_revision = models.PositiveIntegerField(null=True, blank=True)
    difficulty = models.CharField(max_length=16, blank=True, default="")

    # Dimension 1: Reading coverage
    reading_covered = models.BooleanField(default=False)
    reading_covered_at = models.DateTimeField(null=True, blank=True)
    reading_active_seconds = models.PositiveIntegerField(default=0)
    reading_interaction_count = models.PositiveIntegerField(default=0)
    reading_sessions_count = models.PositiveIntegerField(default=0)
    reading_source = models.CharField(
        max_length=20,
        choices=ReadingSource.choices,
        default=ReadingSource.NONE,
        blank=True,
    )

    # Dimension 2: Assessment attempted & passed
    assessment_attempted = models.BooleanField(default=False)
    assessment_attempts_count = models.PositiveIntegerField(default=0)
    assessment_correct_count = models.PositiveIntegerField(default=0)
    assessment_passed = models.BooleanField(default=False)
    assessment_passed_at = models.DateTimeField(null=True, blank=True)

    # Dimension 3: Mastery established
    mastery_established = models.BooleanField(default=False)
    mastery_established_at = models.DateTimeField(null=True, blank=True)

    # Dimension 4: Review / remediation required
    review_required = models.BooleanField(default=False)
    review_required_reason = models.CharField(max_length=48, blank=True, default="")

    last_tracked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("physical_page",)
        constraints = [
            models.UniqueConstraint(
                fields=("user", "content_version", "source_file", "edition", "physical_page"),
                name="sp3_page_evidence_unique",
            ),
            models.CheckConstraint(
                condition=Q(physical_page__gte=1),
                name="sp3_page_evidence_page_gte_1",
            ),
        ]
        indexes = [
            models.Index(
                fields=("user", "content_version", "edition", "reading_covered"),
                name="sp3_page_ev_ver_cov_idx",
            ),
            models.Index(
                fields=("user", "sheet", "edition"),
                name="sp3_page_ev_sheet_ed_idx",
            ),
            models.Index(
                fields=("user", "review_required"),
                name="sp3_page_ev_review_idx",
            ),
        ]

    def __str__(self) -> str:
        return (
            f"PageLearningEvidence({self.user_id}, {self.content_version_id}, "
            f"{self.edition}:p{self.physical_page}, {self.learning_state})"
        )

    @property
    def learning_state(self) -> str:
        """Primary derived summary state without erasing underlying independent dimensions."""
        if self.review_required:
            return "review_required"
        if self.mastery_established:
            return "mastery_established"
        if self.assessment_passed:
            return "assessment_passed"
        if self.assessment_attempted:
            return "assessment_attempted"
        if self.reading_covered:
            return "reading_covered"
        return "not_studied"


class StudyActivitySlice(models.Model):
    """Idempotent, overlap-deduplicated ledger of observed and reconciled study activity.

    Captures scheduled progress, additional study beyond today's plan, early future task
    completion, repeated practice, and eligible outside-plan study without double-counting
    overlapping time across devices, tabs, or split-screen panes.
    """

    class Activity(models.TextChoices):
        READING = "reading", "Normal reading"
        ACTIVE_READING = "active_reading", "Active reading"
        ACTIVE_STUDY = "active_study", "Active Study"
        QUESTIONS = "questions", "Questions"
        WRITTEN = "written", "Written questions"
        COMPREHENSIVE_EXAM = "comprehensive_exam", "Final / comprehensive exam"
        REVIEW = "review", "Daily review"
        WEEKLY_RECALL = "weekly_recall", "Weekly recall"
        FOCUS = "focus", "Focus / Pomodoro session"

    class Classification(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled daily plan"
        ADDITIONAL = "additional", "Additional study beyond daily plan"
        EARLY_FUTURE = "early_future", "Future task completed early"
        REPEATED_PRACTICE = "repeated_practice", "Repeated practice"
        OUTSIDE_PLAN = "outside_plan", "Eligible material outside active plan"

    class Provenance(models.TextChoices):
        LIVE = "live", "Live"
        OFFLINE_REPLAY = "offline_replay", "Offline replay"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="study_activity_slices",
    )
    client_event_id = models.UUIDField()
    device_id = models.CharField(max_length=64, blank=True, default="")
    session_id = models.UUIDField(null=True, blank=True)
    activity = models.CharField(max_length=24, choices=Activity.choices, default=Activity.READING)
    classification = models.CharField(
        max_length=24,
        choices=Classification.choices,
        default=Classification.SCHEDULED,
    )
    provenance = models.CharField(
        max_length=16,
        choices=Provenance.choices,
        default=Provenance.LIVE,
    )

    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="study_activity_slices",
    )
    catalog_subject = models.ForeignKey(
        "content.CatalogSubject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="study_activity_slices",
    )
    content_version = models.ForeignKey(
        "content.LearningObjectVersion",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="study_activity_slices",
    )
    source_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="study_activity_slices",
    )
    catalog_document = models.ForeignKey(
        "content.CatalogDocument",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="study_activity_slices",
    )
    edition = models.CharField(max_length=16, blank=True, default="university")

    physical_pages = models.JSONField(default=list, blank=True)
    qualified_pages = models.JSONField(default=list, blank=True)
    logical_page_labels = models.JSONField(default=dict, blank=True)

    started_at = models.DateTimeField()
    ended_at = models.DateTimeField()
    reported_active_seconds = models.PositiveIntegerField(default=0)
    credited_active_seconds = models.PositiveIntegerField(default=0)
    occurred_on = models.DateField()

    completed_task_ids = models.JSONField(default=list, blank=True)
    updated_task_ids = models.JSONField(default=list, blank=True)
    additional_pages_count = models.PositiveIntegerField(default=0)
    replan_queued = models.BooleanField(default=False)
    xp_awarded = models.PositiveSmallIntegerField(default=0)
    feedback = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-ended_at", "-created_at")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "client_event_id"),
                name="sp3_activity_slice_event_unique",
            ),
            models.CheckConstraint(
                condition=Q(ended_at__gte=F("started_at")),
                name="sp3_activity_slice_window_valid",
            ),
            models.CheckConstraint(
                condition=Q(xp_awarded=0),
                name="sp3_activity_slice_zero_xp",
            ),
        ]
        indexes = [
            models.Index(
                fields=("user", "occurred_on", "classification"),
                name="sp3_slice_user_day_cls_idx",
            ),
            models.Index(
                fields=("user", "started_at", "ended_at"),
                name="sp3_slice_user_window_idx",
            ),
            models.Index(
                fields=("user", "activity", "occurred_on"),
                name="sp3_slice_user_act_day_idx",
            ),
        ]

    def __str__(self) -> str:
        return (
            f"StudyActivitySlice({self.user_id}, {self.activity}, "
            f"{self.classification}, {self.credited_active_seconds}s)"
        )
