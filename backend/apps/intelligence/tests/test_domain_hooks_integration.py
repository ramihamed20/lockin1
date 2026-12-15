"""End-to-end integration tests for P1 authoritative domain hooks & scheduler priority."""

from __future__ import annotations

import pytest

from apps.accounts.models import User
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.intelligence.models import (
    LearnerConceptState,
    LearningEvent,
    LearningOutboxEvent,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ContentAnchor
from apps.operations_integrations.management.commands.run_operations_scheduler import JOBS
from apps.questions.answering import answer_question
from apps.questions.models import Question, QuestionOption, QuestionVersion
from apps.system_configuration.models import ConfigurationEntry


def _set_flag(key: str, value: bool) -> None:
    ConfigurationEntry.objects.update_or_create(
        key=key,
        defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": value},
    )


@pytest.mark.django_db
def test_answer_question_hook_respects_flag_and_projects_mastery_end_to_end():
    """Live answer_question writes 0 events when OFF, and projects full mastery when ON."""
    admin = User.objects.create_user(
        email="hook_admin@example.com",
        password="AdminPassword123!",
        full_name="Hook Admin",
        is_active=True,
        is_staff=True,
    )
    node = EducationNode.objects.create(
        slug="hook-sub",
        title="Hook Subject",
        kind=EducationNode.Kind.SUBJECT,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
        path="/hook-sub/",
        depth=1,
    )
    prog = AcademicProgram.objects.create(code="hook-med", name_en="Hook Med", name_ar="طب")
    cohort = StudentCohort.objects.create(
        program=prog, code="hook-c1", name_en="Hook Y1", name_ar="سنة 1"
    )
    cohort.content_nodes.add(node)

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.hook.action_potential",
        title_en="Action Potential",
        title_ar="جهد الفعل",
        domain="physiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    q = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
    qv = QuestionVersion.objects.create(
        question=q,
        version_number=1,
        academic_node=node,
        prompt="Which ion causes rapid depolarization?",
        question_type="single_choice",
        difficulty="medium",
        created_by=admin,
    )
    opt_na = QuestionOption.objects.create(version=qv, text="Na+", is_correct=True, position=1)
    QuestionOption.objects.create(version=qv, text="K+", is_correct=False, position=2)
    q.published_version = qv
    q.current_version = qv
    q.save(update_fields=["published_version", "current_version"])

    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id=str(qv.pk),
        content_version_id=qv.pk,
        academic_node_id=node.pk,
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )

    # 1) With intelligence_core OFF -> zero LearningEvent / Outbox rows written
    s_off = User.objects.create_user(
        email="hook_off@example.com",
        password="StudentPassword123!",
        full_name="Student Off",
        is_active=True,
        cohort=cohort,
    )
    answer_question(user=s_off, question=q, choice_ids=[opt_na.pk])
    assert LearningEvent.objects.filter(user=s_off).count() == 0
    assert LearningOutboxEvent.objects.filter(user=s_off).count() == 0

    # 2) With intelligence_core ON -> LearningEvent + Outbox + LearnerConceptState created!
    _set_flag("intelligence_core", True)
    s_on = User.objects.create_user(
        email="hook_on@example.com",
        password="StudentPassword123!",
        full_name="Student On",
        is_active=True,
        cohort=cohort,
    )
    ans, created = answer_question(user=s_on, question=q, choice_ids=[opt_na.pk])
    assert created is True
    assert ans.is_correct is True
    assert (
        LearningEvent.objects.filter(
            user=s_on, source_system="questions", source_record_id=str(ans.pk)
        ).count()
        == 1
    )

    stats = process_outbox_batch(batch_size=20)
    assert stats["processed"] == 1
    st = LearnerConceptState.objects.get(user=s_on, concept=concept)
    assert st.understanding_score is not None
    assert st.understanding_score > 0.5
    assert st.evidence_count == 1


def test_scheduler_fast_outbox_lane_strictly_after_email_delivery():
    """account_email_delivery must stay first so outbox never starves verification emails."""
    codes = [job.code for job in JOBS]
    assert codes[0] == "account_email_delivery"
    assert codes[1] == "intelligence_outbox_fast"
    outbox_job = JOBS[1]
    assert outbox_job.min_interval_seconds <= 10
    assert outbox_job.options()["max_seconds"] <= 5.0
