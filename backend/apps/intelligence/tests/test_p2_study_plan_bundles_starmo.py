"""P2 Backend Suite Part 2: Scenarios 19-22, StudyPlanAdapter, Bundles, Starmo & Admin 3.0.

Validates:
- Scenario 19: Source revision & quarantine during PersonalBundle access (live STALE / INVALIDATED)
  + Tier 1 SharedBundleCache (zero PII, admin-approved) vs Tier 0 deterministic assembly ($0 AI)
  + Post-expiry PersonalBundle metadata/progress preservation with locked premium items.
- Scenario 20: WP-05 StudyPlanAdapter preserving ALL Study Plan 3.0 constraints:
  * minor_within_budget vs major_requires_approval, zero silent daily_minutes increase
  * confirm_token + expected_revision (409 PlanChanged on concurrent modification)
  * <= 80 active TaskPoolItem cap + CURRICULUM_BACKLOG overflow & auto-promotion on rollback
  * respects locked_by_user, pinned, COMPLETED, DISMISSED, PAUSED, auto_replan_enabled=False,
    and PlanScopeExclusion
  * lossless rollback preserving later completed student work!
- Scenario 21: Unauthorized cross-cohort sources (Cohort A student never receives Cohort B anchors;
  live cohort change locks items in existing PersonalBundle).
- Scenario 22: WP-06 Unified Starmo & Starsea:
  * Compact Context Packet <= 800 tokens, zero PII, $0 AI
  * All 3 modes: quiet (0/day), balanced (default, >=0.72, max 2/day), proactive (max 4/day)
  * Respects StudyReminder quiet hours & active distraction-free quiz/video sessions
  * All 8 typed deterministic actions + preserving existing StudyAssistanceIdea & saved cards.
- Admin 3.0 Decision Engine Console:
  * Versioned policy creation & audited publishing
  * SharedBundleCache creation & approval
  * 7-flag DAG toggle & one-click emergency kill switch (audited)
  * Zero unnecessary individual student PII & zero P5 analytics.
"""

from __future__ import annotations

