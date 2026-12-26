import uuid

from django.conf import settings
from django.db import models

from apps.education.models import EducationNode


class Question(models.Model):
    class WorkflowStatus(models.TextChoices):
        DRAFT = "draft", "Draft"
        IN_REVIEW = "in_review", "In review"
        PUBLISHED = "published", "Published"
        REJECTED = "rejected", "Rejected"
        RETIRED = "retired", "Retired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="owned_questions",
    )
    import_batch = models.ForeignKey(
        "QuestionImportBatch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="questions",
    )
    current_version = models.ForeignKey(
        "QuestionVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="current_for",
    )
    published_version = models.ForeignKey(
        "QuestionVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="published_for",
    )
    workflow_status = models.CharField(
        max_length=16,
        choices=WorkflowStatus.choices,
        default=WorkflowStatus.DRAFT,
    )
    review_note = models.TextField(blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    published_at = models.DateTimeField(null=True, blank=True)
    retired_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at", "id")
        indexes = [
            models.Index(
                fields=("owner", "workflow_status", "-updated_at"),
                name="question_owner_flow_idx",
            ),
            models.Index(
                fields=("workflow_status", "-published_at"),
                name="question_publication_idx",
            ),
        ]

    def __str__(self) -> str:
        version = self.current_version
        return version.prompt[:80] if version is not None else str(self.id)


class QuestionVersion(models.Model):
    class QuestionType(models.TextChoices):
        SINGLE_CHOICE = "single_choice", "Single choice"
        TRUE_FALSE = "true_false", "True or false"
        COMPLETION_CHOICE = "completion_choice", "Completion from choices"
        MULTIPLE_SELECT = "multiple_select", "Multiple select"

    class Difficulty(models.TextChoices):
        EASY = "easy", "Easy"
        MEDIUM = "medium", "Medium"
        HARD = "hard", "Hard"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    question = models.ForeignKey(Question, on_delete=models.PROTECT, related_name="versions")
    version_number = models.PositiveIntegerField()
    academic_node = models.ForeignKey(
        EducationNode,
        on_delete=models.PROTECT,
        related_name="question_versions",
    )
    source_learning_object = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="question_versions",
    )
    question_type = models.CharField(max_length=24, choices=QuestionType.choices)
    prompt = models.TextField()
    explanation = models.TextField(blank=True)
    topic = models.CharField(max_length=220, blank=True)
    source_page = models.PositiveIntegerField(null=True, blank=True)
    difficulty = models.CharField(
        max_length=12,
        choices=Difficulty.choices,
        default=Difficulty.MEDIUM,
    )

    class SourceKind(models.TextChoices):
        AI_SHEET = "ai-sheet", "AI sheet questions"
        EXAM = "exam", "Past exam questions"
        LAB = "lab", "Lab questions"
        OTHER = "other", "Other"

    language = models.CharField(max_length=12, default="en")
    source_kind = models.CharField(
        max_length=16,
        choices=SourceKind.choices,
        default=SourceKind.AI_SHEET,
    )
    metadata = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_question_versions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version_number",)
        constraints = [
            models.UniqueConstraint(
                fields=("question", "version_number"),
                name="question_version_number_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("academic_node", "difficulty", "question_type"),
                name="question_scope_filter_idx",
            ),
            models.Index(
                fields=("source_learning_object", "question_type"),
                name="question_sheet_type_idx",
            ),
            models.Index(
                fields=("source_learning_object", "source_kind", "difficulty", "id"),
                name="qver_sampler_strat_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.question_id}:v{self.version_number}"

    def save(self, *args: object, **kwargs: object) -> None:
        meta_source = str((self.metadata or {}).get("source") or "").strip().lower()
        if meta_source in {c.value for c in self.SourceKind}:
            self.source_kind = meta_source
        super().save(*args, **kwargs)  # type: ignore[arg-type]


class QuestionOption(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version = models.ForeignKey(
        QuestionVersion,
        on_delete=models.PROTECT,
        related_name="options",
    )
    text = models.TextField()
    position = models.PositiveSmallIntegerField()
    is_correct = models.BooleanField(default=False)

    class Meta:
        ordering = ("position", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("version", "position"),
                name="question_option_position_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.version_id}:{self.position}"


class QuestionImportBatch(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Imported as draft"
        PUBLISHED = "published", "Imported and published"
        UNDONE = "undone", "Undone"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="question_import_batches",
    )
    academic_node = models.ForeignKey(
        EducationNode,
        on_delete=models.PROTECT,
        related_name="question_import_batches",
    )
    sheet = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.PROTECT,
        related_name="question_import_batches",
    )
    schema_version = models.CharField(max_length=40)
    status = models.CharField(max_length=16, choices=Status.choices)
    question_count = models.PositiveIntegerField()
    type_counts = models.JSONField(default=dict)
    warnings = models.JSONField(default=list, blank=True)
    undone_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="undone_question_import_batches",
    )
    undone_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=("sheet", "-created_at"), name="question_import_sheet_idx"),
            models.Index(fields=("status", "-created_at"), name="question_import_status_idx"),
        ]

    def __str__(self) -> str:
        return f"question_import_{self.id}"


