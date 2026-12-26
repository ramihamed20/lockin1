import secrets
import uuid
from datetime import datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import F, Q
from django.utils import timezone


def focus_team_invite_code() -> str:
    """Six digits; the database uniqueness constraint resolves collisions."""
    return f"{secrets.randbelow(900_000) + 100_000:06d}"


def focus_invite_expiry() -> "datetime":
    return timezone.now() + timedelta(days=1)


class FocusTeam(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80)
    image = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="focus_team_images",
    )
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="owned_focus_teams"
    )
    invite_code = models.CharField(
        max_length=12, unique=True, db_index=True, default=focus_team_invite_code
    )
    max_members = models.PositiveSmallIntegerField(default=8)
    cohort = models.ForeignKey(
        "education.StudentCohort",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="focus_teams",
    )
    joining_locked = models.BooleanField(default=False)
    invite_expires_at = models.DateTimeField(default=focus_invite_expiry)
    closed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at", "name")

    def __str__(self) -> str:
        return self.name

    def clean(self) -> None:
        super().clean()
        self.name = self.name.strip()
        if not self.name:
            raise ValidationError({"name": "A team name is required."})


class FocusTeamMembership(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        MEMBER = "member", "Member"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team = models.ForeignKey(FocusTeam, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="focus_team_memberships"
    )
    role = models.CharField(max_length=12, choices=Role.choices, default=Role.MEMBER)
    anonymous = models.BooleanField(default=False)
    anonymous_alias = models.CharField(max_length=32, blank=True)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("joined_at", "id")
        constraints = [
            models.UniqueConstraint(fields=("team", "user"), name="focus_team_member_unique")
        ]

    def __str__(self) -> str:
        return f"{self.team_id}:{self.user_id}"


class FocusTeamMessage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team = models.ForeignKey(FocusTeam, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="focus_team_messages"
    )
    body = models.CharField(max_length=1000)
    author_alias = models.CharField(max_length=32, blank=True)
    author_membership_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("created_at", "id")
        indexes = [models.Index(fields=("team", "-created_at"), name="focus_team_message_idx")]

    def __str__(self) -> str:
        return f"{self.team_id}:{self.author_id}:{self.created_at.isoformat()}"

    def clean(self) -> None:
        super().clean()
        self.body = self.body.strip()
        if not self.body:
            raise ValidationError({"body": "A message is required."})


class FocusSession(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        PAUSED = "paused", "Paused"
        ON_BREAK = "on_break", "On break"
        COMPLETED = "completed", "Completed"
        ABANDONED = "abandoned", "Abandoned"

    class SessionType(models.TextChoices):
        TIMED = "timed", "Timed"
        OPEN_ENDED = "open_ended", "Open ended"
        MATERIAL = "material", "Material based"
        TASK = "task", "Task based"

    class ContextType(models.TextChoices):
        INDEPENDENT = "independent", "Independent"
        STUDY = "study", "Study"
        QUIZ = "quiz", "Quiz"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="focus_sessions"
    )
    context_type = models.CharField(
        max_length=16, choices=ContextType.choices, default=ContextType.INDEPENDENT
    )
    context_id = models.UUIDField(null=True, blank=True)
    client_instance_id = models.UUIDField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    started_at = models.DateTimeField(default=timezone.now)
    last_activity_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    planned_duration_seconds = models.PositiveIntegerField(null=True, blank=True)
    break_duration_seconds = models.PositiveIntegerField(null=True, blank=True)
    session_type = models.CharField(
        max_length=16, choices=SessionType.choices, default=SessionType.TIMED
    )
    team_name = models.CharField(max_length=80, blank=True)
    anonymous = models.BooleanField(default=False)
    lock_in_live = models.BooleanField(default=False)
    experience_version = models.PositiveSmallIntegerField(default=1)
    deadline_at = models.DateTimeField(null=True, blank=True, db_index=True)
    study_metadata = models.JSONField(default=dict, blank=True)
    team = models.ForeignKey(
        FocusTeam,
        on_delete=models.SET_NULL,
        related_name="sessions",
        null=True,
        blank=True,
    )
    goal = models.CharField(max_length=280, blank=True)
    topic = models.CharField(max_length=280, blank=True)
    active_duration_seconds = models.PositiveIntegerField(default=0)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-started_at",)
        indexes = [
            models.Index(fields=("user", "-started_at"), name="focus_user_started_idx"),
            models.Index(fields=("status", "-started_at"), name="focus_status_started_idx"),
            models.Index(
                fields=("user", "status", "-last_activity_at"),
                name="focus_user_activity_idx",
            ),
            models.Index(
                fields=("user", "-ended_at"),
                condition=Q(status="completed"),
                name="focus_user_completed_ended_idx",
            ),
            models.Index(
                fields=("-ended_at",),
                condition=Q(status="completed"),
                name="focus_completed_ended_idx",
            ),
            models.Index(
                fields=("team", "status", "-ended_at"),
                name="focus_team_status_ended_idx",
            ),
        ]

        constraints = [
            models.UniqueConstraint(
                fields=("user", "client_instance_id"),
                condition=Q(client_instance_id__isnull=False),
                name="focus_user_client_instance_unique",
            ),
            models.CheckConstraint(
                condition=(
                    Q(context_type="independent", context_id__isnull=True)
                    | (~Q(context_type="independent") & Q(context_id__isnull=False))
                ),
                name="focus_context_reference_valid",
            ),
            models.CheckConstraint(
                condition=Q(ended_at__isnull=True) | Q(ended_at__gte=F("started_at")),
                name="focus_end_after_start",
            ),
            models.CheckConstraint(
                condition=(
                    Q(status__in=("active", "paused", "on_break"), ended_at__isnull=True)
                    | Q(status__in=("completed", "abandoned"), ended_at__isnull=False)
                ),
                name="focus_status_end_consistent",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.started_at.isoformat()}"

    def clean(self) -> None:
        super().clean()
        if self.context_type == self.ContextType.INDEPENDENT and self.context_id is not None:
            raise ValidationError({"context_id": "Independent sessions cannot have context_id."})
        if self.context_type != self.ContextType.INDEPENDENT and self.context_id is None:
            raise ValidationError({"context_id": "Study and quiz sessions require context_id."})


class FocusSessionParticipant(models.Model):
    class Presence(models.TextChoices):
        FOCUSED = "focused", "Focused"
        BREAK = "break", "Break"
        AWAY = "away", "Away"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(FocusSession, on_delete=models.CASCADE, related_name="participants")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="lock_in_participations"
    )
    presence = models.CharField(max_length=8, choices=Presence.choices, default=Presence.AWAY)
    joined_at = models.DateTimeField(default=timezone.now)
    left_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(default=timezone.now)
    break_started_at = models.DateTimeField(null=True, blank=True)
    break_seconds = models.PositiveIntegerField(default=0)
    active_microseconds = models.PositiveBigIntegerField(default=0)
    active_since = models.DateTimeField(null=True, blank=True)
    credited_at = models.DateTimeField(null=True, blank=True)
    private_note = models.TextField(blank=True)
    note_revision = models.PositiveIntegerField(default=1)
    goal_pages = models.PositiveIntegerField(null=True, blank=True)
    completed_pages = models.PositiveIntegerField(default=0)
    goal_revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("session", "user"), name="focus_session_participant_unique"
            ),
            models.CheckConstraint(
                condition=(
                    Q(goal_pages__isnull=True, completed_pages=0)
                    | Q(
                        goal_pages__isnull=False,
                        goal_pages__gte=1,
                        goal_pages__lte=10_000,
                        completed_pages__lte=F("goal_pages"),
                    )
                ),
                name="focus_participant_goal_valid",
            ),
        ]
        indexes = [models.Index(fields=("user", "left_at"), name="focus_participant_user_idx")]

    def __str__(self) -> str:
        return f"{self.session_id}:{self.user_id}:{self.presence}"


