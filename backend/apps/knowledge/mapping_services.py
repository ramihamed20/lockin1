"""WP-02 Deterministic Content Mapping Assistance, Bulk Import, Bulk Review & Coverage.

Strict invariants:
- ZERO paid AI calls — 100% deterministic matching using existing verified metadata,
  `Concept`/`ConceptSource` page ranges, `topic`, `source_page`, and bilingual normalized
  `CanonicalConcept` + `ConceptAlias` terminology.
- ZERO automatic publication — imported concepts start `DRAFT`, imported aliases start
  `PENDING`, imported/suggested anchors and relations start `DRAFT` requiring explicit
  human operator approval.
- Complete concurrency-safe cycle prevention across bulk imports and bulk approvals
  under `pg_advisory_xact_lock` + unbounded PostgreSQL 18 recursive `CYCLE` CTE.
- Preserves exact source provenance (`content_version_id`, `academic_node_id`,
  `page_start`/`page_end`, `managed_file_id`, `file_checksum_sha256`).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import F, QuerySet
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.content.models import LearningObject, StudyAssistanceIdea
from apps.questions.models import Question, QuestionVersion

from .graph_services import (
    PrerequisiteCycleError,
    _acquire_prereq_dag_lock,
    add_concept_alias,
    create_canonical_concept,
    create_concept_relation,
    create_content_anchor,
    normalize_alias,
    would_create_prerequisite_cycle,
)
from .models import (
    CanonicalConcept,
    ConceptAlias,
    ConceptRelation,
    ConceptSource,
    ContentAnchor,
)


def _current_companion_ideas() -> QuerySet[StudyAssistanceIdea]:
    return StudyAssistanceIdea.objects.filter(
        is_published=True,
        source_version_id=F("source_version__learning_object__published_version_id"),
        source_version__learning_object__archived_at__isnull=True,
    )


@transaction.atomic
def bulk_import_concepts_and_aliases(
    *,
    actor: User,
    items: Sequence[dict[str, Any]],
    relations: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Batch-import structured concepts (DRAFT), aliases (PENDING), and cycle-checked relations.

    Acquires the prerequisite DAG advisory lock so multi-edge batch imports can NEVER
    introduce cycles (even across concurrent imports or admin mutations). Any cycle rolls
    back the entire batch atomically with HTTP 409 `PrerequisiteCycleError`.
    """
    if not isinstance(items, Sequence) or len(items) > 500:
        raise ValidationError({"items": ["Provide between 0 and 500 concept items per batch."]})

    _acquire_prereq_dag_lock()

    created_concepts = 0
    reused_concepts = 0
    created_aliases = 0
    created_relations = 0
    key_to_concept: dict[str, CanonicalConcept] = {}

    for idx, entry in enumerate(items):
        if not isinstance(entry, dict):
            raise ValidationError({"items": [f"Item #{idx} must be an object."]})
        key = str(entry.get("canonical_key", "")).strip().lower()
        if not key:
            raise ValidationError({"items": [f"Item #{idx} is missing canonical_key."]})

        existing = CanonicalConcept.objects.filter(canonical_key=key).first()
        if existing is not None:
            concept = existing
            reused_concepts += 1
        else:
            title_en = str(entry.get("title_en", "")).strip()
            title_ar = str(entry.get("title_ar", "")).strip() or title_en
            domain = str(entry.get("domain", "general")).strip().lower() or "general"
            raw_year = entry.get("academic_year")
            academic_year = (
                int(str(raw_year)) if raw_year is not None and str(raw_year).strip() else None
            )
            concept = create_canonical_concept(
                actor=actor,
                canonical_key=key,
                title_en=title_en,
                title_ar=title_ar,
                domain=domain,
                academic_year=academic_year,
                description_en=str(entry.get("description_en", "")),
                description_ar=str(entry.get("description_ar", "")),
            )
            created_concepts += 1
        key_to_concept[key] = concept

        raw_aliases = entry.get("aliases") or []
        if isinstance(raw_aliases, list):
            for alias_spec in raw_aliases:
                lang: str = str(ConceptAlias.Language.EN)
                if isinstance(alias_spec, str):
                    alias_text = alias_spec.strip()
                elif isinstance(alias_spec, dict):
                    alias_text = str(alias_spec.get("alias", "")).strip()
                    lang = str(alias_spec.get("language", ConceptAlias.Language.EN)).lower()
                    if lang not in ConceptAlias.Language.values:
                        lang = str(ConceptAlias.Language.EN)
                else:
                    continue
                if not alias_text:
                    continue
                norm = normalize_alias(alias_text)
                if not norm:
                    continue
                existed_alias = ConceptAlias.objects.filter(
                    concept=concept, normalized_alias=norm, language=lang
                ).exists()
                add_concept_alias(
                    concept_id=concept.pk,
                    alias=alias_text,
                    language=lang,
                    source=ConceptAlias.Source.CURRICULUM,
                )
                if not existed_alias:
                    created_aliases += 1

    for idx, rel_spec in enumerate(relations or []):
        if not isinstance(rel_spec, dict):
            raise ValidationError({"relations": [f"Relation #{idx} must be an object."]})
        from_key = str(rel_spec.get("from_canonical_key", "")).strip().lower()
        to_key = str(rel_spec.get("to_canonical_key", "")).strip().lower()
        rel_type = str(
            rel_spec.get("relation_type", ConceptRelation.RelationType.PREREQUISITE)
        ).lower()
        strength = float(rel_spec.get("strength", 0.8))

        src = (
            key_to_concept.get(from_key)
            or CanonicalConcept.objects.filter(canonical_key=from_key).first()
        )
        dst = (
            key_to_concept.get(to_key)
            or CanonicalConcept.objects.filter(canonical_key=to_key).first()
        )
        if src is None or dst is None:
            raise ValidationError(
                {"relations": [f"Relation #{idx} references unknown concept key(s)."]}
            )
        create_concept_relation(
            from_concept_id=src.pk,
            to_concept_id=dst.pk,
            relation_type=rel_type,
            strength=strength,
            provenance=ConceptRelation.Provenance.MANUAL,
        )
        created_relations += 1

    AuditRecord.objects.create(
        actor=actor,
        action="knowledge.graph.bulk_import",
        target_type="canonical_concept_batch",
        target_id=f"batch:{len(items)}",
        metadata={
            "created_concepts": created_concepts,
            "reused_concepts": reused_concepts,
            "created_aliases": created_aliases,
            "created_relations": created_relations,
        },
    )
    return {
        "created_concepts": created_concepts,
        "reused_concepts": reused_concepts,
        "created_aliases": created_aliases,
        "created_relations": created_relations,
        "all_concepts_draft_only": True,
    }


