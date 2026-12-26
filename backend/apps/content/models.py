import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower

from apps.education.models import EducationNode, StudentCohort
from apps.files.models import ManagedFile

from .editions import UNIVERSITY


class StudyAssistanceIdea(models.Model):
    """Reviewed help for one immutable PDF version, edition and reader view."""

    class Kind(models.TextChoices):
        UNDERSTAND = "understand", "Understand"
        MEMORY = "memory", "Memory aid"
        ORGANIZE = "organize", "Organize"
        FACT = "fact", "Side fact"
        SIMPLIFY = "simplify", "Simplify"
        CONNECTION = "connection", "Connection"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    source_version = models.ForeignKey(
        "LearningObjectVersion", on_delete=models.CASCADE, related_name="study_assistance_ideas"
    )
    edition = models.CharField(max_length=16, default=UNIVERSITY)
    view = models.CharField(max_length=16, default="study")
    page = models.PositiveIntegerField(null=True, blank=True)
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.UNDERSTAND)
    teaser = models.CharField(max_length=240)
    question = models.TextField(max_length=1000)
    explanation = models.TextField(max_length=5000)
    followup_question = models.TextField(max_length=1000, blank=True)
    followup_answer = models.TextField(max_length=3000, blank=True)
    position = models.PositiveIntegerField(default=0)
    is_published = models.BooleanField(default=False)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("position", "created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(page__isnull=True) | Q(page__gte=1),
                name="content_assistance_positive_page",
            )
        ]
        indexes = [
            models.Index(
                fields=("source_version", "edition", "view", "is_published", "page"),
                name="content_assistance_scope_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.source_version_id}:{self.edition}:{self.view}: {self.question[:80]}"


class SavedStudyAssistanceIdea(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    idea = models.ForeignKey(
        StudyAssistanceIdea, on_delete=models.CASCADE, related_name="student_saves"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("user", "idea"), name="content_saved_assistance_unique")
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.idea_id}"


class CatalogSubject(models.Model):
    """A flat, cohort-owned Catalog branch exposed by Materials and Content Studio."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cohort = models.ForeignKey(
        StudentCohort,
        on_delete=models.PROTECT,
        related_name="catalog_subjects",
    )
    source_node = models.OneToOneField(
        EducationNode,
        on_delete=models.PROTECT,
        related_name="catalog_subject",
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=180)
    slug = models.SlugField(max_length=180)
    # This is the public Materials route key.  It is cohort-qualified so a
    # repeated subject title can never accidentally resolve to another college.
    material_slug = models.SlugField(max_length=240, unique=True)
    position = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("cohort__position", "position", "title", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("cohort", "slug"),
                name="catalog_subject_cohort_slug_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.cohort}: {self.title}"


class AddedCatalogSubject(models.Model):
    """A subject from an earlier year a student chose to add to their own list.

    Eligibility is decided by ``apps.content.added_subjects`` every time it is
    read, so a row left behind by a cohort change grants nothing.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="added_catalog_subjects",
    )
    subject = models.ForeignKey(
        CatalogSubject,
        on_delete=models.CASCADE,
        related_name="student_additions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "subject"),
                name="catalog_added_subject_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user_id}: {self.subject_id}"


class AddedSubjectChangeRequest(models.Model):
    """A student's request to swap one added subject for another.

    Added subjects are final once chosen; a change goes through an operator,
    who approves (the swap is applied then) or declines it.
    """

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        DECLINED = "declined", "Declined"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="added_subject_change_requests",
    )
    remove_subject = models.ForeignKey(CatalogSubject, on_delete=models.CASCADE, related_name="+")
    add_subject = models.ForeignKey(CatalogSubject, on_delete=models.CASCADE, related_name="+")
    note = models.CharField(max_length=500, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    admin_note = models.CharField(max_length=500, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user",),
                condition=Q(status="pending"),
                name="catalog_one_pending_subject_change",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user_id}: {self.remove_subject_id} -> {self.add_subject_id}"


class LearningObject(models.Model):
    class WorkflowStatus(models.TextChoices):
        DRAFT = "draft", "Draft"
        IN_REVIEW = "in_review", "In review"
        PUBLISHED = "published", "Published"
        REJECTED = "rejected", "Rejected"
        ARCHIVED = "archived", "Archived"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="owned_learning_objects",
    )
    current_version = models.ForeignKey(
        "LearningObjectVersion",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="current_for",
    )
    published_version = models.ForeignKey(
        "LearningObjectVersion",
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
    position = models.PositiveIntegerField(default=0)
    review_note = models.TextField(blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    published_at = models.DateTimeField(null=True, blank=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    active_study_page_bank_enabled = models.BooleanField(default=False, editable=False)
    # Administrator switch applying to every edition and summary of this sheet.
    # Stored on the logical sheet, so replacing or uploading a PDF cannot
    # silently restore exports.
    block_file_export = models.BooleanField(default=False)
    exam_classification = models.CharField(
        max_length=12,
        choices=[
            ("unclassified", "Unclassified"),
            ("midterm", "Midterm"),
            ("final", "Final"),
            ("both", "Both"),
        ],
        default="unclassified",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-updated_at", "id")
        indexes = [
            models.Index(
                fields=("owner", "workflow_status", "-updated_at"), name="content_owner_flow_idx"
            ),
            models.Index(fields=("archived_at", "-published_at"), name="content_publication_idx"),
            models.Index(fields=("position", "updated_at"), name="content_position_idx"),
        ]

    def __str__(self) -> str:
        version = self.current_version
        if version is not None:
            return version.title
        return str(self.id)


class LearningObjectVersion(models.Model):
    class ContentType(models.TextChoices):
        PDF = "pdf", "PDF document"
        AUDIO = "audio", "Audio"
        VIDEO = "video", "Video metadata"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    learning_object = models.ForeignKey(
        LearningObject,
        on_delete=models.PROTECT,
        related_name="versions",
    )
    version_number = models.PositiveIntegerField()
    academic_node = models.ForeignKey(
        EducationNode,
        on_delete=models.PROTECT,
        related_name="learning_object_versions",
    )
    content_type = models.CharField(max_length=32, choices=ContentType.choices)
    title = models.CharField(max_length=220)
    summary = models.TextField(blank=True)
    language = models.CharField(max_length=12, default="en")
    allow_download = models.BooleanField(default=False)
    metadata = models.JSONField(default=dict, blank=True)
    page_count = models.PositiveIntegerField(null=True, blank=True)
    available_from = models.DateTimeField(null=True, blank=True)
    available_until = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_learning_object_versions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version_number",)
        constraints = [
            models.UniqueConstraint(
                fields=("learning_object", "version_number"),
                name="content_version_number_unique",
            ),
            models.CheckConstraint(
                condition=(
                    Q(available_from__isnull=True)
                    | Q(available_until__isnull=True)
                    | Q(available_until__gt=F("available_from"))
                ),
                name="content_availability_order",
            ),
        ]
        indexes = [
            models.Index(
                fields=("academic_node", "content_type", "-created_at"),
                name="content_node_type_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.title} v{self.version_number}"


class LearningObjectAsset(models.Model):
    class Role(models.TextChoices):
        PRIMARY = "primary", "Primary file"
        SUMMARY = "summary", "Sheet summary PDF"
        # The Lock-in edition's own PDF and summary. Separate roles, identical
        # handling: publication, access policy and delivery treat them exactly
        # as they treat the university file.
        LOCKIN_PRIMARY = "lockin_primary", "Lock-in edition PDF"
        LOCKIN_SUMMARY = "lockin_summary", "Lock-in edition summary PDF"
        TRANSCRIPT = "transcript", "Transcript"
        CAPTION = "caption", "Caption"
        COVER = "cover", "Cover"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version = models.ForeignKey(
        LearningObjectVersion,
        on_delete=models.PROTECT,
        related_name="assets",
    )
    managed_file = models.ForeignKey(
        ManagedFile,
        on_delete=models.PROTECT,
        related_name="learning_object_assets",
    )
    role = models.CharField(max_length=16, choices=Role.choices)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("role", "position", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("version", "role", "position"),
                name="content_asset_position_unique",
            )
        ]
        indexes = [models.Index(fields=("managed_file", "role"), name="content_file_role_idx")]

    def __str__(self) -> str:
        return f"{self.version_id}:{self.role}"


class CatalogDocument(models.Model):
    """Authoritative catalog alias for one immutable published PDF version."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    material_slug = models.SlugField(max_length=120)
    sheet_slug = models.SlugField(max_length=120)
    version = models.ForeignKey(
        LearningObjectVersion, on_delete=models.PROTECT, related_name="catalog_documents"
    )
    edition = models.CharField(max_length=16, default=UNIVERSITY)
    managed_file = models.ForeignKey(
        ManagedFile, on_delete=models.PROTECT, related_name="catalog_documents"
    )
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("material_slug", "sheet_slug"), name="content_catalog_alias_unique"
            ),
            models.UniqueConstraint(
                fields=("version", "edition"), name="content_catalog_version_edition_unique"
            ),
        ]
        indexes = [
            models.Index(
                fields=("material_slug", "sheet_slug", "is_active"),
                name="content_catalog_lookup_idx",
            ),
            models.Index(
                fields=("material_slug", "is_active"),
                name="content_catalog_mat_active_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.material_slug}/{self.sheet_slug}:{self.edition} -> {self.version_id}"


class CatalogWorkspaceSnapshot(models.Model):
    """User-owned durable reader state; annotation bytes remain in Focus collections."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="catalog_workspaces"
    )
    document = models.ForeignKey(
        CatalogDocument, on_delete=models.CASCADE, related_name="workspaces"
    )
    state = models.JSONField(default=dict, blank=True)
    revision = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("user", "document"), name="content_catalog_workspace_unique"
            )
        ]
        indexes = [
            models.Index(
                fields=("user", "-updated_at"),
                name="content_workspace_recent_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.document_id}:{self.revision}"


class CatalogWorkspaceReceipt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(
        CatalogWorkspaceSnapshot, on_delete=models.CASCADE, related_name="receipts"
    )
    idempotency_key = models.UUIDField()
    request_digest = models.CharField(max_length=64)
    response_payload = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("workspace", "idempotency_key"), name="content_catalog_receipt_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.workspace_id}:{self.idempotency_key}"


class SheetSummary(models.Model):
    """A student's own summary of one catalog sheet, written beside its pages.

    Pen summaries keep their ink on blank pages in the sheet's workspace state
    (the same storage as any page the student adds); this row names them.
    Keyboard summaries keep their text here, one entry per sheet page.
    """

    class Mode(models.TextChoices):
        PEN = "pen", "Pen"
        KEYBOARD = "keyboard", "Keyboard"

    class Status(models.TextChoices):
        WRITING = "writing", "Writing"
        FINISHED = "finished", "Finished"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sheet_summaries"
    )
    document = models.ForeignKey(
        CatalogDocument, on_delete=models.CASCADE, related_name="sheet_summaries"
    )
    title = models.CharField(max_length=120)
    mode = models.CharField(max_length=16, choices=Mode.choices)
    color = models.CharField(max_length=16, default="blue")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.WRITING)
    # Shown inside the sheet while reading; hiding keeps everything.
    visible = models.BooleanField(default=True)
    pages = models.JSONField(default=dict, blank=True)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-updated_at",)
        indexes = [models.Index(fields=("user", "document"), name="content_summary_owner_idx")]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.document_id}:{self.title}"


class ActiveStudySettings(models.Model):
    """Durable configuration for future Active Study question/template content."""

    sheet = models.ForeignKey(
        LearningObject,
        on_delete=models.CASCADE,
        related_name="active_study_settings_set",
    )
    edition = models.CharField(max_length=16, default=UNIVERSITY)
    enabled = models.BooleanField(default=False)
    total_pdf_pages = models.PositiveIntegerField(null=True, blank=True)
    source_version = models.ForeignKey(
        LearningObjectVersion,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="active_study_settings_sources",
    )
    page_count_verified_at = models.DateTimeField(null=True, blank=True)
    excluded_start_pages = models.PositiveIntegerField(default=0)
    excluded_end_pages = models.PositiveIntegerField(default=0)
    questions_per_checkpoint = models.PositiveIntegerField(default=15)
    final_exam_questions = models.PositiveIntegerField(default=50)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("sheet", "edition"), name="content_active_sheet_edition_unique"
            )
        ]
        indexes = [models.Index(fields=("enabled",), name="content_active_enabled_idx")]

    def __str__(self) -> str:
        return f"{self.sheet_id}:{self.edition}:active-study"