class FocusSessionActivity(models.Model):
    class ActivityType(models.TextChoices):
        STARTED = "started", "Started"
        PAUSED = "paused", "Paused"
        RESUMED = "resumed", "Resumed"
        BREAK_STARTED = "break_started", "Break started"
        BREAK_ENDED = "break_ended", "Break ended"
        COMPLETED = "completed", "Completed"
        ABANDONED = "abandoned", "Abandoned"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(FocusSession, on_delete=models.CASCADE, related_name="timeline")
    sequence = models.PositiveIntegerField()
    activity_type = models.CharField(max_length=16, choices=ActivityType.choices)
    occurred_at = models.DateTimeField(default=timezone.now)
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ("sequence",)
        constraints = [
            models.UniqueConstraint(
                fields=("session", "sequence"), name="focus_timeline_sequence_unique"
            )
        ]
        indexes = [models.Index(fields=("session", "occurred_at"), name="focus_timeline_time_idx")]

    def __str__(self) -> str:
        return f"{self.session_id}:{self.sequence}:{self.activity_type}"


class FocusSessionNote(models.Model):
    """The latest durable session note. Its revision makes autosave conflict-safe."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.OneToOneField(
        FocusSession, on_delete=models.CASCADE, related_name="session_note"
    )
    body = models.TextField(blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.session_id}:{self.revision}"


class FocusSessionTask(models.Model):
    """A small, user-owned task list kept with a Focus session."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(FocusSession, on_delete=models.CASCADE, related_name="tasks")
    client_task_id = models.UUIDField(null=True, blank=True)
    title = models.CharField(max_length=280)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("session", "client_task_id"),
                condition=Q(client_task_id__isnull=False),
                name="focus_session_client_task_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.session_id}:{self.title}"


