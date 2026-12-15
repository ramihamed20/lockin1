"""Shared concepts and private student work. Progression belongs to existing domains."""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q


class StudyToolSettings(models.Model):
    sheet = models.OneToOneField("content.LearningObject", on_delete=models.CASCADE)

    summary_enabled = models.BooleanField(default=True)
    map_enabled = models.BooleanField(default=True)
    explain_enabled = models.BooleanField(default=True)
    ai_evaluation_enabled = models.BooleanField(default=False)

    def __str__(self) -> str:
        return str(self.sheet_id)


class Concept(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sheet = models.ForeignKey("content.LearningObject", on_delete=models.PROTECT)
    canonical_concept = models.ForeignKey(
        "CanonicalConcept",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sheet_concepts",
    )
    title = models.CharField(max_length=220)
    description = models.TextField(blank=True)
    published = models.BooleanField(default=False)

    def __str__(self) -> str:
        return self.title


class ConceptSource(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    concept = models.ForeignKey(Concept, on_delete=models.CASCADE, related_name="sources")
    document = models.ForeignKey("content.CatalogDocument", on_delete=models.PROTECT)
    source_version = models.ForeignKey("content.LearningObjectVersion", on_delete=models.PROTECT)
    source_file = models.ForeignKey("files.ManagedFile", on_delete=models.PROTECT)

    page_start = models.PositiveIntegerField()
    page_end = models.PositiveIntegerField()

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(page_start__gte=1) & Q(page_end__gte=F("page_start")),
                name="knowledge_source_range_valid",
            )
        ]

    def __str__(self) -> str:
        return str(self.id)


class StudentArtifact(models.Model):
    """Nodes and strokes stay in one bounded, atomic editor snapshot."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    document = models.ForeignKey("content.CatalogDocument", on_delete=models.PROTECT)
    source_version = models.ForeignKey("content.LearningObjectVersion", on_delete=models.PROTECT)
    source_file = models.ForeignKey("files.ManagedFile", on_delete=models.PROTECT)
    kind = models.CharField(max_length=12, choices=[("summary", "Summary"), ("map", "Map")])
    title = models.CharField(max_length=220)

    page_start = models.PositiveIntegerField()
    page_end = models.PositiveIntegerField()
    content = models.JSONField(default=dict)
    linked_concept_ids = models.JSONField(default=list)
    revision = models.PositiveBigIntegerField(default=1)
    deleted = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["owner", "document"], name="knowledge_artifact_owner_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(page_start__gte=1) & Q(page_end__gte=F("page_start")),
                name="knowledge_artifact_range_valid",
            )
        ]

    def __str__(self) -> str:
        return str(self.id)


class ArtifactReceipt(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    mutation_id = models.UUIDField()

    digest = models.CharField(max_length=64)
    response = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "mutation_id"],
                name="knowledge_mutation_owner_unique",
            )
        ]

    def __str__(self) -> str:
        return str(self.mutation_id)


class ExplainQuestion(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    source = models.ForeignKey(ConceptSource, on_delete=models.PROTECT)
    concepts = models.ManyToManyField(Concept, blank=True)
    difficulty = models.CharField(
        max_length=12,
        choices=[
            ("easy", "Easy"),
            ("medium", "Medium"),
            ("hard", "Hard"),
        ],
    )
    prompt = models.TextField(max_length=4000)
    reference_answer = models.TextField(max_length=10000)
    essential_points = models.JSONField(default=list)
    alternatives = models.JSONField(default=list, blank=True)
    follow_ups = models.JSONField(default=list, blank=True)
    published = models.BooleanField(default=False)
    revision = models.PositiveBigIntegerField(default=1)

    def __str__(self) -> str:
        return self.prompt[:100]


class ExplainAttempt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    question = models.ForeignKey(ExplainQuestion, on_delete=models.PROTECT)
    source = models.ForeignKey(ConceptSource, on_delete=models.PROTECT, null=True, blank=True)

    question_revision = models.PositiveBigIntegerField()
    answer = models.TextField(max_length=10000)
    feedback = models.JSONField()
    evaluation_status = models.CharField(max_length=24, default="self_review")
    self_rating = models.CharField(max_length=16, blank=True)
    confidence = models.CharField(max_length=12, blank=True)
    error_reason = models.CharField(max_length=20, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return str(self.id)


class ExplainAIDailyBudget(models.Model):
    """UTC daily site-wide reservations; never contains personal information."""

    day = models.DateField(primary_key=True)
    reserved_calls = models.PositiveIntegerField(default=0)

    def __str__(self) -> str:
        return str(self.day)


class ExplainAIEvaluation(models.Model):
    """One optional, non-authoritative AI review per immutable written attempt."""

    attempt = models.OneToOneField(
        ExplainAttempt, on_delete=models.CASCADE, related_name="ai_review"
    )
    status = models.CharField(max_length=20, default="processing")
    provider = models.CharField(max_length=30, default="cloudflare")
    model = models.CharField(max_length=120)
    question_revision = models.PositiveBigIntegerField()
    source_version_id = models.UUIDField()
    source_file_id = models.UUIDField()
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return str(self.attempt_id)


class McqConceptLink(models.Model):
    """Explicit Review Bank identity. Replaced banks require an explicit remap."""

    concept = models.ForeignKey(Concept, on_delete=models.CASCADE, related_name="mcq_links")
    canonical_key = models.CharField(max_length=255)

    bank_revision = models.PositiveBigIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["concept", "canonical_key"], name="knowledge_mcq_concept_unique"
            )
        ]

    def __str__(self) -> str:
        return self.canonical_key


# ---------------------------------------------------------------------------
# WP-02: Shared Cross-Year Scientific Knowledge Graph (NON-PERSONAL registry)
# All creator/reviewer FKs use created_by / approved_by so student erasure
# never touches shared scientific definitions.
# ---------------------------------------------------------------------------


class CanonicalConcept(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        IN_REVIEW = "in_review", "In review"
        PUBLISHED = "published", "Published"
        DEPRECATED = "deprecated", "Deprecated"
        MERGED = "merged", "Merged"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    canonical_key = models.SlugField(max_length=160, unique=True)
    title_ar = models.CharField(max_length=220)
    title_en = models.CharField(max_length=220)
    domain = models.CharField(max_length=64, db_index=True)
    academic_year = models.PositiveSmallIntegerField(null=True, blank=True, db_index=True)
    description_ar = models.TextField(blank=True)
    description_en = models.TextField(blank=True)
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.DRAFT,
        db_index=True,
    )
    version = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_canonical_concepts",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_canonical_concepts",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("domain", "canonical_key")

    def __str__(self) -> str:
        return f"{self.canonical_key} ({self.status})"


class ConceptMergeRedirect(models.Model):
    """Human-approved redirect from a merged CanonicalConcept to its canonical target."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    from_concept = models.OneToOneField(
        CanonicalConcept,
        on_delete=models.PROTECT,
        related_name="merge_redirect",
    )
    to_concept = models.ForeignKey(
        CanonicalConcept,
        on_delete=models.PROTECT,
        related_name="incoming_merge_redirects",
    )
    reason = models.CharField(max_length=300)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_concept_merges",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=~Q(from_concept=F("to_concept")),
                name="knowledge_merge_redirect_no_self",
            )
        ]

    def __str__(self) -> str:
        return f"{self.from_concept_id} -> {self.to_concept_id}"