class QuestionAnswer(models.Model):
    """A student's one answer to a published question.

    One row per student and question, enforced by the database, so the answer
    is locked the moment it is recorded: a retry, a refresh or a second tab
    reads this row back instead of grading again. The XP it earned is kept here
    as a receipt; the authoritative award is the ``XpTransaction`` it caused.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="question_answers",
    )
    question = models.ForeignKey(Question, on_delete=models.PROTECT, related_name="answers")
    version = models.ForeignKey(QuestionVersion, on_delete=models.PROTECT, related_name="answers")
    selected_option_ids = models.JSONField(default=list)
    is_correct = models.BooleanField()
    xp_awarded = models.PositiveSmallIntegerField(default=0)
    answered_at = models.DateTimeField()

    class Meta:
        ordering = ("-answered_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "question"), name="question_answer_user_question_unique"
            )
        ]
        indexes = [
            models.Index(fields=("user", "-answered_at"), name="qanswer_user_time_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.question_id}"


class QuestionRetryLog(models.Model):
    """Non-XP practice retry outcome for already-answered questions (feeds mastery & review)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="question_retry_logs",
    )
    question = models.ForeignKey(Question, on_delete=models.PROTECT, related_name="retry_logs")
    version = models.ForeignKey(
        QuestionVersion, on_delete=models.PROTECT, related_name="retry_logs"
    )
    selected_option_ids = models.JSONField(default=list)
    is_correct = models.BooleanField()
    source_context = models.CharField(max_length=32, default="study_plan")
    answered_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-answered_at", "id")
        indexes = [
            models.Index(fields=("user", "question", "-answered_at"), name="qretry_user_q_idx"),
        ]

    def __str__(self) -> str:
        return f"retry:{self.user_id}:{self.question_id}"


class WrittenQuestion(models.Model):
    class Kind(models.TextChoices):
        COMPLETE = "complete", "Complete"
        ENUMERATE = "enumerate", "Enumerate"
        EXPLAIN = "explain", "Explain or mention"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    subject = models.ForeignKey(
        "content.CatalogSubject", on_delete=models.PROTECT, related_name="written_questions"
    )
    source_learning_object = models.ForeignKey(
        "content.LearningObject",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="written_questions",
    )
    prompt = models.TextField()
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.EXPLAIN)
    response_slots = models.PositiveSmallIntegerField(default=1)
    reference_answer = models.TextField()
    rubric = models.JSONField(default=list)
    is_published = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(kind="complete", response_slots__in=[1, 2])
                    | models.Q(kind="enumerate", response_slots__gte=1, response_slots__lte=10)
                    | models.Q(kind="explain", response_slots=1)
                ),
                name="written_valid_slots",
            )
        ]
        indexes = [
            models.Index(fields=("subject", "is_published"), name="written_subject_pub_idx"),
        ]

    def __str__(self) -> str:
        return self.prompt[:80]

    def clean(self) -> None:
        from django.core.exceptions import ValidationError as DjangoValidationError

        super().clean()
        if not isinstance(self.rubric, list):
            raise DjangoValidationError({"rubric": "Rubric must be a list of criteria."})
        for idx, row in enumerate(self.rubric):
            if not isinstance(row, dict):
                raise DjangoValidationError({"rubric": f"Criterion {idx} must be an object."})
            if not str(row.get("concept") or "").strip():
                raise DjangoValidationError({"rubric": f"Criterion {idx} requires a 'concept'."})
            phrases = row.get("phrases")
            if not isinstance(phrases, list) or not any(str(p).strip() for p in phrases):
                raise DjangoValidationError(
                    {"rubric": f"Criterion {idx} requires a non-empty 'phrases' list."}
                )
            weight = row.get("weight")
            if not isinstance(weight, int) or isinstance(weight, bool) or weight <= 0:
                raise DjangoValidationError(
                    {"rubric": f"Criterion {idx} requires a positive integer 'weight'."}
                )


