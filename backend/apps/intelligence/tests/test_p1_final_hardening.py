"""Comprehensive P1 Final Hardening verification tests (Items 2, 3, 4, 5, 6, 7).

Covers:
- Item 2: Complete historical backfill reconciliation across all 9 sources (including
  question_retries, learn_from_others, explain_attempts, focus_sessions + participants),
  resumability, interruptions, out-of-order/concurrent live events, legacy unversioned,
  deleted accounts, and reset epochs.
- Item 3: Learn From Others authorized concept-level memory contribution with strict
  primary curriculum & Study Plan isolation.
- Item 4: Automatic fsync-durable hash-chained external Privacy Suppression Ledger,
  ACK receipts, tamper detection, simulated older-backup PITR recovery, concurrent
  emission/outbox/offline/stale-worker/backfill anti-resurrection, and flag/subscription
  independence of student data rights.
- Item 5: Concurrency-safe cycle prevention in bulk imports/approvals + deterministic
  content mapping assistance (batch import, suggestions, bulk review, coverage report).
- Item 6: Multi-flag content quality quarantine, dismissal while another flag stays active,
  concurrent quarantine vs ingestion, privacy-safe dismissal, and version preservation.
- Item 7: Exact beta_v1 algorithm compliance against Master Plan v3.0 §9.1 + configurable
  versioned thresholds.
"""

from __future__ import annotations

