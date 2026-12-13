"""WP-03 Learning Memory, beta_v1 Determinism, Anti-Resurrection & Backfill tests."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.content.models import CatalogSubject
from apps.education.models import EducationNode, StudentCohort
from apps.intelligence.backfill import run_historical_backfill
from apps.intelligence.events import emit_learning_event
from apps.intelligence.models import (
    BackfillJobCursor,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.intelligence.privacy import (
    apply_privacy_suppression_manifest,
    export_privacy_suppression_manifest,
    reset_learning_memory,
)
from apps.intelligence.quality import rebuild_all_user_concept_states
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ContentAnchor
from apps.questions.models import (
    Question,
    QuestionAnswer,
    QuestionVersion,
    WrittenAttempt,
    WrittenQuestion,
)
from apps.review.models import ReviewAnswerLog, ReviewItem
from apps.system_configuration.models import ConfigurationEntry


def _set_flag(key: str, value: bool) -> None:
    ConfigurationEntry.objects.update_or_create(
        key=key,
        defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": value},
    )


def _make_user(email: str, cohort: StudentCohort | None = None) -> User:
    return User.objects.create_user(
        email=email,
        password="StudentPassword123!",
        full_name="Memory Student",
        is_active=True,
        cohort=cohort,
    )


@pytest.mark.django_db
def test_beta_v1_4d_mastery_repeat_decay_exposure_zero_and_deterministic_rebuild():
    """Verify NULL unassessed, exposure=0, repeat decay, >30d staleness, rebuild."""
    _set_flag("intelligence_core", True)
    admin = _make_user("beta_admin@example.com")
    student = _make_user("beta_student@example.com")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.cardio.ecg_waves",
        title_en="ECG Waveforms",
        title_ar="موجات تخطيط القلب",
        domain="cardiology",
        academic_year=3,
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    now = timezone.now()

    # 1) Exposure-only reading event -> weight 0.0 -> concept remains UNASSESSED with NULL scores!
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.READING_PROGRESS,
        source_system="focus",
        source_record_id="read-1",
        idempotency_key="focus:read-1",
        occurred_at=now - timedelta(days=40),
        payload={"concept_ids": [str(concept.pk)], "unlocked_pages": 5},
    )
    process_outbox_batch(batch_size=20)
    st0 = LearnerConceptState.objects.get(user=student, concept=concept)
    assert st0.status == LearnerConceptState.Status.UNASSESSED
    assert st0.understanding_score is None
    assert st0.retention_score is None
    assert st0.application_score is None
    assert st0.recall_score is None
    assert st0.confidence == 0.0

    # 2) Same-item repeated 3 times within 24h -> weights decay 1.0 -> 0.25 -> 0.0
    for idx in range(3):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id=f"repeat-{idx}",
            idempotency_key=f"questions:repeat-{idx}",
            occurred_at=now - timedelta(days=35) + timedelta(minutes=idx * 10),
            payload={
                "concept_ids": [str(concept.pk)],
                "item_key": "same_q_1",
                "was_correct": True,
                "difficulty": "medium",
            },
        )
    process_outbox_batch(batch_size=20)
    evidences = list(
        LearningEvidence.objects.filter(
            user=student, concept=concept, item_key="same_q_1"
        ).order_by("occurred_at")
    )
    assert len(evidences) == 3
    assert evidences[0].weight > evidences[1].weight > 0.0
    assert evidences[2].weight == 0.0

    # 1 single repeated item stays in insufficient_data (repeat decay prevents false mastery!)
    st_repeat_only = LearnerConceptState.objects.get(user=student, concept=concept)
    assert st_repeat_only.status == LearnerConceptState.Status.INSUFFICIENT_DATA
    assert st_repeat_only.understanding_score is not None

    # Adding 2 distinct items >30d ago gives sufficient evidence -> `needs_verification`.
    for extra in (2, 3):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id=f"stale-distinct-{extra}",
            idempotency_key=f"questions:stale-distinct-{extra}",
            occurred_at=now - timedelta(days=35 - extra),
            payload={
                "concept_ids": [str(concept.pk)],
                "item_key": f"distinct_stale_q_{extra}",
                "was_correct": True,
                "difficulty": "medium",
            },
        )
    process_outbox_batch(batch_size=20)

    # Last objective assessment >30 days ago -> `needs_verification`, beta intact.
    st_stale = LearnerConceptState.objects.get(user=student, concept=concept)
    assert st_stale.status == LearnerConceptState.Status.NEEDS_VERIFICATION
    assert st_stale.understanding_score is not None
    assert st_stale.retention_score is None  # no review_recalled yet -> stays NULL

    # 3) Add distinct items across days + recall evidence -> reaches improving/good_evidence
    for day_offset in range(1, 5):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.REVIEW_RECALLED,
            source_system="review",
            source_record_id=f"rev-{day_offset}",
            idempotency_key=f"review:rev-{day_offset}",
            occurred_at=now - timedelta(days=day_offset),
            payload={
                "concept_ids": [str(concept.pk)],
                "item_key": f"distinct_rev_{day_offset}",
                "was_correct": True,
                "difficulty": "hard",
            },
        )
    process_outbox_batch(batch_size=50)
    st_before_rebuild = LearnerConceptState.objects.get(user=student, concept=concept)
    assert st_before_rebuild.retention_score is not None
    assert st_before_rebuild.status in (
        LearnerConceptState.Status.IMPROVING,
        LearnerConceptState.Status.GOOD_EVIDENCE,
    )

    # 4) Full deterministic rebuild must produce EXACT same scores/confidence/status
    before_tuple = (
        st_before_rebuild.understanding_score,
        st_before_rebuild.retention_score,
        st_before_rebuild.application_score,
        st_before_rebuild.recall_score,
        st_before_rebuild.confidence,
        st_before_rebuild.status,
        st_before_rebuild.evidence_count,
    )
    rebuild_all_user_concept_states(user_id=student.pk)
    st_after_rebuild = LearnerConceptState.objects.get(user=student, concept=concept)
    after_tuple = (
        st_after_rebuild.understanding_score,
        st_after_rebuild.retention_score,
        st_after_rebuild.application_score,
        st_after_rebuild.recall_score,
        st_after_rebuild.confidence,
        st_after_rebuild.status,
        st_after_rebuild.evidence_count,
    )
    assert after_tuple == before_tuple


@pytest.mark.django_db
def test_post_expiry_memory_access_and_privacy_controls_independent_of_flags():
    """Expired student keeps read/export/reset (D20) even with flags OFF, zero leak."""
    _set_flag("intelligence_core", True)
    admin = _make_user("d20_admin@example.com")
    expired_student = _make_user("d20_expired@example.com")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.neuro.cranial_nerves",
        title_en="Cranial Nerves",
        title_ar="الأعصاب القحفية",
        domain="neurology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)
    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id="premium-neuro-pdf",
    )
    review_content_anchor(
        actor=admin, anchor_id=anchor.pk, review_status=ContentAnchor.ReviewStatus.APPROVED
    )

    emit_learning_event(
        user=expired_student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="d20-q1",
        idempotency_key="questions:d20-q1",
        payload={"concept_ids": [str(concept.pk)], "was_correct": True, "item_key": "q:d20:1"},
    )
    process_outbox_batch(batch_size=10)

    # Turn ALL intelligence flags OFF -> student privacy rights MUST STILL WORK!
    _set_flag("intelligence_core", False)
    client = APIClient()
    client.force_authenticate(user=expired_student)

    mem_resp = client.get("/api/v1/intelligence/memory")
    assert mem_resp.status_code == 200
    assert mem_resp.data["has_active_subscription"] is False
    assert mem_resp.data["post_expiry_readonly_notice"] is True
    assert len(mem_resp.data["concept_states"]) == 1

    # Concept detail returns own state but ZERO premium anchors!
    detail_resp = client.get(f"/api/v1/intelligence/concepts/{concept.pk}")
    assert detail_resp.status_code == 200
    assert detail_resp.data["authorized_anchors"] == []
    assert detail_resp.data["state"]["concept_id"] == str(concept.pk)

    # Export works even with expired subscription & flags OFF
    exp_resp = client.get("/api/v1/intelligence/memory/export")
    assert exp_resp.status_code == 200
    assert exp_resp.data["summary"]["concept_states_count"] == 1

    # Profile update works even with expired subscription & flags OFF
    for key in ("personalization_enabled", "active_reading_enabled", "ai_personal_content_opt_in"):
        assert (
            client.patch(
                "/api/v1/intelligence/memory/profile", data={key: "false"}, format="json"
            ).status_code
            == 400
        )
    patch_resp = client.patch(
        "/api/v1/intelligence/memory/profile",
        data={
            "starmo_mode": "quiet",
            "personalization_enabled": False,
            "active_reading_enabled": True,
        },
        format="json",
    )
    assert patch_resp.status_code == 200
    assert patch_resp.data["profile"]["starmo_mode"] == "quiet"
    assert patch_resp.data["profile"]["personalization_enabled"] is False
    status_resp = client.get("/api/v1/intelligence/status")
    assert status_resp.data["active_reading_enabled"] is True
    assert status_resp.data["flags"]["intelligence_core"]["effective"] is False

    # Reset works even with expired subscription & flags OFF
    reset_resp = client.post(
        "/api/v1/intelligence/memory/reset", data={"reason": "user_click"}, format="json"
    )
    assert reset_resp.status_code == 200
    assert reset_resp.data["deleted_concept_states"] == 1
    assert LearnerConceptState.objects.filter(user=expired_student).count() == 0


@pytest.mark.django_db
def test_anti_resurrection_outbox_offline_replay_and_backup_gap_manifest(tmp_path: Path):
    """Reset fences outbox, offline replay, and survives restore via external manifest."""
    _set_flag("intelligence_core", True)
    admin = _make_user("anti_admin@example.com")
    student = _make_user("anti_student@example.com")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.renal.gfr",
        title_en="Glomerular Filtration Rate",
        title_ar="معدل الترشيح الكبيبي",
        domain="physiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    # Emit an event that sits PENDING in the outbox (not processed yet)
    emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="pending-pre-reset",
        idempotency_key="questions:pending-pre-reset",
        payload={"concept_ids": [str(concept.pk)], "was_correct": True, "item_key": "q:pre"},
    )
    assert (
        LearningOutboxEvent.objects.filter(
            user=student, status=LearningOutboxEvent.Status.PENDING
        ).count()
        == 1
    )

    # Student resets memory -> pending outbox row MUST be cancelled & epoch bumped!
    reset_res = reset_learning_memory(user=student, reason="fresh_start")
    assert reset_res["cancelled_outbox_events"] == 1
    assert student.memory_epoch == 2

    # Running outbox worker after reset MUST NOT resurrect memory
    process_outbox_batch(batch_size=20)
    assert LearnerConceptState.objects.filter(user=student).count() == 0

    # Stale offline replay carrying old claimed_memory_epoch=1 MUST be dropped
    stale = emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="offline-stale-1",
        idempotency_key="questions:offline-stale-1",
        provenance=LearningEvent.Provenance.OFFLINE_REPLAY,
        claimed_memory_epoch=1,
        payload={"concept_ids": [str(concept.pk)], "was_correct": True, "item_key": "q:stale"},
    )
    assert stale.status == "dropped_post_reset"

    # Backup-gap resilience: export manifest, simulate rollback to epoch=1.
    manifest_file = tmp_path / "privacy_suppression_manifest.json"
    export_info = export_privacy_suppression_manifest(destination=manifest_file)
    assert export_info["record_count"] >= 1

    # Simulate pre-reset DB restore: wipe ledger, revert epoch=1, resurrect state.
    PrivacySuppressionRecord.objects.filter(subject_user_id=student.pk).delete()
    User.objects.filter(pk=student.pk).update(memory_epoch=1)
    LearnerMemoryProfile.objects.filter(user=student).update(memory_epoch=1, memory_reset_at=None)
    LearnerConceptState.objects.create(
        user=student,
        concept=concept,
        understanding_score=0.8,
        status=LearnerConceptState.Status.GOOD_EVIDENCE,
        recomputed_at=timezone.now(),
    )

    # Replay manifest -> restores suppression, bumps epoch to 2, wipes state.
    replayed = apply_privacy_suppression_manifest(source=manifest_file)
    assert replayed["manifest_records"] >= 1
    assert replayed["users_updated"] >= 1
    student.refresh_from_db()
    assert student.memory_epoch == 2
    assert LearnerConceptState.objects.filter(user=student).count() == 0
    assert PrivacySuppressionRecord.objects.filter(subject_user_id=student.pk).exists()


@pytest.mark.django_db
def test_resumable_idempotent_historical_backfill_and_reconciliation():
    """Backfill supports dry-run, resume, skips unversioned/suppressed, 0 free text."""
    from apps.education.models import AcademicProgram

    _set_flag("intelligence_core", True)
    _set_flag("content_quality_quarantine", True)
    _set_flag("history_backfill", True)

    admin = _make_user("bf_admin@example.com")
    student = _make_user("bf_student@example.com")
    reset_student = _make_user("bf_reset_student@example.com")

    node = EducationNode.objects.create(
        slug="bf-subject",
        title="BF Subject",
        kind=EducationNode.Kind.SUBJECT,
        path="/bf-subject/",
        depth=1,
    )
    prog = AcademicProgram.objects.create(code="bf-med", name_en="BF Med", name_ar="طب")
    cohort = StudentCohort.objects.create(
        program=prog, code="bf-c1", name_en="BF Cohort", name_ar="دفعة"
    )
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        slug="bf-subject",
        title="BF Subject",
        source_node=node,
    )

    # Create 2 versioned QuestionAnswers + 1 pre-reset answer for reset_student
    q1 = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
    qv1 = QuestionVersion.objects.create(
        question=q1,
        version_number=1,
        academic_node=node,
        prompt="Q1?",
        question_type="single_choice",
        difficulty="easy",
        created_by=admin,
    )
    q2 = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
    qv2 = QuestionVersion.objects.create(
        question=q2,
        version_number=1,
        academic_node=node,
        prompt="Q2?",
        question_type="single_choice",
        difficulty="hard",
        created_by=admin,
    )
    past = timezone.now() - timedelta(days=2)
    QuestionAnswer.objects.create(
        user=student, question=q1, version=qv1, is_correct=True, answered_at=past
    )
    QuestionAnswer.objects.create(
        user=student,
        question=q2,
        version=qv2,
        is_correct=False,
        answered_at=past + timedelta(minutes=5),
    )
    QuestionAnswer.objects.create(
        user=reset_student, question=q1, version=qv1, is_correct=True, answered_at=past
    )
    reset_learning_memory(user=reset_student, reason="pre_backfill_reset")

    # Create 1 unversioned legacy ReviewAnswerLog (question_version=None) -> MUST be skipped!
    rev_item = ReviewItem.objects.create(
        user=student,
        canonical_key="legacy:unversioned:1",
        subject_key="node:bf",
        subject_label_snapshot="BF",
        source_type=ReviewItem.SourceType.SHEET,
        source_id="s1",
        source_label_snapshot="S1",
        prompt_snapshot="Legacy prompt",
        options_snapshot=[],
        correct_option_ids_snapshot=[],
        first_mistake_at=past,
        last_mistake_at=past,
        next_review_at=past,
    )
    ReviewAnswerLog.objects.create(
        user=student,
        review_item=rev_item,
        question_version=None,
        idempotency_key=uuid4(),
        context=ReviewAnswerLog.Context.REVIEW_BANK,
        was_correct=True,
        answered_at=past,
    )

    # WrittenAttempt with free-text -> backfill emits numeric score ONLY, 0 raw text.
    wq = WrittenQuestion.objects.create(
        subject=subject,
        prompt="Explain glycolysis",
        reference_answer="Converts glucose to pyruvate",
        rubric=[{"point": "pyruvate", "weight": 10}],
        created_by=admin,
    )
    WrittenAttempt.objects.create(
        question=wq,
        user=student,
        answer="MY SECRET RAW STUDENT ESSAY TEXT DO NOT COPY",
        snapshot={"prompt": wq.prompt, "rubric": wq.rubric},
        verdicts=["correct"],
        score_tenths=85,
        status="final",
    )

    # 1) Dry-run computes exact reconciliation with ZERO DB writes
    dry = run_historical_backfill(
        sources=["questions", "review", "written"],
        dry_run=True,
    )
    assert dry["enabled"] is True
    assert dry["totals"]["emitted"] == 3  # 2 QAs for student + 1 WrittenAttempt
    assert dry["totals"]["skipped_suppressed"] == 1  # reset_student pre-reset QA
    assert dry["totals"]["skipped_unversioned"] == 1  # legacy ReviewAnswerLog
    assert LearningEvent.objects.count() == 0
    assert BackfillJobCursor.objects.count() == 0

    # Account-only work may neither inherit nor advance the global checkpoint.
    scoped = run_historical_backfill(sources=["questions"], user_id=student.pk)
    assert scoped["totals"]["emitted"] == 2
    assert not BackfillJobCursor.objects.exists()

    # 2) Chunked resumable run (batch_size=1, max_batches=1 -> resume until complete)
    # Flag turns off after one committed page. Subsequent sources must not start.
    with patch("apps.intelligence.backfill.is_flag_enabled", side_effect=[True, True, False]):
        part1 = run_historical_backfill(sources=["questions", "written"], batch_size=1)
    assert part1["sources"]["questions"]["cancelled"]
    assert "written" not in part1["sources"]
    assert BackfillJobCursor.objects.get(source_name="questions").total_scanned == 1
    assert part1["sources"]["questions"]["scanned"] == 1
    assert part1["sources"]["questions"]["completed"] is False

    part2 = run_historical_backfill(sources=["questions", "review", "written"], batch_size=2)
    assert part2["sources"]["questions"]["completed"] is True
    replay = run_historical_backfill(sources=["questions"], user_id=student.pk, dry_run=True)
    assert replay["totals"]["duplicates"] == 2
    assert LearningEvent.objects.count() == 3

    # Verify zero free text in WrittenAttempt event payload
    written_ev = LearningEvent.objects.get(source_system="written")
    assert "SECRET RAW" not in str(written_ev.payload)
    assert written_ev.payload["score"] == 0.85

    # 3) Full re-run from start is 100% idempotent (0 new events, 3 duplicates)
    rerun = run_historical_backfill(
        sources=["questions", "review", "written"],
        reset_cursor=True,
    )
    assert rerun["totals"]["emitted"] == 0
    assert rerun["totals"]["duplicates"] == 3
    assert rerun["totals"]["skipped_suppressed"] == 1
    assert rerun["totals"]["skipped_unversioned"] == 1
    assert LearningEvent.objects.count() == 3