class ActiveStudyRun(models.Model):
    """Server-owned progress for both legacy catalog and managed-sheet Active Study."""

    class Difficulty(models.TextChoices):
        EASY = "easy", "Easy"
        MEDIUM = "medium", "Medium"
        HARD = "hard", "Hard"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        COMPLETED = "completed", "Completed"
        ABANDONED = "abandoned", "Abandoned"

    class Stage(models.TextChoices):
        READING = "reading", "Reading"
        CHECKPOINT = "checkpoint", "Checkpoint"
        CHECKPOINT_RESULT = "checkpoint_result", "Checkpoint result"
        FINAL = "final", "Final exam"
        FINAL_RESULT = "final_result", "Final exam result"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="active_study_runs"
    )
    # Managed-sheet runtime.  The nullable legacy fields below are intentionally
    # retained for the pre-existing catalogue experiment and its saved runs.
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="active_study_runs",
    )
    pilot_route = models.ForeignKey(
        "content.LearnFromOthersRoute",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
    )
    material_slug = models.SlugField(max_length=80)
    sheet_slug = models.SlugField(max_length=80)
    # Page numbers belong to one PDF, so reading position and unlocked pages
    # are per edition. Completion XP is keyed by sheet and difficulty, so it
    # is still earned once however many editions a student opens.
    edition = models.CharField(max_length=16, default="university")
    difficulty = models.CharField(max_length=12, choices=Difficulty.choices)
    study_mode = models.CharField(
        max_length=12,
        default="standard",
        choices=(("standard", "Standard"), ("custom", "Custom"), ("pomodoro", "Pomodoro")),
    )
    page_count = models.PositiveIntegerField()
    unlocked_pages = models.PositiveIntegerField(default=3)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    last_score = models.PositiveIntegerField(null=True, blank=True)
    last_outcome = models.CharField(max_length=24, blank=True)
    checkpoint_attempts = models.PositiveIntegerField(default=0)
    final_attempts = models.PositiveIntegerField(default=0)
    xp_awarded = models.PositiveIntegerField(default=0)
    current_part = models.PositiveSmallIntegerField(default=1)
    stage = models.CharField(max_length=24, choices=Stage.choices, default=Stage.READING)
    completed_parts = models.JSONField(default=list)
    plan_signature = models.JSONField(default=dict)
    planning_source = models.JSONField(default=dict, blank=True)
    # The Pomodoro countdown as the student's last device left it, so another
    # device resumes the same minute. Timing only: progress stays above.
    pomodoro_clock = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at",)
        indexes = [
            models.Index(
                fields=("user", "material_slug", "sheet_slug", "status", "-updated_at"),
                name="focus_active_study_idx",
            ),
            models.Index(
                fields=("user", "sheet", "difficulty", "status", "-updated_at"),
                name="focus_active_sheet_idx",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(page_count__gte=1), name="active_study_page_count_positive"
            ),
            models.CheckConstraint(
                condition=Q(unlocked_pages__gte=1), name="active_study_unlocked_positive"
            ),
            # One live run per sheet and difficulty, enforced by the database.
            #
            # ``start`` used to read with ``select_for_update()`` and create when
            # it found nothing, but a row that does not exist cannot be locked:
            # two concurrent starts -- a double tap, or a client retrying after a
            # timeout on a slow connection -- both found nothing and both
            # inserted. Progress then split across two runs, and the reader saw
            # it go backwards, because ``availability`` reports the most recently
            # updated one while the client holds the other.
            #
            # Legacy catalogue runs carry ``sheet=NULL`` and PostgreSQL treats
            # NULLs as distinct, so they are untouched by this.
            models.UniqueConstraint(
                fields=("user", "sheet", "difficulty", "edition", "study_mode"),
                condition=Q(status="active", pilot_route__isnull=True),
                name="active_study_one_active_run_per_sheet",
            ),
            models.UniqueConstraint(
                fields=("user", "sheet", "difficulty", "edition", "study_mode", "pilot_route"),
                condition=Q(status="active", pilot_route__isnull=False),
                name="active_study_one_pilot_run_per_sheet",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.sheet_id or self.sheet_slug}:{self.difficulty}"


class ActiveStudyAttempt(models.Model):
    """Immutable scoring evidence for one checkpoint or final exam attempt."""

    class Kind(models.TextChoices):
        CHECKPOINT = "checkpoint", "Checkpoint"
        FINAL = "final", "Final exam"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.ForeignKey(ActiveStudyRun, on_delete=models.CASCADE, related_name="attempts")
    kind = models.CharField(max_length=16, choices=Kind.choices)
    part_number = models.PositiveSmallIntegerField(null=True, blank=True)
    number = models.PositiveSmallIntegerField()
    score = models.PositiveSmallIntegerField(null=True, blank=True)
    total = models.PositiveSmallIntegerField()
    passed = models.BooleanField(null=True, blank=True)
    continued_anyway = models.BooleanField(default=False)
    bank_version = models.ForeignKey(
        "content.ActiveStudyBankVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="attempts",
    )
    source_evidence = models.JSONField(default=dict, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("number", "created_at")
        constraints = [
            models.UniqueConstraint(
                fields=("run", "kind", "part_number", "number"),
                name="focus_active_attempt_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("run", "-submitted_at"),
                condition=Q(submitted_at__isnull=False),
                name="focus_active_att_run_sub_idx",
            ),
            models.Index(
                fields=("kind", "-submitted_at"),
                condition=Q(submitted_at__isnull=False),
                name="focus_active_att_kind_sub_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.run_id}:{self.kind}:{self.part_number or 'final'}:{self.number}"


class ActiveStudyAnswer(models.Model):
    """One server-scored answer; the unique scope prevents answer rewrites."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    attempt = models.ForeignKey(
        ActiveStudyAttempt, on_delete=models.CASCADE, related_name="answers"
    )
    question_position = models.PositiveSmallIntegerField()
    question_uid = models.CharField(max_length=160, blank=True, default="")
    question_snapshot = models.JSONField(default=dict, blank=True)
    selected_answer = models.CharField(max_length=1)
    was_correct = models.BooleanField()
    answered_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("question_position",)
        constraints = [
            models.UniqueConstraint(
                fields=("attempt", "question_position"), name="focus_active_answer_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.attempt_id}:{self.question_position}"


class FocusWorkspaceSnapshot(models.Model):
    class Sidebar(models.TextChoices):
        CLOSED = "closed", "Closed"
        THUMBNAILS = "thumbnails", "Thumbnails"
        NOTES = "notes", "Notes"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.OneToOneField(
        FocusSession,
        on_delete=models.CASCADE,
        related_name="workspace",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="focus_workspaces",
    )
    document_id = models.UUIDField()
    document_version_id = models.UUIDField()
    file_id = models.UUIDField()
    current_page = models.PositiveIntegerField(default=1)
    page_count = models.PositiveIntegerField(null=True, blank=True)
    zoom = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("1.00"))
    sidebar = models.CharField(
        max_length=16,
        choices=Sidebar.choices,
        default=Sidebar.CLOSED,
    )
    active_tool = models.CharField(max_length=32, blank=True)
    layout = models.JSONField(default=dict, blank=True)
    open_tabs = models.JSONField(default=list, blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at",)
        indexes = [
            models.Index(
                fields=("user", "document_version_id", "-updated_at"),
                name="focus_workspace_restore_idx",
            ),
            # Restores are looked up per document now, because one version
            # publishes two editions and each of their summaries.
            models.Index(
                fields=("user", "document_id", "-updated_at"),
                name="focus_workspace_doc_idx",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(current_page__gte=1),
                name="focus_workspace_page_positive",
            ),
            models.CheckConstraint(
                condition=Q(page_count__isnull=True) | Q(page_count__gte=1),
                name="focus_workspace_page_count_positive",
            ),
            models.CheckConstraint(
                condition=Q(zoom__gte=Decimal("0.50")) & Q(zoom__lte=Decimal("4.00")),
                name="focus_workspace_zoom_range",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.document_version_id}:{self.revision}"


class FocusAnnotationCollection(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="focus_annotation_collections",
    )
    document_id = models.UUIDField()
    # The logical LearningObject id is the durable annotation owner. The
    # version id below is retained only as the most recent PDF anchor.
    document_version_id = models.UUIDField()
    version_changed_at = models.DateTimeField(null=True, blank=True)
    merged_into = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="merged_annotation_collections",
    )
    revision = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("user", "document_id"),
                condition=Q(merged_into__isnull=True),
                name="focus_annotation_collection_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("user", "document_id"),
                name="focus_annotation_owner_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.document_id}:{self.revision}"


class FocusAnnotation(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    collection = models.ForeignKey(
        FocusAnnotationCollection,
        on_delete=models.CASCADE,
        related_name="annotations",
    )
    page_number = models.PositiveIntegerField()
    tool = models.CharField(max_length=32)
    layer_key = models.CharField(max_length=64, default="personal")
    bounds = models.JSONField(default=dict)
    payload = models.JSONField(default=dict)
    color = models.CharField(max_length=16)
    thickness = models.DecimalField(max_digits=6, decimal_places=2)
    opacity = models.DecimalField(max_digits=4, decimal_places=3)
    revision = models.PositiveBigIntegerField(default=1)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("page_number", "created_at", "id")
        indexes = [
            models.Index(
                fields=("collection", "page_number", "deleted_at"),
                name="focus_annotation_page_idx",
            ),
            models.Index(
                fields=("collection", "updated_at"),
                name="focus_annotation_sync_idx",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(page_number__gte=1),
                name="focus_annotation_page_positive",
            ),
            models.CheckConstraint(
                condition=Q(thickness__gt=Decimal("0")) & Q(thickness__lte=Decimal("64")),
                name="focus_annotation_thickness_range",
            ),
            models.CheckConstraint(
                condition=Q(opacity__gte=Decimal("0")) & Q(opacity__lte=Decimal("1")),
                name="focus_annotation_opacity_range",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.collection_id}:{self.page_number}:{self.tool}:{self.id}"


class FocusSyncReceipt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    collection = models.ForeignKey(
        FocusAnnotationCollection,
        on_delete=models.CASCADE,
        related_name="sync_receipts",
    )
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="focus_sync_receipts",
    )
    idempotency_key = models.UUIDField()
    request_digest = models.CharField(max_length=64)
    response_payload = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("collection", "idempotency_key"),
                name="focus_sync_receipt_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("collection", "-created_at"),
                name="focus_sync_receipt_time_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.collection_id}:{self.idempotency_key}"


class LofiScene(models.Model):
    """One administrator-managed Lo-Fi scene for the Paper Workspace player.

    A scene stores one short clip, exactly as uploaded; the player loops it on
    the client for as long as a study session runs, so nothing longer is ever
    rendered or stored. Students see enabled scenes in ``position`` order and
    may pick any of them; with none enabled the player keeps its built-in lofi
    scene. The focal point keeps the important part of the frame in view when
    the player crops it to a different shape (``object-fit: cover``).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=80)
    media_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.PROTECT,
        related_name="+",
    )
    cover_file = models.ForeignKey(
        "files.ManagedFile",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    enabled = models.BooleanField(default=True)
    position = models.PositiveIntegerField(default=0)
    focal_x = models.PositiveSmallIntegerField(default=50)
    focal_y = models.PositiveSmallIntegerField(default=50)
    revision = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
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
        ordering = ("position", "created_at")
        constraints = [
            models.CheckConstraint(
                condition=Q(focal_x__lte=100) & Q(focal_y__lte=100),
                name="focus_lofi_scene_focal_range",
            ),
        ]

    def __str__(self) -> str:
        return self.title


from .rescue_models import RescueMutationReceipt, RescueSession  # noqa: E402, F401


class FocusInviteWindow(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    started_at = models.DateTimeField(default=timezone.now)
    attempts = models.PositiveSmallIntegerField(default=0)

    def __str__(self) -> str:
        return str(self.user_id)


class FocusTeamInvitation(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team = models.ForeignKey(FocusTeam, on_delete=models.CASCADE, related_name="direct_invitations")
    sender = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sent_focus_invitations"
    )
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="focus_invitations"
    )
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    expires_at = models.DateTimeField(default=focus_invite_expiry)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("team", "recipient"), name="focus_team_recipient_invite_unique"
            ),
            models.CheckConstraint(
                condition=~models.Q(sender=models.F("recipient")), name="focus_team_invite_not_self"
            ),
        ]
        indexes = [
            models.Index(
                fields=("recipient", "status", "expires_at"), name="focus_invite_recip_stat_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.team_id}:{self.recipient_id}:{self.status}"