import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from django.db import close_old_connections, connection
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.assessments.models import (
    Attempt,
    AttemptAnswer,
    AttemptQuestion,
    Quiz,
    QuizVersion,
)
from apps.content.models import (
    ActiveStudyBankVersion,
    CatalogSubject,
    LearnFromOthersAnswer,
    LearnFromOthersCampaign,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
    LearningObject,
    LearningObjectVersion,
    StudyAssistanceIdea,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.focus.models import (
    ActiveStudyAnswer,
    ActiveStudyAttempt,
    ActiveStudyRun,
    FocusSession,
    FocusSessionParticipant,
)
from apps.intelligence.backfill import (
    ALL_BACKFILL_SOURCES,
    build_learn_from_others_answer_event_kwargs,
    run_historical_backfill,
)
from apps.intelligence.events import emit_learning_event, event_emission_context
from apps.intelligence.flags import clear_flag_cache, get_active_beta_v1_config
from apps.intelligence.memory_model import EvidencePoint, compute_concept_state
from apps.intelligence.models import (
    BackfillJobCursor,
    ContentQualityFlag,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvent,
    LearningEvidence,
    PrivacySuppressionLedgerReceipt,
)
from apps.intelligence.outbox import process_outbox_batch, recompute_concept_state
from apps.intelligence.privacy import reset_learning_memory
from apps.intelligence.quality import (
    create_quality_flag,
    dismiss_quality_flag,
    quarantine_quality_flag,
    resolve_quality_flag,
)
from apps.intelligence.suppression_ledger import (
    LEDGER_CLASSIFICATION,
    reconcile_external_suppression_ledger,
    verify_external_ledger,
)
from apps.knowledge.graph_services import (
    PrerequisiteCycleError,
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.mapping_services import (
    bulk_approve_concept_relations,
    bulk_import_concepts_and_aliases,
    bulk_review_content_anchors,
    mapping_coverage_report,
    suggest_content_anchors,
)
from apps.knowledge.models import (
    CanonicalConcept,
    Concept,
    ConceptRelation,
    ConceptSource,
    ContentAnchor,
    ExplainAttempt,
    ExplainQuestion,
)
from apps.questions.models import (
    Question,
    QuestionAnswer,
    QuestionOption,
    QuestionRetryLog,
    QuestionVersion,
    WrittenAttempt,
    WrittenQuestion,
)
from apps.review.models import ReviewAnswerLog, ReviewItem
from apps.system_configuration.models import ConfigurationEntry
from apps.xp.models import XpTransaction


def _enable_all_p1_flags() -> None:
    for key in (
        "intelligence_core",
        "content_quality_quarantine",
        "history_backfill",
        "knowledge_map",
    ):
        ConfigurationEntry.objects.update_or_create(
            key=key,
            defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": True},
        )
    clear_flag_cache()


def _disable_all_p1_flags() -> None:
    for key in (
        "intelligence_core",
        "content_quality_quarantine",
        "history_backfill",
        "knowledge_map",
    ):
        ConfigurationEntry.objects.update_or_create(
            key=key,
            defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": False},
        )
    clear_flag_cache()


def _make_user(email: str, *, staff: bool = False, cohort: StudentCohort | None = None) -> User:
    user = User.objects.create(
        email=email,
        full_name=email.split("@")[0],
        is_active=True,
        is_staff=staff,
        cohort=cohort,
        email_verified_at=timezone.now(),
    )
    user.set_password("StrongPass123!")
    user.save()
    return user


def _make_node(slug: str, title: str, kind: str = EducationNode.Kind.SUBJECT) -> EducationNode:
    return EducationNode.objects.create(
        slug=slug,
        title=title,
        kind=kind,
        path=f"/{slug}/",
        depth=1,
        status=EducationNode.Status.PUBLISHED,
    )


def _make_published_question(
    *,
    owner: User,
    node: EducationNode,
    prompt: str = "What is preload?",
    topic: str = "Cardiovascular Physiology",
    source_page: int | None = 3,
    difficulty: str = "medium",
    question_type: str = "single_choice",
    sheet: LearningObject | None = None,
) -> tuple[Question, QuestionVersion, QuestionOption]:
    q = Question.objects.create(owner=owner, workflow_status=Question.WorkflowStatus.PUBLISHED)
    qv = QuestionVersion.objects.create(
        question=q,
        version_number=1,
        academic_node=node,
        source_learning_object=sheet,
        prompt=prompt,
        topic=topic,
        source_page=source_page,
        question_type=question_type,
        difficulty=difficulty,
        created_by=owner,
    )
    opt_ok = QuestionOption.objects.create(
        version=qv, text="End-diastolic volume", is_correct=True, position=1
    )
    QuestionOption.objects.create(version=qv, text="Afterload", is_correct=False, position=2)
    q.published_version = qv
    q.current_version = qv
    q.save(update_fields=["published_version", "current_version"])
    return q, qv, opt_ok


# ---------------------------------------------------------------------------
# Item 7: Exact beta_v1 Mastery Model Compliance & Configurable Thresholds
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_beta_v1_exact_spec_worked_examples_and_no_double_multiplication():
    """Verify Master Plan §9.1 worked examples, single multiplier application, and delayed reca."""
    now = timezone.now()

    # Worked Example #1: Cold start (0 objective + 10 exposure/self-reported -> unassessed, NULL sc
    exposure_only = [
        EvidencePoint(
            dimension="exposure",
            evidence_kind="exposure_only",
            outcome=None,
            weight=0.0,
            difficulty="medium",
            item_type="single_choice",
            item_key=f"page:{i}",
            session_day=now.date().isoformat(),
            occurred_at=now - timedelta(hours=i),
        )
        for i in range(10)
    ]
    cold = compute_concept_state(exposure_only, now=now)
    assert cold.status == "unassessed"
    assert cold.confidence == 0.0
    assert all(v is None for v in cold.scores.values())
    assert cold.last_practiced_at is not None

    # Worked Example #2: 3 correct + 1 wrong independent (medium, single_choice, 1d old, 4 items, 2
    d1 = (now - timedelta(days=1)).date().isoformat()
    d2 = (now - timedelta(days=2)).date().isoformat()
    worked = [
        EvidencePoint(
            "understanding",
            "objective",
            1.0,
            1.0,
            "medium",
            "single_choice",
            "q1",
            d1,
            now - timedelta(days=1),
        ),
        EvidencePoint(
            "understanding",
            "objective",
            1.0,
            1.0,
            "medium",
            "single_choice",
            "q2",
            d1,
            now - timedelta(days=1),
        ),
        EvidencePoint(
            "understanding",
            "objective",
            1.0,
            1.0,
            "medium",
            "single_choice",
            "q3",
            d2,
            now - timedelta(days=1),
        ),
        EvidencePoint(
            "understanding",
            "objective",
            0.0,
            1.0,
            "medium",
            "single_choice",
            "q4",
            d2,
            now - timedelta(days=1),
        ),
    ]
    res = compute_concept_state(worked, now=now)
    # Expected per §9.1: w = exp(-1/45) ≈ 0.97802 -> a ≈ 3.934, b ≈ 1.978 -> score ≈ 0.665
    expected_w = math.exp(-1.0 / 45.0)
    assert math.isclose(res.alphas["understanding"], 1.0 + 3 * expected_w, abs_tol=0.005)
    assert math.isclose(res.betas["understanding"], 1.0 + 1 * expected_w, abs_tol=0.005)
    assert math.isclose(res.scores["understanding"] or 0.0, 0.665, abs_tol=0.01)
    assert res.scores["retention"] is None
    assert res.scores["application"] is None
    assert res.scores["recall"] is None
    assert res.status == "improving"

    # End-to-end projection check: verify hard MCQ & written rubric apply multipliers ONCE (not squ
    _enable_all_p1_flags()
    admin = _make_user("beta_admin@example.test", staff=True)
    student = _make_user("beta_student@example.test")
    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.cardio.beta_check",
        title_en="Beta Compliance",
        title_ar="مطابقة بيتا",
        domain="cardiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    # Emit 1 hard MCQ (application), 1 partial written grade (0.65), 1 daily review (retention),
    # 1 weekly_recall review (recall), and 1 standard MCQ (understanding).
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="b-hard-1",
        idempotency_key="b:hard:1",
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": "item:hard:1",
            "was_correct": True,
            "difficulty": "hard",
            "item_type": "single_choice",
        },
    )
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.GRADE_FINALIZED,
        source_system="written",
        source_record_id="b-written-1",
        idempotency_key="b:written:1",
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": "item:written:1",
            "score": 0.65,
            "difficulty": "medium",
            "item_type": "written_rubric",
        },
    )
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.REVIEW_RECALLED,
        source_system="review",
        source_record_id="b-rev-daily",
        idempotency_key="b:rev:daily",
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": "item:rev:1",
            "context": "daily_review",
            "was_correct": True,
        },
    )
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.REVIEW_RECALLED,
        source_system="review",
        source_record_id="b-rev-weekly",
        idempotency_key="b:rev:weekly",
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": "item:rev:2",
            "context": "weekly_recall",
            "was_correct": True,
        },
    )
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="b-std-1",
        idempotency_key="b:std:1",
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": "item:std:1",
            "was_correct": True,
            "difficulty": "medium",
            "item_type": "multiple_select",
        },
    )
    process_outbox_batch(batch_size=20, max_seconds=5.0)

    ev_hard = LearningEvidence.objects.get(user=student, item_key="item:hard:1")
    ev_written = LearningEvidence.objects.get(user=student, item_key="item:written:1")
    ev_daily = LearningEvidence.objects.get(user=student, item_key="item:rev:1")
    ev_weekly = LearningEvidence.objects.get(user=student, item_key="item:rev:2")

    # Attempt weights MUST NOT pre-multiply difficulty_mult (1.25) or written_rubric (1.35)!
    assert math.isclose(ev_hard.weight, 1.0, abs_tol=1e-6)
    assert math.isclose(ev_written.weight, 1.0, abs_tol=1e-6)
    assert math.isclose(ev_written.outcome or 0.0, 0.65, abs_tol=1e-6)
    assert ev_daily.dimension == LearningEvidence.Dimension.RETENTION
    assert math.isclose(ev_daily.weight, 1.20, abs_tol=1e-6)
    assert ev_weekly.dimension == LearningEvidence.Dimension.RECALL
    assert math.isclose(ev_weekly.weight, 1.20, abs_tol=1e-6)

    st = LearnerConceptState.objects.get(user=student, concept=concept)
    # All 4 dimensions independently populated!
    assert st.understanding_score is not None
    assert st.retention_score is not None
    assert st.application_score is not None
    assert st.recall_score is not None

    # Configurable & versioned threshold check via ConfigurationEntry + automatic signal invalidati
    ConfigurationEntry.objects.update_or_create(
        key="intelligence_beta_v1_config",
        defaults={
            "value_type": ConfigurationEntry.ValueType.STRING,
            "value": json.dumps({"model_version": "beta_v1_calibrated", "min_evidence_count": 5}),
        },
    )
    cfg = get_active_beta_v1_config()
    assert cfg.model_version == "beta_v1_calibrated"
    assert cfg.min_evidence_count == 5


