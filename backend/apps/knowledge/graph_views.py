"""Admin 3.0 Concept Graph management REST API (`/api/v1/operations/admin/knowledge/...`)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db.models import Count, Q
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotAuthenticated, NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability

from .graph_services import (
    add_concept_alias,
    approve_concept_relation,
    create_canonical_concept,
    create_concept_relation,
    create_content_anchor,
    link_legacy_concept,
    merge_canonical_concepts,
    prerequisite_neighborhood,
    publish_canonical_concept,
    reject_concept_relation,
    review_concept_alias,
    review_content_anchor,
    update_canonical_concept,
)
from .models import (
    CanonicalConcept,
    Concept,
    ConceptAlias,
    ConceptRelation,
    ContentAnchor,
)


def _actor(request: Request) -> User:
    user = request.user
    if not isinstance(user, User):
        raise NotAuthenticated()
    return user


def _serialize_concept(c: CanonicalConcept, *, include_details: bool = False) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": str(c.pk),
        "canonical_key": c.canonical_key,
        "title_en": c.title_en,
        "title_ar": c.title_ar,
        "domain": c.domain,
        "academic_year": c.academic_year,
        "description_en": c.description_en,
        "description_ar": c.description_ar,
        "status": c.status,
        "version": c.version,
        "approved_at": c.approved_at.isoformat() if c.approved_at else None,
        "created_at": c.created_at.isoformat(),
        "updated_at": c.updated_at.isoformat(),
    }
    if hasattr(c, "alias_count"):
        payload["alias_count"] = c.alias_count
    if hasattr(c, "anchor_count"):
        payload["anchor_count"] = c.anchor_count
    if include_details:
        payload["aliases"] = [
            {
                "id": str(a.pk),
                "alias": a.alias,
                "normalized_alias": a.normalized_alias,
                "language": a.language,
                "source": a.source,
                "review_status": a.review_status,
            }
            for a in c.aliases.all().order_by("language", "alias")
        ]
        payload["outgoing_relations"] = [
            {
                "id": str(r.pk),
                "from_concept_id": str(r.from_concept_id),
                "to_concept_id": str(r.to_concept_id),
                "to_canonical_key": r.to_concept.canonical_key,
                "to_title_en": r.to_concept.title_en,
                "to_title_ar": r.to_concept.title_ar,
                "relation_type": r.relation_type,
                "strength": r.strength,
                "provenance": r.provenance,
                "review_status": r.review_status,
            }
            for r in c.outgoing_relations.select_related("to_concept").all()
        ]
        payload["incoming_relations"] = [
            {
                "id": str(r.pk),
                "from_concept_id": str(r.from_concept_id),
                "from_canonical_key": r.from_concept.canonical_key,
                "from_title_en": r.from_concept.title_en,
                "from_title_ar": r.from_concept.title_ar,
                "to_concept_id": str(r.to_concept_id),
                "relation_type": r.relation_type,
                "strength": r.strength,
                "provenance": r.provenance,
                "review_status": r.review_status,
            }
            for r in c.incoming_relations.select_related("from_concept").all()
        ]
        payload["anchors"] = [
            {
                "id": str(a.pk),
                "target_type": a.target_type,
                "target_id": a.target_id,
                "academic_node_id": str(a.academic_node_id) if a.academic_node_id else None,
                "content_version_id": str(a.content_version_id) if a.content_version_id else None,
                "managed_file_id": str(a.managed_file_id) if a.managed_file_id else None,
                "file_checksum_sha256": a.file_checksum_sha256,
                "page_start": a.page_start,
                "page_end": a.page_end,
                "relevance_weight": a.relevance_weight,
                "status": a.status,
                "review_status": a.review_status,
            }
            for a in c.anchors.all().order_by("-created_at")
        ]
        payload["prerequisites"] = prerequisite_neighborhood(concept_id=c.pk, max_depth=2)
    return payload


class _KnowledgeAdminView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_VIEW

    def get_permissions(self):  # type: ignore[no-untyped-def]
        self.required_capability = (
            Capability.CONTENT_VIEW
            if self.request.method in ("GET", "HEAD", "OPTIONS")
            else Capability.CONTENT_MANAGE
        )
        return super().get_permissions()


class AdminCanonicalConceptCollectionView(_KnowledgeAdminView):
    @extend_schema(
        operation_id="operations_admin_knowledge_concepts_list",
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request: Request) -> Response:
        qs = CanonicalConcept.objects.annotate(
            alias_count=Count("aliases", distinct=True),
            anchor_count=Count("anchors", distinct=True),
        )
        q = str(request.query_params.get("q", "")).strip()
        if q:
            qs = qs.filter(
                Q(canonical_key__icontains=q)
                | Q(title_en__icontains=q)
                | Q(title_ar__icontains=q)
                | Q(domain__icontains=q)
            )
        status_filter = str(request.query_params.get("status", "")).strip()
        if status_filter:
            qs = qs.filter(status=status_filter)
        domain_filter = str(request.query_params.get("domain", "")).strip()
        if domain_filter:
            qs = qs.filter(domain=domain_filter)
        limit = max(1, min(int(request.query_params.get("limit", 50)), 200))
        offset = max(0, int(request.query_params.get("offset", 0)))
        total = qs.count()
        items = list(qs.order_by("domain", "canonical_key")[offset : offset + limit])
        return Response(
            {
                "total": total,
                "limit": limit,
                "offset": offset,
                "results": [_serialize_concept(c) for c in items],
            }
        )

    @extend_schema(responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        data = request.data
        concept = create_canonical_concept(
            actor=_actor(request),
            canonical_key=str(data.get("canonical_key", "")),
            title_en=str(data.get("title_en", "")),
            title_ar=str(data.get("title_ar", "")),
            domain=str(data.get("domain", "")),
            academic_year=(
                int(data["academic_year"]) if data.get("academic_year") not in (None, "") else None
            ),
            description_en=str(data.get("description_en", "")),
            description_ar=str(data.get("description_ar", "")),
        )
        return Response(
            _serialize_concept(concept, include_details=True),
            status=status.HTTP_201_CREATED,
        )


class AdminCanonicalConceptDetailView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request, concept_id: UUID) -> Response:
        concept = CanonicalConcept.objects.filter(pk=concept_id).first()
        if concept is None:
            raise NotFound("Canonical concept not found.")
        return Response(_serialize_concept(concept, include_details=True))

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def patch(self, request: Request, concept_id: UUID) -> Response:
        data = request.data
        if not CanonicalConcept.objects.filter(pk=concept_id).exists():
            raise NotFound("Canonical concept not found.")
        concept = update_canonical_concept(
            concept_id=concept_id,
            title_en=data.get("title_en"),
            title_ar=data.get("title_ar"),
            domain=data.get("domain"),
            academic_year=(
                int(data["academic_year"])
                if "academic_year" in data and data["academic_year"] not in (None, "")
                else None
            ),
            description_en=data.get("description_en"),
            description_ar=data.get("description_ar"),
            status=data.get("status"),
        )
        return Response(_serialize_concept(concept, include_details=True))


class AdminCanonicalConceptPublishView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, concept_id: UUID) -> Response:
        if not CanonicalConcept.objects.filter(pk=concept_id).exists():
            raise NotFound("Canonical concept not found.")
        concept = publish_canonical_concept(actor=_actor(request), concept_id=concept_id)
        return Response(_serialize_concept(concept, include_details=True))


class AdminCanonicalConceptMergeView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, concept_id: UUID) -> Response:
        to_raw = request.data.get("to_concept_id")
        if not to_raw:
            raise ValidationError({"to_concept_id": ["Target concept ID is required."]})
        redirect = merge_canonical_concepts(
            actor=_actor(request),
            from_concept_id=concept_id,
            to_concept_id=UUID(str(to_raw)),
            reason=str(request.data.get("reason", "Admin merge")),
        )
        return Response(
            {
                "id": str(redirect.pk),
                "from_concept_id": str(redirect.from_concept_id),
                "to_concept_id": str(redirect.to_concept_id),
                "reason": redirect.reason,
            }
        )


class AdminConceptAliasCollectionView(_KnowledgeAdminView):
    @extend_schema(responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request, concept_id: UUID) -> Response:
        alias = add_concept_alias(
            concept_id=concept_id,
            alias=str(request.data.get("alias", "")),
            language=str(request.data.get("language", ConceptAlias.Language.EN)),
            source=str(request.data.get("source", ConceptAlias.Source.MANUAL)),
        )
        return Response(
            {
                "id": str(alias.pk),
                "concept_id": str(alias.concept_id),
                "alias": alias.alias,
                "normalized_alias": alias.normalized_alias,
                "language": alias.language,
                "review_status": alias.review_status,
            },
            status=status.HTTP_201_CREATED,
        )


class AdminConceptAliasReviewView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, alias_id: UUID) -> Response:
        approve = bool(request.data.get("approve", True))
        alias = review_concept_alias(actor=_actor(request), alias_id=alias_id, approve=approve)
        return Response({"id": str(alias.pk), "review_status": alias.review_status})


class AdminConceptRelationCollectionView(_KnowledgeAdminView):
    @extend_schema(responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        data = request.data
        rel = create_concept_relation(
            from_concept_id=UUID(str(data["from_concept_id"])),
            to_concept_id=UUID(str(data["to_concept_id"])),
            relation_type=str(data.get("relation_type", ConceptRelation.RelationType.PREREQUISITE)),
            strength=float(data.get("strength", 0.8)),
            provenance=str(data.get("provenance", ConceptRelation.Provenance.MANUAL)),
        )
        return Response(
            {
                "id": str(rel.pk),
                "from_concept_id": str(rel.from_concept_id),
                "to_concept_id": str(rel.to_concept_id),
                "relation_type": rel.relation_type,
                "strength": rel.strength,
                "review_status": rel.review_status,
            },
            status=status.HTTP_201_CREATED,
        )


class AdminConceptRelationApproveView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, relation_id: UUID) -> Response:
        if not ConceptRelation.objects.filter(pk=relation_id).exists():
            raise NotFound("Relation not found.")
        rel = approve_concept_relation(actor=_actor(request), relation_id=relation_id)
        return Response(
            {
                "id": str(rel.pk),
                "review_status": rel.review_status,
                "version": rel.version,
            }
        )


class AdminConceptRelationRejectView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, relation_id: UUID) -> Response:
        if not ConceptRelation.objects.filter(pk=relation_id).exists():
            raise NotFound("Relation not found.")
        rel = reject_concept_relation(actor=_actor(request), relation_id=relation_id)
        return Response({"id": str(rel.pk), "review_status": rel.review_status})


class AdminContentAnchorCollectionView(_KnowledgeAdminView):
    @extend_schema(responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        data = request.data
        anchor = create_content_anchor(
            concept_id=UUID(str(data["concept_id"])),
            target_type=str(data["target_type"]),
            target_id=str(data["target_id"]),
            academic_node_id=(
                UUID(str(data["academic_node_id"])) if data.get("academic_node_id") else None
            ),
            content_version_id=(
                UUID(str(data["content_version_id"])) if data.get("content_version_id") else None
            ),
            managed_file_id=(
                UUID(str(data["managed_file_id"])) if data.get("managed_file_id") else None
            ),
            file_checksum_sha256=str(data.get("file_checksum_sha256", "")),
            page_start=int(data["page_start"]) if data.get("page_start") is not None else None,
            page_end=int(data["page_end"]) if data.get("page_end") is not None else None,
            source_quote=str(data.get("source_quote", "")),
            relevance_weight=float(data.get("relevance_weight", 1.0)),
            provenance=str(data.get("provenance", ContentAnchor.Provenance.MANUAL)),
        )
        return Response(
            {
                "id": str(anchor.pk),
                "concept_id": str(anchor.concept_id),
                "target_type": anchor.target_type,
                "target_id": anchor.target_id,
                "status": anchor.status,
                "review_status": anchor.review_status,
            },
            status=status.HTTP_201_CREATED,
        )


class AdminContentAnchorReviewView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, anchor_id: UUID) -> Response:
        if not ContentAnchor.objects.filter(pk=anchor_id).exists():
            raise NotFound("Content anchor not found.")
        anchor = review_content_anchor(
            actor=_actor(request),
            anchor_id=anchor_id,
            review_status=str(
                request.data.get("review_status", ContentAnchor.ReviewStatus.APPROVED)
            ),
            status=request.data.get("status"),
        )
        return Response(
            {
                "id": str(anchor.pk),
                "review_status": anchor.review_status,
                "status": anchor.status,
            }
        )


class AdminLegacyConceptLinkView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, sheet_concept_id: UUID) -> Response:
        if not Concept.objects.filter(pk=sheet_concept_id).exists():
            raise NotFound("Sheet concept not found.")
        linked = link_legacy_concept(
            sheet_concept_id=sheet_concept_id,
            canonical_concept_id=UUID(str(request.data["canonical_concept_id"])),
        )
        return Response(
            {
                "id": str(linked.pk),
                "canonical_concept_id": str(linked.canonical_concept_id),
            }
        )


class AdminConceptBulkImportView(_KnowledgeAdminView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .mapping_services import bulk_import_concepts_and_aliases

        data = request.data if isinstance(request.data, dict) else {}
        raw_items = data.get("concepts")
        raw_rels = data.get("relations")
        items: list[dict[str, Any]] = raw_items if isinstance(raw_items, list) else []
        relations: list[dict[str, Any]] = raw_rels if isinstance(raw_rels, list) else []
        res = bulk_import_concepts_and_aliases(
            actor=_actor(request),
            items=items,
            relations=relations,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class AdminConceptRelationBulkApproveView(_KnowledgeAdminView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .mapping_services import bulk_approve_concept_relations

        raw_ids = request.data.get("relation_ids") if isinstance(request.data, dict) else None
        if not isinstance(raw_ids, list) or not raw_ids:
            raise ValidationError({"relation_ids": ["Provide a non-empty list of relation IDs."]})
        try:
            parsed = [UUID(str(rid)) for rid in raw_ids]
        except ValueError as exc:
            raise ValidationError({"relation_ids": ["Invalid UUID in relation_ids."]}) from exc
        res = bulk_approve_concept_relations(actor=_actor(request), relation_ids=parsed)
        return Response(res)


class AdminContentAnchorSuggestView(_KnowledgeAdminView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .mapping_services import suggest_content_anchors

        data = request.data if isinstance(request.data, dict) else {}
        subject_raw = data.get("subject_id")
        sheet_raw = data.get("sheet_id")
        try:
            subject_id = UUID(str(subject_raw)) if subject_raw else None
            sheet_id = UUID(str(sheet_raw)) if sheet_raw else None
        except ValueError as exc:
            raise ValidationError({"filter": ["Invalid subject_id or sheet_id UUID."]}) from exc
        limit = int(data.get("limit", 50))
        create_drafts = bool(data.get("create_drafts", False))
        res = suggest_content_anchors(
            subject_id=subject_id,
            sheet_id=sheet_id,
            limit=limit,
            create_drafts=create_drafts,
        )
        return Response(res)


class AdminContentAnchorBulkReviewView(_KnowledgeAdminView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .mapping_services import bulk_review_content_anchors

        data = request.data if isinstance(request.data, dict) else {}
        raw_ids = data.get("anchor_ids")
        if not isinstance(raw_ids, list) or not raw_ids:
            raise ValidationError({"anchor_ids": ["Provide a non-empty list of anchor IDs."]})
        try:
            parsed = [UUID(str(aid)) for aid in raw_ids]
        except ValueError as exc:
            raise ValidationError({"anchor_ids": ["Invalid UUID in anchor_ids."]}) from exc
        review_status = str(data.get("review_status", ContentAnchor.ReviewStatus.APPROVED))
        res = bulk_review_content_anchors(
            actor=_actor(request),
            anchor_ids=parsed,
            review_status=review_status,
        )
        return Response(res)


class AdminMappingCoverageView(_KnowledgeAdminView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        from .mapping_services import mapping_coverage_report

        subject_raw = str(request.query_params.get("subject_id", "")).strip()
        try:
            subject_id = UUID(subject_raw) if subject_raw else None
        except ValueError as exc:
            raise ValidationError({"subject_id": ["Invalid subject_id UUID."]}) from exc
        try:
            unmapped_limit = int(request.query_params.get("unmapped_limit", 30))
        except ValueError:
            unmapped_limit = 30
        return Response(
            mapping_coverage_report(subject_id=subject_id, unmapped_limit=unmapped_limit)
        )
