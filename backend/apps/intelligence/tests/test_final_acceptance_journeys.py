"""Final Integration Acceptance — End-to-End Student Journeys, Scheduler Lanes,
Privacy, Entitlements, Cohort Isolation, Memory Resets, and Cross-Process Flags.
"""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.core.management import call_command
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
from apps.files.models import ManagedFile
from apps.focus.models import FocusSession
from apps.focus.services import complete_focus_session
from apps.intelligence.backfill import run_historical_backfill
from apps.intelligence.decision_engine import process_dirty_concepts_batch
from apps.intelligence.events import emit_learning_event
from apps.intelligence.flags import clear_flag_cache, is_flag_enabled
from apps.intelligence.models import (
    DiagnosticHypothesis,
    Intervention,
    LearnerConceptState,
    LearningDecision,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
)
from apps.intelligence.outbox import process_outbox_batch
from apps.knowledge.graph_services import (
    approve_concept_relation,
    create_canonical_concept,
    create_concept_relation,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ConceptRelation, ContentAnchor
from apps.questions.answering import answer_question
from apps.questions.models import (
    Question,
    QuestionOption,
    QuestionVersion,
    WrittenExam,
    WrittenExamSession,
)
from apps.questions.written_exams import complete as complete_written_exam
from apps.study_plans.models import StudyPlanProfile
from apps.study_plans.v3_models import PlanPatchProposal, StudyPlan
from apps.system_configuration.models import ConfigurationEntry


def _enable_all_flags() -> None:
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


def _make_user(email: str, *, cohort: StudentCohort | None = None, staff: bool = False) -> User:
    u = User.objects.create_user(
        email=email,
        password="AcceptPassword123!",
        full_name=email.split("@", 1)[0],
        is_staff=staff,
        is_superuser=staff,
        email_verified_at=timezone.now(),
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


def _grant_entitlement(user: User, code: str, *, active: bool = True) -> EntitlementGrant:
    defn, _ = EntitlementDefinition.objects.get_or_create(code=code, defaults={"title": code})
    now = timezone.now()
    return EntitlementGrant.objects.create(
        user=user,
        entitlement=defn,
        status=EntitlementGrant.Status.ACTIVE if active else EntitlementGrant.Status.EXPIRED,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=now - timedelta(days=30),
        ends_at=now + timedelta(days=30) if active else now - timedelta(days=1),
    )


def _make_cohort_curriculum(
    admin: User, prefix: str
) -> tuple[StudentCohort, EducationNode, LearningObject, LearningObjectVersion]:
    tag = f"{prefix}_{uuid4().hex[:6]}"
    prog = AcademicProgram.objects.create(
        code=f"prog_{tag}", name_en=f"Prog {tag}", name_ar=f"برنامج {tag}", is_active=True
    )
    cohort = StudentCohort.objects.create(
        program=prog,
        code=f"coh_{tag}",
        name_en=f"Cohort {tag}",
        name_ar=f"دفعة {tag}",
        is_active=True,
    )
    node = EducationNode.objects.create(
        title=f"Subject {tag}",
        slug=f"subj-{tag}",
        path=f"/subj-{tag}/",
        kind=EducationNode.Kind.SUBJECT,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    cohort.content_nodes.add(node)
    lo = LearningObject.objects.create(
        owner=admin, workflow_status=LearningObject.WorkflowStatus.PUBLISHED
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title=f"Sheet {tag}",
        created_by=admin,
    )
    lo.current_version = ver
    lo.published_version = ver
    lo.save(update_fields=["current_version", "published_version"])
    return cohort, node, lo, ver


@pytest.mark.django_db
def test_full_e2e_student_journey_events_to_memory_decision_bundle_plan_and_starmo(
    settings,
) -> None:
    settings.INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED = True
    """Realistic E2E student journey across MCQ, Assessment, Written 2.0, FocusSession,
    SheetSummary -> Scheduler Lanes -> 4D Memory -> Decision Engine -> PersonalBundle ->
    Study Plan Patch (confirm + rollback) -> Unified Starmo/Starsea.
    """
    _enable_all_flags()
    admin = _make_user(f"acc_adm_{uuid4().hex[:6]}@example.test", staff=True)
    cohort, node, lo, ver = _make_cohort_curriculum(admin, "e2e")
    student = _make_user(f"acc_stu_{uuid4().hex[:6]}@example.test", cohort=cohort)
    _grant_entitlement(student, "content.premium")
    _grant_entitlement(student, "questions.access")

    # 1) Verified scientific Knowledge Graph: Prereq -> Target + unassessed concept
    c_prereq = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.amelogenesis.{uuid4().hex[:6]}",
        title_en="Amelogenesis",
        title_ar="تكوين المينا",
        domain="dentistry",
    )
    c_target = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.enamel_caries.{uuid4().hex[:6]}",
        title_en="Enamel Caries",
        title_ar="تسوس المينا",
        domain="dentistry",
    )
    c_unassessed = create_canonical_concept(
        actor=admin,
        canonical_key=f"dent.cementum.{uuid4().hex[:6]}",
        title_en="Cementum",
        title_ar="الملاط السني",
        domain="dentistry",
    )
    for c in (c_prereq, c_target, c_unassessed):
        publish_canonical_concept(actor=admin, concept_id=c.pk)

    rel = create_concept_relation(
        from_concept_id=c_prereq.pk,
        to_concept_id=c_target.pk,
        relation_type=ConceptRelation.RelationType.PREREQUISITE,
        strength=0.9,
    )
    approve_concept_relation(actor=admin, relation_id=rel.pk)

    # Approved anchors: sheet page + companion card + 4 questions (3 answered wrong + 1 unseen)
    sheet_anc = create_content_anchor(
        concept_id=c_target.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{ver.pk}:p2",
        content_version_id=ver.pk,
        academic_node_id=node.pk,
        page_start=2,
        page_end=4,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=sheet_anc.pk
    )
    idea = StudyAssistanceIdea.objects.create(
        source_version=ver,
        page=2,
        kind=StudyAssistanceIdea.Kind.UNDERSTAND,
        teaser="Enamel Caries Zones",
        question="What are the four histological zones of enamel caries?",
        explanation="Translucent, dark, body of lesion, and surface zone.",
        is_published=True,
    )
    card_anc = create_content_anchor(
        concept_id=c_target.pk,
        target_type=ContentAnchor.TargetType.COMPANION_IDEA,
        target_id=str(idea.pk),
        content_version_id=ver.pk,
        academic_node_id=node.pk,
        page_start=2,
        page_end=2,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=card_anc.pk
    )

    qs_data = []
    for idx in range(4):
        q = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
        qv = QuestionVersion.objects.create(
            question=q,
            version_number=1,
            academic_node=node,
            source_learning_object=lo,
            source_page=2,
            question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
            difficulty=QuestionVersion.Difficulty.MEDIUM,
            prompt=f"Enamel caries question {idx}?",
            explanation="Verified histological explanation.",
            created_by=admin,
        )
        ok = QuestionOption.objects.create(version=qv, text="Correct", is_correct=True, position=1)
        bad = QuestionOption.objects.create(version=qv, text="Wrong", is_correct=False, position=2)
        q.current_version = qv
        q.published_version = qv
        q.save(update_fields=["current_version", "published_version"])
        qa = create_content_anchor(
            concept_id=c_target.pk,
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            target_id=str(qv.pk),
            content_version_id=qv.pk,
            academic_node_id=node.pk,
        )
        review_content_anchor(
            actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=qa.pk
        )
        qs_data.append((q, qv, ok, bad))

    # 2) Student makes 3 independent mistakes across Normal Questions + Assessment + Written 2.0
    answer_question(user=student, question=qs_data[0][0], choice_ids=[qs_data[0][3].pk])
    answer_question(user=student, question=qs_data[1][0], choice_ids=[qs_data[1][3].pk])

    quiz = Quiz.objects.create(owner=admin, workflow_status=Quiz.WorkflowStatus.PUBLISHED)
    quiz_ver = QuizVersion.objects.create(
        quiz=quiz,
        version_number=1,
        academic_node=node,
        title="Caries Checkpoint",
        mode=QuizVersion.Mode.QUIZ,
        question_count=1,
        pass_percent=60,
        result_release=QuizVersion.ResultRelease.IMMEDIATE,
        created_by=admin,
    )
    QuizVersionQuestion.objects.create(
        quiz_version=quiz_ver, question_version=qs_data[2][1], position=1
    )
    quiz.current_version = quiz_ver
    quiz.published_version = quiz_ver
    quiz.save(update_fields=["current_version", "published_version"])
    started = start_attempt(user=student, quiz_id=quiz.pk, idempotency_key=uuid4())
    aq = started.attempt.questions.first()
    assert aq is not None
    wrong_opt_id = next(
        opt["id"]
        for opt in aq.option_snapshot
        if str(opt["id"]) not in {str(cid) for cid in aq.correct_option_ids}
    )
    from uuid import UUID

    save_answer(
        user=student,
        attempt_id=started.attempt.pk,
        attempt_question_id=aq.pk,
        selected_option_ids=(UUID(str(wrong_opt_id)),),
        client_revision=started.attempt.server_revision,
    )
    submit_attempt(user=student, attempt_id=started.attempt.pk, idempotency_key=uuid4())

    csubj, _ = CatalogSubject.objects.get_or_create(
        source_node=node,
        defaults={"slug": f"s-{uuid4().hex[:6]}", "title": "Dent", "cohort": cohort},
    )
    wexam = WrittenExam.objects.create(
        sheet=lo,
        subject=csubj,
        title="Caries Written Exam",
        total=10,
        is_published=True,
        questions=[
            {
                "kind": "short",
                "prompt": "List caries zones.",
                "response_slots": 1,
                "rubric": [
                    {"label": "Translucent zone", "weight": 100, "phrases": ["translucent"]}
                ],
            }
        ],
    )
    wsession = WrittenExamSession.objects.create(
        exam=wexam,
        user=student,
        start_key=uuid4(),
        status=WrittenExamSession.Status.GRADING,
        snapshot={"title": wexam.title, "total": 10, "revision": 1, "questions": wexam.questions},
        responses={"0": ["incorrect guess"]},
        grades=[{"verdicts": ["missing"], "matches": [None], "corrections": []}],
    )
    complete_written_exam(wsession)

    # Passive FocusSession + finished SheetSummary (weight=0.0, must NOT inflate mastery)
    fs = FocusSession.objects.create(
        user=student,
        session_type=FocusSession.SessionType.TIMED,
        context_type=FocusSession.ContextType.STUDY,
        context_id=lo.pk,
        planned_duration_seconds=1500,
        status=FocusSession.Status.ACTIVE,
    )
    complete_focus_session(session_id=fs.pk, active_duration_seconds=1500)
    mf = ManagedFile.objects.create(
        owner=admin,
        kind=ManagedFile.Kind.PDF,
        blob=f"test/{uuid4().hex}.pdf",
        original_name="caries.pdf",
        content_type="application/pdf",
        size_bytes=512,
        checksum_sha256="b" * 64,
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    doc = CatalogDocument.objects.create(
        material_slug="dent", sheet_slug=f"sh-{uuid4().hex[:6]}", version=ver, managed_file=mf
    )
    summ = create_summary(
        user=student, document=doc, title="Caries Summary", mode="keyboard", color="blue"
    )
    update_summary(user=student, summary_id=summ.pk, changes=SummaryChanges(finished=True))

    # 3) Run the real operations scheduler lanes (once)
    call_command(
        "run_operations_scheduler",
        once=True,
        only="intelligence_outbox_fast,intelligence_suppression_sync,intelligence_decisions",
    )
    # Drain any remaining queued rows deterministically
    process_outbox_batch(batch_size=100, max_seconds=5.0)
    process_dirty_concepts_batch(batch_size=50, max_seconds=5.0)

    assert (
        LearningOutboxEvent.objects.filter(
            user=student, status=LearningOutboxEvent.Status.DEAD_LETTER
        ).count()
        == 0
    )
    assert (
        LearningEvidence.objects.filter(user=student, concept=c_target, weight__gt=0).count() >= 4
    )
    state = LearnerConceptState.objects.get(user=student, concept=c_target)
    assert state.status == LearnerConceptState.Status.NEEDS_PRACTICE
    assert state.understanding_score is not None and float(state.understanding_score) < 0.58
    # Unassessed concept is NEVER treated as weak (remains absent/unassessed)
    assert not LearnerConceptState.objects.filter(user=student, concept=c_unassessed).exists()

    # 4) Verify Decision Engine produced DiagnosticHypothesis + LearningDecision + Intervention
    assert DiagnosticHypothesis.objects.filter(user=student, concept=c_target).exists()
    assert LearningDecision.objects.filter(user=student, concept=c_target).exists()
    iv = Intervention.objects.filter(user=student, concept=c_target).first()
    assert iv is not None

    # 5) Verify Student APIs: Scoped Recommendations, PersonalBundle ($0 AI), Starmo & Plan Patch
    client = APIClient()
    client.force_authenticate(user=student)

    rec_resp = client.get(f"/api/v1/intelligence/recommendations?sheet_id={lo.pk}")
    assert rec_resp.status_code == 200
    assert len(rec_resp.json()["items"]) >= 1

    # Assemble PersonalBundle via API -> must include verified items & manifest checksum
    bun_resp = client.post(
        "/api/v1/intelligence/personal-bundles",
        {"concept_id": str(c_target.pk), "intervention_id": str(iv.pk)},
        format="json",
    )
    assert bun_resp.status_code == 201
    bundle = bun_resp.json()
    assert bundle["manifest_checksum"]
    assert len(bundle["items"]) >= 1

    # Unified Starmo & Starsea context packet strictly <= 800 tokens
    starmo_ctx = client.get("/api/v1/intelligence/starmo/context?active_activity=idle")
    assert starmo_ctx.status_code == 200
    ctx_body = starmo_ctx.json()
    assert ctx_body["estimated_tokens"] <= 800
    assert ctx_body["mode"] in ("quiet", "balanced", "proactive")

    # Study Plan 3.0 adaptation: propose -> confirm/apply -> rollback (preserving daily_minutes)
    prof = StudyPlanProfile.objects.create(user=student, daily_minutes=90)
    plan = StudyPlan.objects.create(
        user=student,
        title="Dentistry Plan",
        target_date=timezone.localdate() + timedelta(days=20),
        status=StudyPlan.Status.ACTIVE,
    )
    prop_resp = client.post(
        "/api/v1/intelligence/plan-patches",
        {
            "plan_id": str(plan.pk),
            "source_intervention_id": str(iv.pk),
            "patch_type": PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
            "title": "Recover Enamel Caries",
            "estimated_minutes": 15,
        },
        format="json",
    )
    assert prop_resp.status_code == 201
    proposal = prop_resp.json()
    apply_resp = client.post(
        f"/api/v1/intelligence/plan-patches/{proposal['id']}/apply",
        {
            "confirm_token": proposal["confirm_token"],
            "expected_revision": proposal["expected_revision"],
        },
        format="json",
    )
    assert apply_resp.status_code == 200
    prof.refresh_from_db()
    assert prof.daily_minutes == 90  # Never silently increases study hours

    rb_resp = client.post(
        f"/api/v1/intelligence/plan-patches/{proposal['id']}/rollback",
        {},
        format="json",
    )
    assert rb_resp.status_code == 200


@pytest.mark.django_db
def test_privacy_entitlements_cohort_isolation_reset_and_cross_process_flags(settings) -> None:
    """Validates full-subscription gating, post-expiry memory rights, cohort isolation,
    memory reset anti-resurrection, and cross-process feature-flag DAG fail-closed behavior.
    """
    settings.COHORT_CONTENT_ENFORCEMENT = True
    _enable_all_flags()
    admin = _make_user(f"priv_adm_{uuid4().hex[:6]}@example.test", staff=True)
    cohort_a, node_a, lo_a, ver_a = _make_cohort_curriculum(admin, "coha")
    cohort_b, _node_b, _lo_b, _ver_b = _make_cohort_curriculum(admin, "cohb")

    # 1) Questions-only student & expired student denied premium P2 APIs, allowed /memory & /reset
    q_only = _make_user(f"qonly_{uuid4().hex[:6]}@example.test", cohort=cohort_a)
    _grant_entitlement(q_only, "questions.access", active=True)
    expired = _make_user(f"exp_{uuid4().hex[:6]}@example.test", cohort=cohort_a)
    _grant_entitlement(expired, "content.premium", active=False)

    for restricted_user in (q_only, expired):
        c = APIClient()
        c.force_authenticate(user=restricted_user)
        assert c.get("/api/v1/intelligence/recommendations").status_code == 403
        assert c.get("/api/v1/intelligence/starmo/context").status_code == 403
        assert c.get("/api/v1/intelligence/memory").status_code == 200
        assert c.get("/api/v1/intelligence/memory/export").status_code == 200

    # 2) Memory reset increments epoch & blocks stale pre-reset event resurrection
    exp_client = APIClient()
    exp_client.force_authenticate(user=expired)
    pre_reset_ts = timezone.now() - timedelta(hours=2)
    rst = exp_client.post(
        "/api/v1/intelligence/memory/reset", {"reason": "acceptance_check"}, format="json"
    )
    assert rst.status_code == 200
    expired.refresh_from_db()
    assert expired.memory_epoch >= 2

    stale_emit = emit_learning_event(
        user=expired,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id=f"stale:{uuid4().hex}",
        idempotency_key=f"stale:{uuid4().hex}",
        occurred_at=pre_reset_ts,
        payload={"was_correct": False, "item_key": "q:stale"},
    )
    assert stale_emit.status == "dropped_post_reset"

    # 3) Cohort isolation: Student in Cohort B cannot see Cohort A's sheet in PersonalBundle
    stu_b = _make_user(f"stub_{uuid4().hex[:6]}@example.test", cohort=cohort_b)
    _grant_entitlement(stu_b, "content.premium", active=True)
    concept_a = create_canonical_concept(
        actor=admin,
        canonical_key=f"coha.concept.{uuid4().hex[:6]}",
        title_en="Cohort A Concept",
        title_ar="مفهوم دفعة أ",
        domain="dentistry",
    )
    publish_canonical_concept(actor=admin, concept_id=concept_a.pk)
    anc_a = create_content_anchor(
        concept_id=concept_a.pk,
        target_type=ContentAnchor.TargetType.SHEET_PAGE,
        target_id=f"{ver_a.pk}:p1",
        content_version_id=ver_a.pk,
        academic_node_id=node_a.pk,
        page_start=1,
        page_end=2,
    )
    review_content_anchor(
        actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=anc_a.pk
    )
    client_b = APIClient()
    client_b.force_authenticate(user=stu_b)
    bun_b = client_b.post(
        "/api/v1/intelligence/personal-bundles",
        {"concept_id": str(concept_a.pk)},
        format="json",
    )
    assert bun_b.status_code == 201
    # Cohort A's sheet page must NOT leak into Cohort B's bundle items
    assert not any(
        item.get("target_id") == f"{ver_a.pk}:p1" for item in bun_b.json().get("items", [])
    )

    # 4) Cross-process feature-flag DAG fail-closed check via Admin 3.0 API
    adm_client = APIClient()
    adm_client.force_authenticate(user=admin)
    toggle = adm_client.post(
        "/api/v1/operations/admin/intelligence/flags/toggle",
        {"flag": "intelligence_core", "enabled": False, "reason": "acceptance_dag_check"},
        format="json",
    )
    assert toggle.status_code == 200
    assert is_flag_enabled("intelligence_core") is False
    assert is_flag_enabled("smart_recovery_v1") is False
    assert is_flag_enabled("personal_bundle_deterministic") is False
    assert is_flag_enabled("starmo_proactive") is False

    # Backfill stays disabled when parent flag is OFF
    bf_off = run_historical_backfill(sources=["assessments"], dry_run=True)
    assert bf_off["enabled"] is False