@transaction.atomic
def bulk_approve_concept_relations(
    *,
    actor: User,
    relation_ids: Sequence[UUID],
) -> dict[str, Any]:
    """Approve multiple relations atomically under DAG advisory lock with cycle verification."""
    _acquire_prereq_dag_lock()
    ids = list(dict.fromkeys(relation_ids))
    if not ids or len(ids) > 200:
        raise ValidationError({"relation_ids": ["Provide 1 to 200 relation IDs."]})

    rels = list(ConceptRelation.objects.select_for_update().filter(pk__in=ids).order_by("id"))
    if len(rels) != len(ids):
        raise ValidationError({"relation_ids": ["One or more relation IDs do not exist."]})

    now = timezone.now()
    for rel in rels:
        if rel.from_concept_id == rel.to_concept_id:
            raise PrerequisiteCycleError({"relation": ["Self-referential relation is forbidden."]})
        if (
            rel.relation_type == ConceptRelation.RelationType.PREREQUISITE
            and would_create_prerequisite_cycle(
                from_concept_id=rel.from_concept_id,
                to_concept_id=rel.to_concept_id,
            )
        ):
            raise PrerequisiteCycleError(
                {"relation": [f"Approving relation {rel.pk} would create a prerequisite cycle."]}
            )
        rel.review_status = ConceptRelation.ReviewStatus.APPROVED
        rel.approved_by = actor
        rel.approved_at = now
        rel.version += 1
        rel.save(
            update_fields=["review_status", "approved_by", "approved_at", "version", "updated_at"]
        )

    AuditRecord.objects.create(
        actor=actor,
        action="knowledge.graph.bulk_approve_relations",
        target_type="concept_relation_batch",
        target_id=f"batch:{len(rels)}",
        metadata={"approved_count": len(rels), "relation_ids": [str(r.pk) for r in rels]},
    )
    return {"approved_count": len(rels), "relation_ids": [str(r.pk) for r in rels]}