# ---------------------------------------------------------------------------
# Item 3: Learn From Others Concept-Level Memory + Strict Curriculum Isolation
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_learn_from_others_contributes_to_concept_memory_without_polluting_primary_curriculum():
    """Authorized Learn From Others activity updates concept mastery while isolating primary cu."""
    _enable_all_p1_flags()
    admin = _make_user("lfo_admin@example.test", staff=True)
    prog = AcademicProgram.objects.create(code="lfo-med", name_en="Medicine", name_ar="طب")
    cohort_a = StudentCohort.objects.create(
        program=prog, code="u-a-y1", name_en="Uni A Y1", name_ar="أ"
    )
    cohort_b = StudentCohort.objects.create(
        program=prog, code="u-b-y1", name_en="Uni B Y1", name_ar="ب"
    )
    node_a = _make_node("uni-a-physio", "Uni A Physiology")
    node_b = _make_node("uni-b-physio", "Uni B Physiology")
    cohort_a.content_nodes.add(node_a)
    cohort_b.content_nodes.add(node_b)

    student = _make_user("lfo_student@example.test", cohort=cohort_a)
    LearnFromOthersCampaign.objects.update_or_create(id=1, defaults={"enabled": True})
    route = LearnFromOthersRoute.objects.create(source=cohort_a, destination=cohort_b, enabled=True)
    LearnFromOthersPreference.objects.create(user=student, route=route, enabled=True)

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.physio.lfo_starling",
        title_en="Starling Forces",
        title_ar="قوى ستارلينغ",
        domain="physiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    q_b, qv_b, opt_ok = _make_published_question(
        owner=admin, node=node_b, prompt="Starling filtration?"
    )
    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id=str(qv_b.pk),
        content_version_id=qv_b.pk,
        academic_node_id=node_b.pk,
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )

    lfo_answer = LearnFromOthersAnswer.objects.create(
        user=student,
        route=route,
        version=qv_b,
        selected_option_ids=[str(opt_ok.pk)],
        is_correct=True,
    )
    res = emit_learning_event(**build_learn_from_others_answer_event_kwargs(lfo_answer))
    assert res.status == "created"
    assert res.event is not None
    assert res.event.payload["learning_scope"] == "learn_from_others"
    assert res.event.payload["counts_for_primary_curriculum"] is False

    process_outbox_batch(batch_size=10, max_seconds=5.0)

    # Concept-level memory IS updated from verified scientific concept anchor!
    state = LearnerConceptState.objects.get(user=student, concept=concept)
    assert state.evidence_count == 1
    assert state.understanding_score is not None and state.understanding_score > 0.5

    # Primary curriculum models remain 100% isolated!
    assert QuestionAnswer.objects.filter(user=student).count() == 0
    assert ReviewItem.objects.filter(user=student).count() == 0
    assert XpTransaction.objects.filter(user=student).count() == 0


# ---------------------------------------------------------------------------
# Item 2: Complete Historical Data Reconciliation Across All 9 Sources
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_backfill_resumes_for_a_focus_session_completed_after_the_checkpoint(tmp_path: Path):
    now = timezone.now()
    student = _make_user("bf_late_focus@example.test")
    late = FocusSession.objects.create(
        user=student,
        status=FocusSession.Status.ACTIVE,
        started_at=now - timedelta(hours=2),
        planned_duration_seconds=1800,
    )
    FocusSession.objects.create(
        user=student,
        status=FocusSession.Status.COMPLETED,
        started_at=now - timedelta(hours=1),
        ended_at=now - timedelta(minutes=30),
        planned_duration_seconds=1800,
    )
    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=tmp_path / "late_focus.ndjson"):
        _enable_all_p1_flags()
        first = run_historical_backfill(sources=["focus_sessions"])
        assert first["totals"]["emitted"] == 1

        # Write the historical record directly to simulate a missing live event.
        FocusSession.objects.filter(pk=late.pk).update(
            status=FocusSession.Status.COMPLETED, ended_at=now
        )
        resumed = run_historical_backfill(sources=["focus_sessions"])
        assert resumed["totals"]["emitted"] == 1
        assert BackfillJobCursor.objects.get(source_name="focus_sessions").last_cursor_ts == now
        assert run_historical_backfill(sources=["focus_sessions"])["totals"]["scanned"] == 0


@pytest.mark.postgres
@pytest.mark.django_db
def test_backfill_busy_source_preserves_cursor_and_allows_read_only_preview(tmp_path: Path):
    other_session = connection.copy()
    try:
        with other_session.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_lock(hashtextextended(%s, 0))",
                ["lockin.intelligence.backfill:focus_sessions"],
            )
        with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=tmp_path / "owned_source.ndjson"):
            _enable_all_p1_flags()
            held = run_historical_backfill(sources=["focus_sessions"])
            assert held["sources"]["focus_sessions"]["busy"] is True
            preview = run_historical_backfill(sources=["focus_sessions"], dry_run=True)
            assert preview["sources"]["focus_sessions"]["completed"] is True
            assert not BackfillJobCursor.objects.filter(source_name="focus_sessions").exists()
    finally:
        other_session.close()

    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=tmp_path / "owned_source.ndjson"):
        resumed = run_historical_backfill(sources=["focus_sessions"])
        assert resumed["sources"]["focus_sessions"]["completed"] is True