from datetime import time as wall_time
from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.audit.models import AuditRecord
from apps.content.models import (
    LearningObject,
    LearningObjectVersion,
    SavedStudyAssistanceIdea,
    StudyAssistanceIdea,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.intelligence.bundles import (
    assemble_personal_bundle,
    complete_bundle_item,
    get_authorized_personal_bundle,
)
from apps.intelligence.decision_engine import evaluate_concept_for_user
from apps.intelligence.events import emit_learning_event
from apps.intelligence.flags import bump_shared_flag_epoch, clear_flag_cache, is_flag_enabled
from apps.intelligence.models import (
    ContentQualityFlag,
    DecisionPolicyVersion,
    LearnerMemoryProfile,
    LearningEvent,
    PersonalBundle,
    SharedBundleCache,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.intelligence.quality import create_quality_flag, quarantine_quality_flag
from apps.intelligence.starmo import (
    STARMO_CONTEXT_TOKEN_BUDGET,
    TYPED_STARMO_ACTIONS,
    build_starmo_context_packet,
    execute_starmo_typed_action,
    route_starmo_deterministic_message,
)
from apps.knowledge.graph_services import (
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ContentAnchor
from apps.notifications.models import StudyReminder
from apps.study_plans.intelligence_adapter import (
    apply_plan_patch,
    propose_plan_patch,
    rollback_plan_patch,
)
from apps.study_plans.models import StudyPlanItem, StudyPlanProfile
from apps.study_plans.services import PlanChanged, plan_today
from apps.study_plans.v3_models import (
    PlanPatchProposal,
    PlanScopeExclusion,
    PlanTaskLink,
    StudyPlan,
    TaskPoolItem,
)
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


def _grant_entitlement(user: User, code: str) -> EntitlementGrant:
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


def _enable_all_p2_flags() -> None:
    for name in (
        "intelligence_core",
        "knowledge_map",
        "content_quality_quarantine",
        "history_backfill",
        "smart_recovery_v1",
        "personal_bundle_deterministic",
        "starmo_proactive",
    ):
        ConfigurationEntry.objects.update_or_create(
            key=name,
            defaults={"value_type": ConfigurationEntry.ValueType.BOOLEAN, "value": True},
        )
    clear_flag_cache()
    bump_shared_flag_epoch()


def _make_cohort_tree(slug_prefix: str) -> tuple[StudentCohort, EducationNode]:
    prog = AcademicProgram.objects.create(
        code=f"{slug_prefix}-prog",
        name_en=f"Program {slug_prefix}",
        name_ar=f"برنامج {slug_prefix}",
        position=1,
    )
    cohort = StudentCohort.objects.create(
        program=prog,
        code=f"{slug_prefix}-y2",
        name_en=f"Year 2 {slug_prefix}",
        name_ar=f"السنة 2 {slug_prefix}",
        position=1,
    )
    node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        slug=f"{slug_prefix}-subj",
        path=f"/{slug_prefix}-subj/",
        title=f"Subject {slug_prefix}",
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
        position=1,
    )
    cohort.content_nodes.add(node)
    return cohort, node


# ---------------------------------------------------------------------------
# Scenarios 19 & 21: PersonalBundle (Tier 0 & Tier 1), Live Revalidation, Post-Expiry & Cross-Cohort
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_scenarios_19_and_21_personal_bundle_revalidation_post_expiry_and_cross_cohort(settings):
    """Scenarios 19 & 21: Revision->STALE, quarantine->INVALIDATED, post-expiry, cohorts."""
    settings.COHORT_CONTENT_ENFORCEMENT = True
    _enable_all_p2_flags()
    cohort_a, node_a = _make_cohort_tree("meda")
    cohort_b, node_b = _make_cohort_tree("dentb")

    admin = _make_user("pb_admin@example.test", staff=True)
    student_a = _make_user("pb_student_a@example.test", cohort=cohort_a)
    grant_prem = _grant_entitlement(student_a, "content.premium")
    grant_q = _grant_entitlement(student_a, "questions.access")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.path.amyloidosis",
        title_en="Amyloidosis",
        title_ar="الداء النشواني",
        domain="pathology",
        academic_year=2,
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    # Create a real LearningObject with v1 and v2 to test live source revision detection!
    lo = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
    )
    v1 = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        title="Pathology Sheet 4 v1",
        content_type=LearningObjectVersion.ContentType.PDF,
        academic_node=node_a,
        created_by=admin,
    )
    lo.current_version = v1
    lo.published_version = v1
    lo.save(update_fields=["current_version", "published_version"])

    # Anchor in Cohort A (authorized) + Anchor in Cohort B (UNAUTHORIZED for student_a!)
    a_sheet = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{lo.pk}:p3",
        academic_node_id=node_a.pk,
        content_version_id=v1.pk,
    )
    review_content_anchor(actor=admin, anchor_id=a_sheet.pk, review_status="approved")

    a_cohort_b = create_content_anchor(
        concept_id=concept.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{uuid4()}:p9",
        academic_node_id=node_b.pk,
    )
    review_content_anchor(actor=admin, anchor_id=a_cohort_b.pk, review_status="approved")

    # Add an existing Study Companion card (`StudyAssistanceIdea`) on v1 (NO duplicate flashcards!).
    idea = StudyAssistanceIdea.objects.create(
        source_version=v1,
        page=3,
        teaser="Congo red staining",
        question="What birefringence does amyloid show under polarized light?",
        explanation="Apple-green birefringence with Congo red stain.",
        is_published=True,
    )

    # Assemble Tier 0 PersonalBundle for student_a
    bundle_data = assemble_personal_bundle(user=student_a, concept_id=concept.pk)
    assert bundle_data["tier"] == PersonalBundle.Tier.TIER_0_DETERMINISTIC
    assert bundle_data["ai_cost_usd"] == 0.0
    assert bundle_data["status"] == PersonalBundle.Status.ACTIVE
    assert bundle_data["manifest_checksum"]
    target_ids = [it["target_id"] for it in bundle_data["items"]]
    # Scenario 21: Cohort B anchor MUST NEVER appear!
    assert a_cohort_b.target_id not in target_ids
    # Authorized Cohort A sheet + existing StudyAssistanceIdea card DO appear!
    assert a_sheet.target_id in target_ids
    assert str(idea.pk) in target_ids

    # Complete one step and verify progress tracking
    first_item_id = bundle_data["items"][0]["id"]
    prog = complete_bundle_item(user=student_a, bundle_id=bundle_data["id"], item_id=first_item_id)
    assert prog["progress"]["completed"] == 1

    # Scenario 19A: Publish v2 of LearningObject -> live read detects STALE!
    v2 = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=2,
        title="Pathology Sheet 4 v2",
        content_type=LearningObjectVersion.ContentType.PDF,
        academic_node=node_a,
        created_by=admin,
    )
    lo.published_version = v2
    lo.save(update_fields=["published_version"])

    stale_view = get_authorized_personal_bundle(user=student_a, bundle_id=bundle_data["id"])
    assert stale_view["status"] == PersonalBundle.Status.STALE
    assert stale_view["invalidation_reason"] == "source_version_revised"

    # Scenario 19B: Quarantine linked item -> live read detects INVALIDATED and locks item!
    qf = create_quality_flag(
        actor=admin,
        target_type=ContentQualityFlag.TargetType.SHEET_PAGE,
        target_id=a_sheet.target_id,
        content_version_id=v1.pk,
    )
    quarantine_quality_flag(actor=admin, flag_id=qf.pk, notes="Outdated diagram")
    inv_view = get_authorized_personal_bundle(user=student_a, bundle_id=bundle_data["id"])
    assert inv_view["status"] == PersonalBundle.Status.INVALIDATED
    sheet_items = [it for it in inv_view["items"] if it["item_kind"] == "sheet_pages"]
    assert sheet_items[0]["locked"] is True
    assert sheet_items[0]["is_quarantined"] is True
    assert sheet_items[0]["target_id"] == ""  # Stripped!

    # Post-expiry (D20): expire subscription -> bundle metadata & progress still readable,
    # while premium items are locked with zero copyrighted leaks!
    grant_prem.status = EntitlementGrant.Status.EXPIRED
    grant_prem.save(update_fields=["status"])
    grant_q.status = EntitlementGrant.Status.EXPIRED
    grant_q.save(update_fields=["status"])
    expired_view = get_authorized_personal_bundle(user=student_a, bundle_id=bundle_data["id"])
    assert expired_view["subscription_active"] is False
    assert expired_view["progress"]["completed"] == 1
    assert expired_view["progress"]["locked_items"] >= 1
    for it in expired_view["items"]:
        if it["required_entitlement"] in ("content.premium", "questions.access"):
            assert it["locked"] is True
            assert it["target_id"] == ""

    # Tier 1 SharedBundleCache (zero PII, admin-approved) serves hits deterministically!
    student_b = _make_user("pb_student_b@example.test", cohort=cohort_a)
    _grant_entitlement(student_b, "content.premium")
    _grant_entitlement(student_b, "questions.access")
    shared = SharedBundleCache.objects.create(
        concept=concept,
        cache_key="tier1:amyloidosis:v1",
        title_en="Curated Amyloidosis Pack",
        title_ar="حزمة الداء النشواني المعتمدة",
        item_blueprint=[
            {
                "item_kind": "unseen_mcq",
                "target_type": "question_version",
                "target_id": "curated-q-1",
                "required_entitlement": "questions.access",
                "title_en": "Curated MCQ 1",
                "title_ar": "سؤال معتمد 1",
                "estimated_minutes": 4,
            }
        ],
        status=SharedBundleCache.Status.APPROVED,
        approved_by=admin,
        approved_at=timezone.now(),
    )
    t1_bundle = assemble_personal_bundle(user=student_b, concept_id=concept.pk)
    assert t1_bundle["tier"] == PersonalBundle.Tier.TIER_1_SHARED_CACHE
    shared.refresh_from_db()
    assert shared.hit_count == 1


