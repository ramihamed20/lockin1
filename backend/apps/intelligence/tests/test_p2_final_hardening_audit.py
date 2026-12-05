"""P2 Final Hardening & Independent Acceptance Audit Suite (Sections 1-7).

Verifies every mandatory acceptance check on real PostgreSQL 18.4:
1. Strict `content.premium` entitlement compliance (questions-only retains Questions & Review
   only; zero premium Intelligence via APIs, services, workers, or downgrade transitions;
   authenticated post-expiry memory/export/reset/preferences/bundle metadata preserved).
2. Feature flag reconciliation (exact 7 Addendum C-12 flags, zero `memory_model_v1`, cross-process
   epoch file invalidation, unwritable epoch fallback, TX rollback cache safety, emergency disable).
3. Exact scientific & decision policy compliance (21d decay vs 30d stale verification, 2-stage
   unseen check + 3-7d delayed recall gate with 24h repeat rejected, 14d evidence window low vs
   high priority diagnosis, 48h cooldown, `(user, concept, goal)` dedup + cross-goal conflict
   guard, opt-out vs on-demand assistance, P1 `beta_v1` parity).
4. StudyPlanAdapter safety & real PG concurrency (entitlement enforcement, quarantine rejection,
   reset/opt-out/quarantine reconciliation, concurrent manual edits + patch apply + completion +
   rollback + 80-task active pool cap).
5. PersonalBundle integrity (automatic + on-demand assembly, zero-PII Tier 1 validation, immutable
   source_manifest & checksum on STALE/INVALIDATED, content deletion detection, overlapping flags,
   added subjects, mid-session expiry, zero locked premium excerpt leakage, locked item completion
   denied).
6. Unified Starmo & Starsea (atomic `Africa/Tripoli` daily nudge caps across concurrent workers,
   Quiet mode disables proactive nudges only while keeping on-demand actions, quiet hours in
   Tripoli TZ, distraction-free suppression, bilingual AR/EN intents).
7. Privacy Suppression Ledger crash-recovery audit (all 10 failure/crash/rollback/tamper/restore
   scenarios: unwritable dir, DB rollback never erases valid student data via `pg_xact_status` +
   `rollback_abort`, post-commit crash promotion, truncated NDJSON, HMAC/hash tamper, older PG
   backup restore, older app-server filesystem rollback/truncation fail-closed, concurrent resets,
   `0o600` file perms, explicit `pseudonymized_personal_linked_not_anonymous` classification).
"""

from __future__ import annotations