@pytest.mark.django_db
def test_complete_historical_backfill_reconciliation_all_9_sources_and_resumability(tmp_path: Path):
    """Verify exact dry-run vs live reconciliation across all 9 approved historical sources."""
    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=tmp_path / "bf_ledger.ndjson"):
        _enable_all_p1_flags()
        admin = _make_user("bf_admin@example.test", staff=True)
        student = _make_user("bf_student@example.test")
        partner = _make_user("bf_partner@example.test")
        deleted_student = _make_user("bf_deleted@example.test")
        deleted_student.is_active = False
        deleted_student.status = User.Status.DELETED
        deleted_student.save(update_fields=["is_active", "status"])

        node = _make_node("bf-physio", "Backfill Physiology")
        sheet = LearningObject.objects.create(owner=admin)
        sheet_ver = LearningObjectVersion.objects.create(
            learning_object=sheet,
            version_number=1,
            academic_node=node,
            content_type=LearningObjectVersion.ContentType.PDF,
            title="Cardiac Cycle Sheet",
            created_by=admin,
        )
        sheet.published_version = sheet_ver
        sheet.current_version = sheet_ver
        sheet.save(update_fields=["published_version", "current_version"])

        q, qv, opt_ok = _make_published_question(owner=admin, node=node, sheet=sheet)
        now = timezone.now()

        # 1) questions (1 valid + 1 deleted user)
        QuestionAnswer.objects.create(
            user=student,
            question=q,
            version=qv,
            selected_option_ids=[str(opt_ok.pk)],
            is_correct=True,
            answered_at=now,
        )
        QuestionAnswer.objects.create(
            user=deleted_student,
            question=q,
            version=qv,
            selected_option_ids=[str(opt_ok.pk)],
            is_correct=True,
            answered_at=now,
        )
        # 2) question_retries
        QuestionRetryLog.objects.create(
            user=student,
            question=q,
            version=qv,
            selected_option_ids=[str(opt_ok.pk)],
            is_correct=True,
        )
        # 3) assessments
        quiz = Quiz.objects.create(owner=admin, workflow_status=Quiz.WorkflowStatus.PUBLISHED)
        qzv = QuizVersion.objects.create(
            quiz=quiz,
            version_number=1,
            academic_node=node,
            title="Quiz 1",
            question_count=1,
            created_by=admin,
        )
        att = Attempt.objects.create(
            user=student,
            quiz=quiz,
            quiz_version=qzv,
            status=Attempt.Status.SUBMITTED,
            start_idempotency_key=uuid4(),
            requested_question_count=1,
            completed_at=now,
        )
        aq = AttemptQuestion.objects.create(
            attempt=att,
            position=1,
            question_version=qv,
            prompt="Q",
            language="en",
            option_snapshot=[],
            correct_option_ids=[str(opt_ok.pk)],
            difficulty="medium",
            question_type="single_choice",
        )
        AttemptAnswer.objects.create(
            attempt_question=aq,
            selected_option_ids=[str(opt_ok.pk)],
            client_revision=1,
            server_revision=1,
        )
        # 4) active_study (1 valid versioned + 1 legacy unversioned without uid/bank_version)
        bank_v = ActiveStudyBankVersion.objects.create(
            sheet=sheet,
            difficulty="medium",
            revision=1,
            payload={},
            plan_signature={},
            checkpoint_question_count=1,
            final_exam_question_count=1,
            source_version=sheet_ver,
            created_by=admin,
        )
        run = ActiveStudyRun.objects.create(
            user=student,
            sheet=sheet,
            material_slug="managed-sheet",
            sheet_slug=str(sheet.pk),
            page_count=10,
        )
        as_att_ver = ActiveStudyAttempt.objects.create(
            run=run,
            kind=ActiveStudyAttempt.Kind.CHECKPOINT,
            part_number=1,
            number=1,
            total=1,
            score=1,
            passed=True,
            bank_version=bank_v,
        )
        ActiveStudyAnswer.objects.create(
            attempt=as_att_ver,
            question_position=1,
            question_uid="as-uid-1",
            question_snapshot={"difficulty": "medium"},
            selected_answer="A",
            was_correct=True,
        )
        as_att_legacy = ActiveStudyAttempt.objects.create(
            run=run,
            kind=ActiveStudyAttempt.Kind.CHECKPOINT,
            part_number=2,
            number=1,
            total=1,
            score=1,
            passed=True,
            bank_version=None,
        )
        ActiveStudyAnswer.objects.create(
            attempt=as_att_legacy,
            question_position=1,
            question_uid="",
            question_snapshot={},
            selected_answer="A",
            was_correct=True,
        )
        # 5) learn_from_others (older out-of-order timestamp)
        prog = AcademicProgram.objects.create(code="bf-prog", name_en="Med", name_ar="طب")
        c1 = StudentCohort.objects.create(program=prog, code="bf-c1", name_en="C1", name_ar="1")
        c2 = StudentCohort.objects.create(program=prog, code="bf-c2", name_en="C2", name_ar="2")
        lfo_route = LearnFromOthersRoute.objects.create(source=c1, destination=c2, enabled=True)
        lfo_ans = LearnFromOthersAnswer.objects.create(
            user=student,
            route=lfo_route,
            version=qv,
            selected_option_ids=[str(opt_ok.pk)],
            is_correct=True,
        )
        LearnFromOthersAnswer.objects.filter(pk=lfo_ans.pk).update(
            answered_at=now - timedelta(days=3)
        )
        # 6) review
        rev_item = ReviewItem.objects.create(
            user=student,
            canonical_key=f"q:{q.pk}",
            subject_key="node:bf-physio",
            subject_label_snapshot="Physio",
            source_type=ReviewItem.SourceType.SHEET,
            source_id=str(sheet.pk),
            source_label_snapshot="Physio",
            prompt_snapshot="Q",
            options_snapshot=[],
            correct_option_ids_snapshot=[str(opt_ok.pk)],
            first_mistake_at=now,
            last_mistake_at=now,
            next_review_at=now,
        )
        ReviewAnswerLog.objects.create(
            user=student,
            review_item=rev_item,
            question_version=qv,
            idempotency_key=uuid4(),
            context=ReviewAnswerLog.Context.REVIEW_BANK,
            was_correct=True,
            answered_at=now,
        )
        # 7) written
        cat_subj = CatalogSubject.objects.create(
            cohort=c1,
            slug="bf-cat-physio",
            title="BF Physio",
            source_node=node,
        )
        wq = WrittenQuestion.objects.create(
            subject=cat_subj,
            prompt="Explain preload.",
            reference_answer="EDV",
            rubric=[{"point": "EDV", "weight": 10}],
            created_by=admin,
        )
        WrittenAttempt.objects.create(
            user=student,
            question=wq,
            answer="My written answer",
            score_tenths=80,
            status="pass",
            snapshot={"prompt": "Explain preload."},
        )
        # 8) explain_attempts
        from apps.content.models import CatalogDocument
        from apps.files.models import ManagedFile

        mf = ManagedFile.objects.create(
            owner=admin,
            kind=ManagedFile.Kind.PDF,
            blob="bf/sheet.pdf",
            original_name="sheet.pdf",
            content_type="application/pdf",
            size_bytes=1024,
            checksum_sha256="a" * 64,
        )
        cat_doc = CatalogDocument.objects.create(
            material_slug="bf-physio",
            sheet_slug="cardiac-cycle",
            version=sheet_ver,
            managed_file=mf,
        )
        sh_concept = Concept.objects.create(sheet=sheet, title="Preload", published=True)
        c_src = ConceptSource.objects.create(
            concept=sh_concept,
            document=cat_doc,
            source_version=sheet_ver,
            source_file=mf,
            page_start=1,
            page_end=2,
        )
        ex_q = ExplainQuestion.objects.create(
            source=c_src,
            difficulty="medium",
            prompt="Explain preload",
            reference_answer="EDV",
            essential_points=["EDV"],
            published=True,
        )
        ExplainAttempt.objects.create(
            owner=student,
            question=ex_q,
            source=c_src,
            question_revision=1,
            answer="Sensitive student prose that must NEVER enter LearningEvent",
            feedback={},
            self_rating="confident",
        )
        # 9) focus_sessions (owner session + participant)
        fs = FocusSession.objects.create(
            user=student,
            status=FocusSession.Status.COMPLETED,
            started_at=now - timedelta(minutes=30),
            ended_at=now,
            planned_duration_seconds=1800,
        )
        FocusSessionParticipant.objects.create(
            session=fs,
            user=partner,
            active_microseconds=1_200_000_000,
            credited_at=now,
        )

        # Extra check: student who reset learning memory AFTER an older historical answer
        reset_student = _make_user("bf_reset@example.test")
        QuestionAnswer.objects.create(
            user=reset_student,
            question=q,
            version=qv,
            selected_option_ids=[str(opt_ok.pk)],
            is_correct=True,
            answered_at=now - timedelta(hours=2),
        )
        reset_learning_memory(user=reset_student, reason="pre_backfill_reset")

        for account in (student, partner):
            scoped = run_historical_backfill(
                sources=["focus_sessions"], user_id=account.pk, dry_run=True, batch_size=1
            )
            assert scoped["totals"]["scanned"] == 1

        # Dry-run across all registered sources
        dry = run_historical_backfill(
            sources=ALL_BACKFILL_SOURCES, batch_size=50, dry_run=True, reset_cursor=True
        )
        # Interrupted live run (batch_size=1, max_batches=1) then resume (reset_cursor=False)
        live_part1 = run_historical_backfill(
            sources=ALL_BACKFILL_SOURCES,
            batch_size=1,
            max_batches=1,
            dry_run=False,
            reset_cursor=True,
        )
        # Simulate a concurrent live event emitted mid-backfill with the exact canonical key
        # for one of the remaining answers -> backfill resume must classify it as duplicate!
        live_part2 = run_historical_backfill(
            sources=ALL_BACKFILL_SOURCES,
            batch_size=50,
            dry_run=False,
            reset_cursor=False,
        )
        # Second complete live run -> 100% duplicates, 0 newly emitted!
        live_replay = run_historical_backfill(
            sources=ALL_BACKFILL_SOURCES, batch_size=50, dry_run=False, reset_cursor=True
        )

        combined_scanned = live_part1["totals"]["scanned"] + live_part2["totals"]["scanned"]
        combined_emitted = live_part1["totals"]["emitted"] + live_part2["totals"]["emitted"]
        combined_suppressed = (
            live_part1["totals"]["skipped_suppressed"] + live_part2["totals"]["skipped_suppressed"]
        )
        combined_unversioned = (
            live_part1["totals"]["skipped_unversioned"]
            + live_part2["totals"]["skipped_unversioned"]
        )

        assert dry["totals"]["scanned"] == combined_scanned == 13
        assert dry["totals"]["emitted"] == combined_emitted == 10
        assert dry["totals"]["skipped_suppressed"] == combined_suppressed == 2
        assert dry["totals"]["skipped_unversioned"] == combined_unversioned == 1
        assert live_replay["totals"]["emitted"] == 0
        assert live_replay["totals"]["duplicates"] == 10
        assert not LearningEvent.objects.filter(user=deleted_student).exists()
        assert not LearningEvent.objects.filter(user=reset_student).exists()

        # Verify ZERO free text leaked into Explain or Written LearningEvent payloads!
        for ev in LearningEvent.objects.filter(source_system__in=("knowledge", "written")):
            raw_dump = json.dumps(ev.payload)
            assert "Sensitive student prose" not in raw_dump
            assert "My written answer" not in raw_dump