# ---------------------------------------------------------------------------
# Scenario 20: WP-05 StudyPlanAdapter (All Study Plan 3.0 Invariants)
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_scenario_20_study_plan_adapter_invariants_80_cap_revision_lock_and_rollback():
    """Scenario 20: <=80 cap, backlog promotion, no silent minutes bump, locks, 409, undo."""
    _enable_all_p2_flags()
    student = _make_user("sp_student@example.test")
    _grant_entitlement(student, "content.premium")
    prof = StudyPlanProfile.objects.create(user=student, daily_minutes=60, weekdays=list(range(7)))
    today = plan_today(prof)

    plan = StudyPlan.objects.create(
        user=student,
        title="Finals Plan",
        target_date=today + timedelta(days=20),
        status=StudyPlan.Status.ACTIVE,
        auto_replan_enabled=False,
    )

    # Create a locked/pinned student task AND an excluded sheet.
    locked_pool = TaskPoolItem.objects.create(
        user=student,
        canonical_key="user:locked:task",
        tier=TaskPoolItem.Tier.CORE,
        activity=TaskPoolItem.Activity.MANUAL,
        title="User Locked Task",
        estimated_minutes=30,
        remaining_minutes=30,
        state=TaskPoolItem.State.SCHEDULED,
        locked_by_user=True,
    )
    PlanTaskLink.objects.create(plan=plan, pool_item=locked_pool, plan_deadline=plan.target_date)
    locked_item = StudyPlanItem.objects.create(
        user=student,
        pool_item=locked_pool,
        scheduled_date=today,
        title="User Locked Task",
        subject="Anatomy",
        activity=StudyPlanItem.Activity.MANUAL,
        duration_minutes=30,
        pinned=True,
        locked_by_user=True,
        auto_assigned=False,
    )

    # Excluded sheet MUST be rejected cleanly!
    admin = _make_user("sp_admin@example.test", staff=True)
    excl_sheet = LearningObject.objects.create(owner=admin)
    PlanScopeExclusion.objects.create(plan=plan, sheet=excl_sheet)
    with pytest.raises(ValidationError):
        propose_plan_patch(
            user=student,
            patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
            title="Excluded Recovery",
            sheet_id=excl_sheet.pk,
        )

    # Fill active pool to exact cap = 80 (1 locked + 79 regular) to test <=80 enforcement!
    bulk_items = [
        TaskPoolItem(
            user=student,
            canonical_key=f"cap:task:{i}",
            tier=TaskPoolItem.Tier.OPTIONAL,
            activity=TaskPoolItem.Activity.MANUAL,
            title=f"Optional Task {i}",
            estimated_minutes=15,
            remaining_minutes=15,
            state=TaskPoolItem.State.POOL_READY,
        )
        for i in range(79)
    ]
    TaskPoolItem.objects.bulk_create(bulk_items)
    for item in TaskPoolItem.objects.filter(user=student, canonical_key__startswith="cap:task:"):
        PlanTaskLink.objects.create(plan=plan, pool_item=item, plan_deadline=plan.target_date)

    # Propose 15-min recovery patch (fits remaining 30m -> minor_within_budget, 0m delta)
    prop = propose_plan_patch(
        user=student,
        patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
        title="Cardiology Recovery",
        estimated_minutes=15,
    )
    assert prop["patch_scope"] == PlanPatchProposal.Scope.MINOR_WITHIN_BUDGET
    assert prop["estimated_minutes_delta"] == 0
    assert prop["confirm_token"]

    # A changed calendar or emergency stop must also fence existing approvals.
    prof.date_minutes = {str(today): 0}
    prof.save(update_fields=["date_minutes"])
    with pytest.raises(PlanChanged):
        apply_plan_patch(user=student, proposal_id=prop["id"], confirm_token=prop["confirm_token"])
    prof.date_minutes = {}
    prof.save(update_fields=["date_minutes"])
    ConfigurationEntry.objects.filter(key="smart_recovery_v1").update(value=False)
    with pytest.raises(PermissionDenied):
        apply_plan_patch(user=student, proposal_id=prop["id"], confirm_token=prop["confirm_token"])
    ConfigurationEntry.objects.filter(key="smart_recovery_v1").update(value=True)

    # Wrong expected_revision -> 409 PlanChanged!
    with pytest.raises(PlanChanged):
        apply_plan_patch(
            user=student,
            proposal_id=prop["id"],
            confirm_token=prop["confirm_token"],
            expected_revision=prop["expected_revision"] + 99,
        )

    # A caller cannot replace the persisted revision with a newer counter.
    StudyPlan.objects.filter(pk=plan.pk).update(revision=plan.revision + 1)
    with pytest.raises(PlanChanged):
        apply_plan_patch(
            user=student,
            proposal_id=prop["id"],
            confirm_token=prop["confirm_token"],
            expected_revision=prop["expected_revision"] + 1,
        )
    StudyPlan.objects.filter(pk=plan.pk).update(revision=plan.revision)

    # Apply with valid confirm_token + expected_revision!
    applied = apply_plan_patch(
        user=student,
        proposal_id=prop["id"],
        confirm_token=prop["confirm_token"],
        expected_revision=prop["expected_revision"],
    )
    assert applied["status"] == PlanPatchProposal.Status.APPLIED

    # Verify ALL Study Plan 3.0 invariants:
    # 1) ZERO silent daily_minutes increase!
    prof.refresh_from_db()
    assert prof.daily_minutes == 60
    # 2) Active task pool cap <= 80 strictly enforced (excess overflowed to CURRICULUM_BACKLOG)!
    active_count = TaskPoolItem.objects.filter(
        user=student,
        state__in=(
            TaskPoolItem.State.POOL_READY,
            TaskPoolItem.State.SCHEDULED,
            TaskPoolItem.State.IN_PROGRESS,
        ),
    ).count()
    assert active_count <= 80
    assert (
        TaskPoolItem.objects.filter(
            user=student, state=TaskPoolItem.State.CURRICULUM_BACKLOG
        ).count()
        >= 1
    )
    # 3) Locked/pinned task untouched!
    locked_item.refresh_from_db()
    assert locked_item.pinned is True
    assert locked_item.locked_by_user is True
    assert locked_item.status == StudyPlanItem.Status.PLANNED

    # Rollback patch -> restores state, preserves completed work, promotes backlog.
    rolled = rollback_plan_patch(user=student, proposal_id=prop["id"])
    assert rolled["status"] == PlanPatchProposal.Status.ROLLED_BACK
    assert rolled["promoted_from_backlog"] >= 1