class ActiveStudyQuestionContent(models.Model):
    """One ordered, validated JSON document per sheet and Active Study difficulty."""

    class Difficulty(models.TextChoices):
        EASY = "easy", "Easy"
        MEDIUM = "medium", "Medium"
        HARD = "hard", "Hard"

    sheet = models.ForeignKey(
        LearningObject,
        on_delete=models.CASCADE,
        related_name="active_study_question_content",
    )
    difficulty = models.CharField(max_length=12, choices=Difficulty.choices)
    payload = models.JSONField()
    # Captures the server-computed part/page boundaries at import time.
    plan_signature = models.JSONField()
    source_version = models.ForeignKey(
        LearningObjectVersion,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="active_study_question_sources",
    )
    checkpoint_question_count = models.PositiveIntegerField()
    final_exam_question_count = models.PositiveIntegerField()
    revision = models.PositiveBigIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_active_study_question_content",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="updated_active_study_question_content",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("sheet", "difficulty"),
                name="active_study_content_sheet_difficulty_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("sheet", "difficulty"),
                name="content_active_q_scope_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.sheet_id}:{self.difficulty}:active-study-questions"


class ActiveStudyBankVersion(models.Model):
    """Immutable snapshot of an Active Study question bank revision (never overwritten/deleted)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sheet = models.ForeignKey(
        LearningObject,
        on_delete=models.CASCADE,
        related_name="active_study_bank_versions",
    )
    difficulty = models.CharField(
        max_length=12, choices=ActiveStudyQuestionContent.Difficulty.choices
    )
    revision = models.PositiveBigIntegerField()
    payload = models.JSONField()
    plan_signature = models.JSONField()
    source_version = models.ForeignKey(
        LearningObjectVersion,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="active_study_bank_version_sources",
    )
    checkpoint_question_count = models.PositiveIntegerField()
    final_exam_question_count = models.PositiveIntegerField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_active_study_bank_versions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-revision", "-created_at")
        constraints = [
            models.UniqueConstraint(
                fields=("sheet", "difficulty", "revision"),
                name="active_study_bank_ver_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("sheet", "difficulty", "-revision"),
                name="active_study_bank_ver_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.sheet_id}:{self.difficulty}:v{self.revision}"


class PersonalSheet(models.Model):
    """A PDF a student added to one of their own subjects, visible only to them."""

    class ActiveStudyStatus(models.TextChoices):
        # Personal sheets have no generated questions yet. The status is stored
        # so enabling Active Study later is a state change, not a schema change.
        UNAVAILABLE = "unavailable", "Not available"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="personal_sheets",
    )
    subject = models.ForeignKey(
        CatalogSubject,
        on_delete=models.PROTECT,
        related_name="personal_sheets",
    )
    # An uploaded sheet owns its file. A copy of someone's marks (see
    # `source_document`) points at the catalog file instead, so the file is a
    # plain foreign key and only an uploaded sheet may delete it.
    managed_file = models.ForeignKey(
        ManagedFile,
        on_delete=models.PROTECT,
        related_name="personal_sheets",
    )
    title = models.CharField(max_length=120)
    page_count = models.PositiveIntegerField(null=True, blank=True)
    # Set when the sheet is a copy of a catalog sheet carrying another student's
    # shared marks. `copy_author` is empty for an anonymous share.
    source_document = models.ForeignKey(
        "CatalogDocument",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="annotation_copies",
    )
    source_set = models.ForeignKey(
        "SharedAnnotationSet",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="copies",
    )
    copy_author = models.CharField(max_length=80, blank=True)
    # The shared marks a new copy starts from. The first device to open the copy
    # writes them into its reader store and clears this, so a copy never depends
    # on the browser that imported it staying open.
    seed = models.JSONField(null=True, blank=True)
    active_study_status = models.CharField(
        max_length=24,
        choices=ActiveStudyStatus.choices,
        default=ActiveStudyStatus.UNAVAILABLE,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(
                Lower("title"),
                "owner",
                "subject",
                name="personal_sheet_owner_subject_title_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("owner", "subject", "-created_at"),
                name="content_personal_sheet_idx",
            )
        ]

    def __str__(self) -> str:
        return self.title


class PersonalSheetWorkspace(models.Model):
    """Reader state for a personal sheet; its ink lives in a Focus annotation collection."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sheet = models.OneToOneField(PersonalSheet, on_delete=models.CASCADE, related_name="workspace")
    state = models.JSONField(default=dict, blank=True)
    revision = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.sheet_id}:{self.revision}"