@transaction.atomic
def bulk_review_content_anchors(
    *,
    actor: User,
    anchor_ids: Sequence[UUID],
    review_status: str,
) -> dict[str, Any]:
    """Bulk approve or reject draft/suggested ContentAnchors atomically."""
    if review_status not in (
        ContentAnchor.ReviewStatus.APPROVED,
        ContentAnchor.ReviewStatus.REJECTED,
    ):
        raise ValidationError({"review_status": ["Must be 'approved' or 'rejected'."]})
    ids = list(dict.fromkeys(anchor_ids))
    if not ids or len(ids) > 200:
        raise ValidationError({"anchor_ids": ["Provide 1 to 200 anchor IDs."]})

    now = timezone.now()
    updated = ContentAnchor.objects.filter(pk__in=ids).update(
        review_status=review_status,
        approved_by=actor,
        approved_at=now,
        updated_at=now,
    )
    AuditRecord.objects.create(
        actor=actor,
        action=f"knowledge.anchors.bulk_{review_status}",
        target_type="content_anchor_batch",
        target_id=f"batch:{updated}",
        metadata={
            "review_status": review_status,
            "updated_count": updated,
            "anchor_ids": [str(aid) for aid in ids],
        },
    )
    return {"review_status": review_status, "updated_count": updated}


def _build_concept_term_index() -> list[tuple[CanonicalConcept, list[str]]]:
    """Build normalized bilingual phrase index for active (non-merged) CanonicalConcepts."""
    concepts = list(
        CanonicalConcept.objects.exclude(status=CanonicalConcept.Status.MERGED)
        .prefetch_related("aliases")
        .order_by("canonical_key")
    )
    indexed: list[tuple[CanonicalConcept, list[str]]] = []
    for c in concepts:
        terms: set[str] = set()
        for raw in (c.title_en, c.title_ar):
            norm = normalize_alias(raw)
            if len(norm) >= 3:
                terms.add(norm)
        for alias in c.aliases.all():
            if (
                alias.review_status != ConceptAlias.ReviewStatus.REJECTED
                and len(alias.normalized_alias) >= 3
            ):
                terms.add(alias.normalized_alias)
        if terms:
            indexed.append((c, sorted(terms, key=len, reverse=True)))
    return indexed