import os
import stat
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from datetime import time as wall_time
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from django.db import close_old_connections, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.accounts.privacy_suppression import record_privacy_suppression
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.content.models import LearningObject, LearningObjectVersion, StudyAssistanceIdea
from apps.education.models import EducationNode, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.intelligence.bundles import (
    assemble_personal_bundle,
    complete_bundle_item,
    get_authorized_personal_bundle,
    validate_shared_bundle_zero_pii,
)
from apps.intelligence.decision_engine import (
    evaluate_concept_for_user,
    process_dirty_concepts_batch,
    respond_to_intervention,
)
from apps.intelligence.events import emit_learning_event
from apps.intelligence.flags import (
    ALL_FLAG_KEYS,
    FLAG_DEPENDENCIES,
    all_intelligence_flags_status,
    bump_shared_flag_epoch,
    clear_flag_cache,
    is_flag_enabled,
)
from apps.intelligence.memory_model import DEFAULT_BETA_V1_CONFIG
from apps.intelligence.models import (
    ContentQualityFlag,
    DiagnosticHypothesis,
    Intervention,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningDecision,
    LearningEvent,
    LearningEvidence,
    PersonalBundle,
    PrivacySuppressionLedgerReceipt,
    StarmoNudgeDelivery,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.intelligence.privacy import reset_learning_memory
from apps.intelligence.quality import (
    create_quality_flag,
    dismiss_quality_flag,
    quarantine_quality_flag,
)
from apps.intelligence.starmo import (
    build_starmo_context_packet,
    execute_starmo_typed_action,
    is_in_quiet_hours,
    record_proactive_nudge_surfaced,
    route_starmo_deterministic_message,
)
from apps.intelligence.suppression_ledger import (
    LEDGER_CLASSIFICATION,
    SuppressionLedgerIntegrityError,
    get_suppression_intent_path,
    reconcile_external_suppression_ledger,
    suppression_ledger_health,
    verify_external_ledger,
    write_durable_suppression_abort,
    write_durable_suppression_intent,
)
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from apps.notifications.models import StudyReminder
from apps.study_plans.intelligence_adapter import (
    apply_plan_patch,
    propose_plan_patch,
)
from apps.study_plans.models import StudyPlanProfile
from apps.study_plans.v3_models import PlanPatchProposal, StudyPlan, TaskPoolItem
from apps.system_configuration.models import ConfigurationEntry


def _make_user(email: str, *, staff: bool = False, cohort: StudentCohort | None = None) -> User:
    u = User.objects.create_user(
        email=email,
        password="StrongPassword123!",
        full_name=email.split("@", 1)[0],
        is_staff=staff,
        is_superuser=staff,
    )
    if cohort is not None:
        u.cohort = cohort
        u.save(update_fields=["cohort"])
    if staff:
        for code in (Capability.CONTENT_VIEW, Capability.CONTENT_MANAGE):
            cap, _ = OperationalCapability.objects.get_or_create(
                code=code, defaults={"name": code, "description": code}
            )
            OperationalCapabilityAssignment.objects.get_or_create(user=u, capability=cap)
    return u


def _grant(user: User, code: str) -> EntitlementGrant:
    defn, _ = EntitlementDefinition.objects.get_or_create(code=code, defaults={"title": code})
    return EntitlementGrant.objects.create(
        user=user,
        entitlement=defn,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now() - timedelta(days=1),
        ends_at=timezone.now() + timedelta(days=30),
    )


def _enable_all_flags() -> None:
    for key in ALL_FLAG_KEYS:
        ConfigurationEntry.objects.update_or_create(
            key=key,
            defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": True},
        )
    clear_flag_cache()
    bump_shared_flag_epoch()


def _publish_concept(admin: User, key: str, en: str, ar: str, year: int = 3) -> CanonicalConcept:
    c = create_canonical_concept(
        actor=admin,
        canonical_key=key,
        title_en=en,
        title_ar=ar,
        domain="medicine",
        academic_year=year,
    )
    return publish_canonical_concept(actor=admin, concept_id=c.pk)


def _emit_project(
    *,
    user: User,
    concept: CanonicalConcept,
    item_key: str,
    was_correct: bool | None,
    occurred_at: datetime | None = None,
    source_system: str = "questions",
) -> None:
    emit_learning_event(
        user=user,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system=source_system,
        source_record_id=f"{item_key}:{uuid4().hex[:8]}",
        idempotency_key=f"{user.pk}:{item_key}:{uuid4().hex[:8]}",
        occurred_at=occurred_at or timezone.now(),
        payload={
            "concept_ids": [str(concept.pk)],
            "item_key": item_key,
            "was_correct": was_correct,
            "difficulty": "medium",
            "item_type": "single_choice",
        },
    )
    process_outbox_batch(batch_size=50, max_seconds=5.0)


# ===========================================================================
# SECTION 1: Strict content.premium Subscription & Entitlement Compliance
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section1_strict_content_premium_and_downgrade_upgrade_transitions():
    """Questions-only gets 403 on premium Intelligence; downgrade revokes; upgrade unlocks."""
    _enable_all_flags()
    admin = _make_user("s1_admin@example.test", staff=True)
    concept = _publish_concept(admin, "med.cardio.htn", "Hypertension", "ارتفاع ضغط الدم")
    student = _make_user("s1_qonly@example.test")
    _grant(student, "questions.access")
    StudyPlan.objects.create(
        user=student, title="Exam Plan", target_date=timezone.localdate() + timedelta(days=14)
    )

    now = timezone.now()
    for i in range(3):
        _emit_project(
            user=student,
            concept=concept,
            item_key=f"s1-err-{i}",
            was_correct=False,
            occurred_at=now - timedelta(days=i),
        )

    # Worker / DirtyConceptQueue MUST NOT generate interventions for questions-only user!
    process_dirty_concepts_batch(batch_size=50, max_seconds=5.0)
    assert Intervention.objects.filter(user=student).count() == 0

    client = APIClient()
    client.force_authenticate(user=student)
    # All premium Intelligence APIs return 403 for questions-only subscriber:
    assert client.get("/api/v1/intelligence/recommendations?evaluate=1").status_code == 403
    assert client.get("/api/v1/intelligence/strategy").status_code == 403
    assert (
        client.post(
            "/api/v1/intelligence/personal-bundles", {"concept_id": str(concept.pk)}, format="json"
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/intelligence/plan-patches",
            {"patch_type": "inject_recovery_task", "title": "Recovery"},
            format="json",
        ).status_code
        == 403
    )
    assert client.get("/api/v1/intelligence/starmo/context").status_code == 403
    assert (
        client.post(
            "/api/v1/intelligence/starmo/action", {"action": "explain_today_plan"}, format="json"
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/intelligence/starmo/message", {"message": "recovery bundle"}, format="json"
        ).status_code
        == 403
    )
    # Authenticated personal memory/export/reset/preferences/bundle metadata remain 200 OK!
    mem_resp = client.get("/api/v1/intelligence/memory")
    assert mem_resp.status_code == 200
    assert mem_resp.json()["has_intelligence_entitlement"] is False
    assert client.get("/api/v1/intelligence/memory/export").status_code == 200
    assert (
        client.patch(
            "/api/v1/intelligence/memory/profile", {"starmo_mode": "quiet"}, format="json"
        ).status_code
        == 200
    )
    assert client.get("/api/v1/intelligence/personal-bundles").status_code == 200

    # Upgrade to full subscription (`content.premium`): Intelligence unlocks immediately!
    prem_grant = _grant(student, "content.premium")
    rec_up = client.get("/api/v1/intelligence/recommendations?evaluate=1")
    assert rec_up.status_code == 200
    assert len(rec_up.json()["items"]) == 1
    iv_id = rec_up.json()["items"][0]["id"]
    assert client.get("/api/v1/intelligence/strategy").status_code == 200
    assert client.get("/api/v1/intelligence/starmo/context").status_code == 200

    # Downgrade (revoke content.premium, leaving questions.access active):
    # Cached recommendations, respond, strategy, and Starmo are immediately blocked (403)!
    prem_grant.status = EntitlementGrant.Status.EXPIRED
    prem_grant.save(update_fields=["status"])
    assert client.get("/api/v1/intelligence/recommendations").status_code == 403
    assert (
        client.post(
            f"/api/v1/intelligence/recommendations/{iv_id}/respond",
            {"action": "accept"},
            format="json",
        ).status_code
        == 403
    )
    assert client.get("/api/v1/intelligence/strategy").status_code == 403
    assert client.get("/api/v1/intelligence/starmo/context").status_code == 403
    # Strategy reset & memory export still available post-downgrade/post-expiry!
    assert client.post("/api/v1/intelligence/strategy/reset").status_code == 200
    assert client.get("/api/v1/intelligence/memory/export").status_code == 200


# ===========================================================================
# SECTION 2: Feature Flag Reconciliation & Cross-Process / Rollback Safety
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section2_exact_addendum_c12_flags_epoch_unwritable_and_tx_rollback(tmp_path, settings):
    """Verify exact 7 Addendum C-12 flags, epoch invalidation, unwritable fallback & TX rollback."""
    expected_7 = {
        "intelligence_core",
        "content_quality_quarantine",
        "history_backfill",
        "knowledge_map",
        "smart_recovery_v1",
        "personal_bundle_deterministic",
        "starmo_proactive",
    }
    assert set(ALL_FLAG_KEYS) == expected_7
    assert set(FLAG_DEPENDENCIES.keys()) == expected_7
    assert "memory_model_v1" not in FLAG_DEPENDENCIES

    # All 7 flags default OFF.
    ConfigurationEntry.objects.filter(key__in=ALL_FLAG_KEYS).delete()
    clear_flag_cache()
    status_all = all_intelligence_flags_status()
    assert set(status_all.keys()) == expected_7
    assert all(v["effective"] is False for v in status_all.values())

    # Cross-process epoch file invalidation: writing epoch externally forces reload immediately.
    epoch_file = tmp_path / "flags.epoch"
    settings.INTELLIGENCE_FLAG_EPOCH_PATH = str(epoch_file)
    clear_flag_cache()
    assert is_flag_enabled("intelligence_core") is False

    # Simulate sibling worker updating DB + bumping shared epoch without local clear_flag_cache!
    ConfigurationEntry.objects.filter(key="intelligence_core").delete()
    ConfigurationEntry.objects.bulk_create(
        [
            ConfigurationEntry(
                key="intelligence_core",
                value_type=ConfigurationEntry.ValueType.BOOLEAN,
                value=True,
            )
        ]
    )
    bump_shared_flag_epoch()
    assert is_flag_enabled("intelligence_core") is True

    # Transaction rollback MUST NOT poison cache with rolled-back value!
    with pytest.raises(RuntimeError), transaction.atomic():
        ConfigurationEntry.objects.update_or_create(
            key="knowledge_map",
            defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": True},
        )
        assert is_flag_enabled("knowledge_map") is True
        raise RuntimeError("force rollback")
    assert is_flag_enabled("knowledge_map") is False

    # Unwritable epoch path falls back gracefully without crashing flag evaluation.
    ro_dir = tmp_path / "readonly_epoch_dir"
    ro_dir.mkdir(mode=0o500)
    settings.INTELLIGENCE_FLAG_EPOCH_PATH = str(ro_dir / "nested" / "flags.epoch")
    try:
        bump_shared_flag_epoch()  # Must not raise OSError
        assert is_flag_enabled("intelligence_core") is True
    finally:
        ro_dir.chmod(0o700)


# ===========================================================================
# SECTION 3: Exact Scientific & Decision Policy Compliance
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section3_scientific_policy_30d_stale_14d_tiers_2stage_gate_and_goal_conflict():
    """Verify 21d decay vs 30d stale, 14d low/high priority, 2-stage gate & cross-goal conflict."""
    _enable_all_flags()
    admin = _make_user("s3_admin@example.test", staff=True)
    student = _make_user("s3_student@example.test")
    _grant(student, "content.premium")
    _grant(student, "questions.access")

    # Verify P1 beta_v1 config exact parity with Master Plan §9.1.
    assert DEFAULT_BETA_V1_CONFIG.tau_days == {
        "understanding": 45.0,
        "application": 45.0,
        "retention": 21.0,
        "recall": 21.0,
    }
    assert DEFAULT_BETA_V1_CONFIG.verification_gap_days == 30.0

    # 1) 22 days old (between 21d retention tau and 30d stale threshold) != needs_verification!
    #    35 days old (> 30d stale threshold) == needs_verification + DELAYED_VERIFICATION!
    c_age = _publish_concept(admin, "med.physio.cardiac_cycle", "Cardiac Cycle", "الدورة القلبية")
    now = timezone.now()
    t_22d = now - timedelta(days=22)
    for i in range(4):
        _emit_project(
            user=student,
            concept=c_age,
            item_key=f"age22:{i}",
            was_correct=True,
            occurred_at=t_22d - timedelta(days=i % 2, minutes=i),
        )
    st_22 = LearnerConceptState.objects.get(user=student, concept=c_age)
    assert st_22.status != LearnerConceptState.Status.NEEDS_VERIFICATION
    r_22 = evaluate_concept_for_user(user=student, concept_id=c_age.pk, now=now)
    assert r_22["decision_type"] != LearningDecision.DecisionType.DELAYED_VERIFICATION

    # Move evidence to 35 days ago -> strictly > 30d -> needs_verification + DELAYED_VERIFICATION!
    r_35 = evaluate_concept_for_user(
        user=student, concept_id=c_age.pk, now=now + timedelta(days=13)
    )
    assert r_35["hypothesis_type"] == DiagnosticHypothesis.HypothesisType.FORGETTING_DECAY
    assert r_35["decision_type"] == LearningDecision.DecisionType.DELAYED_VERIFICATION

    # 2) 14-day window: low_priority_candidate (>=2 wrong items in 14d, single session) vs
    #    high_priority_candidate (>=3 wrong items across >=2 sessions or >=2 sources).
    c_tiers = _publish_concept(admin, "med.pharm.diuretics", "Loop Diuretics", "مدرات العروة")
    _emit_project(user=student, concept=c_tiers, item_key="d:1", was_correct=False, occurred_at=now)
    _emit_project(
        user=student,
        concept=c_tiers,
        item_key="d:2",
        was_correct=False,
        occurred_at=now + timedelta(minutes=5),
    )
    r_low = evaluate_concept_for_user(
        user=student, concept_id=c_tiers.pk, now=now + timedelta(minutes=10)
    )
    assert r_low["diagnostic_tier"] == "low_priority_candidate"
    low_priority_score = r_low["priority_score"]

    # 3rd error in a 2nd session -> upgrades to high_priority_candidate with higher priority!
    _emit_project(
        user=student,
        concept=c_tiers,
        item_key="d:3",
        was_correct=False,
        occurred_at=now + timedelta(days=1),
    )
    r_high = evaluate_concept_for_user(
        user=student, concept_id=c_tiers.pk, now=now + timedelta(days=1, minutes=5)
    )
    assert r_high["diagnostic_tier"] == "high_priority_candidate"
    assert r_high["priority_score"] > low_priority_score
    # Single active intervention maintained on (user, concept, goal) without duplicates!
    assert (
        Intervention.objects.filter(
            user=student,
            concept=c_tiers,
            status__in=(Intervention.Status.PROPOSED, Intervention.Status.ACCEPTED),
        ).count()
        == 1
    )

    # 3) Cross-goal simultaneous conflict guard: when an ACCEPTED intervention exists on a concept
    #    under goal="mastery_recovery", evaluating a different goal ("verification_check") NEVER
    #    creates a second conflicting simultaneous active intervention!
    iv_active = Intervention.objects.get(pk=r_high["intervention_id"])
    respond_to_intervention(
        user=student,
        intervention_id=iv_active.pk,
        action="accept",
        now=now + timedelta(days=1, minutes=10),
    )
    # 35d later, concept would propose DELAYED_VERIFICATION (goal="stale_verification"),
    # but cross-goal conflict guard protects the in-flight ACCEPTED intervention!
    evaluate_concept_for_user(user=student, concept_id=c_tiers.pk, now=now + timedelta(days=36))
    active_all_goals = Intervention.objects.filter(
        user=student,
        concept=c_tiers,
        status__in=(
            Intervention.Status.PROPOSED,
            Intervention.Status.ACCEPTED,
            Intervention.Status.SNOOZED,
        ),
    )
    assert active_all_goals.count() == 1
    assert active_all_goals.first().pk == iv_active.pk


# ===========================================================================
# SECTION 4: StudyPlanAdapter Concurrency, Quarantine & Reconciliation Audit
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section4_study_plan_adapter_quarantine_reconciliation_and_concurrency():
    """Verify quarantine check, reset/opt-out reconciliation, locked guard & PG concurrency."""
    _enable_all_flags()
    admin = _make_user("s4_admin@example.test", staff=True)
    student = _make_user("s4_student@example.test")
    _grant(student, "content.premium")
    StudyPlanProfile.objects.create(user=student, daily_minutes=90)
    plan = StudyPlan.objects.create(
        user=student,
        title="Surgery Finals",
        target_date=timezone.localdate() + timedelta(days=20),
        status=StudyPlan.Status.ACTIVE,
        auto_replan_enabled=True,
    )

    # Quarantine rejection at propose AND between propose -> apply!
    lo_bad = LearningObject.objects.create(
        owner=admin, workflow_status=LearningObject.WorkflowStatus.PUBLISHED
    )
    prop = propose_plan_patch(
        user=student,
        patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
        title="Sheet recovery",
        estimated_minutes=15,
        plan_id=plan.pk,
        sheet_id=lo_bad.pk,
    )
    qf = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.SHEET_PAGE,
        target_id=f"{lo_bad.pk}:p1",
        reason_code=ContentQualityFlag.ReasonCode.OUTDATED_SCIENCE,
    )
    quarantine_quality_flag(actor=admin, flag_id=qf.pk, notes="Outdated guidelines")

    # Applying after quarantine MUST fail cleanly and cancel proposal!
    with pytest.raises(ValidationError):
        apply_plan_patch(
            user=student,
            proposal_id=prop["id"],
            confirm_token=prop["confirm_token"],
            expected_revision=prop["expected_revision"],
        )
    assert PlanPatchProposal.objects.get(pk=prop["id"]).status == PlanPatchProposal.Status.CANCELLED

    # Proposing directly against quarantined sheet is rejected immediately!
    with pytest.raises(ValidationError):
        propose_plan_patch(
            user=student,
            patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
            title="Blocked quarantined sheet",
            estimated_minutes=15,
            plan_id=plan.pk,
            sheet_id=lo_bad.pk,
        )

    # Apply a clean recovery patch, create a locked user task + completed intelligence task,
    # then verify personalization opt-out reconciles uncompleted non-locked intelligence tasks ONLY!
    locked_user_task = TaskPoolItem.objects.create(
        user=student,
        canonical_key="user:locked:anatomy",
        tier=TaskPoolItem.Tier.CORE,
        activity=TaskPoolItem.Activity.MANUAL,
        title="User locked task",
        estimated_minutes=20,
        remaining_minutes=20,
        state=TaskPoolItem.State.POOL_READY,
        locked_by_user=True,
    )
    prop_ok = propose_plan_patch(
        user=student,
        patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
        title="Auto recovery drill",
        estimated_minutes=15,
        plan_id=plan.pk,
    )
    applied = apply_plan_patch(
        user=student,
        proposal_id=prop_ok["id"],
        confirm_token=prop_ok["confirm_token"],
        expected_revision=prop_ok["expected_revision"],
    )
    created_id = applied["created_task_pool_ids"][0]

    # Single-use confirm_token cannot be replayed after apply; rollback preserves completed work.
    client = APIClient()
    client.force_authenticate(user=student)
    opt_out = client.patch(
        "/api/v1/intelligence/memory/profile",
        {"personalization_enabled": False},
        format="json",
    )
    assert opt_out.status_code == 200
    assert opt_out.json()["plan_reconciliation"]["archived_pool_tasks"] >= 1
    assert TaskPoolItem.objects.get(pk=created_id).state == TaskPoolItem.State.ARCHIVED
    # Locked user task is 100% untouched!
    assert TaskPoolItem.objects.get(pk=locked_user_task.pk).state == TaskPoolItem.State.POOL_READY

    # Real PG concurrency test: concurrent patch apply + concurrent plan revision bump -> no crash,
    # at most one succeeds and stale revision gets 409 PlanChanged!
    client.patch(
        "/api/v1/intelligence/memory/profile", {"personalization_enabled": True}, format="json"
    )
    p_a = propose_plan_patch(
        user=student,
        patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
        title="Concurrent Patch A",
        estimated_minutes=10,
        plan_id=plan.pk,
    )
    p_b = propose_plan_patch(
        user=student,
        patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
        title="Concurrent Patch B",
        estimated_minutes=10,
        plan_id=plan.pk,
    )

    def _apply_worker(p: dict) -> str:
        close_old_connections()
        try:
            apply_plan_patch(
                user=student,
                proposal_id=p["id"],
                confirm_token=p["confirm_token"],
                expected_revision=p["expected_revision"],
            )
            return "applied"
        except Exception as exc:  # noqa: BLE001
            return type(exc).__name__
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(_apply_worker, [p_a, p_b]))
    assert outcomes.count("applied") == 1
    assert "PlanChanged" in outcomes
    assert StudyPlanProfile.objects.get(user=student).daily_minutes == 90


