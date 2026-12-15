"""WP-02 Knowledge Graph tests: cycle prevention, concurrency, publishing, cohorts."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import pytest
from django.db import close_old_connections, connection
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.knowledge.graph_services import (
    PrerequisiteCycleError,
    approve_concept_relation,
    authorized_anchors_for_student,
    create_canonical_concept,
    create_concept_relation,
    create_content_anchor,
    merge_canonical_concepts,
    prerequisite_neighborhood,
    publish_canonical_concept,
    resolve_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import CanonicalConcept, ConceptRelation, ContentAnchor


def _make_admin(email: str = "kg_admin@example.com") -> User:
    user = User.objects.create_user(
        email=email,
        password="AdminPassword123!",
        full_name="KG Admin",
        is_active=True,
        is_staff=True,
    )
    for code in (Capability.CONTENT_VIEW, Capability.CONTENT_MANAGE):
        cap, _ = OperationalCapability.objects.get_or_create(
            code=code, defaults={"name": code, "description": code}
        )
        OperationalCapabilityAssignment.objects.create(
            user=user,
            capability=cap,
            granted_by=user,
            reason="WP-02 test",
        )
    return user


def _make_student(email: str, cohort: StudentCohort | None = None) -> User:
    return User.objects.create_user(
        email=email,
        password="StudentPassword123!",
        full_name="KG Student",
        is_active=True,
        cohort=cohort,
    )


@pytest.mark.django_db
def test_concepts_and_relations_never_auto_publish_and_enforce_admin_permissions():
    """Draft concepts/relations require explicit human publishing; students get 403 on Admin API."""
    admin = _make_admin("kg_pub_admin@example.com")
    student = _make_student("kg_pub_student@example.com")

    c1 = create_canonical_concept(
        actor=admin,
        canonical_key="med.path.inflammation",
        title_en="Acute Inflammation",
        title_ar="الالتهاب الحاد",
        domain="pathology",
        academic_year=2,
    )
    assert c1.status == CanonicalConcept.Status.DRAFT
    assert c1.approved_by is None

    # Student cannot access Admin 3.0 Concept Graph endpoints
    client = APIClient()
    client.force_authenticate(user=student)
    resp = client.get("/api/v1/operations/admin/knowledge/concepts")
    assert resp.status_code == 403

    # Admin with CONTENT_MANAGE can publish explicitly
    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)
    pub_resp = admin_client.post(f"/api/v1/operations/admin/knowledge/concepts/{c1.pk}/publish")
    assert pub_resp.status_code == 200
    c1.refresh_from_db()
    assert c1.status == CanonicalConcept.Status.PUBLISHED
    assert c1.approved_by_id == admin.pk


@pytest.mark.django_db
def test_unbounded_15_hop_prerequisite_cycle_rejected():
    """Cycle prevention must catch deep cycles far beyond the 2-hop recommendation depth limit."""
    admin = _make_admin("kg_cycle15@example.com")
    concepts: list[CanonicalConcept] = []
    for i in range(15):
        c = create_canonical_concept(
            actor=admin,
            canonical_key=f"med.chain.node_{i:02d}",
            title_en=f"Chain Node {i}",
            title_ar=f"عقدة {i}",
            domain="physiology",
            academic_year=1 if i < 7 else 2,
        )
        publish_canonical_concept(actor=admin, concept_id=c.pk)
        concepts.append(c)

    # Create directed path 0 -> 1 -> 2 -> ... -> 14
    for i in range(14):
        rel = create_concept_relation(
            from_concept_id=concepts[i].pk,
            to_concept_id=concepts[i + 1].pk,
            relation_type=ConceptRelation.RelationType.PREREQUISITE,
        )
        approve_concept_relation(actor=admin, relation_id=rel.pk)

    # Closing edge 14 -> 0 creates a 15-hop cycle and MUST be rejected with 409!
    with pytest.raises(PrerequisiteCycleError) as exc:
        create_concept_relation(
            from_concept_id=concepts[14].pk,
            to_concept_id=concepts[0].pk,
            relation_type=ConceptRelation.RelationType.PREREQUISITE,
        )
    assert exc.value.status_code == 409

    # Meanwhile bounded prerequisite_neighborhood respects max_depth=2 for recommendations
    hood = prerequisite_neighborhood(concept_id=concepts[14].pk, max_depth=2)
    assert len(hood) == 2
    assert [item["depth"] for item in hood] == [1, 2]
    assert [item["canonical_key"] for item in hood] == [
        "med.chain.node_13",
        "med.chain.node_12",
    ]


@pytest.mark.django_db(transaction=True)
def test_concurrent_opposing_prerequisite_edges_never_form_cycle():
    """Two concurrent transactions inserting A->B and B->A allow at most one."""
    if connection.vendor != "postgresql":
        pytest.skip("pg_advisory_xact_lock concurrency test requires PostgreSQL")

    admin = _make_admin("kg_race_admin@example.com")
    a = create_canonical_concept(
        actor=admin,
        canonical_key="med.race.alpha",
        title_en="Alpha",
        title_ar="ألفا",
        domain="anatomy",
    )
    b = create_canonical_concept(
        actor=admin,
        canonical_key="med.race.beta",
        title_en="Beta",
        title_ar="بيتا",
        domain="anatomy",
    )
    publish_canonical_concept(actor=admin, concept_id=a.pk)
    publish_canonical_concept(actor=admin, concept_id=b.pk)

    def _insert_edge(pair: tuple) -> str:
        close_old_connections()
        src, dst = pair
        try:
            create_concept_relation(
                from_concept_id=src,
                to_concept_id=dst,
                relation_type=ConceptRelation.RelationType.PREREQUISITE,
            )
            return "created"
        except PrerequisiteCycleError:
            return "cycle_rejected"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(_insert_edge, [(a.pk, b.pk), (b.pk, a.pk)]))

    assert sorted(outcomes) == ["created", "cycle_rejected"]
    assert (
        ConceptRelation.objects.filter(
            from_concept_id__in=(a.pk, b.pk),
            to_concept_id__in=(a.pk, b.pk),
            relation_type=ConceptRelation.RelationType.PREREQUISITE,
        ).count()
        == 1
    )


@pytest.mark.django_db
def test_concept_merge_redirect_and_cycle_guard():
    """Merging duplicate concepts creates redirect, migrates anchors, and blocks cyclic merges."""
    admin = _make_admin("kg_merge@example.com")
    src = create_canonical_concept(
        actor=admin,
        canonical_key="med.merge.dup",
        title_en="MI Duplicate",
        title_ar="احتشاء مكرر",
        domain="cardiology",
    )
    tgt = create_canonical_concept(
        actor=admin,
        canonical_key="med.merge.canonical",
        title_en="Myocardial Infarction",
        title_ar="احتشاء عضلة القلب",
        domain="cardiology",
    )
    publish_canonical_concept(actor=admin, concept_id=src.pk)
    publish_canonical_concept(actor=admin, concept_id=tgt.pk)

    anchor = create_content_anchor(
        concept_id=src.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id="qv-merge-1",
    )
    review_content_anchor(
        actor=admin,
        anchor_id=anchor.pk,
        review_status=ContentAnchor.ReviewStatus.APPROVED,
    )

    merge_canonical_concepts(
        actor=admin,
        from_concept_id=src.pk,
        to_concept_id=tgt.pk,
        reason="Duplicate cardiology concept",
    )
    assert resolve_canonical_concept(src.pk).pk == tgt.pk
    anchor.refresh_from_db()
    assert anchor.concept_id == tgt.pk

    # Reject merging into a concept if a prerequisite path exists between them
    p1 = create_canonical_concept(
        actor=admin, canonical_key="med.mcyc.1", title_en="P1", title_ar="1", domain="bio"
    )
    p2 = create_canonical_concept(
        actor=admin, canonical_key="med.mcyc.2", title_en="P2", title_ar="2", domain="bio"
    )
    create_concept_relation(
        from_concept_id=p1.pk,
        to_concept_id=p2.pk,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
    )
    with pytest.raises((PrerequisiteCycleError, ValidationError)):
        merge_canonical_concepts(
            actor=admin,
            from_concept_id=p1.pk,
            to_concept_id=p2.pk,
            reason="Cyclic merge attempt",
        )


@pytest.mark.django_db
def test_student_anchors_enforce_cohort_isolation_and_entitlements(settings):
    """Students only see approved anchors matching cohort & active entitlements."""
    from uuid import uuid4

    from django.utils import timezone

    settings.COHORT_CONTENT_ENFORCEMENT = True
    admin = _make_admin("kg_cohort_admin@example.com")
    root_a = EducationNode.objects.create(
        slug="uni-a",
        title="University A",
        kind=EducationNode.Kind.INSTITUTION,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
        path="/uni-a/",
        depth=1,
    )
    root_b = EducationNode.objects.create(
        slug="uni-b",
        title="University B",
        kind=EducationNode.Kind.INSTITUTION,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
        path="/uni-b/",
        depth=1,
    )
    program = AcademicProgram.objects.create(
        code="med-a",
        name_en="Medicine A",
        name_ar="الطب أ",
    )
    cohort_a = StudentCohort.objects.create(
        program=program,
        code="uni-a-y1",
        name_en="Uni A Year 1",
        name_ar="السنة الأولى أ",
    )
    cohort_a.content_nodes.add(root_a)
    student_a = _make_student("student_a@example.com", cohort=cohort_a)
    expired_student = _make_student("student_expired@example.com", cohort=cohort_a)

    ent_def, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium",
        defaults={"title": "Premium Content"},
    )
    EntitlementGrant.objects.create(
        user=student_a,
        entitlement=ent_def,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now(),
    )

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.cohort.nephron",
        title_en="Nephron Physiology",
        title_ar="فسيولوجيا النفرون",
        domain="physiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    anchor_a = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id="sheet-uni-a",
        academic_node_id=root_a.pk,
        page_start=1,
        page_end=3,
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor_a.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )
    anchor_b = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id="sheet-uni-b",
        academic_node_id=root_b.pk,
        page_start=4,
        page_end=6,
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor_b.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )
    # Unapproved draft anchor must never be visible
    create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id="sheet-draft-a",
        academic_node_id=root_a.pk,
    )

    # Entitled student in Cohort A sees ONLY Cohort A approved anchor (zero Cohort B leak!)
    visible_a = authorized_anchors_for_student(user=student_a, concept_id=concept.pk)
    assert [a.target_id for a in visible_a] == ["sheet-uni-a"]

    # Expired / unentitled student sees ZERO premium anchors
    visible_expired = authorized_anchors_for_student(user=expired_student, concept_id=concept.pk)
    assert visible_expired == []


@pytest.mark.django_db
def test_admin_graph_api_edit_alias_and_anchor_review_lifecycle():
    """Check real API writes, normalization, filters and explicit review transitions."""
    admin = _make_admin("kg_lifecycle@example.com")
    client = APIClient()
    client.force_authenticate(user=admin)
    base = "/api/v1/operations/admin/knowledge"
    created = client.post(
        f"{base}/concepts",
        {
            "canonical_key": "med.lifecycle",
            "title_en": "Lifecycle",
            "title_ar": "دورة",
            "domain": "physiology",
            "academic_year": 2,
        },
        format="json",
    )
    assert created.status_code == 201
    concept_id = created.data["id"]
    assert created.data["status"] == CanonicalConcept.Status.DRAFT
    updated = client.patch(
        f"{base}/concepts/{concept_id}",
        {
            "title_en": "Updated lifecycle",
            "title_ar": "دورة محدثة",
            "description_en": "Reviewed description",
            "description_ar": "وصف",
            "domain": "pathology",
            "academic_year": 3,
            "status": CanonicalConcept.Status.IN_REVIEW,
        },
        format="json",
    )
    assert updated.status_code == 200
    assert updated.data["title_en"] == "Updated lifecycle"
    assert updated.data["academic_year"] == 3
    assert updated.data["status"] == CanonicalConcept.Status.IN_REVIEW
    forbidden = client.patch(
        f"{base}/concepts/{concept_id}",
        {"status": CanonicalConcept.Status.PUBLISHED},
        format="json",
    )
    assert forbidden.status_code == 400

    alias = client.post(
        f"{base}/concepts/{concept_id}/aliases",
        {"alias": "  LIFE   CYCLE ", "language": "en"},
        format="json",
    )
    assert alias.status_code == 201
    assert alias.data["normalized_alias"] == "life cycle"
    duplicate = client.post(
        f"{base}/concepts/{concept_id}/aliases",
        {"alias": "life cycle", "language": "en"},
        format="json",
    )
    assert duplicate.status_code == 201
    assert duplicate.data["id"] == alias.data["id"]
    alias_id = alias.data["id"]
    for approve, expected in ((False, "rejected"), (True, "approved")):
        review = client.post(
            f"{base}/aliases/{alias_id}/review",
            {"approve": approve},
            format="json",
        )
        assert review.status_code == 200
        assert review.data["review_status"] == expected

    anchor = client.post(
        f"{base}/anchors",
        {
            "concept_id": concept_id,
            "target_type": ContentAnchor.TargetType.SHEET_PAGE,
            "target_id": "sheet-lifecycle",
            "page_start": 2,
            "page_end": 4,
            "relevance_weight": 0.8,
        },
        format="json",
    )
    assert anchor.status_code == 201
    assert anchor.data["review_status"] == ContentAnchor.ReviewStatus.DRAFT
    anchor_id = anchor.data["id"]
    review = client.post(
        f"{base}/anchors/{anchor_id}/review",
        {"review_status": ContentAnchor.ReviewStatus.APPROVED},
        format="json",
    )
    assert review.status_code == 200
    assert review.data["review_status"] == ContentAnchor.ReviewStatus.APPROVED
    listing = client.get(
        f"{base}/concepts",
        {"q": "Updated lifecycle", "domain": "pathology", "limit": 1, "offset": 0},
    )
    assert listing.status_code == 200
    assert listing.data["total"] == 1
    assert listing.data["results"][0]["alias_count"] == 1
    assert listing.data["results"][0]["anchor_count"] == 1
    detail = client.get(f"{base}/concepts/{concept_id}")
    assert detail.status_code == 200
    assert detail.data["aliases"][0]["normalized_alias"] == "life cycle"
    assert detail.data["anchors"][0]["page_end"] == 4


@pytest.mark.django_db
def test_graph_relation_review_and_bulk_validation():
    admin = _make_admin("kg_bulk_review@example.com")
    client = APIClient()
    client.force_authenticate(user=admin)
    base = "/api/v1/operations/admin/knowledge"
    source = create_canonical_concept(
        actor=admin, canonical_key="bulk.source", title_en="Source", title_ar="مصدر", domain="bio"
    )
    target = create_canonical_concept(
        actor=admin, canonical_key="bulk.target", title_en="Target", title_ar="هدف", domain="bio"
    )
    created = client.post(
        f"{base}/relations",
        {"from_concept_id": str(source.pk), "to_concept_id": str(target.pk)},
        format="json",
    )
    assert created.status_code == 201
    relation_id = created.data["id"]
    assert created.data["review_status"] == ConceptRelation.ReviewStatus.DRAFT
    approved = client.post(f"{base}/relations/{relation_id}/approve")
    assert approved.status_code == 200
    assert approved.data["review_status"] == ConceptRelation.ReviewStatus.APPROVED
    rejected = client.post(f"{base}/relations/{relation_id}/reject")
    assert rejected.status_code == 200
    assert rejected.data["review_status"] == ConceptRelation.ReviewStatus.REJECTED
    for ids in ([], ["invalid-uuid"]):
        invalid = client.post(
            f"{base}/relations/bulk-approve",
            {"relation_ids": ids},
            format="json",
        )
        assert invalid.status_code == 400
    bulk = client.post(
        f"{base}/relations/bulk-approve",
        {"relation_ids": [relation_id, relation_id]},
        format="json",
    )
    assert bulk.status_code == 200
    assert bulk.data["approved_count"] == 1
    relation = ConceptRelation.objects.get(pk=relation_id)
    assert relation.review_status == ConceptRelation.ReviewStatus.APPROVED
    assert relation.approved_by_id == admin.pk

    anchor = create_content_anchor(
        concept_id=target.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id="bulk-sheet",
    )
    for ids in ([], ["invalid-uuid"]):
        invalid = client.post(f"{base}/anchors/bulk-review", {"anchor_ids": ids}, format="json")
        assert invalid.status_code == 400
    for review_status in (ContentAnchor.ReviewStatus.APPROVED, ContentAnchor.ReviewStatus.REJECTED):
        reviewed = client.post(
            f"{base}/anchors/bulk-review",
            {"anchor_ids": [str(anchor.pk)], "review_status": review_status},
            format="json",
        )
        assert reviewed.status_code == 200
        assert reviewed.data["updated_count"] == 1
        anchor.refresh_from_db()
        assert anchor.review_status == review_status
    assert client.get(f"{base}/coverage", {"subject_id": "invalid"}).status_code == 400
    invalid = client.post(f"{base}/anchors/suggest", {"sheet_id": "invalid"}, format="json")
    assert invalid.status_code == 400