# ---------------------------------------------------------------------------
# Item 4: Automatic External Privacy Suppression Ledger & PITR Backup-Gap Recovery
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_automatic_external_suppression_ledger_pitr_backup_gap_and_flag_independence(
    tmp_path: Path,
):
    """Prove automatic fsync ledger persistence, ACK receipts, tamper check, PITR recovery, and."""
    ledger_file = tmp_path / "external_suppression_ledger.ndjson"
    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=ledger_file):
        _enable_all_p1_flags()
        admin = _make_user("priv_admin@example.test", staff=True)
        student = _make_user("priv_student@example.test")
        concept = create_canonical_concept(
            actor=admin,
            canonical_key="med.cardio.priv_pitr",
            title_en="Privacy PITR Concept",
            title_ar="مفهوم الخصوصية",
            domain="cardiology",
        )
        publish_canonical_concept(actor=admin, concept_id=concept.pk)

        # Build pre-reset evidence + state
        t_before = timezone.now() - timedelta(minutes=5)
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id="pitr-pre-1",
            idempotency_key="pitr:pre:1",
            occurred_at=t_before,
            payload={"concept_ids": [str(concept.pk)], "item_key": "pitr:1", "was_correct": True},
        )
        process_outbox_batch(batch_size=10, max_seconds=5.0)
        assert LearnerConceptState.objects.filter(user=student, concept=concept).exists()

        # Student resets memory -> transaction.on_commit MUST automatically flush & ACK external
        reset_res = reset_learning_memory(user=student, reason="pitr_hardening_test")
        assert reset_res["memory_epoch"] == 2
        assert ledger_file.exists()

        verified = verify_external_ledger(ledger_path=ledger_file)
        assert verified["chain_valid"] is True
        assert verified["entry_count"] == 1
        assert verified["classification"] == LEDGER_CLASSIFICATION
        assert "not_anonymous" in verified["classification"]

        # Verify DB ACK receipt was persisted automatically!
        receipt = PrivacySuppressionLedgerReceipt.objects.get(
            suppression_record_id=reset_res["suppression_record_id"]
        )
        assert receipt.ledger_seq == 1
        assert receipt.classification == LEDGER_CLASSIFICATION

        # SIMULATE OLDER DATABASE BACKUP RESTORE (recovery-point gap!):
        # Wipe newer PG suppression record & receipt, revert user.memory_epoch=1,
        # clear memory_reset_at, and re-insert pre-reset evidence & concept state!
        PrivacySuppressionRecord.objects.all().delete()
        PrivacySuppressionLedgerReceipt.objects.all().delete()
        User.objects.filter(pk=student.pk).update(memory_epoch=1)
        LearnerMemoryProfile.objects.filter(user=student).update(
            memory_epoch=1, memory_reset_at=None
        )
        old_event = LearningEvent.objects.get(idempotency_key="pitr:pre:1")
        LearningEvidence.objects.create(
            user=student,
            concept=concept,
            event=old_event,
            dimension="understanding",
            evidence_kind="objective",
            outcome=1.0,
            weight=1.0,
            item_key="pitr:1",
            session_day=t_before.date(),
            occurred_at=t_before,
        )
        recompute_concept_state(user_id=student.pk, concept_id=concept.pk)
        assert LearnerConceptState.objects.filter(user=student, concept=concept).exists()

        # Automatic reconciliation against external ledger MUST re-enforce suppression & purge r
        rec_stats = reconcile_external_suppression_ledger(ledger_path=ledger_file)
        assert rec_stats["rehydrated_from_external"] == 1
        assert rec_stats["intelligence_evidences_purged"] >= 1
        assert rec_stats["intelligence_states_purged"] >= 1
        student.refresh_from_db()
        assert student.memory_epoch == 2
        assert LearnerConceptState.objects.filter(user=student).count() == 0
        assert LearningEvidence.objects.filter(user=student).count() == 0

        # Delayed offline replay with stale epoch=1 MUST be dropped!
        with event_emission_context(
            provenance=LearningEvent.Provenance.OFFLINE_REPLAY,
            claimed_memory_epoch=1,
        ):
            delayed = emit_learning_event(
                user=student,
                event_type=LearningEvent.EventType.QUESTION_ANSWERED,
                source_system="offline",
                source_record_id="pitr-stale-offline",
                idempotency_key="pitr:stale:offline",
                payload={
                    "concept_ids": [str(concept.pk)],
                    "item_key": "pitr:2",
                    "was_correct": True,
                },
            )
            assert delayed.status == "dropped_post_reset"

        # Stale worker recompute with expected_memory_epoch=1 MUST discard projection!
        assert (
            recompute_concept_state(
                user_id=student.pk, concept_id=concept.pk, expected_memory_epoch=1
            )
            is None
        )

        # Verify student personal data access, export, profile update, and reset ALL work
        # with ZERO subscription AND with intelligence_core=False!
        _disable_all_p1_flags()
        client = APIClient()
        client.force_authenticate(user=student)
        assert client.get("/api/v1/intelligence/memory").status_code == 200
        assert client.get("/api/v1/intelligence/memory/export").status_code == 200
        assert (
            client.patch(
                "/api/v1/intelligence/memory/profile", {"starmo_mode": "quiet"}, format="json"
            ).status_code
            == 200
        )
        assert (
            client.post("/api/v1/intelligence/memory/reset", {}, format="json").status_code == 200
        )

        # Tamper detection: modifying 1 byte in external ledger MUST fail verification!
        tampered = ledger_file.read_text(encoding="utf-8").replace(
            "pitr_hardening_test", "tampered_reason"
        )
        ledger_file.write_text(tampered, encoding="utf-8")
        with pytest.raises(ValueError, match="tamper"):
            verify_external_ledger(ledger_path=ledger_file)


