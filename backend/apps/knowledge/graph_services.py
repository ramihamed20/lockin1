"""WP-02 Cross-Year Scientific Knowledge Graph domain services.

Enforces:
- Unbounded, concurrency-safe prerequisite cycle prevention using PostgreSQL 18
  transaction advisory lock (`pg_advisory_xact_lock`) + native `CYCLE` recursive CTE
  (Addendum C-07).
- Bounded recommendation traversal (`max_depth=2`) strictly separate from DAG integrity.
- Human-only publication/approval: unverified concepts/relations/anchors stay `draft`.
- Cohort & entitlement enforcement when resolving student-facing anchors.
- Source checksum verification against `files.ManagedFile`.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any
from uuid import UUID

from django.db import connection, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import User
from apps.education.models import EducationNode
from apps.education.policies import can_view_academic_node
from apps.entitlements.services import entitlement_decision
from apps.files.models import ManagedFile

from .models import (
    CanonicalConcept,
    Concept,
    ConceptAlias,
    ConceptMergeRedirect,
    ConceptRelation,
    ContentAnchor,
)

PREREQ_DAG_LOCK_KEY = "lockin_knowledge_prereq_dag_v1"
_SPACE_RE = re.compile(r"\s+")


class PrerequisiteCycleError(ValidationError):
    """Raised when approving or creating a prerequisite relation would introduce a cycle."""

    status_code = 409
    default_code = "prerequisite_cycle_detected"


def normalize_alias(value: str) -> str:
    """Normalize Arabic/English alias text for deduplication and search."""
    cleaned = unicodedata.normalize("NFKC", value).strip().lower()
    # Strip Arabic tatweel & tashkeel diacritics for reliable bilingual matching.
    cleaned = "".join(
        ch for ch in cleaned if not (0x064B <= ord(ch) <= 0x065F or ord(ch) == 0x0640)
    )
    return _SPACE_RE.sub(" ", cleaned)


def resolve_canonical_concept(concept_id: UUID) -> CanonicalConcept:
    """Follow `ConceptMergeRedirect` chain (bounded against corrupt loops) to active concept."""
    current = CanonicalConcept.objects.get(pk=concept_id)
    visited: set[UUID] = {current.pk}
    while current.status == CanonicalConcept.Status.MERGED:
        redirect = (
            ConceptMergeRedirect.objects.select_related("to_concept")
            .filter(from_concept_id=current.pk)
            .first()
        )
        if redirect is None or redirect.to_concept_id in visited:
            break
        current = redirect.to_concept
        visited.add(current.pk)
    return current


def _acquire_prereq_dag_lock() -> None:
    """Acquire transaction-scoped advisory lock serializing all prerequisite DAG mutations."""
    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_xact_lock(hashtext(%s))",
                [PREREQ_DAG_LOCK_KEY],
            )


def would_create_prerequisite_cycle(*, from_concept_id: UUID, to_concept_id: UUID) -> bool:
    """Unbounded cycle check: adding `from -> to` cycles iff `from` is reachable from `to`.

    Uses PostgreSQL 18 native `CYCLE` recursive CTE with NO depth limit (Addendum C-07).
    Caller MUST hold `_acquire_prereq_dag_lock()` inside `@transaction.atomic`.
    """
    if from_concept_id == to_concept_id:
        return True

    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute(
                """
                WITH RECURSIVE walk(concept_id) AS (
                    SELECT to_concept_id
                    FROM knowledge_conceptrelation
                    WHERE from_concept_id = %s
                      AND relation_type = 'prerequisite'
                      AND review_status IN ('draft', 'approved')
                    UNION ALL
                    SELECT r.to_concept_id
                    FROM knowledge_conceptrelation r
                    JOIN walk w ON r.from_concept_id = w.concept_id
                    WHERE r.relation_type = 'prerequisite'
                      AND r.review_status IN ('draft', 'approved')
                ) CYCLE concept_id SET is_cycle USING path
                SELECT 1
                FROM walk
                WHERE concept_id = %s
                  AND NOT is_cycle
                LIMIT 1
                """,
                [str(to_concept_id), str(from_concept_id)],
            )
            return cursor.fetchone() is not None

    # Fallback BFS for non-PostgreSQL unit runners (never used in production).
    edges: dict[UUID, list[UUID]] = {}
    for src, dst in ConceptRelation.objects.filter(
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
        review_status__in=(
            ConceptRelation.ReviewStatus.DRAFT,
            ConceptRelation.ReviewStatus.APPROVED,
        ),
    ).values_list("from_concept_id", "to_concept_id"):
        edges.setdefault(src, []).append(dst)

    visited: set[UUID] = set()
    stack: list[UUID] = [to_concept_id]
    while stack:
        node = stack.pop()
        if node == from_concept_id:
            return True
        if node in visited:
            continue
        visited.add(node)
        stack.extend(edges.get(node, ()))
    return False


@transaction.atomic
def create_canonical_concept(
    *,
    actor: User,
    canonical_key: str,
    title_en: str,
    title_ar: str,
    domain: str,
    academic_year: int | None = None,
    description_en: str = "",
    description_ar: str = "",
) -> CanonicalConcept:
    """Create a CanonicalConcept strictly in DRAFT status (never auto-published)."""
    key = canonical_key.strip().lower()
    if not key:
        raise ValidationError({"canonical_key": ["Canonical key is required."]})
    if CanonicalConcept.objects.filter(canonical_key=key).exists():
        raise ValidationError({"canonical_key": ["A concept with this key already exists."]})
    return CanonicalConcept.objects.create(
        canonical_key=key,
        title_en=title_en.strip(),
        title_ar=title_ar.strip(),
        domain=domain.strip().lower(),
        academic_year=academic_year,
        description_en=description_en.strip(),
        description_ar=description_ar.strip(),
        status=CanonicalConcept.Status.DRAFT,
        created_by=actor,
    )


@transaction.atomic
def update_canonical_concept(
    *,
    concept_id: UUID,
    title_en: str | None = None,
    title_ar: str | None = None,
    domain: str | None = None,
    academic_year: int | None = None,
    description_en: str | None = None,
    description_ar: str | None = None,
    status: str | None = None,
) -> CanonicalConcept:
    concept = CanonicalConcept.objects.select_for_update().get(pk=concept_id)
    if concept.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"status": ["Merged concepts are immutable."]})
    if title_en is not None:
        concept.title_en = title_en.strip()
    if title_ar is not None:
        concept.title_ar = title_ar.strip()
    if domain is not None:
        concept.domain = domain.strip().lower()
    if academic_year is not None:
        concept.academic_year = academic_year
    if description_en is not None:
        concept.description_en = description_en.strip()
    if description_ar is not None:
        concept.description_ar = description_ar.strip()
    if status is not None:
        if status == CanonicalConcept.Status.PUBLISHED:
            raise ValidationError(
                {"status": ["Use explicit human publish action to publish a concept."]}
            )
        if status not in (
            CanonicalConcept.Status.DRAFT,
            CanonicalConcept.Status.IN_REVIEW,
            CanonicalConcept.Status.DEPRECATED,
        ):
            raise ValidationError({"status": ["Invalid concept status transition."]})
        concept.status = status
    concept.version += 1
    concept.save()
    return concept


@transaction.atomic
def publish_canonical_concept(*, actor: User, concept_id: UUID) -> CanonicalConcept:
    """Explicit human review gate required before a concept enters published graph."""
    concept = CanonicalConcept.objects.select_for_update().get(pk=concept_id)
    if concept.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"status": ["Cannot publish a merged concept."]})
    if not concept.title_en.strip() or not concept.title_ar.strip():
        raise ValidationError(
            {"title": ["Both English and Arabic titles are required to publish."]}
        )
    concept.status = CanonicalConcept.Status.PUBLISHED
    concept.approved_by = actor
    concept.approved_at = timezone.now()
    concept.version += 1
    concept.save()
    return concept


@transaction.atomic
def add_concept_alias(
    *,
    concept_id: UUID,
    alias: str,
    language: str = ConceptAlias.Language.EN,
    source: str = ConceptAlias.Source.MANUAL,
) -> ConceptAlias:
    concept = CanonicalConcept.objects.get(pk=concept_id)
    if concept.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"concept": ["Cannot add aliases to a merged concept."]})
    norm = normalize_alias(alias)
    if not norm:
        raise ValidationError({"alias": ["Alias cannot be empty."]})
    existing = ConceptAlias.objects.filter(
        concept=concept, normalized_alias=norm, language=language
    ).first()
    if existing is not None:
        return existing
    return ConceptAlias.objects.create(
        concept=concept,
        alias=alias.strip(),
        normalized_alias=norm,
        language=language,
        source=source,
        review_status=ConceptAlias.ReviewStatus.PENDING,
    )


@transaction.atomic
def review_concept_alias(*, actor: User, alias_id: UUID, approve: bool) -> ConceptAlias:
    item = ConceptAlias.objects.select_for_update().get(pk=alias_id)
    item.review_status = (
        ConceptAlias.ReviewStatus.APPROVED if approve else ConceptAlias.ReviewStatus.REJECTED
    )
    item.approved_by = actor
    item.approved_at = timezone.now()
    item.save(update_fields=["review_status", "approved_by", "approved_at"])
    return item


@transaction.atomic
def create_concept_relation(
    *,
    from_concept_id: UUID,
    to_concept_id: UUID,
    relation_type: str,
    strength: float = 0.8,
    provenance: str = ConceptRelation.Provenance.MANUAL,
) -> ConceptRelation:
    """Create a DRAFT relation (never auto-approved). Rejects self-loops and prerequisite cycles."""
    if from_concept_id == to_concept_id:
        raise PrerequisiteCycleError({"to_concept_id": ["A concept cannot relate to itself."]})
    if not (0.1 <= float(strength) <= 1.0):
        raise ValidationError({"strength": ["Strength must be between 0.1 and 1.0."]})
    if relation_type == ConceptRelation.RelationType.PREREQUISITE:
        _acquire_prereq_dag_lock()
        if would_create_prerequisite_cycle(
            from_concept_id=from_concept_id,
            to_concept_id=to_concept_id,
        ):
            raise PrerequisiteCycleError(
                {
                    "relation": [
                        "Adding this prerequisite would create a cycle in the concept graph."
                    ]
                }
            )
    src = CanonicalConcept.objects.get(pk=from_concept_id)
    dst = CanonicalConcept.objects.get(pk=to_concept_id)
    if src.status == CanonicalConcept.Status.MERGED or dst.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"concept": ["Cannot create relations on merged concepts."]})
    relation, _ = ConceptRelation.objects.update_or_create(
        from_concept=src,
        to_concept=dst,
        relation_type=relation_type,
        defaults={
            "strength": float(strength),
            "provenance": provenance,
            "review_status": ConceptRelation.ReviewStatus.DRAFT,
        },
    )
    return relation


@transaction.atomic
def approve_concept_relation(*, actor: User, relation_id: UUID) -> ConceptRelation:
    """Approve a relation under the DAG advisory lock with unbounded cycle guard."""
    _acquire_prereq_dag_lock()
    relation = ConceptRelation.objects.select_for_update().get(pk=relation_id)
    if relation.from_concept_id == relation.to_concept_id:
        raise PrerequisiteCycleError({"relation": ["Self-referential relation is forbidden."]})
    if (
        relation.relation_type == ConceptRelation.RelationType.PREREQUISITE
        and would_create_prerequisite_cycle(
            from_concept_id=relation.from_concept_id,
            to_concept_id=relation.to_concept_id,
        )
    ):
        raise PrerequisiteCycleError(
            {"relation": ["Approving this prerequisite would create a cycle in the concept graph."]}
        )
    relation.review_status = ConceptRelation.ReviewStatus.APPROVED
    relation.approved_by = actor
    relation.approved_at = timezone.now()
    relation.version += 1
    relation.save(
        update_fields=["review_status", "approved_by", "approved_at", "version", "updated_at"]
    )
    return relation


@transaction.atomic
def reject_concept_relation(*, actor: User, relation_id: UUID) -> ConceptRelation:
    relation = ConceptRelation.objects.select_for_update().get(pk=relation_id)
    relation.review_status = ConceptRelation.ReviewStatus.REJECTED
    relation.approved_by = actor
    relation.approved_at = timezone.now()
    relation.version += 1
    relation.save(
        update_fields=["review_status", "approved_by", "approved_at", "version", "updated_at"]
    )
    return relation


@transaction.atomic
def create_content_anchor(
    *,
    concept_id: UUID,
    target_type: str,
    target_id: str,
    academic_node_id: UUID | None = None,
    content_version_id: UUID | None = None,
    managed_file_id: UUID | None = None,
    file_checksum_sha256: str = "",
    page_start: int | None = None,
    page_end: int | None = None,
    start_ms: int | None = None,
    end_ms: int | None = None,
    source_quote: str = "",
    relevance_weight: float = 1.0,
    provenance: str = ContentAnchor.Provenance.MANUAL,
) -> ContentAnchor:
    """Create a DRAFT ContentAnchor with ManagedFile checksum verification when supplied."""
    concept = CanonicalConcept.objects.get(pk=concept_id)
    if concept.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"concept": ["Cannot anchor content to a merged concept."]})
    if not (0.1 <= float(relevance_weight) <= 1.0):
        raise ValidationError({"relevance_weight": ["Weight must be between 0.1 and 1.0."]})
    if page_start is not None and page_end is not None and page_end < page_start:
        raise ValidationError({"page_end": ["page_end must be >= page_start."]})

    verified_checksum = file_checksum_sha256.strip().lower()
    if managed_file_id is not None:
        mf = ManagedFile.objects.filter(pk=managed_file_id).first()
        if mf is None:
            raise ValidationError({"managed_file_id": ["Referenced managed file does not exist."]})
        if verified_checksum and mf.checksum_sha256 and verified_checksum != mf.checksum_sha256:
            raise ValidationError(
                {"file_checksum_sha256": ["Checksum does not match the referenced ManagedFile."]}
            )
        verified_checksum = mf.checksum_sha256 or verified_checksum

    node = EducationNode.objects.filter(pk=academic_node_id).first() if academic_node_id else None
    return ContentAnchor.objects.create(
        concept=concept,
        target_type=target_type,
        target_id=target_id.strip(),
        academic_node=node,
        content_version_id=content_version_id,
        managed_file_id=managed_file_id,
        file_checksum_sha256=verified_checksum,
        page_start=page_start,
        page_end=page_end,
        start_ms=start_ms,
        end_ms=end_ms,
        source_quote=source_quote.strip(),
        relevance_weight=float(relevance_weight),
        status=ContentAnchor.Status.ACTIVE,
        provenance=provenance,
        review_status=ContentAnchor.ReviewStatus.DRAFT,
    )


@transaction.atomic
def review_content_anchor(
    *, actor: User, anchor_id: UUID, review_status: str, status: str | None = None
) -> ContentAnchor:
    anchor = ContentAnchor.objects.select_for_update().get(pk=anchor_id)
    if review_status not in ContentAnchor.ReviewStatus.values:
        raise ValidationError({"review_status": ["Invalid review status."]})
    anchor.review_status = review_status
    if status is not None:
        if status not in ContentAnchor.Status.values:
            raise ValidationError({"status": ["Invalid anchor status."]})
        anchor.status = status
    anchor.approved_by = actor
    anchor.approved_at = timezone.now()
    anchor.save(
        update_fields=["review_status", "status", "approved_by", "approved_at", "updated_at"]
    )
    return anchor


@transaction.atomic
def mark_anchors_for_reverification(*, content_version_id: UUID) -> int:
    """Pause automated anchoring on updated source versions until human re-verification."""
    return ContentAnchor.objects.filter(
        content_version_id=content_version_id,
        status=ContentAnchor.Status.ACTIVE,
    ).update(status=ContentAnchor.Status.NEEDS_REVERIFICATION, updated_at=timezone.now())


@transaction.atomic
def link_legacy_concept(*, sheet_concept_id: UUID, canonical_concept_id: UUID) -> Concept:
    """Link an existing `knowledge.Concept` row to a `CanonicalConcept` without breaking it."""
    sheet_concept = Concept.objects.select_for_update().get(pk=sheet_concept_id)
    canonical = resolve_canonical_concept(canonical_concept_id)
    sheet_concept.canonical_concept = canonical
    sheet_concept.save(update_fields=["canonical_concept"])
    return sheet_concept


@transaction.atomic
def merge_canonical_concepts(
    *,
    actor: User,
    from_concept_id: UUID,
    to_concept_id: UUID,
    reason: str,
) -> ConceptMergeRedirect:
    """Human-approved concept merge creating an immutable ConceptMergeRedirect.

    Zero automatic lexical merges: requires explicit operator actor + reason.
    Acquires DAG lock to ensure re-pointed prerequisite edges cannot introduce a cycle.
    """
    _acquire_prereq_dag_lock()
    if from_concept_id == to_concept_id:
        raise ValidationError({"to_concept_id": ["Cannot merge a concept into itself."]})
    src = CanonicalConcept.objects.select_for_update().get(pk=from_concept_id)
    dst = resolve_canonical_concept(to_concept_id)
    if src.pk == dst.pk:
        raise ValidationError({"to_concept_id": ["Merge target resolves back to source concept."]})
    if src.status == CanonicalConcept.Status.MERGED:
        raise ValidationError({"from_concept_id": ["Source concept is already merged."]})

    # Reject merging concepts linked by any prerequisite path (collapsing creates a cycle).
    if would_create_prerequisite_cycle(
        from_concept_id=src.pk, to_concept_id=dst.pk
    ) or would_create_prerequisite_cycle(from_concept_id=dst.pk, to_concept_id=src.pk):
        raise PrerequisiteCycleError(
            {
                "merge": [
                    "Cannot merge concepts that have a prerequisite dependency path between them."
                ]
            }
        )

    # Verify that re-pointing prerequisite edges from src -> dst will not introduce a cycle.
    for rel in ConceptRelation.objects.filter(
        from_concept=src,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
        review_status__in=(
            ConceptRelation.ReviewStatus.DRAFT,
            ConceptRelation.ReviewStatus.APPROVED,
        ),
    ):
        if rel.to_concept_id != dst.pk and would_create_prerequisite_cycle(
            from_concept_id=dst.pk, to_concept_id=rel.to_concept_id
        ):
            raise PrerequisiteCycleError(
                {"merge": ["Merging these concepts would create a prerequisite cycle."]}
            )
    for rel in ConceptRelation.objects.filter(
        to_concept=src,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
        review_status__in=(
            ConceptRelation.ReviewStatus.DRAFT,
            ConceptRelation.ReviewStatus.APPROVED,
        ),
    ):
        if rel.from_concept_id != dst.pk and would_create_prerequisite_cycle(
            from_concept_id=rel.from_concept_id, to_concept_id=dst.pk
        ):
            raise PrerequisiteCycleError(
                {"merge": ["Merging these concepts would create a prerequisite cycle."]}
            )

    redirect = ConceptMergeRedirect.objects.create(
        from_concept=src,
        to_concept=dst,
        reason=reason.strip()[:300] or "Operator merge",
        approved_by=actor,
    )
    src.status = CanonicalConcept.Status.MERGED
    src.version += 1
    src.save(update_fields=["status", "version", "updated_at"])

    # Re-point sheet concepts & active anchors cleanly without violating unique constraints.
    Concept.objects.filter(canonical_concept=src).update(canonical_concept=dst)
    for anchor in ContentAnchor.objects.filter(concept=src).exclude(
        status=ContentAnchor.Status.INVALIDATED
    ):
        duplicate = ContentAnchor.objects.filter(
            concept=dst,
            target_type=anchor.target_type,
            target_id=anchor.target_id,
            content_version_id=anchor.content_version_id,
        ).exclude(status=ContentAnchor.Status.INVALIDATED)
        if duplicate.exists():
            anchor.status = ContentAnchor.Status.INVALIDATED
            anchor.save(update_fields=["status", "updated_at"])
        else:
            anchor.concept = dst
            anchor.save(update_fields=["concept", "updated_at"])

    return redirect


def prerequisite_neighborhood(
    *,
    concept_id: UUID,
    max_depth: int = 2,
) -> list[dict[str, Any]]:
    """Bounded traversal (`max_depth=2` default) for prerequisite lookup & UI visualization.

    Traverses strictly `approved` `prerequisite` edges (incoming to `concept_id`:
    if A is prerequisite for B, A appears in B's prerequisites).
    """
    depth_cap = max(1, min(int(max_depth), 6))
    results: list[dict[str, Any]] = []
    visited: set[UUID] = {concept_id}
    frontier: list[UUID] = [concept_id]

    for depth in range(1, depth_cap + 1):
        if not frontier:
            break
        rels = list(
            ConceptRelation.objects.select_related("from_concept")
            .filter(
                to_concept_id__in=frontier,
                relation_type=ConceptRelation.RelationType.PREREQUISITE,
                review_status=ConceptRelation.ReviewStatus.APPROVED,
                from_concept__status=CanonicalConcept.Status.PUBLISHED,
            )
            .order_by("-strength", "from_concept__canonical_key")
        )
        next_frontier: list[UUID] = []
        for rel in rels:
            prereq = rel.from_concept
            if prereq.pk in visited:
                continue
            visited.add(prereq.pk)
            next_frontier.append(prereq.pk)
            results.append(
                {
                    "concept_id": str(prereq.pk),
                    "canonical_key": prereq.canonical_key,
                    "title_en": prereq.title_en,
                    "title_ar": prereq.title_ar,
                    "domain": prereq.domain,
                    "academic_year": prereq.academic_year,
                    "depth": depth,
                    "strength": rel.strength,
                }
            )
        frontier = next_frontier
    return results


def authorized_anchors_for_student(
    *,
    user: User,
    concept_id: UUID,
) -> list[ContentAnchor]:
    """Return ONLY approved, active ContentAnchors authorized by cohort & entitlement."""
    has_premium = entitlement_decision(user=user, entitlement_code="content.premium").allowed
    has_questions = entitlement_decision(user=user, entitlement_code="questions.access").allowed
    if not has_premium and not has_questions:
        return []

    question_types = {
        ContentAnchor.TargetType.QUESTION_VERSION,
        ContentAnchor.TargetType.WRITTEN_QUESTION,
    }
    anchors = list(
        ContentAnchor.objects.select_related("academic_node")
        .filter(
            concept_id=concept_id,
            status=ContentAnchor.Status.ACTIVE,
            review_status=ContentAnchor.ReviewStatus.APPROVED,
        )
        .order_by("-relevance_weight", "target_type", "id")
    )
    visible: list[ContentAnchor] = []
    for anchor in anchors:
        if not has_premium and anchor.target_type not in question_types:
            continue
        if anchor.academic_node is not None and not can_view_academic_node(
            user=user, node=anchor.academic_node
        ):
            continue
        visible.append(anchor)
    return visible