class WrittenAttempt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    question = models.ForeignKey(WrittenQuestion, on_delete=models.PROTECT, related_name="attempts")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="written_attempts"
    )
    practice_round = models.UUIDField(null=True, blank=True)
    answer = models.TextField()
    snapshot = models.JSONField(default=dict)
    verdicts = models.JSONField(default=list)
    score_tenths = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=24, default="review")
    ai_reserved = models.BooleanField(default=False)
    claim_token = models.UUIDField(null=True, blank=True)
    claim_expires_at = models.DateTimeField(null=True, blank=True)
    retry_count = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "question"),
                condition=models.Q(practice_round__isnull=True),
                name="written_attempt_user_question_unique",
            ),
            models.UniqueConstraint(
                fields=("user", "question", "practice_round"),
                condition=models.Q(practice_round__isnull=False),
                name="written_attempt_round_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(score_tenths__lte=100), name="written_score_max"
            ),
        ]
        indexes = [
            models.Index(fields=("user", "-created_at"), name="written_attempt_user_time_idx"),
            models.Index(fields=("user", "status"), name="written_attempt_user_stat_idx"),
            models.Index(
                fields=("status", "claim_expires_at", "next_attempt_at"),
                name="written_attempt_claim_idx",
            ),
        ]

    def __str__(self) -> str:
        return str(self.pk)


class WrittenAIBudget(models.Model):
    day = models.DateField(primary_key=True)
    reserved_calls = models.PositiveIntegerField(default=0)
    reserved_neurons = models.PositiveIntegerField(default=0)
    provider_exhausted = models.BooleanField(default=False)

    def __str__(self) -> str:
        return str(self.day)


class WrittenExam(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sheet = models.ForeignKey(
        "content.LearningObject", on_delete=models.PROTECT, related_name="written_exams"
    )
    subject = models.ForeignKey(
        "content.CatalogSubject", on_delete=models.PROTECT, related_name="written_exams"
    )
    title = models.CharField(max_length=180)
    total = models.PositiveSmallIntegerField(default=10)
    questions = models.JSONField(default=list)
    source_reviewed = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)
    is_published = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("title", "id")
        indexes = [
            models.Index(fields=("subject", "is_published"), name="written_exam_subject_idx")
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(total__in=(10, 20)), name="written_exam_total"
            )
        ]

    def __str__(self) -> str:
        return self.title


class WrittenExamSession(models.Model):
    class Status(models.TextChoices):
        IN_PROGRESS = "in_progress", "In progress"
        DISCARDED = "discarded", "Discarded"
        SUBMITTED = "submitted", "Submitted"
        QUEUED = "queued", "Queued"
        ANALYZING = "analyzing", "Analyzing"
        GRADING = "grading", "Grading"
        COMPLETED = "completed", "Completed"
        REVIEW = "pending_review", "Pending review"
        FAILED = "failed", "Retry available"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    exam = models.ForeignKey(WrittenExam, on_delete=models.PROTECT, related_name="sessions")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="written_exam_sessions"
    )
    start_key = models.UUIDField()
    snapshot = models.JSONField()
    responses = models.JSONField(default=dict)
    grades = models.JSONField(default=list)
    position = models.PositiveSmallIntegerField(default=0)
    revision = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.IN_PROGRESS)
    allow_ai = models.BooleanField(default=False)
    score_hundredths = models.PositiveSmallIntegerField(null=True)
    failure = models.CharField(max_length=32, blank=True)
    retries = models.PositiveSmallIntegerField(default=0)
    lease_until = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    submitted_at = models.DateTimeField(null=True)
    completed_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=("status", "updated_at"), name="written_exam_queue_idx"),
            models.Index(fields=("user", "exam", "-created_at"), name="written_exam_history_idx"),
        ]
        constraints = [
            models.UniqueConstraint(fields=("user", "exam", "start_key"), name="written_start_key"),
            models.UniqueConstraint(
                fields=("user", "exam"),
                condition=models.Q(status="in_progress"),
                name="written_one_open_exam",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(status="completed", score_hundredths__lte=2000)
                    & models.Q(score_hundredths__isnull=False)
                )
                | (~models.Q(status="completed") & models.Q(score_hundredths__isnull=True)),
                name="written_exam_final_score",
            ),
        ]

    def __str__(self) -> str:
        return str(self.pk)


class WrittenExamAIRequest(models.Model):
    session = models.ForeignKey(
        WrittenExamSession, on_delete=models.CASCADE, related_name="ai_calls"
    )
    batch = models.PositiveSmallIntegerField()
    sequence = models.PositiveSmallIntegerField(default=1)
    model = models.CharField(max_length=100)
    state = models.CharField(max_length=24, default="reserved")
    assessments = models.JSONField(default=dict)
    input_tokens = models.PositiveIntegerField(null=True)
    output_tokens = models.PositiveIntegerField(null=True)
    input_bytes = models.PositiveIntegerField(default=0)
    duration_ms = models.PositiveIntegerField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("session", "batch", "sequence"), name="written_exam_unique_call"
            )
        ]
        indexes = [models.Index(fields=("created_at",), name="written_ai_usage_time_idx")]

    def __str__(self) -> str:
        return f"{self.session_id}:{self.batch}"


class WrittenExamSettings(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    enabled = models.BooleanField(default=True)
    ai_enabled = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="written_settings_singleton")
        ]

    def __str__(self) -> str:
        return "Written exam settings"