class PersonalSheetWorkspaceReceipt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(
        PersonalSheetWorkspace, on_delete=models.CASCADE, related_name="receipts"
    )
    idempotency_key = models.UUIDField()
    request_digest = models.CharField(max_length=64)
    response_payload = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("workspace", "idempotency_key"),
                name="content_personal_receipt_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.workspace_id}:{self.idempotency_key}"


class PracticeSet(models.Model):
    """An ordered run of image slides a student names by typing, owned by one subject."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    subject = models.ForeignKey(
        CatalogSubject,
        on_delete=models.PROTECT,
        related_name="practice_sets",
    )
    title = models.CharField(max_length=120)
    is_published = models.BooleanField(default=False, db_index=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                Lower("title"),
                "subject",
                name="content_practice_set_title_unique",
            )
        ]

    def __str__(self) -> str:
        return self.title


class PracticeSlide(models.Model):
    """One image and the name that must be typed for it, in the set's order."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    practice_set = models.ForeignKey(
        PracticeSet,
        on_delete=models.CASCADE,
        related_name="slides",
    )
    managed_file = models.OneToOneField(
        ManagedFile,
        on_delete=models.PROTECT,
        related_name="practice_slide",
    )
    position = models.PositiveIntegerField(default=0)
    answer = models.CharField(max_length=200, blank=True)
    # Where on the image the question points, as a fraction of its width and height.
    hotspot_x = models.FloatField(null=True, blank=True)
    hotspot_y = models.FloatField(null=True, blank=True)
    hotspot_shape = models.CharField(max_length=10, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("position", "created_at", "id")
        indexes = [
            models.Index(fields=("practice_set", "position"), name="content_practice_slide_pos")
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(hotspot_x__isnull=True, hotspot_y__isnull=True, hotspot_shape="")
                    | Q(
                        hotspot_x__gte=0,
                        hotspot_x__lte=1,
                        hotspot_y__gte=0,
                        hotspot_y__lte=1,
                        hotspot_shape__in=("circle", "arrow"),
                    )
                ),
                name="content_practice_slide_hotspot_valid",
            )
        ]

    def __str__(self) -> str:
        return f"{self.practice_set_id}:{self.position}"