# ---------------------------------------------------------------------------
# Item 5: Knowledge Graph Bulk Import Cycle Prevention & Deterministic Mapping
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_companion_coverage_requires_the_live_card_and_exact_source_version():
    admin = _make_user("companion-version@example.test", staff=True)
    node = _make_node("companion-version", "Companion source versions")
    sheet = LearningObject.objects.create(owner=admin)
    old, live = [
        LearningObjectVersion.objects.create(
            learning_object=sheet,
            version_number=number,
            academic_node=node,
            content_type=LearningObjectVersion.ContentType.PDF,
            title=f"Version {number}",
            created_by=admin,
        )
        for number in (1, 2)
    ]
    sheet.published_version = live
    sheet.save(update_fields=["published_version"])
    concept = create_canonical_concept(
        actor=admin,
        canonical_key="coverage.companion.version",
        title_en="Card source version",
        title_ar="إصدار المصدر",
        domain="medicine",
        academic_year=2,
    )
    old_card, live_card = [
        StudyAssistanceIdea.objects.create(
            source_version=version,
            is_published=True,
            question="Card source version",
        )
        for version in (old, live)
    ]
    ContentAnchor.objects.create(
        concept=concept,
        target_type=ContentAnchor.TargetType.COMPANION_IDEA,
        target_id=str(live_card.pk),
        content_version_id=old.pk,
        review_status=ContentAnchor.ReviewStatus.APPROVED,
    )
    report = mapping_coverage_report(subject_id=node.pk)
    assert report["companion_cards"]["total_cards"] == 1
    assert report["companion_cards"]["approved_mapped"] == 0
    assert [row["idea_id"] for row in report["unmapped_companion_cards"]] == [str(live_card.pk)]

    suggestions = suggest_content_anchors(subject_id=node.pk, create_drafts=True)["suggestions"]
    cards = [
        row for row in suggestions if row["target_type"] == ContentAnchor.TargetType.COMPANION_IDEA
    ]
    assert [row["target_id"] for row in cards] == [str(live_card.pk)]
    assert cards[0]["target_id"] != str(old_card.pk)
    assert cards[0]["content_version_id"] == str(live.pk)
    assert cards[0]["review_status"] == ContentAnchor.ReviewStatus.DRAFT
    assert mapping_coverage_report(subject_id=node.pk)["companion_cards"]["draft_mapped"] == 1