class ConceptAlias(models.Model):
    class Language(models.TextChoices):
        AR = "ar", "Arabic"
        EN = "en", "English"
        MIXED = "mixed", "Mixed"

    class Source(models.TextChoices):
        MANUAL = "manual", "Manual"
        CURRICULUM = "curriculum", "Curriculum"
        AI_SUGGESTED = "ai_suggested", "AI suggested"

    class ReviewStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    concept = models.ForeignKey(
        CanonicalConcept,
        on_delete=models.CASCADE,
        related_name="aliases",
    )
    alias = models.CharField(max_length=220)
    normalized_alias = models.CharField(max_length=220, db_index=True)
    language = models.CharField(max_length=12, choices=Language.choices, default=Language.EN)
    source = models.CharField(max_length=16, choices=Source.choices, default=Source.MANUAL)
    review_status = models.CharField(
        max_length=16,
        choices=ReviewStatus.choices,
        default=ReviewStatus.PENDING,
        db_index=True,
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_concept_aliases",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("concept", "normalized_alias", "language"),
                name="knowledge_concept_alias_unique",
            )
        ]

    def __str__(self) -> str:
        return f"{self.alias} ({self.review_status})"


class ConceptRelation(models.Model):
    """Directed relationship between CanonicalConcepts.

    For `prerequisite`: `from_concept` is a prerequisite FOR `to_concept`
    (i.e. student should master `from_concept` before `to_concept`).
    Engine reads `review_status == approved` ONLY.
    """

    class RelationType(models.TextChoices):
        PREREQUISITE = "prerequisite", "Prerequisite"
        PART_OF = "part_of", "Part of"
        RELATED = "related", "Related"
        CONTRASTS_WITH = "contrasts_with", "Contrasts with"

    class Provenance(models.TextChoices):
        MANUAL = "manual", "Manual"
        AI_SUGGESTED = "ai_suggested", "AI suggested"

    class ReviewStatus(models.TextChoices):
        DRAFT = "draft", "Draft"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    from_concept = models.ForeignKey(
        CanonicalConcept,
        on_delete=models.CASCADE,
        related_name="outgoing_relations",
    )
    to_concept = models.ForeignKey(
        CanonicalConcept,
        on_delete=models.CASCADE,
        related_name="incoming_relations",
    )
    relation_type = models.CharField(max_length=24, choices=RelationType.choices, db_index=True)
    strength = models.FloatField(default=0.8)
    provenance = models.CharField(
        max_length=16,
        choices=Provenance.choices,
        default=Provenance.MANUAL,
    )
    review_status = models.CharField(
        max_length=16,
        choices=ReviewStatus.choices,
        default=ReviewStatus.DRAFT,
        db_index=True,
    )
    version = models.PositiveIntegerField(default=1)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_concept_relations",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("relation_type", "review_status", "from_concept"),
                name="knowledge_rel_type_stat_from",
            ),
            models.Index(
                fields=("relation_type", "review_status", "to_concept"),
                name="knowledge_rel_type_stat_to",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=("from_concept", "to_concept", "relation_type"),
                name="knowledge_concept_relation_unique",
            ),
            models.CheckConstraint(
                condition=~Q(from_concept=F("to_concept")),
                name="knowledge_concept_relation_no_self",
            ),
            models.CheckConstraint(
                condition=Q(strength__gte=0.1) & Q(strength__lte=1.0),
                name="knowledge_concept_relation_strength_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.from_concept_id} -[{self.relation_type}]-> {self.to_concept_id}"


class ContentAnchor(models.Model):
    """Versioned, checksum-verified link from a CanonicalConcept to an educational target."""

    class TargetType(models.TextChoices):
        SHEET_PAGE = "sheet_page", "Sheet page"
        QUESTION_VERSION = "question_version", "Question version"
        ACTIVE_STUDY_KEY = "active_study_key", "Active Study key"
        WRITTEN_QUESTION = "written_question", "Written question"
        EXPLAIN_QUESTION = "explain_question", "Explain question"
        COMPANION_IDEA = "companion_idea", "Study Companion idea"
        VIDEO_SEGMENT = "video_segment", "Video segment"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        NEEDS_REVERIFICATION = "needs_reverification", "Needs reverification"
        INVALIDATED = "invalidated", "Invalidated"

    class Provenance(models.TextChoices):
        MANUAL = "manual", "Manual"
        CURRICULUM = "curriculum", "Curriculum"
        AI_SUGGESTED = "ai_suggested", "AI suggested"

    class ReviewStatus(models.TextChoices):
        DRAFT = "draft", "Draft"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    concept = models.ForeignKey(
        CanonicalConcept,
        on_delete=models.CASCADE,
        related_name="anchors",
    )
    target_type = models.CharField(max_length=32, choices=TargetType.choices, db_index=True)
    target_id = models.CharField(max_length=255, db_index=True)
    academic_node = models.ForeignKey(
        "education.EducationNode",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="concept_anchors",
    )
    content_version_id = models.UUIDField(null=True, blank=True, db_index=True)
    managed_file_id = models.UUIDField(null=True, blank=True, db_index=True)
    file_checksum_sha256 = models.CharField(max_length=64, blank=True, default="")
    page_start = models.PositiveIntegerField(null=True, blank=True)
    page_end = models.PositiveIntegerField(null=True, blank=True)
    start_ms = models.PositiveIntegerField(null=True, blank=True)
    end_ms = models.PositiveIntegerField(null=True, blank=True)
    source_quote = models.TextField(blank=True)
    relevance_weight = models.FloatField(default=1.0)
    status = models.CharField(
        max_length=24,
        choices=Status.choices,
        default=Status.ACTIVE,
        db_index=True,
    )
    provenance = models.CharField(
        max_length=16,
        choices=Provenance.choices,
        default=Provenance.MANUAL,
    )
    review_status = models.CharField(
        max_length=16,
        choices=ReviewStatus.choices,
        default=ReviewStatus.DRAFT,
        db_index=True,
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_content_anchors",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(
                fields=("target_type", "target_id", "status"),
                name="knowledge_anchor_target_idx",
            ),
            models.Index(
                fields=("concept", "status", "review_status"),
                name="knowledge_anchor_concept_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=("concept", "target_type", "target_id", "content_version_id"),
                condition=~Q(status="invalidated"),
                name="knowledge_anchor_active_unique",
            ),
            models.CheckConstraint(
                condition=Q(relevance_weight__gte=0.1) & Q(relevance_weight__lte=1.0),
                name="knowledge_anchor_weight_valid",
            ),
            models.CheckConstraint(
                condition=Q(page_start__isnull=True)
                | Q(page_end__isnull=True)
                | Q(page_end__gte=F("page_start")),
                name="knowledge_anchor_page_range_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.concept_id} -> {self.target_type}:{self.target_id}"