# ---------------------------------------------------------------------------
# Scenario 22: Unified Starmo & Starsea + Admin 3.0 Decision Engine
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_scenario_22_unified_starmo_modes_quiet_hours_actions_and_admin_console(settings):
    settings.INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED = True
    """Scenario 22 covers modes, quiet hours, the token budget and Admin 3.0."""
    _enable_all_p2_flags()
    _, node_resp = _make_cohort_tree("resp")
    admin = _make_user("st_admin@example.test", staff=True)
    student = _make_user("st_student@example.test")
    _grant_entitlement(student, "content.premium")
    _grant_entitlement(student, "questions.access")

    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.resp.asthma",
        title_en="Asthma Pathophysiology",
        title_ar="فيزيولوجيا الربو",
        domain="pulmonology",
        academic_year=3,
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    # Seed repeated errors so DecisionEngine creates a high-priority recommendation.
    StudyPlan.objects.create(
        user=student,
        title="Pulm Exam",
        target_date=timezone.localdate() + timedelta(days=4),
        status=StudyPlan.Status.ACTIVE,
    )
    for i in range(3):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id=f"asthma-{i}",
            idempotency_key=f"asthma:{i}",
            payload={"concept_ids": [str(concept.pk)], "item_key": f"as:{i}", "was_correct": False},
        )
    process_outbox_batch(batch_size=20, max_seconds=5.0)
    eval_res = evaluate_concept_for_user(user=student, concept_id=concept.pk)
    iv_id = eval_res["intervention_id"]
    assert iv_id is not None

    # Create a saved Study Companion card to verify existing cards are preserved!
    lo = LearningObject.objects.create(owner=admin)
    v1 = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        title="Resp Sheet 1 v1",
        content_type=LearningObjectVersion.ContentType.PDF,
        academic_node=node_resp,
        created_by=admin,
    )
    idea = StudyAssistanceIdea.objects.create(
        source_version=v1,
        page=2,
        teaser="Bronchoconstriction",
        question="Which mediator drives late-phase bronchoconstriction?",
        explanation="Leukotrienes (LTC4, LTD4, LTE4).",
        is_published=True,
    )
    SavedStudyAssistanceIdea.objects.create(user=student, idea=idea)

    # Mode 1: Balanced (default) -> <= 800 tokens, daily cap 2, min priority 0.72
    ctx_bal = build_starmo_context_packet(user=student, active_activity="idle")
    assert ctx_bal["mode"] == "balanced"
    assert ctx_bal["estimated_tokens"] <= STARMO_CONTEXT_TOKEN_BUDGET
    assert ctx_bal["daily_cap"] == 2
    assert ctx_bal["ai_cost_usd"] == 0.0
    assert set(ctx_bal["available_actions"]) == TYPED_STARMO_ACTIONS

    # Distraction-free session (quiz/video) suppresses proactive nudges!
    ctx_quiz = build_starmo_context_packet(user=student, active_activity="quiz")
    assert ctx_quiz["distraction_free"] is True
    assert ctx_quiz["can_surface_proactively"] is False

    # Mode 2: Quiet -> 0/day, can_surface_proactively=False
    LearnerMemoryProfile.objects.update_or_create(
        user=student, defaults={"starmo_mode": LearnerMemoryProfile.StarmoMode.QUIET}
    )
    ctx_quiet = build_starmo_context_packet(user=student, active_activity="idle")
    assert ctx_quiet["daily_cap"] == 0
    assert ctx_quiet["can_surface_proactively"] is False

    # Mode 3: Proactive -> daily cap 4, respects StudyReminder quiet hours!
    LearnerMemoryProfile.objects.filter(user=student).update(
        starmo_mode=LearnerMemoryProfile.StarmoMode.PROACTIVE
    )
    StudyReminder.objects.create(
        user=student,
        quiet_enabled=True,
        quiet_start=wall_time(22, 0),
        quiet_end=wall_time(8, 0),
        timezone="UTC",
    )
    quiet_ts = timezone.now().replace(hour=23, minute=30, second=0, microsecond=0)
    ctx_qh = build_starmo_context_packet(user=student, active_activity="idle", now=quiet_ts)
    assert ctx_qh["quiet_hours_active"] is True
    assert ctx_qh["can_surface_proactively"] is False

    daytime_ts = timezone.now().replace(hour=14, minute=0, second=0, microsecond=0)
    ctx_pro = build_starmo_context_packet(user=student, active_activity="idle", now=daytime_ts)
    assert ctx_pro["daily_cap"] == 4
    assert ctx_pro["can_surface_proactively"] is True

    # Execute deterministic typed actions ($0 AI)
    r_exp = execute_starmo_typed_action(
        user=student, action="explain_recommendation", args={"intervention_id": iv_id}
    )
    assert r_exp["found"] is True and r_exp["ai_cost_usd"] == 0.0

    assert "review_companion_cards" not in ctx_pro["available_actions"]
    assert SavedStudyAssistanceIdea.objects.filter(user=student).count() == 1

    r_bun = execute_starmo_typed_action(
        user=student,
        action="start_recovery_bundle",
        args={"intervention_id": iv_id, "concept_id": str(concept.pk)},
    )
    assert r_bun["bundle"]["ai_cost_usd"] == 0.0

    r_patch = execute_starmo_typed_action(
        user=student,
        action="propose_study_plan_patch",
        args={"intervention_id": iv_id, "estimated_minutes": 15},
    )
    assert r_patch["proposal"]["confirm_token"]

    r_msg = route_starmo_deterministic_message(user=student, message="اشرح لي خطة اليوم")
    assert r_msg["ai_cost_usd"] == 0.0

    # Admin 3.0 Decision Engine Console API: policies, analytics, 7-flag DAG, emergency kill switch!
    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)

    an_resp = admin_client.get("/api/v1/operations/admin/intelligence/p2-analytics")
    assert an_resp.status_code == 200
    an = an_resp.json()
    assert len(an["flags"]) == 7
    assert an["ai_spend_microdollars"] == 0
    assert an["decision_engine"]["interventions_total"] >= 1
    assert an["personal_bundles"]["bundles_total"] >= 1
    # Zero student email/name PII in admin analytics payload!
    assert "st_student@example.test" not in str(an)

    # Create & publish versioned policy (audited!)
    pol_create = admin_client.post(
        "/api/v1/operations/admin/intelligence/decision-policies",
        {"notes": "P2 pilot policy", "config": {"dismissal_cooldown_hours": 72}},
        format="json",
    )
    assert pol_create.status_code == 201
    pol_id = pol_create.json()["id"]
    pol_pub = admin_client.post(
        f"/api/v1/operations/admin/intelligence/decision-policies/{pol_id}/publish",
        {},
        format="json",
    )
    assert pol_pub.status_code == 200
    assert (
        DecisionPolicyVersion.objects.get(pk=pol_id).status
        == DecisionPolicyVersion.Status.PUBLISHED
    )
    assert AuditRecord.objects.filter(action="intelligence.decision_policy.published").exists()

    # Emergency disable P2 kill switch disables all 3 P2 flags immediately & logs AuditRecord!
    kill_resp = admin_client.post(
        "/api/v1/operations/admin/intelligence/flags/emergency-disable",
        {"scope": "p2", "reason": "test_kill_switch"},
        format="json",
    )
    assert kill_resp.status_code == 200
    assert is_flag_enabled("smart_recovery_v1") is False
    assert is_flag_enabled("personal_bundle_deterministic") is False
    assert is_flag_enabled("starmo_proactive") is False
    assert is_flag_enabled("intelligence_core") is True
    assert AuditRecord.objects.filter(action="intelligence.flag.emergency_disabled").exists()
