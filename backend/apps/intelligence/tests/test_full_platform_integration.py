"""Full-platform Lock-in Intelligence integration tests (live hooks, passive separation,
Study Companion mapping, contextual recommendations, and Admin 3.0 dry-run/queue health).
"""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.assessments.attempt_services import save_answer, start_attempt, submit_attempt
from apps.assessments.models import Quiz, QuizVersion, QuizVersionQuestion
from apps.content.models import (
    CatalogDocument,
    CatalogSubject,
    LearningObject,
    LearningObjectVersion,
    StudyAssistanceIdea,
)
from apps.content.sheet_summaries import SummaryChanges, create_summary, update_summary
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.focus.models import FocusSession, FocusSessionParticipant, FocusTeam, FocusTeamMembership
from apps.focus.services import complete_focus_session
from apps.intelligence.backfill import run_historical_backfill
from apps.intelligence.flags import clear_flag_cache
from apps.intelligence.models import (
    DirtyConceptQueue,
    Intervention,
    LearnerConceptState,
    LearningDecision,
    LearningEvent,
    LearningEvidence,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.mapping_services import mapping_coverage_report, suggest_content_anchors
from apps.knowledge.models import ContentAnchor
from apps.questions.models import (
    Question,
    QuestionOption,
    QuestionVersion,
    WrittenExam,
    WrittenExamSession,
)
from apps.questions.written_exams import complete as complete_written_exam
from apps.system_configuration.models import ConfigurationEntry


def _enable_all_intelligence_flags() -> None:
    for key in (
        "intelligence_core",
        "content_quality_quarantine",
        "history_backfill",
        "knowledge_map",
        "smart_recovery_v1",
        "personal_bundle_deterministic",
        "starmo_proactive",
    ):
        ConfigurationEntry.objects.update_or_create(key=key, defaults={"value": True})
    clear_flag_cache()


def _make_user(email: str, cohort: StudentCohort, *, staff: bool = False) -> User:
    u = User.objects.create_user(
        email=email,
        password="Password123!",
        full_name="Integration Student",
        is_staff=staff,
        is_superuser=staff,
        email_verified_at=timezone.now(),
    )
    u.cohort = cohort
    u.save(update_fields=["cohort"])
    if staff:
        for code in (Capability.CONTENT_VIEW, Capability.CONTENT_MANAGE):
            cap, _ = OperationalCapability.objects.get_or_create(
                code=code, defaults={"name": code, "description": code}
            )
            OperationalCapabilityAssignment.objects.get_or_create(user=u, capability=cap)
    return u


def _grant_full_subscription(user: User) -> EntitlementGrant:
    defn, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium", defaults={"title": "content.premium"}
    )
    now = timezone.now()
    return EntitlementGrant.objects.create(
        user=user,
        entitlement=defn,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=now - timedelta(days=1),
        ends_at=now + timedelta(days=29),
    )


def _make_curriculum(
    admin: User,
) -> tuple[StudentCohort, EducationNode, LearningObject, LearningObjectVersion]:
    tag = uuid4().hex[:8]
    prog = AcademicProgram.objects.create(
        code=f"prog_{tag}",
        name_en="Tripoli Dentistry",
        name_ar="طب أسنان طرابلس",
        is_active=True,
    )
    cohort = StudentCohort.objects.create(
        program=prog,
        code=f"coh_{tag}",
        name_en="Year 2",
        name_ar="السنة الثانية",
        is_active=True,
    )
    node = EducationNode.objects.create(
        title="Dental Anatomy",
        slug=f"dental-anatomy-{tag}",
        path=f"/dental-anatomy-{tag}/",
        kind=EducationNode.Kind.SUBJECT,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    cohort.content_nodes.add(node)
    lo = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title="Enamel & Dentin Sheet",
        created_by=admin,
    )
    lo.current_version = ver
    lo.published_version = ver
    lo.save(update_fields=["current_version", "published_version"])
    return cohort, node, lo, ver