class PracticeSlideProgress(models.Model):
    """What one student has done with one slide, which drives review and stats."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="practice_progress",
    )
    slide = models.ForeignKey(
        PracticeSlide,
        on_delete=models.CASCADE,
        related_name="progress",
    )
    attempts = models.PositiveIntegerField(default=0)
    miss_count = models.PositiveIntegerField(default=0)
    # Consecutive clean answers; a miss resets it and a hinted answer keeps it.
    streak = models.PositiveSmallIntegerField(default=0)
    last_correct = models.BooleanField(default=False)
    last_attempt_at = models.DateTimeField(null=True, blank=True)
    due_at = models.DateTimeField(null=True, blank=True)
    # A first-letter hint was shown and the next check has not been made yet.
    hint_pending = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("user", "slide"), name="content_practice_progress_once")
        ]
        indexes = [models.Index(fields=("user", "due_at"), name="content_practice_prog_due")]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.slide_id}"


class SharedAnnotationSet(models.Model):
    """One student's marks on a catalog sheet, published for the others to copy.

    The snapshot is taken from the publisher's device when they upload, so it
    holds everything the reader shows -- ink, text, pictures, stickers, notes and
    added pages -- and stays as published until they update it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(
        CatalogDocument, on_delete=models.CASCADE, related_name="shared_annotation_sets"
    )
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="shared_annotation_sets",
    )
    display_name = models.CharField(max_length=80, blank=True)
    is_anonymous = models.BooleanField(default=False)
    note = models.CharField(max_length=500, blank=True)
    snapshot = models.JSONField(default=dict)
    size_bytes = models.PositiveIntegerField(default=0)
    mark_count = models.PositiveIntegerField(default=0)
    marked_pages = models.JSONField(default=list)
    version = models.PositiveIntegerField(default=1)
    like_count = models.PositiveIntegerField(default=0)
    report_count = models.PositiveIntegerField(default=0)
    is_hidden = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    based_on = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="derived_sets"
    )
    based_on_name = models.CharField(max_length=80, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("owner", "document"),
                condition=Q(deleted_at__isnull=True),
                name="content_annotation_share_owner_unique",
            )
        ]
        indexes = [
            models.Index(
                fields=("document", "-like_count", "-updated_at"),
                name="content_annotation_share_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.document_id}:{self.owner_id}:v{self.version}"


class SharedAnnotationLike(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    shared_set = models.ForeignKey(
        SharedAnnotationSet, on_delete=models.CASCADE, related_name="likes"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="annotation_likes"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("shared_set", "user"), name="content_annotation_like_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.shared_set_id}:{self.user_id}:like"


class SharedAnnotationReport(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    shared_set = models.ForeignKey(
        SharedAnnotationSet, on_delete=models.CASCADE, related_name="reports"
    )
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="annotation_reports"
    )
    reason = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("shared_set", "reporter"), name="content_annotation_report_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.shared_set_id}:{self.reporter_id}:report"


class SharedAnnotationImport(models.Model):
    """Who copied which share, at which version, so they can be told about changes."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    shared_set = models.ForeignKey(
        SharedAnnotationSet, on_delete=models.CASCADE, related_name="imports"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="annotation_imports"
    )
    imported_version = models.PositiveIntegerField()
    dismissed_version = models.PositiveIntegerField(default=0)
    dismissed_removal = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("shared_set", "user"), name="content_annotation_import_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.shared_set_id}:{self.user_id}:v{self.imported_version}"


class SheetPageTranslation(models.Model):
    """Administrator-supplied Arabic text for one physical PDF page."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    managed_file = models.ForeignKey(ManagedFile, on_delete=models.CASCADE)
    checksum = models.CharField(max_length=64)
    page = models.PositiveIntegerField()
    source_text = models.TextField(blank=True)
    translated_text = models.TextField(blank=True)
    revision = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("managed_file", "checksum", "page"), name="sheet_translation_page_unique"
            ),
            models.CheckConstraint(
                condition=models.Q(page__gte=1), name="translation_page_positive"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.managed_file_id}:{self.page}:ar"


class LearnFromOthersCampaign(models.Model):
    """One switch for all cross-cohort access."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    enabled = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(id=1), name="content_learning_pilot_singleton"),
        ]

    def __str__(self) -> str:
        return "Learn from Others"


class LearnFromOthersRoute(models.Model):
    """The administrator-approved direction and content for one pair of cohorts."""

    source = models.ForeignKey(StudentCohort, on_delete=models.CASCADE, related_name="+")
    destination = models.ForeignKey(
        "education.StudentCohort", on_delete=models.CASCADE, related_name="+"
    )
    enabled = models.BooleanField(default=False)
    sheets = models.BooleanField(default=False)
    normal_questions = models.BooleanField(default=False)
    past_exam_questions = models.BooleanField(default=False)
    lab_questions = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("source", "destination"), name="content_learning_pilot_route_unique"
            ),
            models.CheckConstraint(
                condition=~models.Q(source=models.F("destination")),
                name="content_learning_pilot_distinct_cohorts",
            ),
        ]

    def __str__(self) -> str:
        return (
            f"{self.source.program} ({self.source}) → "
            f"{self.destination.program} ({self.destination})"
        )


class LearnFromOthersPreference(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    route = models.ForeignKey(LearnFromOthersRoute, on_delete=models.CASCADE)
    selected_routes = models.ManyToManyField(
        LearnFromOthersRoute,
        blank=True,
        related_name="selected_by_preferences",
    )
    enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Preference {self.pk}"


class LearnFromOthersAnswer(models.Model):
    """Practice history kept outside the primary answer, review and XP models."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    route = models.ForeignKey(LearnFromOthersRoute, on_delete=models.PROTECT)
    version = models.ForeignKey("questions.QuestionVersion", on_delete=models.PROTECT)
    selected_option_ids = models.JSONField(default=list)
    is_correct = models.BooleanField()
    answered_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("user", "route", "version"), name="content_learning_pilot_first_answer"
            ),
        ]

    def __str__(self) -> str:
        return f"Practice answer {self.pk}"