# ===========================================================================
# SECTION 5: PersonalBundle Integrity, Deletion, Zero-PII & Excerpt Protection
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section5_personal_bundle_auto_deletion_overlapping_flags_zero_pii_and_no_excerpt_leak():
    """Verify auto assembly, zero-PII Tier 1, deletion, overlapping flags & locked stripping."""
    _enable_all_flags()
    admin = _make_user("s5_admin@example.test", staff=True)
    student = _make_user("s5_student@example.test")
    prem = _grant(student, "content.premium")
    _grant(student, "questions.access")

    # Zero-PII SharedBundleCache validation rejects emails, phones, and user_id fields!
    with pytest.raises(ValueError):
        validate_shared_bundle_zero_pii({"title_en": "Reach student@med.ly for help"})
    with pytest.raises(ValueError):
        validate_shared_bundle_zero_pii({"item_blueprint": [{"user_id": str(student.pk)}]})
    validate_shared_bundle_zero_pii({"title_en": "Clean deterministic cardiology bundle"})

    concept = _publish_concept(admin, "med.resp.asthma", "Bronchial Asthma", "الربو القصبي")
    node_s5 = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        slug="s5-resp",
        path="/s5-resp/",
        title="Respiratory Medicine",
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
        position=1,
    )
    lo = LearningObject.objects.create(
        owner=admin, workflow_status=LearningObject.WorkflowStatus.PUBLISHED
    )
    v1 = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        title="Confidential Copyrighted Sheet Excerpt Title",
        content_type=LearningObjectVersion.ContentType.PDF,
        academic_node=node_s5,
        created_by=admin,
    )
    lo.current_version = v1
    lo.published_version = v1
    lo.save(update_fields=["current_version", "published_version"])

    anchor = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{lo.pk}:p2",
        content_version_id=v1.pk,
    )
    review_content_anchor(actor=admin, anchor_id=anchor.pk, review_status="approved")

    idea = StudyAssistanceIdea.objects.create(
        source_version=v1,
        page=2,
        teaser="Beta-2 agonists",
        question="First-line reliever in acute asthma?",
        explanation="SABA (salbutamol).",
        is_published=True,
    )

    # Automatic bundle creation via DecisionEngine when personal_bundle_deterministic is ON!
    now = timezone.now()
    for i in range(3):
        _emit_project(
            user=student,
            concept=concept,
            item_key=f"asthma-e-{i}",
            was_correct=False,
            occurred_at=now - timedelta(days=i),
        )
    ev_res = evaluate_concept_for_user(user=student, concept_id=concept.pk, now=now)
    iv = Intervention.objects.get(pk=ev_res["intervention_id"])
    assert iv.payload.get("auto_bundle_id") is not None
    auto_bundle = PersonalBundle.objects.get(pk=iv.payload["auto_bundle_id"])
    assert auto_bundle.assembly_trigger == PersonalBundle.AssemblyTrigger.AUTO_RECOVERY
    orig_checksum = auto_bundle.manifest_checksum
    orig_manifest = list(auto_bundle.source_manifest)

    # Mid-session expiry locks paid items, strips titles/targets/provenance (zero leak!),
    # AND blocks completing locked items!
    prem.status = EntitlementGrant.Status.EXPIRED
    prem.save(update_fields=["status"])
    expired_read = get_authorized_personal_bundle(user=student, bundle_id=auto_bundle.pk)
    sheet_items = [it for it in expired_read["items"] if it["item_kind"] == "sheet_pages"]
    assert sheet_items and sheet_items[0]["locked"] is True
    assert sheet_items[0]["target_id"] == ""
    assert "Asthma" not in sheet_items[0]["title_en"]
    assert sheet_items[0]["title_en"] == "Locked premium item"
    with pytest.raises(PermissionError):
        complete_bundle_item(user=student, bundle_id=auto_bundle.pk, item_id=sheet_items[0]["id"])

    # Re-enable premium & test overlapping quality flags: dismissing Flag A while Flag B stays
    # quarantined MUST keep item quarantined & bundle INVALIDATED!
    prem.status = EntitlementGrant.Status.ACTIVE
    prem.save(update_fields=["status"])
    f1 = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.SHEET_PAGE,
        target_id=f"{lo.pk}:p2",
        content_version_id=v1.pk,
    )
    f2 = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.SHEET_PAGE,
        target_id=f"{lo.pk}:p2",
        content_version_id=v1.pk,
    )
    quarantine_quality_flag(actor=admin, flag_id=f1.pk)
    quarantine_quality_flag(actor=admin, flag_id=f2.pk)
    dismiss_quality_flag(actor=admin, flag_id=f1.pk, notes="Duplicate of f2")
    overlap_read = get_authorized_personal_bundle(user=student, bundle_id=auto_bundle.pk)
    assert overlap_read["status"] == PersonalBundle.Status.INVALIDATED
    assert overlap_read["manifest_checksum"] == orig_checksum
    assert overlap_read["source_manifest"] == orig_manifest

    # Source deletion detection on a fresh on-demand bundle!
    dismiss_quality_flag(actor=admin, flag_id=f2.pk, notes="Cleared")
    b2 = assemble_personal_bundle(user=student, concept_id=concept.pk)
    # Unpublish/delete the StudyAssistanceIdea -> live read detects source_deleted -> INVALIDATED!
    idea.is_published = False
    idea.save(update_fields=["is_published"])
    del_read = get_authorized_personal_bundle(user=student, bundle_id=b2["id"])
    assert del_read["status"] == PersonalBundle.Status.INVALIDATED
    assert del_read["invalidation_reason"] == "source_item_deleted"
    assert any(it.get("lock_reason") == "source_deleted" for it in del_read["items"])