@pytest.mark.django_db
def test_assessments_written_exams_and_focus_live_hooks_match_backfill_idempotently() -> None:
    _enable_all_intelligence_flags()
    admin = User.objects.create_user(
        email=f"adm_{uuid4().hex[:6]}@example.test",
        password="Password123!",
        full_name="Admin User",
        is_staff=True,
        is_superuser=True,
        email_verified_at=timezone.now(),
    )
    cohort, node, lo, ver = _make_curriculum(admin)
    student = _make_user(f"stu_{uuid4().hex[:6]}@example.test", cohort)
    teammate = _make_user(f"mate_{uuid4().hex[:6]}@example.test", cohort)

    # Create published canonical concept anchored to sheet & question
    concept = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.enamel.{uuid4().hex[:6]}",
        title_en="Enamel Structure",
        title_ar="تركيب المينا",
        domain="dentistry",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)
    sheet_anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{ver.pk}:p1",
        content_version_id=ver.pk,
        academic_node_id=node.pk,
        page_start=1,
        page_end=5,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=sheet_anchor.pk
    )

    # 1) Assessments live hook -> emits QUIZ_QUESTION_ANSWERED, backfill sees 100% duplicate
    q = Question.objects.create(
        owner=admin,
        workflow_status=Question.WorkflowStatus.PUBLISHED,
    )
    qv = QuestionVersion.objects.create(
        question=q,
        version_number=1,
        academic_node=node,
        source_learning_object=lo,
        source_page=2,
        question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
        difficulty=QuestionVersion.Difficulty.MEDIUM,
        prompt="Which tissue covers the anatomical crown?",
        explanation="Enamel covers the anatomical crown.",
        created_by=admin,
    )
    opt_ok = QuestionOption.objects.create(version=qv, text="Enamel", is_correct=True, position=1)
    QuestionOption.objects.create(version=qv, text="Cementum", is_correct=False, position=2)
    q.current_version = qv
    q.published_version = qv
    q.save(update_fields=["current_version", "published_version"])

    q_anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id=str(qv.pk),
        content_version_id=qv.pk,
        academic_node_id=node.pk,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=q_anchor.pk
    )

    quiz = Quiz.objects.create(
        owner=admin,
        workflow_status=Quiz.WorkflowStatus.PUBLISHED,
    )
    quiz_ver = QuizVersion.objects.create(
        quiz=quiz,
        version_number=1,
        academic_node=node,
        title="Enamel Quiz",
        mode=QuizVersion.Mode.QUIZ,
        question_count=1,
        pass_percent=60,
        result_release=QuizVersion.ResultRelease.IMMEDIATE,
        created_by=admin,
    )
    QuizVersionQuestion.objects.create(quiz_version=quiz_ver, question_version=qv, position=1)
    quiz.current_version = quiz_ver
    quiz.published_version = quiz_ver
    quiz.save(update_fields=["current_version", "published_version"])

    started = start_attempt(user=student, quiz_id=quiz.pk, idempotency_key=uuid4())
    attempt = started.attempt
    aq = attempt.questions.first()
    assert aq is not None
    save_answer(
        user=student,
        attempt_id=attempt.pk,
        attempt_question_id=aq.pk,
        selected_option_ids=(opt_ok.pk,),
        client_revision=attempt.server_revision,
    )
    submit_attempt(user=student, attempt_id=attempt.pk, idempotency_key=uuid4())
    assert (
        LearningEvent.objects.filter(
            user=student, source_system="assessments", source_record_id=str(aq.pk)
        ).count()
        == 1
    )

    # 2) Written Questions 2.0 live hook -> emits GRADE_FINALIZED (rubric_graded, zero raw text)
    csubj, _ = CatalogSubject.objects.get_or_create(
        source_node=node,
        defaults={
            "slug": f"dent-{uuid4().hex[:6]}",
            "title": "Dental Anatomy",
            "cohort": cohort,
        },
    )
    wexam = WrittenExam.objects.create(
        sheet=lo,
        subject=csubj,
        title="Enamel Written Exam",
        total=10,
        is_published=True,
        questions=[
            {
                "kind": "short",
                "prompt": "Name the hardest tissue.",
                "response_slots": 1,
                "rubric": [{"label": "Enamel", "weight": 100, "phrases": ["enamel"]}],
            }
        ],
    )
    wsession = WrittenExamSession.objects.create(
        exam=wexam,
        user=student,
        start_key=uuid4(),
        status=WrittenExamSession.Status.GRADING,
        snapshot={"title": wexam.title, "total": 10, "revision": 1, "questions": wexam.questions},
        responses={"0": ["Enamel"]},
        grades=[{"verdicts": ["supported"], "matches": [0], "corrections": []}],
    )
    complete_written_exam(wsession)
    we_ev = LearningEvent.objects.get(
        user=student, source_system="written_exams", source_record_id=f"{wsession.pk}:0"
    )
    assert we_ev.event_type == LearningEvent.EventType.GRADE_FINALIZED
    assert we_ev.payload["score"] == 1.0
    assert "Enamel" not in str(we_ev.payload)

    # 3) FocusSession solo + team Lock-in Mode completion -> passive SESSION_COMPLETED (weight=0.0)
    solo_session = FocusSession.objects.create(
        user=student,
        session_type=FocusSession.SessionType.TIMED,
        context_type=FocusSession.ContextType.STUDY,
        context_id=lo.pk,
        planned_duration_seconds=1500,
        status=FocusSession.Status.ACTIVE,
    )
    complete_focus_session(session_id=solo_session.pk, active_duration_seconds=1500)
    assert (
        LearningEvent.objects.filter(
            user=student,
            source_system="focus_session",
            source_record_id=f"session:{solo_session.pk}",
        ).count()
        == 1
    )

    team = FocusTeam.objects.create(owner=student, name="Study Squad")
    FocusTeamMembership.objects.create(team=team, user=student)
    FocusTeamMembership.objects.create(team=team, user=teammate)
    team_session = FocusSession.objects.create(
        user=student,
        team=team,
        experience_version=2,
        session_type=FocusSession.SessionType.TIMED,
        context_type=FocusSession.ContextType.INDEPENDENT,
        planned_duration_seconds=1800,
        status=FocusSession.Status.ACTIVE,
    )
    participant = FocusSessionParticipant.objects.create(
        session=team_session, user=teammate, active_microseconds=1_200_000_000
    )
    complete_focus_session(session_id=team_session.pk, active_duration_seconds=1800)
    assert (
        LearningEvent.objects.filter(
            user=teammate,
            source_system="focus_participant",
            source_record_id=f"participant:{participant.pk}",
        ).count()
        == 1
    )

    # 4) Backfill over live-emitted assessments, written_exams, focus_sessions -> 100% duplicates!
    bf = run_historical_backfill(
        sources=["assessments", "written_exams", "focus_sessions"],
        batch_size=50,
        dry_run=False,
    )
    assert bf["totals"]["emitted"] == 0
    assert bf["totals"]["duplicates"] >= 4


