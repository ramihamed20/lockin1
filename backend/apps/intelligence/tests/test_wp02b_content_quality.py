"""WP-02B Foundational Content Quality, Question Quarantine & Evidence Invalidation tests."""

from __future__ import annotations

from uuid import uuid4

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.intelligence.events import emit_learning_event
from apps.intelligence.models import (
    ContentQualityFlag,
    LearnerConceptState,
    LearningEvent,
    LearningEvidence,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.intelligence.quality import (
    create_quality_flag,
    dismiss_quality_flag,
    is_target_quarantined,
    quarantine_quality_flag,
    resolve_quality_flag,
)
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ContentAnchor
from apps.system_configuration.models import ConfigurationEntry


def _set_flag(key: str, value: bool) -> None:
    ConfigurationEntry.objects.update_or_create(
        key=key,
        defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": value},
    )


def _make_admin(email: str = "wp02b_admin@example.com") -> User:
    user = User.objects.create_user(
        email=email,
        password="AdminPassword123!",
        full_name="Quality Reviewer",
        is_active=True,
        is_staff=True,
    )
    for code in (Capability.CONTENT_VIEW, Capability.CONTENT_MANAGE):
        cap, _ = OperationalCapability.objects.get_or_create(
            code=code, defaults={"name": code, "description": code}
        )
        OperationalCapabilityAssignment.objects.create(
            user=user, capability=cap, granted_by=user, reason="WP-02B test"
        )
    return user


def _make_student(email: str = "wp02b_student@example.com") -> User:
    return User.objects.create_user(
        email=email,
        password="StudentPassword123!",
        full_name="Quality Student",
        is_active=True,
    )


@pytest.mark.django_db
def test_quarantine_invalidates_defective_question_and_restores_mastery():
    """Quarantining a faulty question invalidates its evidence and recomputes mastery upward."""
    _set_flag("intelligence_core", True)
    _set_flag("content_quality_quarantine", True)
    admin = _make_admin("q_admin@example.com")
    student = _make_student("q_student@example.com")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.pharm.beta_blockers",
        title_en="Beta Blockers",
        title_ar="حاصرات بيتا",
        domain="pharmacology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    good_qv = uuid4()
    bad_qv = uuid4()
    for qv in (good_qv, bad_qv):
        anchor = create_content_anchor(
            concept_id=concept.pk,
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            target_id=str(qv),
            content_version_id=qv,
        )
        review_content_anchor(
            actor=admin, anchor_id=anchor.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
        )

    # Student answers good question correctly, then fails defective bad_qv
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="ans-good",
        idempotency_key="questions:ans-good",
        content_version_id=good_qv,
        payload={
            "target_type": "question_version",
            "target_id": str(good_qv),
            "item_key": f"qv:{good_qv}",
            "was_correct": True,
        },
    )
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="ans-bad",
        idempotency_key="questions:ans-bad",
        content_version_id=bad_qv,
        payload={
            "target_type": "question_version",
            "target_id": str(bad_qv),
            "item_key": f"qv:{bad_qv}",
            "was_correct": False,
        },
    )
    process_outbox_batch(batch_size=20)

    state_before = LearnerConceptState.objects.get(user=student, concept=concept)
    assert state_before.evidence_count == 2
    score_before = state_before.understanding_score
    assert score_before is not None

    # Reviewer flags and quarantines bad_qv via Admin 3.0 API
    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)
    create_resp = admin_client.post(
        "/api/v1/operations/admin/intelligence/quality-flags",
        data={
            "target_type": "question_version",
            "target_id": str(bad_qv),
            "content_version_id": str(bad_qv),
            "severity": "high",
            "reason_code": "faulty_answer_key",
            "notes": "Option B was wrongly marked correct.",
        },
        format="json",
    )
    assert create_resp.status_code == 201
    flag_id = create_resp.data["id"]

    # Student cannot call Admin quarantine endpoint (403)
    student_client = APIClient()
    student_client.force_authenticate(user=student)
    assert (
        student_client.post(
            f"/api/v1/operations/admin/intelligence/quality-flags/{flag_id}/quarantine"
        ).status_code
        == 403
    )

    q_resp = admin_client.post(
        f"/api/v1/operations/admin/intelligence/quality-flags/{flag_id}/quarantine",
        data={"notes": "Confirmed faulty key."},
        format="json",
    )
    assert q_resp.status_code == 200
    assert q_resp.data["invalidated_evidences"] == 1
    assert q_resp.data["recomputed_states"] == 1
    assert is_target_quarantined(content_version_id=bad_qv) is True

    # Student mastery MUST rise once defective wrong answer is excluded!
    state_after = LearnerConceptState.objects.get(user=student, concept=concept)
    assert state_after.evidence_count == 1
    assert state_after.understanding_score is not None
    assert state_after.understanding_score > score_before

    # Future submissions on quarantined bad_qv by another student are excluded immediately
    student2 = _make_student("q_student2@example.com")
    emit_learning_event(
        user=student2,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="ans-bad-s2",
        idempotency_key="questions:ans-bad-s2",
        content_version_id=bad_qv,
        payload={
            "target_type": "question_version",
            "target_id": str(bad_qv),
            "item_key": f"qv:{bad_qv}",
            "was_correct": False,
        },
    )
    process_outbox_batch(batch_size=20)
    ev2 = LearningEvidence.objects.get(user=student2, concept=concept)
    assert ev2.is_valid is False
    st2 = LearnerConceptState.objects.get(user=student2, concept=concept)
    assert st2.status == LearnerConceptState.Status.UNASSESSED
    assert st2.understanding_score is None


@pytest.mark.django_db
def test_dismiss_restores_evidence_and_resolve_links_new_version():
    """Dismissing a false-positive flag restores evidence; resolving records the new version."""
    _set_flag("intelligence_core", True)
    _set_flag("content_quality_quarantine", True)
    admin = _make_admin("q_dismiss_admin@example.com")
    student = _make_student("q_dismiss_student@example.com")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.micro.staph",
        title_en="Staphylococcus aureus",
        title_ar="المكورات العنقودية الذهبية",
        domain="microbiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    qv = uuid4()
    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id=str(qv),
        content_version_id=qv,
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )

    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="ans-fp",
        idempotency_key="questions:ans-fp",
        content_version_id=qv,
        payload={"target_type": "question_version", "target_id": str(qv), "was_correct": True},
    )
    process_outbox_batch(batch_size=10)

    flag = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
        target_id=str(qv),
        content_version_id=qv,
    )
    quarantine_quality_flag(actor=admin, flag_id=flag.pk)
    assert LearningEvidence.objects.filter(user=student, is_valid=True).count() == 0

    # Dismissing false positive restores evidence
    dismiss_res = dismiss_quality_flag(
        actor=admin, flag_id=flag.pk, notes="Answer key was accurate."
    )
    assert dismiss_res["restored_evidences"] == 1
    assert LearningEvidence.objects.filter(user=student, is_valid=True).count() == 1

    # Resolve workflow with replacement version
    flag2 = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
        target_id=str(qv),
        content_version_id=qv,
    )
    quarantine_quality_flag(actor=admin, flag_id=flag2.pk)
    new_qv = uuid4()
    resolved = resolve_quality_flag(
        actor=admin, flag_id=flag2.pk, resolved_new_version_id=new_qv, notes="Fixed in v2"
    )
    assert resolved["status"] == ContentQualityFlag.Status.FIXED
    assert resolved["resolved_new_version_id"] == str(new_qv)