def suggest_content_anchors(
    *,
    subject_id: UUID | None = None,
    sheet_id: UUID | None = None,
    limit: int = 50,
    create_drafts: bool = False,
) -> dict[str, Any]:
    """Deterministically suggest reviewable DRAFT ContentAnchors (ZERO paid AI, ZERO auto-publish).

    Sources used (in priority order):
    1. Existing `knowledge.ConceptSource` rows whose sheet `Concept` is linked to a
       `CanonicalConcept` (exact source page + file provenance).
    2. `QuestionVersion` rows whose `(source_learning_object, source_page)` falls inside a
       linked `ConceptSource` page range.
    3. Deterministic bilingual normalized terminology matching against `QuestionVersion.topic`,
       `QuestionVersion.prompt`, and `QuestionVersion.explanation`.
    """
    cap = max(1, min(int(limit), 200))
    existing_pairs: set[tuple[UUID, str, str, UUID | None]] = set(
        ContentAnchor.objects.exclude(status=ContentAnchor.Status.INVALIDATED).values_list(
            "concept_id", "target_type", "target_id", "content_version_id"
        )
    )

    suggestions: list[dict[str, Any]] = []
    drafts_created = 0

    def _emit_suggestion(
        *,
        concept: CanonicalConcept,
        target_type: str,
        target_id: str,
        content_version_id: UUID | None,
        academic_node_id: UUID | None,
        page_start: int | None,
        page_end: int | None,
        managed_file_id: UUID | None,
        match_method: str,
        matched_term: str,
        confidence: float,
    ) -> None:
        nonlocal drafts_created
        if len(suggestions) >= cap:
            return
        dedup_key = (concept.pk, target_type, target_id, content_version_id)
        if dedup_key in existing_pairs:
            return
        existing_pairs.add(dedup_key)

        created_anchor_id: str | None = None
        if create_drafts:
            anchor = create_content_anchor(
                concept_id=concept.pk,
                target_type=target_type,
                target_id=target_id,
                academic_node_id=academic_node_id,
                content_version_id=content_version_id,
                managed_file_id=managed_file_id,
                page_start=page_start,
                page_end=page_end,
                source_quote=f"{match_method}:{matched_term}"[:200],
                relevance_weight=max(0.5, min(1.0, confidence)),
                provenance=ContentAnchor.Provenance.CURRICULUM,
            )
            created_anchor_id = str(anchor.pk)
            drafts_created += 1

        suggestions.append(
            {
                "anchor_id": created_anchor_id,
                "concept_id": str(concept.pk),
                "canonical_key": concept.canonical_key,
                "concept_title_en": concept.title_en,
                "concept_title_ar": concept.title_ar,
                "target_type": target_type,
                "target_id": target_id,
                "content_version_id": str(content_version_id) if content_version_id else None,
                "academic_node_id": str(academic_node_id) if academic_node_id else None,
                "page_start": page_start,
                "page_end": page_end,
                "match_method": match_method,
                "matched_term": matched_term,
                "confidence": round(confidence, 2),
                "review_status": ContentAnchor.ReviewStatus.DRAFT,
            }
        )

    # 1) Linked ConceptSource page-range provenance -> sheet_page suggestions
    sources_qs = ConceptSource.objects.select_related(
        "concept__canonical_concept", "concept__sheet__published_version"
    ).filter(
        concept__canonical_concept__isnull=False,
        concept__sheet__archived_at__isnull=True,
        source_version_id=F("concept__sheet__published_version_id"),
    )
    if sheet_id is not None:
        sources_qs = sources_qs.filter(concept__sheet_id=sheet_id)
    if subject_id is not None:
        sources_qs = sources_qs.filter(
            concept__sheet__published_version__academic_node_id=subject_id
        )

    page_map_by_sheet: dict[UUID, list[tuple[int, int, CanonicalConcept]]] = {}
    for src in sources_qs[:200]:
        canonical = src.concept.canonical_concept
        if canonical is None or canonical.status == CanonicalConcept.Status.MERGED:
            continue
        sheet = src.concept.sheet
        pub_ver = sheet.published_version
        node_id = pub_ver.academic_node_id if pub_ver is not None else None
        page_map_by_sheet.setdefault(sheet.pk, []).append((src.page_start, src.page_end, canonical))
        _emit_suggestion(
            concept=canonical,
            target_type=ContentAnchor.TargetType.SHEET_PAGE,
            target_id=f"{sheet.pk}:p{src.page_start}-{src.page_end}",
            content_version_id=src.source_version_id,
            academic_node_id=node_id,
            page_start=src.page_start,
            page_end=src.page_end,
            managed_file_id=src.source_file_id,
            match_method="verified_concept_source_pages",
            matched_term=src.concept.title,
            confidence=0.95,
        )

    # 2) Published QuestionVersions -> source_page range match OR bilingual terminology match
    qv_qs = (
        QuestionVersion.objects.select_related(
            "question", "academic_node", "source_learning_object"
        )
        .filter(
            question__workflow_status=Question.WorkflowStatus.PUBLISHED,
            pk=F("question__published_version_id"),
        )
        .order_by("created_at", "id")
    )
    if sheet_id is not None:
        qv_qs = qv_qs.filter(source_learning_object_id=sheet_id)
    if subject_id is not None:
        qv_qs = qv_qs.filter(academic_node_id=subject_id)

    term_index = _build_concept_term_index()

    for qv in qv_qs[:400]:
        if len(suggestions) >= cap:
            break
        # 2a) Source page range match against verified ConceptSource
        if qv.source_learning_object_id and qv.source_page is not None:
            for p_start, p_end, canonical in page_map_by_sheet.get(
                qv.source_learning_object_id, ()
            ):
                if p_start <= qv.source_page <= p_end:
                    _emit_suggestion(
                        concept=canonical,
                        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
                        target_id=str(qv.pk),
                        content_version_id=qv.pk,
                        academic_node_id=qv.academic_node_id,
                        page_start=qv.source_page,
                        page_end=qv.source_page,
                        managed_file_id=None,
                        match_method="source_page_overlap",
                        matched_term=f"page {qv.source_page}",
                        confidence=0.90,
                    )

        # 2b) Deterministic bilingual terminology match on topic / prompt / explanation
        norm_topic = normalize_alias(qv.topic or "")
        norm_prompt = normalize_alias(qv.prompt or "")
        norm_expl = normalize_alias(qv.explanation or "")
        for concept, terms in term_index:
            if len(suggestions) >= cap:
                break
            matched: tuple[str, str, float] | None = None
            for term in terms:
                if norm_topic and term in norm_topic:
                    matched = ("topic_terminology_match", term, 0.90)
                    break
                if norm_prompt and term in norm_prompt:
                    matched = ("prompt_terminology_match", term, 0.80)
                    break
                if norm_expl and term in norm_expl:
                    matched = ("explanation_terminology_match", term, 0.70)
                    break
            if matched is not None:
                method, term, conf = matched
                _emit_suggestion(
                    concept=concept,
                    target_type=ContentAnchor.TargetType.QUESTION_VERSION,
                    target_id=str(qv.pk),
                    content_version_id=qv.pk,
                    academic_node_id=qv.academic_node_id,
                    page_start=qv.source_page,
                    page_end=qv.source_page,
                    managed_file_id=None,
                    match_method=method,
                    matched_term=term,
                    confidence=conf,
                )

    # 3) Published Study Companion cards (StudyAssistanceIdea) -> page overlap or terminology match
    if len(suggestions) < cap:
        idea_qs = (
            _current_companion_ideas()
            .select_related("source_version", "source_version__academic_node")
            .order_by("page", "position", "id")
        )
        if sheet_id is not None:
            idea_qs = idea_qs.filter(source_version__learning_object_id=sheet_id)
        if subject_id is not None:
            idea_qs = idea_qs.filter(source_version__academic_node_id=subject_id)

        for idea in idea_qs[:300]:
            if len(suggestions) >= cap:
                break
            lo_id = idea.source_version.learning_object_id
            node_id = idea.source_version.academic_node_id
            if idea.page is not None:
                for p_start, p_end, canonical in page_map_by_sheet.get(lo_id, ()):
                    if p_start <= idea.page <= p_end:
                        _emit_suggestion(
                            concept=canonical,
                            target_type=ContentAnchor.TargetType.COMPANION_IDEA,
                            target_id=str(idea.pk),
                            content_version_id=idea.source_version_id,
                            academic_node_id=node_id,
                            page_start=idea.page,
                            page_end=idea.page,
                            managed_file_id=None,
                            match_method="companion_page_overlap",
                            matched_term=f"page {idea.page}",
                            confidence=0.88,
                        )

            norm_title = normalize_alias(f"{idea.teaser or ''} {idea.question or ''}")
            norm_body = normalize_alias(idea.explanation or "")
            for concept, terms in term_index:
                if len(suggestions) >= cap:
                    break
                matched_card: tuple[str, str, float] | None = None
                for term in terms:
                    if norm_title and term in norm_title:
                        matched_card = ("companion_title_terminology_match", term, 0.85)
                        break
                    if norm_body and term in norm_body:
                        matched_card = ("companion_body_terminology_match", term, 0.72)
                        break
                if matched_card is not None:
                    method, term, conf = matched_card
                    _emit_suggestion(
                        concept=concept,
                        target_type=ContentAnchor.TargetType.COMPANION_IDEA,
                        target_id=str(idea.pk),
                        content_version_id=idea.source_version_id,
                        academic_node_id=node_id,
                        page_start=idea.page,
                        page_end=idea.page,
                        managed_file_id=None,
                        match_method=method,
                        matched_term=term,
                        confidence=conf,
                    )

    return {
        "suggestions_count": len(suggestions),
        "drafts_created": drafts_created,
        "auto_published": False,
        "suggestions": suggestions,
    }