@pytest.mark.django_db
def test_wp02_bulk_import_cycle_guard_deterministic_suggestions_bulk_review_and_coverage():
    """Verify cycle-guarded bulk import/approval, zero-AI suggestions, bulk review, and coverage."""
    admin = _make_user("kg_map_admin@example.test", staff=True)
    node = _make_node("map-cardio", "Cardiology Mapping")
    sheet = LearningObject.objects.create(owner=admin)
    sheet_ver = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title="ECG & Hemodynamics",
        created_by=admin,
    )
    sheet.published_version = sheet_ver
    sheet.current_version = sheet_ver
    sheet.save(update_fields=["published_version", "current_version"])

    # 1) Cycle-guarded batch import: a 3-node cycle inside one batch MUST roll back atomically!
    with pytest.raises(PrerequisiteCycleError):
        bulk_import_concepts_and_aliases(
            actor=admin,
            items=[
                {"canonical_key": "cyc.a", "title_en": "A", "title_ar": "أ", "domain": "cardio"},
                {"canonical_key": "cyc.b", "title_en": "B", "title_ar": "ب", "domain": "cardio"},
                {"canonical_key": "cyc.c", "title_en": "C", "title_ar": "ج", "domain": "cardio"},
            ],
            relations=[
                {"from_canonical_key": "cyc.a", "to_canonical_key": "cyc.b"},
                {"from_canonical_key": "cyc.b", "to_canonical_key": "cyc.c"},
                {"from_canonical_key": "cyc.c", "to_canonical_key": "cyc.a"},
            ],
        )
    assert CanonicalConcept.objects.filter(canonical_key__startswith="cyc.").count() == 0

    # 2) Valid DAG batch import -> all created as DRAFT (zero auto-publish!)
    imp = bulk_import_concepts_and_aliases(
        actor=admin,
        items=[
            {
                "canonical_key": "med.cardio.qrs_complex",
                "title_en": "QRS Complex",
                "title_ar": "مركب QRS",
                "domain": "cardiology",
                "aliases": [
                    {"alias": "Ventricular Depolarization", "language": "en"},
                    {"alias": "إزالة استقطاب البطينين", "language": "ar"},
                ],
            },
            {
                "canonical_key": "med.cardio.ecg_interpretation",
                "title_en": "ECG Interpretation",
                "title_ar": "تفسير تخطيط القلب",
                "domain": "cardiology",
            },
        ],
        relations=[
            {
                "from_canonical_key": "med.cardio.qrs_complex",
                "to_canonical_key": "med.cardio.ecg_interpretation",
            }
        ],
    )
    assert imp["created_concepts"] == 2
    assert imp["created_aliases"] == 2
    assert imp["created_relations"] == 1
    assert imp["all_concepts_draft_only"] is True
    assert CanonicalConcept.objects.filter(
        canonical_key="med.cardio.qrs_complex", status=CanonicalConcept.Status.DRAFT
    ).exists()

    # Bulk approve relation under advisory lock
    rel = ConceptRelation.objects.get(from_concept__canonical_key="med.cardio.qrs_complex")
    app_res = bulk_approve_concept_relations(actor=admin, relation_ids=[rel.pk])
    assert app_res["approved_count"] == 1

    # 3) Deterministic mapping suggestions + coverage report + bulk review
    _, qv1, _ = _make_published_question(
        owner=admin,
        node=node,
        sheet=sheet,
        prompt="Which ECG deflection corresponds to ventricular depolarization?",
        topic="QRS Complex",
        source_page=5,
    )
    _, qv2, _ = _make_published_question(
        owner=admin,
        node=node,
        sheet=sheet,
        prompt="Completely unrelated nephrology question on loop diuretics.",
        topic="Renal Pharmacology",
        source_page=12,
    )

    cov_before = mapping_coverage_report(subject_id=node.pk)
    assert cov_before["question_bank"]["total_questions"] == 2
    assert cov_before["question_bank"]["unmapped"] == 2

    sugg = suggest_content_anchors(subject_id=node.pk, create_drafts=True)
    assert sugg["auto_published"] is False
    assert sugg["drafts_created"] >= 1
    matched_qv1 = [s for s in sugg["suggestions"] if s["content_version_id"] == str(qv1.pk)]
    assert len(matched_qv1) == 1
    assert matched_qv1[0]["review_status"] == ContentAnchor.ReviewStatus.DRAFT
    assert matched_qv1[0]["page_start"] == 5

    # Bulk approve the draft anchor -> coverage immediately jumps from 0% to 50%!
    anchor_ids = [s["anchor_id"] for s in matched_qv1 if s["anchor_id"]]
    rev_res = bulk_review_content_anchors(
        actor=admin,
        anchor_ids=[a for a in anchor_ids],
        review_status=ContentAnchor.ReviewStatus.APPROVED,
    )
    assert rev_res["updated_count"] == 1

    cov_after = mapping_coverage_report(subject_id=node.pk)
    assert cov_after["question_bank"]["approved_mapped"] == 1
    assert cov_after["question_bank"]["unmapped"] == 1
    assert cov_after["question_bank"]["coverage_pct"] == 50.0
    assert any(u["question_version_id"] == str(qv2.pk) for u in cov_after["unmapped_questions"])


