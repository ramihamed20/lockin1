"""P2 Backend Test Suite Part 1: P2-A Closure + WP-04 Decision Engine (Scenarios 1-18).

Validates:
- P2-A: Cross-process feature flag invalidation, pre-commit WAL crash-safe privacy suppression
  recovery & fail-closed tamper check, fair multi-user outbox batching + coalesced recomputation,
  7-flag dependency DAG enforcement & emergency kill switch.
- WP-04 + Smart Recovery + Adaptive Strategy (Synthetic Medical/Dental Scenarios):
  1. Cold-start student (unassessed != weak -> no_action).
  2. 1 isolated error (NEVER diagnoses weakness -> insufficient_evidence / short_diagnostic_check).
  3. Repeated independent errors (>=2 distinct items -> conceptual_gap + targeted_recovery).
  4. Weak prerequisite (approved edge max_depth=2 -> prerequisite_gap + prerequisite_recovery).
  5. Strong prerequisite (does NOT blame prerequisite -> diagnoses target conceptual_gap).
  6. Stale evidence (>=21d -> forgetting_decay + delayed_verification).
  7. Quarantined item (excluded from evidence & recommendations).
  8. High-performing student (GOOD_EVIDENCE -> no_action; preventive_review only near exam).
  9. Limited study time (daily_minutes <= 35 -> shorter micro-intervention & lower expected_value).
  10. Personalization disabled -> no_action & zero interventions.
  11. Expired subscription -> zero paid recommendations; memory/export/reset still 200 OK.
  12. Questions-only subscription -> question/written resources ONLY (never premium sheets).
  13. Learn From Others contribution -> projects cleanly and feeds cautious decisions.
  14. Concurrent same-concept decisions on PostgreSQL 18.4 -> strictly 1 active intervention.
  15. Repeated dismissal cooldown -> 48h cooldown suppresses new intervention.
  16. Failed remediation (>=2) -> escalates to ContentQualityFlag & stops regenerating tasks.
  17. Unseen-item + delayed-recall verification gate -> same-item repeat does NOT verify;
      unseen delayed pass verifies, records effectiveness_delta & StrategyOutcomeRecord.
  18. Memory reset mid-pending decisions -> wipes P2 derived rows & prevents resurrection.
  + Adaptive Learning Strategy: exposure vs learning separation, >=4 samples threshold,
    explicit VARK rejection, non-causal disclaimer, reversible reset.
  + Skipped interactions NEVER treated as errors.
  + Historical mistakes superseded by strong recent performance never permanently label.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from django.db import close_old_connections
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.content.models import CatalogSubject
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.intelligence.decision_engine import (
    _exam_urgency_for_user,
    compute_adaptive_strategy_profile,
    evaluate_concept_for_user,
    process_dirty_concepts_batch,
    record_strategy_outcome,
    respond_to_intervention,
)
from apps.intelligence.events import emit_learning_event
from apps.intelligence.flags import (
    all_intelligence_flags_status,
    bump_shared_flag_epoch,
    clear_flag_cache,
    is_flag_enabled,
)
from apps.intelligence.models import (
    ContentQualityFlag,
    DiagnosticHypothesis,
    DirtyConceptQueue,
    Intervention,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningDecision,
    LearningEvent,
    StrategyOutcomeRecord,
)
from apps.intelligence.outbox import outbox_observability_snapshot, process_outbox_batch
from apps.intelligence.privacy import reset_learning_memory
from apps.intelligence.quality import create_quality_flag, quarantine_quality_flag
from apps.intelligence.suppression_ledger import (
    SuppressionLedgerIntegrityError,
    reconcile_external_suppression_ledger,
    suppression_ledger_health,
    write_durable_suppression_intent,
)
from apps.knowledge.graph_services import (
    approve_concept_relation,
    create_canonical_concept,
    create_concept_relation,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import CanonicalConcept, ConceptRelation, ContentAnchor
from apps.study_plans.models import StudyPlanProfile
from apps.study_plans.v3_models import PlanScope, StudyPlan
from apps.system_configuration.models import ConfigurationEntry


def _make_user(email: str, *, staff: bool = False) -> User:
    return User.objects.create_user(
        email=email,
        password="StrongPassword123!",
        full_name=email.split("@", 1)[0],
        is_staff=staff,
        is_superuser=staff,
    )


@pytest.mark.django_db
def test_exam_urgency_uses_only_matching_upcoming_subjects_and_local_day():
    now = datetime(2026, 12, 13, 22, 30, tzinfo=UTC)
    today = now.date() + timedelta(days=1)
    student = _make_user("subject-urgency@example.test")
    program = AcademicProgram.objects.create(code="exam-urgency")
    cohort = StudentCohort.objects.create(program=program, code="exam-urgency")
    student.cohort = cohort
    student.save(update_fields=["cohort"])
    StudyPlanProfile.objects.create(user=student, timezone="Africa/Tripoli")
    _grant_entitlement(student, "content.premium")
    concept = _publish_concept(
        _make_user("exam-urgency-admin@example.test", staff=True),
        "subject-urgency",
        "Synthetic concept",
        "مفهوم",
    )

    def subject(key, days, *, approved=True):
        node = EducationNode.objects.create(
            kind=EducationNode.Kind.SUBJECT,
            slug=key,
            path=f"/{key}/",
            status=EducationNode.Status.PUBLISHED,
            is_discoverable=True,
        )
        cohort.content_nodes.add(node)
        catalog = CatalogSubject.objects.create(
            cohort=cohort,
            source_node=node,
            slug=key,
            material_slug=key,
        )
        ContentAnchor.objects.create(
            concept=concept,
            target_type=ContentAnchor.TargetType.SHEET_PAGE,
            target_id=key,
            academic_node=node,
            review_status=(
                ContentAnchor.ReviewStatus.APPROVED
                if approved
                else ContentAnchor.ReviewStatus.DRAFT
            ),
        )
        return PlanScope.objects.create(
            plan=StudyPlan.objects.create(
                user=student,
                title=key,
                target_date=today + timedelta(days=21),
            ),
            catalog_subject=catalog,
            subject_deadline=today + timedelta(days=days),
        )

    StudyPlan.objects.create(user=student, title="Legacy target", target_date=today)
    get_urgency = lambda: _exam_urgency_for_user(  # noqa: E731
        user=student,
        concept_id=concept.pk,
        now=now,
        window_days=14,
    )
    assert get_urgency() == (1.0, 0)
    subject("exam-draft-mapping", 1, approved=False)
    assert get_urgency() == (0.15, None)
    subject("exam-later-match", 9)
    earlier = subject("exam-closest-match", 4)
    subject("exam-past-match", -1)
    assert get_urgency() == (0.85, 4)
    earlier.plan.status = StudyPlan.Status.PAUSED
    earlier.plan.save(update_fields=["status"])
    assert get_urgency() == (0.65, 9)


def _grant_entitlement(user: User, code: str) -> EntitlementGrant:
    defn, _ = EntitlementDefinition.objects.get_or_create(
        code=code,
        defaults={"title": code},
    )
    return EntitlementGrant.objects.create(
        user=user,
        entitlement=defn,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now() - timedelta(days=1),
        ends_at=timezone.now() + timedelta(days=30),
    )


def _set_flags(**flags: bool) -> None:
    for name, val in flags.items():
        ConfigurationEntry.objects.update_or_create(
            key=name,
            defaults={
                "value_type": ConfigurationEntry.ValueType.BOOLEAN,
                "value": bool(val),
            },
        )
    clear_flag_cache()
    bump_shared_flag_epoch()


def _enable_all_p2_flags() -> None:
    _set_flags(
        intelligence_core=True,
        knowledge_map=True,
        content_quality_quarantine=True,
        history_backfill=True,
        smart_recovery_v1=True,
        personal_bundle_deterministic=True,
        starmo_proactive=True,
    )


def _publish_concept(
    admin: User, key: str, title_en: str, title_ar: str, year: int = 2
) -> CanonicalConcept:
    c = create_canonical_concept(
        actor=admin,
        canonical_key=key,
        title_en=title_en,
        title_ar=title_ar,
        domain="medicine",
        academic_year=year,
    )
    publish_canonical_concept(actor=admin, concept_id=c.pk)
    c.refresh_from_db()
    return c


def _emit_and_project(
    *,
    user: User,
    concept: CanonicalConcept,
    item_key: str,
    was_correct: bool | None,
    event_type: str = LearningEvent.EventType.QUESTION_ANSWERED,
    occurred_at=None,
    source_system: str = "questions",
    extra_payload: dict | None = None,
) -> None:
    payload = {"concept_ids": [str(concept.pk)], "item_key": item_key}
    if was_correct is not None:
        payload["was_correct"] = was_correct
    if extra_payload:
        payload.update(extra_payload)
    emit_learning_event(
        user=user,
        event_type=event_type,
        source_system=source_system,
        source_record_id=f"rec-{uuid4()}",
        idempotency_key=f"idem-{uuid4()}",
        occurred_at=occurred_at or timezone.now(),
        payload=payload,
    )
    process_outbox_batch(batch_size=50, max_seconds=5.0)


# ---------------------------------------------------------------------------
# P2-A Foundation Closure Tests
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_p2a_flag_dag_dependencies_and_cross_process_invalidation(tmp_path: Path):
    """7-flag DAG defaults OFF, enforces parent dependencies, and invalidates across workers."""
    epoch_file = tmp_path / "flag_epoch.stamp"
    with override_settings(INTELLIGENCE_FLAG_EPOCH_PATH=epoch_file):
        clear_flag_cache()
        status_map = all_intelligence_flags_status()
        assert len(status_map) == 7
        for name, info in status_map.items():
            assert info["effective"] is False, f"{name} must default OFF"

        # Turning on P2 flag WITHOUT parents MUST remain effectively OFF!
        _set_flags(
            smart_recovery_v1=True, personal_bundle_deterministic=True, starmo_proactive=True
        )
        assert is_flag_enabled("smart_recovery_v1") is False
        assert is_flag_enabled("personal_bundle_deterministic") is False
        assert is_flag_enabled("starmo_proactive") is False

        # Enable full dependency chain -> effective ON!
        _enable_all_p2_flags()
        assert is_flag_enabled("smart_recovery_v1") is True
        assert is_flag_enabled("personal_bundle_deterministic") is True
        assert is_flag_enabled("starmo_proactive") is True

        # Simulate another worker process toggling flag in DB and bumping shared epoch file.
        ConfigurationEntry.objects.filter(key="smart_recovery_v1").update(value=False)
        # Before epoch bump, local process cache still sees True; after bump -> immediate False!
        assert is_flag_enabled("smart_recovery_v1") is True
        bump_shared_flag_epoch()
        assert is_flag_enabled("smart_recovery_v1") is False
        assert is_flag_enabled("personal_bundle_deterministic") is False
        assert is_flag_enabled("starmo_proactive") is False


@pytest.mark.django_db(transaction=True)
def test_p2a_precommit_wal_crash_recovery_and_fail_closed_tamper(tmp_path: Path):
    """Pre-commit durable intent survives simulated crash before ACK and promotes fail-closed."""
    ledger_file = tmp_path / "crash_safe_ledger.ndjson"
    with override_settings(PRIVACY_SUPPRESSION_LEDGER_PATH=ledger_file):
        student = _make_user("crash_student@example.test")
        rec = PrivacySuppressionRecord.objects.create(
            subject_user_id=student.pk,
            action=PrivacySuppressionRecord.Action.MEMORY_RESET,
            min_memory_epoch=3,
            effective_at=timezone.now(),
            reason="simulated_crash_after_db_commit",
        )
        # Phase 1 wrote pre-commit intent, then worker crashed before Phase 2 ledger append/ACK!
        write_durable_suppression_intent(rec, ledger_path=ledger_file)
        health_before = suppression_ledger_health(ledger_path=ledger_file)
        assert health_before["pending_intents"] == 1
        assert health_before["healthy"] is False

        # Recovery promotes durable intent into hash-chained ledger and enforces epoch >= 3!
        rec_stats = reconcile_external_suppression_ledger(ledger_path=ledger_file, fail_closed=True)
        assert rec_stats["intents_promoted"] == 1
        student.refresh_from_db()
        assert student.memory_epoch >= 3

        health_after = suppression_ledger_health(ledger_path=ledger_file)
        assert health_after["healthy"] is True
        assert health_after["pending_intents"] == 0
        assert health_after["unacknowledged_db_records"] == 0

        # Tampering 1 byte causes fail-closed integrity failure!
        tampered = ledger_file.read_text(encoding="utf-8").replace(
            "simulated_crash_after_db_commit", "tampered_intent"
        )
        ledger_file.write_text(tampered, encoding="utf-8")
        with pytest.raises(SuppressionLedgerIntegrityError):
            reconcile_external_suppression_ledger(ledger_path=ledger_file, fail_closed=True)


@pytest.mark.django_db(transaction=True)
def test_p2a_outbox_fairness_coalesced_recompute_and_observability():
    """Fair user batching prevents bursty user from starving peer + coalesces state recomputes."""
    _enable_all_p2_flags()
    admin = _make_user("ob_admin@example.test", staff=True)
    bursty = _make_user("ob_bursty@example.test")
    peer = _make_user("ob_peer@example.test")
    concept = _publish_concept(
        admin, "med.physio.frank_starling", "Frank-Starling Law", "قانون فرانك-ستارلنغ"
    )

    now = timezone.now()
    for i in range(15):
        emit_learning_event(
            user=bursty,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id=f"burst-{i}",
            idempotency_key=f"burst:{i}",
            occurred_at=now + timedelta(seconds=i),
            payload={
                "concept_ids": [str(concept.pk)],
                "item_key": f"b-item-{i}",
                "was_correct": True,
            },
        )
    emit_learning_event(
        user=peer,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="peer-1",
        idempotency_key="peer:1",
        occurred_at=now + timedelta(seconds=20),
        payload={"concept_ids": [str(concept.pk)], "item_key": "p-item-1", "was_correct": True},
    )

    # Batch size 10 with max_per_user_in_batch=5 MUST include peer in the VERY FIRST batch!
    res = process_outbox_batch(batch_size=10, max_seconds=5.0, max_per_user_in_batch=5)
    assert res["distinct_users"] == 2
    assert LearnerConceptState.objects.filter(user=peer, concept=concept).exists()
    # Coalesced recompute: 5+ bursty events on 1 concept -> 1 bursty + 1 peer = 2 total.
    assert res["states_recomputed"] == 2
    assert DirtyConceptQueue.objects.filter(user=peer, concept=concept).exists()

    snap = outbox_observability_snapshot()
    assert "recent_throughput_events_per_sec" in snap
    assert "pending_distinct_users" in snap
    assert "suppression_ledger_health" in snap


# ---------------------------------------------------------------------------
# WP-04 Synthetic Medical/Dental Scenarios (Scenarios 1-18)
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_scenarios_01_to_06_cautious_diagnosis_and_prerequisites():
    """Scenarios 1-6: Cold-start, 1 error, repeats, weak vs strong prereq, stale evidence."""
    _enable_all_p2_flags()
    admin = _make_user("sc_admin@example.test", staff=True)
    student = _make_user("sc_student@example.test")
    _grant_entitlement(student, "content.premium")
    _grant_entitlement(student, "questions.access")

    c_cold = _publish_concept(
        admin, "med.anat.brachial_plexus", "Brachial Plexus", "الضفيرة العضدية", year=1
    )
    c_single = _publish_concept(
        admin, "med.pharm.beta_blockers", "Beta Blockers", "حاصرات بيتا", year=3
    )
    c_prereq_weak = _publish_concept(
        admin, "med.physio.raas", "RAAS Physiology", "فسيولوجيا نظام رينين", year=1
    )
    c_target_weak_pr = _publish_concept(
        admin, "med.pharm.ace_inhibitors", "ACE Inhibitors", "مثبطات ACE", year=3
    )
    c_prereq_strong = _publish_concept(
        admin, "med.biochem.glycolysis", "Glycolysis", "تحلل الجلوكوز", year=1
    )
    c_target_strong_pr = _publish_concept(
        admin, "med.path.dka", "Diabetic Ketoacidosis", "الحماض الكيتوني", year=4
    )
    c_stale = _publish_concept(
        admin, "dent.oral.caries_histology", "Dental Caries Zones", "مناطق تسوس الأسنان", year=2
    )

    rel1 = create_concept_relation(
        from_concept_id=c_prereq_weak.pk,
        to_concept_id=c_target_weak_pr.pk,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
    )
    approve_concept_relation(actor=admin, relation_id=rel1.pk)

    rel2 = create_concept_relation(
        from_concept_id=c_prereq_strong.pk,
        to_concept_id=c_target_strong_pr.pk,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
    )
    approve_concept_relation(actor=admin, relation_id=rel2.pk)

    # Scenario 1: Cold-start (unassessed != weak -> no_action)
    r1 = evaluate_concept_for_user(user=student, concept_id=c_cold.pk)
    assert r1["decision_type"] == LearningDecision.DecisionType.NO_ACTION
    assert not Intervention.objects.filter(user=student, concept=c_cold).exists()

    # Scenario 2: 1 isolated error + skipped interactions NEVER diagnose weakness!
    _emit_and_project(user=student, concept=c_single, item_key="bb:q1", was_correct=False)
    _emit_and_project(
        user=student,
        concept=c_single,
        item_key="bb:skip1",
        was_correct=None,
        event_type=LearningEvent.EventType.INTERACTION_SKIPPED,
    )
    r2 = evaluate_concept_for_user(user=student, concept_id=c_single.pk)
    assert r2["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.INSUFFICIENT_EVIDENCE
    assert r2["decision_type"] == LearningDecision.DecisionType.SHORT_DIAGNOSTIC_CHECK
    assert r2["decision_type"] != LearningDecision.DecisionType.TARGETED_RECOVERY

    # Scenario 3 & 4: Repeated independent errors + WEAK prerequisite -> prerequisite_recovery
    for i in range(3):
        _emit_and_project(
            user=student, concept=c_prereq_weak, item_key=f"raas:q{i}", was_correct=False
        )
        _emit_and_project(
            user=student, concept=c_target_weak_pr, item_key=f"ace:q{i}", was_correct=False
        )
    r4 = evaluate_concept_for_user(user=student, concept_id=c_target_weak_pr.pk)
    assert r4["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.PREREQUISITE_GAP
    assert r4["decision_type"] == LearningDecision.DecisionType.PREREQUISITE_RECOVERY
    hyp4 = DiagnosticHypothesis.objects.get(pk=r4["hypothesis_id"])
    assert hyp4.root_prerequisite_id == c_prereq_weak.pk
    assert hyp4.prerequisite_depth == 1

    # Scenario 5: Repeated errors + STRONG prereq -> conceptual_gap on target (not prereq).
    for i in range(4):
        _emit_and_project(
            user=student, concept=c_prereq_strong, item_key=f"gly:q{i}", was_correct=True
        )
    for i in range(3):
        _emit_and_project(
            user=student, concept=c_target_strong_pr, item_key=f"dka:q{i}", was_correct=False
        )
    r5 = evaluate_concept_for_user(user=student, concept_id=c_target_strong_pr.pk)
    assert r5["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.CONCEPTUAL_GAP
    assert r5["decision_type"] == LearningDecision.DecisionType.TARGETED_RECOVERY

    # Scenario 6: Stale evidence (>30d, distinct from 21d retention tau) -> delayed_verification
    old_ts = timezone.now() - timedelta(days=35)
    for i in range(3):
        _emit_and_project(
            user=student,
            concept=c_stale,
            item_key=f"caries:q{i}",
            was_correct=True,
            occurred_at=old_ts + timedelta(hours=i),
        )
    r6 = evaluate_concept_for_user(user=student, concept_id=c_stale.pk)
    assert r6["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.FORGETTING_DECAY
    assert r6["decision_type"] == LearningDecision.DecisionType.DELAYED_VERIFICATION


@pytest.mark.django_db(transaction=True)
def test_scenarios_07_to_13_quarantine_high_perf_time_privacy_entitlements_lfo():
    """Scenarios 7-13: Quarantine, high-perf, limited time, disabled, expired, Q-only, LFO."""
    _enable_all_p2_flags()
    admin = _make_user("sc7_admin@example.test", staff=True)
    c_med = _publish_concept(
        admin, "med.cardio.ecg_stemi", "STEMI ECG Patterns", "أنماط تخطيط STEMI", year=4
    )
    c_lfo = _publish_concept(
        admin, "dent.endo.pulpitis", "Irreversible Pulpitis", "التهاب اللب غير الردود", year=3
    )

    # Create both a sheet anchor (content.premium) and a question anchor (questions.access).
    sheet_anchor = create_content_anchor(
        concept_id=c_med.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{uuid4()}:p1",
    )
    review_content_anchor(actor=admin, anchor_id=sheet_anchor.pk, review_status="approved")

    q_anchor = create_content_anchor(
        concept_id=c_med.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id="q-stemi-valid",
    )
    review_content_anchor(actor=admin, anchor_id=q_anchor.pk, review_status="approved")

    q_bad_anchor = create_content_anchor(
        concept_id=c_med.pk,
        target_type=ContentAnchor.TargetType.QUESTION_VERSION,
        target_id="q-stemi-bad",
    )
    review_content_anchor(actor=admin, anchor_id=q_bad_anchor.pk, review_status="approved")

    # Scenario 7: Quarantine defective item -> excluded from evidence & recommended resources!
    qf = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
        target_id="q-stemi-bad",
        reason_code=ContentQualityFlag.ReasonCode.FAULTY_ANSWER_KEY,
    )
    quarantine_quality_flag(actor=admin, flag_id=qf.pk, notes="Bad answer key")

    student = _make_user("sc7_student@example.test")
    _grant_entitlement(student, "content.premium")
    _grant_entitlement(student, "questions.access")
    for i in range(3):
        _emit_and_project(
            user=student,
            concept=c_med,
            item_key="q-stemi-bad" if i == 0 else f"q-stemi-ok-{i}",
            was_correct=False,
            extra_payload={
                "target_type": "question_version",
                "target_id": "q-stemi-bad" if i == 0 else f"q-stemi-ok-{i}",
            },
        )
    r7 = evaluate_concept_for_user(user=student, concept_id=c_med.pk)
    iv7 = Intervention.objects.get(pk=r7["intervention_id"])
    res_ids = [r["target_id"] for r in iv7.payload["authorized_resources"]]
    assert "q-stemi-bad" not in res_ids
    assert "q-stemi-valid" in res_ids

    # Historical mistakes superseded by 3 strong recent passes -> NO permanent weak label!
    for i in range(4):
        _emit_and_project(
            user=student, concept=c_med, item_key=f"q-stemi-recov-{i}", was_correct=True
        )
    r_recov = evaluate_concept_for_user(user=student, concept_id=c_med.pk)
    assert r_recov["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.ON_TRACK
    assert r_recov["decision_type"] == LearningDecision.DecisionType.NO_ACTION

    # Scenario 8: High-performing student -> no_action, unless exam imminent & review due soon
    high_perf = _make_user("sc8_high@example.test")
    _grant_entitlement(high_perf, "content.premium")
    for i in range(5):
        _emit_and_project(user=high_perf, concept=c_med, item_key=f"hp:{i}", was_correct=True)
    r8 = evaluate_concept_for_user(user=high_perf, concept_id=c_med.pk)
    assert r8["decision_type"] == LearningDecision.DecisionType.NO_ACTION

    # With imminent exam & due review -> preventive_review!
    StudyPlan.objects.create(
        user=high_perf,
        title="Cardio Exam",
        target_date=timezone.localdate() + timedelta(days=5),
        status=StudyPlan.Status.ACTIVE,
    )
    LearnerConceptState.objects.filter(user=high_perf, concept=c_med).update(
        next_review_at=timezone.now() + timedelta(hours=12)
    )
    r8_prev = evaluate_concept_for_user(user=high_perf, concept_id=c_med.pk)
    assert r8_prev["decision_type"] == LearningDecision.DecisionType.PREVENTIVE_REVIEW

    # Scenario 9: Limited study time (daily_minutes <= 35) -> shorter micro-intervention
    limited = _make_user("sc9_limited@example.test")
    _grant_entitlement(limited, "content.premium")
    StudyPlanProfile.objects.create(user=limited, daily_minutes=25)
    for i in range(3):
        _emit_and_project(user=limited, concept=c_med, item_key=f"lim:{i}", was_correct=False)
    r9 = evaluate_concept_for_user(user=limited, concept_id=c_med.pk)
    iv9 = Intervention.objects.get(pk=r9["intervention_id"])
    assert iv9.payload["limited_study_time"] is True
    assert iv9.payload["estimated_minutes"] <= 10

    # Scenario 10: Personalization disabled -> no_action & zero interventions
    no_pers = _make_user("sc10_nopers@example.test")
    _grant_entitlement(no_pers, "content.premium")
    LearnerMemoryProfile.objects.create(user=no_pers, personalization_enabled=False)
    for i in range(3):
        _emit_and_project(user=no_pers, concept=c_med, item_key=f"np:{i}", was_correct=False)
    r10 = evaluate_concept_for_user(user=no_pers, concept_id=c_med.pk)
    assert r10["status"] == "personalization_disabled"
    assert not Intervention.objects.filter(user=no_pers).exists()

    # Scenario 11: Expired subscription -> zero paid recs; memory/export/reset still 200 OK
    expired = _make_user("sc11_expired@example.test")
    for i in range(3):
        _emit_and_project(user=expired, concept=c_med, item_key=f"exp:{i}", was_correct=False)
    r11 = evaluate_concept_for_user(user=expired, concept_id=c_med.pk)
    assert r11["status"] == "unentitled"
    assert not Intervention.objects.filter(user=expired).exists()
    client = APIClient()
    client.force_authenticate(user=expired)
    assert client.get("/api/v1/intelligence/memory").status_code == 200
    assert client.get("/api/v1/intelligence/memory/export").status_code == 200
    assert client.get("/api/v1/intelligence/recommendations").status_code == 403

    # Scenario 12: Questions-only subscription -> STRICT content.premium required for Intelligence!
    # Questions-only keeps Questions & Review + personal memory; zero premium Intelligence.
    q_only = _make_user("sc12_qonly@example.test")
    _grant_entitlement(q_only, "questions.access")
    for i in range(3):
        _emit_and_project(user=q_only, concept=c_med, item_key=f"qo:{i}", was_correct=False)
    r12 = evaluate_concept_for_user(user=q_only, concept_id=c_med.pk)
    assert r12["status"] == "unentitled"
    assert r12["decision_type"] == LearningDecision.DecisionType.NO_ACTION
    assert not Intervention.objects.filter(user=q_only).exists()
    q_client = APIClient()
    q_client.force_authenticate(user=q_only)
    assert q_client.get("/api/v1/intelligence/recommendations").status_code == 403
    assert q_client.get("/api/v1/intelligence/strategy").status_code == 403
    assert q_client.get("/api/v1/intelligence/starmo/context").status_code == 403
    assert (
        q_client.post(
            "/api/v1/intelligence/personal-bundles", {"concept_id": str(c_med.pk)}
        ).status_code
        == 403
    )
    assert q_client.get("/api/v1/intelligence/memory").status_code == 200
    assert q_client.get("/api/v1/intelligence/memory/export").status_code == 200

    # Scenario 13: Learn From Others authorized concept contribution drives decisions cleanly
    for i in range(3):
        _emit_and_project(
            user=student,
            concept=c_lfo,
            item_key=f"lfo:pulp:{i}",
            was_correct=False,
            source_system="learn_from_others",
        )
    r13 = evaluate_concept_for_user(user=student, concept_id=c_lfo.pk)
    assert r13["decision_type"] == LearningDecision.DecisionType.TARGETED_RECOVERY


@pytest.mark.django_db(transaction=True)
def test_scenarios_14_to_18_concurrency_cooldown_escalation_verification_reset_and_strategy():
    """Scenarios 14-18 + Adaptive Learning Strategy."""
    _enable_all_p2_flags()
    admin = _make_user("sc14_admin@example.test", staff=True)
    student = _make_user("sc14_student@example.test")
    _grant_entitlement(student, "content.premium")
    _grant_entitlement(student, "questions.access")

    c_conc = _publish_concept(
        admin, "med.neuro.stroke_mca", "MCA Stroke", "السكتة الدماغية MCA", year=5
    )
    c_ver = _publish_concept(
        admin, "med.renal.nephrotic", "Nephrotic Syndrome", "المتلازمة الكلوية", year=4
    )
    c_esc = _publish_concept(
        admin, "med.heme.dic", "Disseminated Intravascular Coagulation", "التخثر المنتشر", year=4
    )

    t0 = timezone.now() - timedelta(days=7)
    for c in (c_conc, c_ver, c_esc):
        for i in range(3):
            _emit_and_project(
                user=student,
                concept=c,
                item_key=f"{c.canonical_key}:err:{i}",
                was_correct=False,
                occurred_at=t0 - timedelta(hours=2) + timedelta(minutes=i),
            )

    # Scenario 14: Concurrent same-concept decisions on PG 18.4 -> 1 active intervention.
    def _worker(_idx: int) -> dict:
        close_old_connections()
        try:
            return evaluate_concept_for_user(user=student, concept_id=c_conc.pk)
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(_worker, range(4)))
    active_conc = Intervention.objects.filter(
        user=student,
        concept=c_conc,
        status__in=(Intervention.Status.PROPOSED, Intervention.Status.ACCEPTED),
    )
    assert active_conc.count() == 1

    # Scenario 15: Dismissal cooldown (48h) suppresses regenerating intervention!
    iv_conc = active_conc.first()
    assert iv_conc is not None
    respond_to_intervention(user=student, intervention_id=iv_conc.pk, action="dismiss")
    r_cool = evaluate_concept_for_user(user=student, concept_id=c_conc.pk)
    assert r_cool["status"] == "cooldown_suppressed"
    assert r_cool["decision_type"] == LearningDecision.DecisionType.NO_ACTION

    # Scenario 17: Strict TWO-STAGE verification gate (unseen check + 3-7d delayed recall)!
    r_ver = evaluate_concept_for_user(user=student, concept_id=c_ver.pk, now=t0)
    iv_ver = Intervention.objects.get(pk=r_ver["intervention_id"])
    Intervention.objects.filter(pk=iv_ver.pk).update(created_at=t0)
    respond_to_intervention(user=student, intervention_id=iv_ver.pk, action="accept", now=t0)

    # Same-item repeat NEVER verifies Stage 1 or Stage 2!
    _emit_and_project(
        user=student,
        concept=c_ver,
        item_key=f"{c_ver.canonical_key}:err:0",
        was_correct=True,
        occurred_at=t0 + timedelta(hours=4),
    )
    evaluate_concept_for_user(user=student, concept_id=c_ver.pk, now=t0 + timedelta(hours=4))
    iv_ver.refresh_from_db()
    assert iv_ver.status == Intervention.Status.ACCEPTED
    assert iv_ver.unseen_verified_at is None

    # Stage 1: Independent unseen check passes -> sets unseen_verified_at, stays ACCEPTED!
    _emit_and_project(
        user=student,
        concept=c_ver,
        item_key="unseen-nephrotic-stage1",
        was_correct=True,
        occurred_at=t0 + timedelta(hours=6),
    )
    evaluate_concept_for_user(user=student, concept_id=c_ver.pk, now=t0 + timedelta(hours=6))
    iv_ver.refresh_from_db()
    assert iv_ver.status == Intervention.Status.ACCEPTED
    assert iv_ver.unseen_verified_at is not None

    # 24-hour repeat alone NEVER resolves!
    _emit_and_project(
        user=student,
        concept=c_ver,
        item_key="unseen-nephrotic-24h-too-soon",
        was_correct=True,
        occurred_at=t0 + timedelta(hours=30),
    )
    evaluate_concept_for_user(user=student, concept_id=c_ver.pk, now=t0 + timedelta(hours=30))
    iv_ver.refresh_from_db()
    assert iv_ver.status == Intervention.Status.ACCEPTED

    # Stage 2: Unseen delayed recall 4 days (96h, within 3-7d) after Stage 1 -> VERIFIED!
    _emit_and_project(
        user=student,
        concept=c_ver,
        item_key="unseen-nephrotic-delayed-stage2",
        was_correct=True,
        occurred_at=t0 + timedelta(days=4, hours=12),
    )
    evaluate_concept_for_user(
        user=student, concept_id=c_ver.pk, now=t0 + timedelta(days=4, hours=12)
    )
    iv_ver.refresh_from_db()
    assert iv_ver.status == Intervention.Status.VERIFIED
    assert iv_ver.effectiveness_delta is not None
    assert StrategyOutcomeRecord.objects.filter(
        user=student, concept=c_ver, remediation_succeeded=True
    ).exists()

    # Scenario 16: Repeated failed remediation (>= 2) -> ContentQualityFlag & no regenerate.
    for attempt_idx in range(2):
        res_e = evaluate_concept_for_user(user=student, concept_id=c_esc.pk, now=t0)
        iv_e = Intervention.objects.get(pk=res_e["intervention_id"])
        Intervention.objects.filter(pk=iv_e.pk).update(
            status=Intervention.Status.FAILED_REMEDIATION,
            remediation_attempt_count=attempt_idx + 1,
        )
    r_esc = evaluate_concept_for_user(user=student, concept_id=c_esc.pk)
    assert r_esc["status"] == "escalated_content_quality"
    assert r_esc["decision_type"] == LearningDecision.DecisionType.ESCALATE_CONTENT_QUALITY
    assert r_esc["quality_flag_id"] is not None
    assert ContentQualityFlag.objects.filter(pk=r_esc["quality_flag_id"]).exists()

    # Adaptive Strategy: exposure excluded, <4 inactive, >=4 active, non-VARK, non-causal.
    for _ in range(3):
        record_strategy_outcome(
            user=student,
            concept_id=c_ver.pk,
            activity_type=StrategyOutcomeRecord.ActivityType.SHEET_READING,
            baseline_score=0.4,
            delayed_recall_score=0.9,
            delay_hours=48,
            is_exposure_only=True,  # MUST be excluded from recall gain!
        )
    for _ in range(2):
        record_strategy_outcome(
            user=student,
            concept_id=c_ver.pk,
            activity_type=StrategyOutcomeRecord.ActivityType.WRITTEN_PRACTICE,
            baseline_score=0.4,
            delayed_recall_score=0.85,
            delay_hours=48,
        )
    for _ in range(4):
        record_strategy_outcome(
            user=student,
            concept_id=c_ver.pk,
            activity_type=StrategyOutcomeRecord.ActivityType.MCQ_PRACTICE,
            difficulty="hard",
            duration_minutes=15,
            baseline_score=0.4,
            delayed_recall_score=0.88,
            delay_hours=72,
            remediation_succeeded=True,
        )
    strat = compute_adaptive_strategy_profile(user=student)
    assert strat["rejects_learning_styles_vark"] is True
    assert strat["causal_claim"] is False
    assert strat["reversible"] is True
    assert strat["exposure_only_records_excluded"] >= 3
    by_act = {a["activity_type"]: a for a in strat["activities"]}
    assert by_act["written_practice"]["adjustment_active"] is False
    assert by_act["written_practice"]["recommended_weight"] == 1.0
    assert by_act["mcq_practice"]["adjustment_active"] is True
    assert by_act["mcq_practice"]["recommended_weight"] > 1.0

    # DirtyConceptQueue processor works deterministically
    DirtyConceptQueue.objects.get_or_create(
        user=student, concept=c_ver, defaults={"dirty_since": timezone.now()}
    )
    dq_res = process_dirty_concepts_batch(batch_size=10, max_seconds=3.0)
    assert dq_res["evaluated"] >= 1

    # Scenario 18: Memory reset mid-pending decisions wipes ALL P2 derived rows & bumps epoch!
    reset_res = reset_learning_memory(user=student, reason="scenario_18_mid_pending_reset")
    assert reset_res["ok"] is True
    assert DirtyConceptQueue.objects.filter(user=student).count() == 0
    assert DiagnosticHypothesis.objects.filter(user=student).count() == 0
    assert LearningDecision.objects.filter(user=student).count() == 0
    assert Intervention.objects.filter(user=student).count() == 0
    assert StrategyOutcomeRecord.objects.filter(user=student).count() == 0