@pytest.mark.django_db
def test_passive_reading_summary_and_companion_never_inflate_mastery() -> None:
    _enable_all_intelligence_flags()
    admin = User.objects.create_user(
        email=f"adm_{uuid4().hex[:6]}@example.test",
        password="Password123!",
        full_name="Admin User",
        is_staff=True,
        is_superuser=True,
        email_verified_at=timezone.now(),
    )
    cohort, node, lo, ver = _make_curriculum(admin)
    student = _make_user(f"pass_{uuid4().hex[:6]}@example.test", cohort)

    concept = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.dentin.{uuid4().hex[:6]}",
        title_en="Dentin Tubules",
        title_ar="الأنابيب العاجية",
        domain="dentistry",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)
    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{ver.pk}:p1",
        content_version_id=ver.pk,
        academic_node_id=node.pk,
        page_start=1,
        page_end=3,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=anchor.pk
    )

    from apps.files.models import ManagedFile

    mf = ManagedFile.objects.create(
        owner=admin,
        kind=ManagedFile.Kind.PDF,
        blob=f"test/{uuid4().hex}.pdf",
        original_name="enamel.pdf",
        content_type="application/pdf",
        size_bytes=1024,
        checksum_sha256="a" * 64,
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    doc = CatalogDocument.objects.create(
        material_slug="dental-anatomy",
        sheet_slug=f"sheet-{uuid4().hex[:6]}",
        version=ver,
        managed_file=mf,
    )
    summary = create_summary(
        user=student, document=doc, title="My Notes", mode="keyboard", color="amber"
    )
    update_summary(
        user=student,
        summary_id=summary.pk,
        changes=SummaryChanges(finished=True, pages={"1": "Private student notes"}),
    )

    StudyAssistanceIdea.objects.create(
        source_version=ver,
        page=1,
        kind=StudyAssistanceIdea.Kind.UNDERSTAND,
        teaser="Dentin Tubules Overview",
        question="What extends into dentin tubules?",
        explanation="Odontoblast processes extend into dentin tubules.",
        is_published=True,
    )

    # Verify Study Companion card deterministic mapping suggestion (DRAFT only)
    sug = suggest_content_anchors(sheet_id=lo.pk, create_drafts=True)
    assert sug["auto_published"] is False
    assert any(
        s["target_type"] == ContentAnchor.TargetType.COMPANION_IDEA for s in sug["suggestions"]
    )

    cov = mapping_coverage_report(subject_id=node.pk)
    assert cov["companion_cards"]["total_cards"] == 1
    assert cov["companion_cards"]["draft_mapped"] == 1
    assert cov["companion_cards"]["approved_mapped"] == 0

    # Process outbox for passive events -> weight=0.0, concept stays unassessed (NULL scores)
    process_outbox_batch(batch_size=50, max_seconds=5.0)
    evidences = list(LearningEvidence.objects.filter(user=student, concept=concept))
    assert len(evidences) >= 1
    assert all(float(ev.weight) == 0.0 for ev in evidences)
    state = LearnerConceptState.objects.get(user=student, concept=concept)
    assert state.status == LearnerConceptState.Status.UNASSESSED
    assert state.understanding_score is None
    assert state.last_practiced_at is not None


@pytest.mark.django_db
def test_contextual_recommendations_scoping_and_admin_backfill_dry_run() -> None:
    _enable_all_intelligence_flags()
    admin = User.objects.create_user(
        email=f"adm_{uuid4().hex[:6]}@example.test",
        password="Password123!",
        full_name="Admin User",
        is_staff=True,
        is_superuser=True,
        email_verified_at=timezone.now(),
    )
    for code in (Capability.CONTENT_VIEW, Capability.CONTENT_MANAGE):
        cap, _ = OperationalCapability.objects.get_or_create(
            code=code, defaults={"name": code, "description": code}
        )
        OperationalCapabilityAssignment.objects.get_or_create(user=admin, capability=cap)
    cohort, node, lo, ver = _make_curriculum(admin)
    student = _make_user(f"ctx_{uuid4().hex[:6]}@example.test", cohort)
    _grant_full_subscription(student)

    concept = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.pulp.{uuid4().hex[:6]}",
        title_en="Dental Pulp",
        title_ar="لب السن",
        domain="dentistry",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)
    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{ver.pk}:p1",
        content_version_id=ver.pk,
        academic_node_id=node.pk,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=anchor.pk
    )

    dec = LearningDecision.objects.create(
        user=student,
        memory_epoch=student.memory_epoch,
        concept=concept,
        decision_type=LearningDecision.DecisionType.TARGETED_RECOVERY,
        priority_score=0.85,
    )
    Intervention.objects.create(
        user=student,
        memory_epoch=student.memory_epoch,
        concept=concept,
        decision=dec,
        intervention_type=Intervention.InterventionType.TARGETED_RECOVERY,
        status=Intervention.Status.PROPOSED,
        priority_score=0.85,
        title_en="Review Dental Pulp",
        title_ar="راجع لب السن",
    )
    DirtyConceptQueue.objects.create(user=student, concept=concept, dirty_since=timezone.now())

    client = APIClient()
    client.force_authenticate(user=student)
    resp = client.get(f"/api/v1/intelligence/recommendations?sheet_id={lo.pk}&limit=2")
    assert resp.status_code == 200
    body = resp.json()
    assert body["scoped"] is True
    assert body["scope_fallback"] is False
    assert len(body["items"]) == 1

    # Admin P2 analytics includes decision_queue & supported_backfill_sources
    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)
    an_resp = admin_client.get("/api/v1/operations/admin/intelligence/p2-analytics")
    assert an_resp.status_code == 200
    an_body = an_resp.json()
    assert an_body["decision_queue"]["pending"] >= 1
    assert "written_exams" in an_body["supported_backfill_sources"]

    # Admin backfill dry-run succeeds without mutating student memory
    dr_resp = admin_client.post(
        "/api/v1/operations/admin/intelligence/backfill/dry-run",
        {"sources": ["assessments", "written_exams"], "batch_size": 25},
        format="json",
    )
    assert dr_resp.status_code == 200
    assert dr_resp.json()["dry_run"] is True