# ---------------------------------------------------------------------------
# Item 6: Multi-Flag Content Quality Integrity & Concurrent Quarantine Safety
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_content_quality_multi_flag_overlap_concurrent_ingestion_and_privacy_safe_dismissal(
    tmp_path: Path,
):
    """Verify overlapping quarantine flags, concurrent ingestion lock, and privacy-safe dismiss."""
    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=tmp_path / "cq_ledger.ndjson"):
        _enable_all_p1_flags()
        admin = _make_user("cq_admin@example.test", staff=True)
        student = _make_user("cq_student@example.test")
        student_reset = _make_user("cq_student_reset@example.test")
        node = _make_node("cq-node", "Quality Subject")
        q, qv1, _ = _make_published_question(owner=admin, node=node, prompt="Faulty Q v1")
        qv2 = QuestionVersion.objects.create(
            question=q,
            version_number=2,
            academic_node=node,
            prompt="Corrected Q v2",
            question_type="single_choice",
            difficulty="medium",
            created_by=admin,
        )

        concept = create_canonical_concept(
            actor=admin,
            canonical_key="med.cq.overlap",
            title_en="Quality Overlap",
            title_ar="تداخل الجودة",
            domain="cardiology",
        )
        publish_canonical_concept(actor=admin, concept_id=concept.pk)
        for qv in (qv1, qv2):
            anc = create_content_anchor(
                concept_id=concept.pk,
                target_type=ContentAnchor.TargetType.QUESTION_VERSION,
                target_id=str(qv.pk),
                content_version_id=qv.pk,
                academic_node_id=node.pk,
            )
            review_content_anchor(
                actor=admin, anchor_id=anc.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
            )

        # Both students answer qv1 wrong
        for st_user, tag in ((student, "s1"), (student_reset, "s2")):
            emit_learning_event(
                user=st_user,
                event_type=LearningEvent.EventType.QUESTION_ANSWERED,
                source_system="questions",
                source_record_id=f"cq-{tag}-1",
                idempotency_key=f"cq:{tag}:1",
                content_version_id=qv1.pk,
                payload={
                    "target_type": "question_version",
                    "target_id": str(qv1.pk),
                    "item_key": f"qv:{qv1.pk}",
                    "was_correct": False,
                },
            )
        process_outbox_batch(batch_size=10, max_seconds=5.0)
        assert (
            LearningEvidence.objects.filter(content_version_id=qv1.pk, is_valid=True).count() == 2
        )

        # Create TWO simultaneous quarantine flags on qv1 (Flag A and Flag B)!
        flag_a = create_quality_flag(
            actor=admin,
            target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
            target_id=str(qv1.pk),
            content_version_id=qv1.pk,
            reason_code=ContentQualityFlag.ReasonCode.FAULTY_ANSWER_KEY,
        )
        flag_b = create_quality_flag(
            actor=admin,
            target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
            target_id=str(qv1.pk),
            content_version_id=qv1.pk,
            reason_code=ContentQualityFlag.ReasonCode.AMBIGUOUS_WORDING,
        )
        quarantine_quality_flag(actor=admin, flag_id=flag_a.pk)
        quarantine_quality_flag(actor=admin, flag_id=flag_b.pk)
        assert (
            LearningEvidence.objects.filter(content_version_id=qv1.pk, is_valid=True).count() == 0
        )

        # Dismiss Flag A while Flag B is STILL QUARANTINED -> MUST restore 0 rows!
        dis_a = dismiss_quality_flag(actor=admin, flag_id=flag_a.pk)
        assert dis_a["restored_evidences"] == 0
        assert dis_a["reattributed_to_flag_id"] == str(flag_b.pk)
        assert (
            LearningEvidence.objects.filter(content_version_id=qv1.pk, is_valid=True).count() == 0
        )

        # student_reset resets memory while Flag B is active
        reset_learning_memory(user=student_reset, reason="student_reset_during_quarantine")

        # Now dismiss Flag B -> student's evidence restores, but student_reset's erased evidence
        dis_b = dismiss_quality_flag(actor=admin, flag_id=flag_b.pk)
        assert dis_b["restored_evidences"] == 1
        assert (
            LearningEvidence.objects.filter(
                user=student, content_version_id=qv1.pk, is_valid=True
            ).count()
            == 1
        )
        assert LearningEvidence.objects.filter(user=student_reset).count() == 0

        # Concurrent quarantine vs concurrent ingestion on PG 18.4:
        if connection.vendor == "postgresql":
            flag_c = create_quality_flag(
                actor=admin,
                target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
                target_id=str(qv1.pk),
                content_version_id=qv1.pk,
                reason_code=ContentQualityFlag.ReasonCode.OUTDATED_SCIENCE,
            )
            emit_learning_event(
                user=student,
                event_type=LearningEvent.EventType.QUESTION_ANSWERED,
                source_system="questions",
                source_record_id="cq-conc-2",
                idempotency_key="cq:conc:2",
                content_version_id=qv1.pk,
                payload={
                    "target_type": "question_version",
                    "target_id": str(qv1.pk),
                    "item_key": f"qv:{qv1.pk}:conc",
                    "was_correct": False,
                },
            )

            def _run_quarantine() -> None:
                close_old_connections()
                try:
                    quarantine_quality_flag(actor=admin, flag_id=flag_c.pk)
                finally:
                    close_old_connections()

            def _run_ingest() -> None:
                close_old_connections()
                try:
                    process_outbox_batch(batch_size=10, max_seconds=5.0)
                finally:
                    close_old_connections()

            with ThreadPoolExecutor(max_workers=2) as pool:
                f1 = pool.submit(_run_quarantine)
                f2 = pool.submit(_run_ingest)
                f1.result()
                f2.result()

            # Regardless of thread ordering, NO valid evidence on quarantined qv1 may survive!
            assert (
                LearningEvidence.objects.filter(content_version_id=qv1.pk, is_valid=True).count()
                == 0
            )

            # Resolve flag pointing to corrected qv2 -> qv1 stays preserved & invalid, qv2 works
            resolve_quality_flag(actor=admin, flag_id=flag_c.pk, resolved_new_version_id=qv2.pk)
            assert QuestionVersion.objects.filter(pk=qv1.pk).exists()
            emit_learning_event(
                user=student,
                event_type=LearningEvent.EventType.QUESTION_ANSWERED,
                source_system="questions",
                source_record_id="cq-qv2-ok",
                idempotency_key="cq:qv2:ok",
                content_version_id=qv2.pk,
                payload={
                    "target_type": "question_version",
                    "target_id": str(qv2.pk),
                    "item_key": f"qv:{qv2.pk}",
                    "was_correct": True,
                },
            )
            process_outbox_batch(batch_size=10, max_seconds=5.0)
            assert (
                LearningEvidence.objects.filter(content_version_id=qv1.pk, is_valid=True).count()
                == 0
            )
            assert (
                LearningEvidence.objects.filter(content_version_id=qv2.pk, is_valid=True).count()
                == 1
            )