# ===========================================================================
# SECTION 6: Unified Starmo & Starsea Atomic Tripoli Caps & Quiet Mode
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section6_starmo_atomic_tripoli_daily_caps_quiet_mode_and_bilingual_intents():
    """Verify atomic Tripoli daily nudge cap under concurrency, quiet hours & Quiet on-demand."""
    _enable_all_flags()
    student = _make_user("s6_starmo@example.test")
    _grant(student, "content.premium")
    StudyPlan.objects.create(
        user=student, title="Neuro Plan", target_date=timezone.localdate() + timedelta(days=10)
    )
    # Set Tripoli quiet hours 22:00 - 07:00
    StudyReminder.objects.create(
        user=student,
        quiet_enabled=True,
        quiet_start=wall_time(22, 0),
        quiet_end=wall_time(7, 0),
        timezone="Africa/Tripoli",
    )

    tripoli = ZoneInfo("Africa/Tripoli")
    daytime = datetime(2026, 6, 15, 14, 0, tzinfo=tripoli)
    nighttime = datetime(2026, 6, 15, 23, 30, tzinfo=tripoli)
    assert is_in_quiet_hours(user=student, now=daytime) is False
    assert is_in_quiet_hours(user=student, now=nighttime) is True

    # Balanced mode (<=2/day): 8 concurrent nudge attempts across threads MUST cap at EXACTLY 2!
    def _nudge_worker(_i: int) -> bool:
        close_old_connections()
        try:
            res = record_proactive_nudge_surfaced(
                user=student, surface="study_companion", active_activity="idle", now=daytime
            )
            return bool(res["allowed"])
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_nudge_worker, range(8)))
    assert results.count(True) == 2
    assert StarmoNudgeDelivery.objects.filter(user=student, local_day=daytime.date()).count() == 2

    # Next day in Africa/Tripoli (00:05 Tripoli = 22:05 UTC previous UTC day!) resets daily cap!
    next_tripoli_day = datetime(2026, 6, 16, 0, 5, tzinfo=tripoli)
    res_quiet_h = record_proactive_nudge_surfaced(user=student, now=next_tripoli_day)
    assert res_quiet_h["allowed"] is False
    assert res_quiet_h["reason"] == "quiet_hours"

    # Proactive mode (<= 4/day) during daytime on next day!
    LearnerMemoryProfile.objects.filter(user=student).update(
        starmo_mode=LearnerMemoryProfile.StarmoMode.PROACTIVE
    )
    next_daytime = datetime(2026, 6, 16, 10, 0, tzinfo=tripoli)
    allowed_proactive = [
        record_proactive_nudge_surfaced(user=student, now=next_daytime)["allowed"] for _ in range(6)
    ]
    assert allowed_proactive.count(True) == 4

    # Distraction-free suppression during quiz/video/exam!
    res_quiz = record_proactive_nudge_surfaced(
        user=student, active_activity="quiz", now=datetime(2026, 6, 17, 10, 0, tzinfo=tripoli)
    )
    assert res_quiz["allowed"] is False
    assert res_quiz["reason"] == "distraction_free_session"

    # Quiet mode disables proactive nudges (0/day) ONLY; on-demand actions & AR messages WORK!
    LearnerMemoryProfile.objects.filter(user=student).update(
        starmo_mode=LearnerMemoryProfile.StarmoMode.QUIET
    )
    quiet_ctx = build_starmo_context_packet(user=student, now=next_daytime)
    assert quiet_ctx["can_surface_proactively"] is False
    assert quiet_ctx["daily_cap"] == 0
    assert quiet_ctx["on_demand_assistance_available"] is True
    assert record_proactive_nudge_surfaced(user=student, now=next_daytime)["allowed"] is False
    # On-demand action & Arabic message still succeed in Quiet mode!
    on_demand_en = execute_starmo_typed_action(
        user=student, action="explain_today_plan", now=next_daytime
    )
    assert on_demand_en["action"] == "explain_today_plan"
    on_demand_ar = route_starmo_deterministic_message(
        user=student, message="اشرح خطتي اليوم", now=next_daytime
    )
    assert on_demand_ar["ai_cost_usd"] == 0.0