def mapping_coverage_report(
    *,
    subject_id: UUID | None = None,
    unmapped_limit: int = 30,
) -> dict[str, Any]:
    """Compute WP-02 concept-mapping coverage by subject, sheet, and question bank."""
    cap = max(1, min(int(unmapped_limit), 100))

    approved_qver_ids = set(
        ContentAnchor.objects.filter(
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            status=ContentAnchor.Status.ACTIVE,
            review_status=ContentAnchor.ReviewStatus.APPROVED,
            content_version_id__isnull=False,
        ).values_list("content_version_id", flat=True)
    )
    draft_qver_ids = set(
        ContentAnchor.objects.filter(
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            status=ContentAnchor.Status.ACTIVE,
            review_status=ContentAnchor.ReviewStatus.DRAFT,
            content_version_id__isnull=False,
        ).values_list("content_version_id", flat=True)
    )
    approved_sheet_ver_ids = set(
        ContentAnchor.objects.filter(
            target_type=ContentAnchor.TargetType.SHEET_PAGE,
            status=ContentAnchor.Status.ACTIVE,
            review_status=ContentAnchor.ReviewStatus.APPROVED,
            content_version_id__isnull=False,
        ).values_list("content_version_id", flat=True)
    )

    q_qs = Question.objects.select_related(
        "published_version__academic_node",
        "published_version__source_learning_object__published_version",
    ).filter(
        workflow_status=Question.WorkflowStatus.PUBLISHED,
        published_version__isnull=False,
    )
    if subject_id is not None:
        q_qs = q_qs.filter(published_version__academic_node_id=subject_id)

    total_q = 0
    approved_q = 0
    draft_only_q = 0
    by_subject: dict[str, dict[str, Any]] = {}
    by_sheet: dict[str, dict[str, Any]] = {}
    unmapped_questions: list[dict[str, Any]] = []

    for q in q_qs.order_by("created_at", "id"):
        qv = q.published_version
        if qv is None:
            continue
        total_q += 1
        is_approved = qv.pk in approved_qver_ids
        is_draft = (not is_approved) and (qv.pk in draft_qver_ids)
        if is_approved:
            approved_q += 1
        elif is_draft:
            draft_only_q += 1
        elif len(unmapped_questions) < cap:
            unmapped_questions.append(
                {
                    "question_id": str(q.pk),
                    "question_version_id": str(qv.pk),
                    "academic_node_id": str(qv.academic_node_id),
                    "academic_node_title": qv.academic_node.title,
                    "sheet_id": str(qv.source_learning_object_id)
                    if qv.source_learning_object_id
                    else None,
                    "topic": qv.topic,
                    "source_page": qv.source_page,
                    "prompt_preview": qv.prompt[:120],
                }
            )

        node_key = str(qv.academic_node_id)
        subj = by_subject.setdefault(
            node_key,
            {
                "academic_node_id": node_key,
                "title": qv.academic_node.title,
                "slug": qv.academic_node.slug,
                "total_questions": 0,
                "approved_mapped": 0,
                "draft_mapped": 0,
                "unmapped": 0,
            },
        )
        subj["total_questions"] += 1
        if is_approved:
            subj["approved_mapped"] += 1
        elif is_draft:
            subj["draft_mapped"] += 1
        else:
            subj["unmapped"] += 1

        source_lo = qv.source_learning_object
        if source_lo is not None:
            sh_key = str(source_lo.pk)
            sh_entry = by_sheet.setdefault(
                sh_key,
                {
                    "sheet_id": sh_key,
                    "title": getattr(
                        source_lo.published_version,
                        "title",
                        sh_key,
                    ),
                    "total_questions": 0,
                    "approved_mapped": 0,
                    "draft_mapped": 0,
                    "unmapped": 0,
                    "has_approved_sheet_page_anchor": (
                        source_lo.published_version_id in approved_sheet_ver_ids
                    ),
                },
            )
            sh_entry["total_questions"] += 1
            if is_approved:
                sh_entry["approved_mapped"] += 1
            elif is_draft:
                sh_entry["draft_mapped"] += 1
            else:
                sh_entry["unmapped"] += 1

    # Also identify published sheets with zero approved anchors.
    sheets_qs = LearningObject.objects.select_related("published_version__academic_node").filter(
        published_version__isnull=False
    )
    if subject_id is not None:
        sheets_qs = sheets_qs.filter(published_version__academic_node_id=subject_id)

    unmapped_sheets: list[dict[str, Any]] = []
    total_sheets = 0
    mapped_sheets = 0
    for sh in sheets_qs.order_by("created_at", "id"):
        pv = sh.published_version
        if pv is None:
            continue
        total_sheets += 1
        sh_stat = by_sheet.get(str(sh.pk))
        has_any = (pv.pk in approved_sheet_ver_ids) or (
            sh_stat is not None and sh_stat["approved_mapped"] > 0
        )
        if has_any:
            mapped_sheets += 1
        elif len(unmapped_sheets) < cap:
            unmapped_sheets.append(
                {
                    "sheet_id": str(sh.pk),
                    "version_id": str(pv.pk),
                    "title": pv.title,
                    "academic_node_id": str(pv.academic_node_id),
                    "academic_node_title": pv.academic_node.title,
                }
            )

    # Also compute Study Companion cards (StudyAssistanceIdea) coverage & unmapped list.
    card_anchors = ContentAnchor.objects.filter(
        target_type=ContentAnchor.TargetType.COMPANION_IDEA,
        status=ContentAnchor.Status.ACTIVE,
        review_status__in=(ContentAnchor.ReviewStatus.APPROVED, ContentAnchor.ReviewStatus.DRAFT),
        content_version_id__isnull=False,
    ).values_list("target_id", "content_version_id", "review_status")
    mapped_cards: dict[str, set[tuple[str, UUID]]] = {
        ContentAnchor.ReviewStatus.APPROVED: set(),
        ContentAnchor.ReviewStatus.DRAFT: set(),
    }
    for target_id, version_id, review_status in card_anchors.iterator():
        if version_id is not None:
            mapped_cards[review_status].add((target_id, version_id))
    cards_qs = _current_companion_ideas().select_related(
        "source_version", "source_version__academic_node"
    )
    if subject_id is not None:
        cards_qs = cards_qs.filter(source_version__academic_node_id=subject_id)

    total_cards = 0
    approved_cards = 0
    draft_cards = 0
    unmapped_companion_cards: list[dict[str, Any]] = []
    for card in cards_qs.order_by("page", "position", "id"):
        total_cards += 1
        cid_str = str(card.pk)
        identity = (cid_str, card.source_version_id)
        if identity in mapped_cards[ContentAnchor.ReviewStatus.APPROVED]:
            approved_cards += 1
        elif identity in mapped_cards[ContentAnchor.ReviewStatus.DRAFT]:
            draft_cards += 1
        elif len(unmapped_companion_cards) < cap:
            unmapped_companion_cards.append(
                {
                    "idea_id": cid_str,
                    "title": (card.teaser or card.question or "")[:120],
                    "kind": card.kind,
                    "page": card.page,
                    "sheet_id": str(card.source_version.learning_object_id),
                    "academic_node_id": str(card.source_version.academic_node_id),
                    "academic_node_title": card.source_version.academic_node.title,
                }
            )

    def _with_pct(row: dict[str, Any]) -> dict[str, Any]:
        tot = int(row["total_questions"])
        pct = round((int(row["approved_mapped"]) / tot) * 100.0, 1) if tot > 0 else 0.0
        return {**row, "coverage_pct": pct}

    return {
        "question_bank": {
            "total_questions": total_q,
            "approved_mapped": approved_q,
            "draft_mapped": draft_only_q,
            "unmapped": max(0, total_q - approved_q - draft_only_q),
            "coverage_pct": round((approved_q / total_q) * 100.0, 1) if total_q > 0 else 0.0,
        },
        "sheets_summary": {
            "total_sheets": total_sheets,
            "mapped_sheets": mapped_sheets,
            "unmapped_sheets_count": max(0, total_sheets - mapped_sheets),
            "coverage_pct": round((mapped_sheets / total_sheets) * 100.0, 1)
            if total_sheets > 0
            else 0.0,
        },
        "companion_cards": {
            "total_cards": total_cards,
            "approved_mapped": approved_cards,
            "draft_mapped": draft_cards,
            "unmapped": max(0, total_cards - approved_cards - draft_cards),
            "coverage_pct": round((approved_cards / total_cards) * 100.0, 1)
            if total_cards > 0
            else 0.0,
        },
        "by_subject": sorted(
            (_with_pct(r) for r in by_subject.values()),
            key=lambda x: (x["coverage_pct"], x["title"]),
        ),
        "by_sheet": sorted(
            (_with_pct(r) for r in by_sheet.values()),
            key=lambda x: (x["coverage_pct"], x["title"]),
        ),
        "unmapped_questions": unmapped_questions,
        "unmapped_sheets": unmapped_sheets,
        "unmapped_companion_cards": unmapped_companion_cards,
    }