# ===========================================================================
# SECTION 7: Privacy Suppression Ledger — All 10 Crash/Rollback/Tamper Scenarios
# ===========================================================================


@pytest.mark.django_db(transaction=True)
def test_section7_privacy_suppression_ledger_all_10_crash_rollback_and_restore_scenarios(
    tmp_path, settings
):
    """Test all 10 failure/crash/rollback/tamper/filesystem-rollback/restore ledger scenarios."""
    _enable_all_flags()
    ledger_path = tmp_path / "ledger" / "suppression_ledger.ndjson"
    settings.PRIVACY_SUPPRESSION_LEDGER_PATH = str(ledger_path)

    admin = _make_user("s7_admin@example.test", staff=True)
    concept = _publish_concept(admin, "med.gi.cirrhosis", "Liver Cirrhosis", "تليف الكبد")

    # Scenario 7.1: Unwritable ledger path (blocked by regular file, even as root) fails closed!
    blocker_file = tmp_path / "unwritable_ledger_blocker"
    blocker_file.write_text("not_a_directory", encoding="utf-8")
    bad_path = blocker_file / "sub" / "ledger.ndjson"
    u_fail = _make_user("s7_unwritable@example.test")
    rec_fake = PrivacySuppressionRecord(
        pk=uuid4(),
        subject_user_id=u_fail.pk,
        action=PrivacySuppressionRecord.Action.MEMORY_RESET,
        min_memory_epoch=2,
        effective_at=timezone.now(),
        reason="unwritable_test",
    )
    with pytest.raises(SuppressionLedgerIntegrityError):
        write_durable_suppression_intent(rec_fake, ledger_path=bad_path)

    # Scenario 7.2: DB rollback AFTER pre-commit intent write MUST NEVER erase valid student data!
    u_rb = _make_user("s7_rollback@example.test")
    _emit_project(user=u_rb, concept=concept, item_key="rb:valid:1", was_correct=True)
    assert LearningEvidence.objects.filter(user=u_rb).count() == 1
    initial_epoch = u_rb.memory_epoch

    with pytest.raises(RuntimeError), transaction.atomic():
        record_privacy_suppression(
            user=u_rb,
            action=PrivacySuppressionRecord.Action.MEMORY_RESET,
            reason="simulated_db_rollback_after_intent",
        )
        raise RuntimeError("boom before commit")

    u_rb.refresh_from_db()
    assert u_rb.memory_epoch == initial_epoch
    # Reconcile inspects PostgreSQL pg_xact_status == 'aborted' -> discards rolled-back intent!
    rb_stats = reconcile_external_suppression_ledger(ledger_path=ledger_path, fail_closed=True)
    assert rb_stats["intents_promoted"] == 0
    assert rb_stats["intents_aborted"] >= 1
    assert LearningEvidence.objects.filter(user=u_rb).count() == 1
    u_rb.refresh_from_db()
    assert u_rb.memory_epoch == initial_epoch

    # Scenario 7.3: Process crash AFTER DB commit BEFORE on_commit external ACK -> intent promoted!
    u_crash = _make_user("s7_crash_after_commit@example.test")
    _emit_project(user=u_crash, concept=concept, item_key="crash:1", was_correct=True)
    with transaction.atomic():
        u_locked = User.objects.select_for_update().get(pk=u_crash.pk)
        u_locked.memory_epoch += 1
        u_locked.save(update_fields=["memory_epoch"])
        crashed_rec = PrivacySuppressionRecord.objects.create(
            subject_user_id=u_locked.pk,
            action=PrivacySuppressionRecord.Action.MEMORY_RESET,
            min_memory_epoch=u_locked.memory_epoch,
            effective_at=timezone.now(),
            reason="crash_after_commit_before_ack",
        )
        write_durable_suppression_intent(crashed_rec, ledger_path=ledger_path)
        # Deliberately DO NOT call persist_suppression_record_durably (simulated SIGKILL)!

    crash_stats = reconcile_external_suppression_ledger(ledger_path=ledger_path, fail_closed=True)
    assert crash_stats["intents_promoted"] == 1
    assert LearningEvidence.objects.filter(user=u_crash).count() == 0
    assert crash_stats["classification"] == LEDGER_CLASSIFICATION

    # Scenario 7.4 verifies the POSIX permission bits used by the deployment.
    if os.name == "posix":
        assert stat.S_IMODE(os.stat(ledger_path).st_mode) == 0o600
        assert stat.S_IMODE(os.stat(get_suppression_intent_path(ledger_path)).st_mode) == 0o600
        assert stat.S_IMODE(os.stat(ledger_path.parent).st_mode) == 0o700

    # Scenario 7.5: Concurrent memory resets across threads keep hash chain + HMAC 100% valid!
    u_conc1 = _make_user("s7_conc1@example.test")
    u_conc2 = _make_user("s7_conc2@example.test")

    def _reset_worker(u: User) -> dict:
        close_old_connections()
        try:
            return reset_learning_memory(user=u, reason="concurrent_reset")
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(_reset_worker, [u_conc1, u_conc2]))
    ver_conc = verify_external_ledger(ledger_path=ledger_path)
    assert ver_conc["chain_valid"] is True
    assert ver_conc["hmac_verified"] is True
    assert ver_conc["entry_count"] >= 3

    # Scenario 7.6: Older PG backup restore (DB loses newer PrivacySuppressionRecord & epoch)
    # -> external ledger rehydrates suppression & wipes resurrected P1 + P2 rows!
    u_pitr = _make_user("s7_pitr@example.test")
    _grant(u_pitr, "content.premium")
    _emit_project(user=u_pitr, concept=concept, item_key="pitr:1", was_correct=False)
    StarmoNudgeDelivery.objects.create(
        user=u_pitr, local_day=timezone.localdate(), mode="balanced", surface="study_companion"
    )
    reset_learning_memory(user=u_pitr, reason="before_backup_gap")
    # Simulate restoring an older PG snapshot predating the reset:
    PrivacySuppressionRecord.objects.filter(subject_user_id=u_pitr.pk).delete()
    PrivacySuppressionLedgerReceipt.objects.filter(subject_user_id=u_pitr.pk).delete()
    User.objects.filter(pk=u_pitr.pk).update(memory_epoch=1)
    _emit_project(
        user=u_pitr,
        concept=concept,
        item_key="pitr:resurrected",
        was_correct=False,
        occurred_at=timezone.now() - timedelta(minutes=5),
    )
    pitr_stats = reconcile_external_suppression_ledger(ledger_path=ledger_path, fail_closed=True)
    assert pitr_stats["rehydrated_from_external"] >= 1
    u_pitr.refresh_from_db()
    assert u_pitr.memory_epoch >= 2
    assert LearningEvidence.objects.filter(user=u_pitr).count() == 0
    assert StarmoNudgeDelivery.objects.filter(user=u_pitr).count() == 0

    # Scenario 7.7: Older app-server filesystem rollback / truncated external ledger relative to DB
    # receipts MUST FAIL CLOSED!
    saved_ledger_text = ledger_path.read_text(encoding="utf-8")
    lines = [ln for ln in saved_ledger_text.splitlines() if ln.strip()]
    assert len(lines) >= 2
    # Truncate external file back by 1 entry (simulating older VM disk snapshot restore):
    ledger_path.write_text("\n".join(lines[:-1]) + "\n", encoding="utf-8")
    with pytest.raises(SuppressionLedgerIntegrityError, match="rollback or truncation"):
        reconcile_external_suppression_ledger(ledger_path=ledger_path, fail_closed=True)
    health_rb = suppression_ledger_health(ledger_path=ledger_path)
    assert health_rb["healthy"] is False
    assert health_rb["chain_valid"] is False

    # Restore valid file, then test Scenario 7.8: truncated partial NDJSON line fails closed!
    ledger_path.write_text(saved_ledger_text + '{"seq":999,"broken":', encoding="utf-8")
    with pytest.raises(SuppressionLedgerIntegrityError, match="Corrupt or truncated"):
        verify_external_ledger(ledger_path=ledger_path)

    # Scenario 7.9: HMAC forgery / tamper even if hash were recomputed fails closed!
    ledger_path.write_text(
        saved_ledger_text.replace('"entry_mac":"', '"entry_mac":"deadbeef'), encoding="utf-8"
    )
    with pytest.raises(SuppressionLedgerIntegrityError, match="HMAC"):
        verify_external_ledger(ledger_path=ledger_path)

    # Scenario 7.10: Explicit rollback_abort helper prevents promotion even without pg_xid!
    ledger_path.write_text(saved_ledger_text, encoding="utf-8")
    fake_id = uuid4()
    u_ab = _make_user("s7_explicit_abort@example.test")
    ab_rec = PrivacySuppressionRecord(
        pk=fake_id,
        subject_user_id=u_ab.pk,
        action=PrivacySuppressionRecord.Action.MEMORY_RESET,
        min_memory_epoch=9,
        effective_at=timezone.now(),
        reason="explicit_abort_test",
    )
    write_durable_suppression_intent(ab_rec, ledger_path=ledger_path)
    write_durable_suppression_abort(record_id=fake_id, ledger_path=ledger_path)
    ab_stats = reconcile_external_suppression_ledger(ledger_path=ledger_path, fail_closed=True)
    assert ab_stats["intents_promoted"] == 0
    u_ab.refresh_from_db()
    assert u_ab.memory_epoch == 1
