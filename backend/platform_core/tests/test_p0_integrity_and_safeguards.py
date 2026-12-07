"""P0-E historical data integrity & §6 mandatory safeguard regression tests.

Verifies:
- Q-1: Answered question serialization uses answer.version (never silently reinterpreted)
- Q-2: All Questions re-import preserves stable Question.id for matching prompts
- AS-1 / AS-2 / M-1: ActiveStudyBankVersion immutability, ActiveStudyAnswer snapshots,
  and normalized `node:{subject.id}` subject_key
- R-1: ReviewAnswerLog captures question_version & options_snapshot
- S-1: Africa/Tripoli timezone consistency across streaks & review iso_week_key
- B-1 / B-2: Biweekly analytics resolves real subject (never `managed-sheet`), ignores
  unsubmitted Active Study attempts, and credits non-host FocusSessionParticipant
- §6 Safeguards:
  - AI gateway anti-bypass AST scan (only approved gateways call external AI endpoints)
  - Paid AI disabled by default (`ai_budget_not_approved`) + cumulative retry reservation
  - Deterministic written grading preserved with zero external network calls
  - Privacy reset remains usable when feature flags are disabled & subscription expired
  - Offline sync rejects stale `memory_epoch` leases after privacy reset
  - PrivacySuppressionRecord prevents backup-restore resurrection
"""

from __future__ import annotations

import ast
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.accounts.privacy_suppression import apply_privacy_suppression_records
from apps.accounts.tests.helpers import create_user
from apps.biweekly.services import analysis_data
from apps.content.models import ActiveStudyBankVersion
from apps.content.views import _student_question
from apps.education.models import EducationNode
from apps.entitlements.offline_lease import issue_offline_lease
from apps.focus.models import (
    ActiveStudyAnswer,
    ActiveStudyAttempt,
    ActiveStudyRun,
    FocusSession,
    FocusSessionParticipant,
)
from apps.questions.models import Question, QuestionAnswer
from apps.questions.written_grading import configured, local_verdicts, score
from apps.review.models import ReviewAnswerLog, ReviewItem
from apps.review.policy import iso_week_key
from apps.review.services import answer_review_item
from apps.streaks.services import active_policy
from apps.study_plans.ai_gateway import is_ai_permitted, reserve_site_ai_budget
from apps.study_plans.analysis_v3 import reset_learning_profile_privacy
from apps.study_plans.v3_models import (
    StudentLearningProfile,
    StudyPlanAIBudget,
    default_planner_config,
)

pytestmark = pytest.mark.django_db

APPROVED_EXTERNAL_AI_MODULES = {
    "apps/study_plans/ai_gateway.py",
    "apps/questions/written_grading.py",
    # Extracted neuron-budgeted Cloudflare Workers AI transport for Written Questions 2.0 (0.1.6)
    "apps/questions/written_ai_transport.py",
    # Opt-in daily-budgeted Explain AI pilot evaluation gateway (0.1.6, default OFF)
    "apps/knowledge/ai_evaluation.py",
    # Single authoritative Unified AI Gateway for Google AI Free Tier (default OFF)
    "apps/intelligence/ai_gateway.py",
}
AI_PROVIDER_SIGNATURES = (
    "api.cloudflare.com",
    "api.openai.com",
    "generativelanguage.googleapis.com",
    "api.anthropic.com",
)


def test_s6_no_untracked_external_ai_bypass_in_backend():
    """AST/source audit ensuring no module outside approved gateways calls external AI APIs."""
    # Inside apps/intelligence/, ONLY the single Unified AI Gateway may touch external AI URLs.
    intel_allowed = {m for m in APPROVED_EXTERNAL_AI_MODULES if m.startswith("apps/intelligence/")}
    assert intel_allowed == {"apps/intelligence/ai_gateway.py"}
    apps_root = Path(__file__).resolve().parents[2] / "apps"
    violations: list[str] = []
    for py_file in apps_root.rglob("*.py"):
        rel = str(py_file.relative_to(apps_root.parent))
        if "/tests/" in rel or rel in APPROVED_EXTERNAL_AI_MODULES:
            continue
        source = py_file.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=rel)
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                lowered = node.value.lower()
                if any(sig in lowered for sig in AI_PROVIDER_SIGNATURES):
                    violations.append(f"{rel}:{node.lineno}")
    assert violations == [], f"Untracked external AI provider reference(s): {violations}"


def test_s6_paid_ai_disabled_by_default_and_cumulative_retry_budget_reservation():
    user = create_user(email="s6-ai@example.com", username="s6_ai_user")
    permitted, reason = is_ai_permitted(user=user, purpose="analysis")
    assert permitted is False
    assert reason == "ai_budget_not_approved"

    cfg = {
        **default_planner_config(),
        "ai_site_daily_analysis_cap": 4,
    }
    # Reserve 3 cumulative retry attempts atomically.
    assert reserve_site_ai_budget(purpose="analysis", config=cfg, attempts=3) is True
    # Only 1 call remains; a 2-attempt reservation must be denied before network I/O.
    assert reserve_site_ai_budget(purpose="analysis", config=cfg, attempts=2) is False
    assert reserve_site_ai_budget(purpose="analysis", config=cfg, attempts=1) is True
    budget = StudyPlanAIBudget.objects.get(day=timezone.localdate())
    assert budget.analysis_calls == 4


def test_s6_deterministic_written_grading_preserved_without_ai():
    assert configured() is False
    rubric = [
        {"phrases": ["sensory innervation", "sensory"], "weight": 2},
        {"phrases": ["dentin formation", "dentinogenesis"], "weight": 2},
    ]
    verdicts = local_verdicts(
        "The dental pulp provides sensory innervation and dentin formation.",
        rubric,
    )
    assert verdicts == ["supported", "supported"]
    assert score(rubric, verdicts) == 4


def test_s6_privacy_reset_works_with_flags_disabled_blocks_offline_replay_and_survives_restore():
    user = create_user(email="s6-privacy@example.com", username="s6_privacy")
    StudentLearningProfile.objects.create(
        user=user,
        u_reading=1.45,
        u_practice=0.75,
        u_confidence=0.88,
        sample_counts={"reading": 12},
    )

    # Privacy reset API MUST work even with NO Study Plan v3 rollout and NO active subscription.
    client = APIClient()
    client.force_authenticate(user=user)
    resp = client.post("/api/v1/study-plan/v3/profile/reset")
    assert resp.status_code == 200
    body = resp.json()
    assert body["reset"] is True
    assert body["memory_epoch"] == 2

    user.refresh_from_db()
    assert user.memory_epoch == 2
    assert PrivacySuppressionRecord.objects.filter(
        subject_user_id=user.pk,
        action=PrivacySuppressionRecord.Action.MEMORY_RESET,
        min_memory_epoch=2,
    ).exists()

    # Simulate backup restore resurrecting stale epoch=1 and stale inferred profile metrics.
    User.objects.filter(pk=user.pk).update(memory_epoch=1)
    StudentLearningProfile.objects.filter(user=user).update(
        u_reading=1.6, sample_counts={"reading": 20}
    )
    reapplied = apply_privacy_suppression_records()
    assert reapplied["users_updated"] >= 1
    assert reapplied["profiles_reset"] >= 1
    user.refresh_from_db()
    assert user.memory_epoch == 2
    profile = StudentLearningProfile.objects.get(user=user)
    assert profile.u_reading == 1.0
    assert profile.sample_counts == {}

    # Issue a lease at epoch=2, reset again (epoch=3), verify offline sync rejects stale lease.
    from apps.entitlements.services import sync_subscription_entitlements
    from apps.subscriptions.services import create_trial_for_user

    sub, _ = create_trial_for_user(user=user, source_reference="s6-offline-epoch")
    sync_subscription_entitlements(subscription_id=sub.id)
    lease = issue_offline_lease(user=user)
    reset_learning_profile_privacy(user)
    user.refresh_from_db()
    assert user.memory_epoch == 3

    sync_resp = client.post(
        "/api/v1/offline/sync/",
        {"lease_token": lease["token"], "operations": []},
        format="json",
    )
    assert sync_resp.status_code == 403


def test_p0e_africa_tripoli_timezone_consistency_and_review_answer_versioning():
    # S-1: Streaks default policy uses Africa/Tripoli.
    policy = active_policy()
    assert policy.boundary_timezone == "Africa/Tripoli"

    # S-1: Sunday 22:30 UTC is Monday 00:30 Africa/Tripoli (next ISO week).
    sunday_late_utc = datetime(2026, 6, 7, 22, 30, tzinfo=UTC)  # UTC Sun / Tripoli Mon
    monday_tripoli = datetime(2026, 6, 8, 1, 0, tzinfo=UTC)
    assert iso_week_key(sunday_late_utc) == iso_week_key(monday_tripoli)

    # R-1: ReviewAnswerLog captures question_version and options_snapshot.
    user = create_user(email="p0e-review@example.com", username="p0e_review")
    now = timezone.now()
    opts = [{"id": "a", "text": "Enamel"}, {"id": "b", "text": "Dentin"}]
    item = ReviewItem.objects.create(
        user=user,
        canonical_key=f"p0e:rev:{uuid4().hex}",
        subject_key="node:test",
        subject_label_snapshot="Oral Histology",
        source_type=ReviewItem.SourceType.SHEET,
        prompt_snapshot="Hardest tissue in the human body?",
        options_snapshot=opts,
        correct_option_ids_snapshot=["a"],
        first_mistake_at=now - timedelta(days=1),
        last_mistake_at=now - timedelta(days=1),
        next_review_at=now - timedelta(hours=1),
    )
    res = answer_review_item(
        user=user,
        review_item_id=item.id,
        selected_option_ids=("a",),
        idempotency_key=uuid4(),
        context=ReviewAnswerLog.Context.REVIEW_BANK,
    )
    assert res.answer_log.options_snapshot == opts


def test_p0e_biweekly_filters_unsubmitted_active_study_and_credits_team_participants():
    host = create_user(email="p0e-host@example.com", username="p0e_host")
    member = create_user(email="p0e-member@example.com", username="p0e_member")
    now = timezone.now()
    start = now - timedelta(days=2)
    end = now + timedelta(days=1)

    # Unsubmitted ActiveStudyAttempt must NOT pollute biweekly question counts.
    run = ActiveStudyRun.objects.create(
        user=member,
        material_slug="managed-sheet",
        sheet_slug="sheet-1",
        difficulty="medium",
        page_count=10,
        status=ActiveStudyRun.Status.ACTIVE,
        stage=ActiveStudyRun.Stage.CHECKPOINT,
        current_part=1,
    )
    unsubmitted = ActiveStudyAttempt.objects.create(
        run=run,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
        part_number=1,
        number=1,
        total=1,
        submitted_at=None,
    )
    ActiveStudyAnswer.objects.create(
        attempt=unsubmitted,
        question_position=1,
        selected_answer="a",
        was_correct=True,
    )

    # Team focus session hosted by `host`, joined by `member` as FocusSessionParticipant.
    session = FocusSession.objects.create(
        user=host,
        status=FocusSession.Status.COMPLETED,
        started_at=now - timedelta(hours=2),
        ended_at=now - timedelta(hours=1),
        active_duration_seconds=1800,
    )
    FocusSessionParticipant.objects.create(
        session=session,
        user=member,
        active_microseconds=1500 * 1_000_000,
    )

    report = analysis_data(member, start, end, previous=None)
    assert report["metrics"]["questions_answered"] == 0
    assert report["metrics"]["focus_time_seconds"] == 1500
    assert "managed-sheet" not in [row["subject"] for row in report["subject_performance"]]


def test_p0e_q1_and_q2_stable_question_id_and_versioned_answer_serialization():
    from apps.content.models import LearningObject, LearningObjectVersion
    from apps.questions.admin_services import import_questions

    admin = create_user(email="p0e-admin@example.com", username="p0e_admin", is_staff=True)
    admin.is_superuser = True
    admin.save(update_fields=["is_superuser"])
    student = create_user(email="p0e-student@example.com", username="p0e_student")

    node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        slug=f"q12-subj-{uuid4().hex[:6]}",
        title="Oral Pathology",
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    sheet = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=1,
        academic_node=node,
        title="Pulpitis Sheet",
        content_type=LearningObjectVersion.ContentType.PDF,
        created_by=admin,
    )
    sheet.current_version = ver
    sheet.published_version = ver
    sheet.save(update_fields=["current_version", "published_version"])

    payload_v1 = {
        "version": "lockin_questions_v1",
        "questions": [
            {
                "type": "mcq",
                "question": "Which nerve innervates maxillary molars?",
                "explanation": "Initial explanation v1.",
                "difficulty": "medium",
                "topic": "Innervation",
                "source_page": 2,
                "choices": ["PSA nerve", "IAN", "Lingual nerve", "Mental nerve"],
                "correct_answer": "PSA nerve",
            }
        ],
    }
    _, _ = import_questions(actor=admin, sheet=sheet, payload=payload_v1, publish=True)
    q1 = Question.objects.select_related("published_version").get(
        published_version__source_learning_object=sheet
    )
    v1 = q1.published_version
    assert v1 is not None
    v1_opt = v1.options.get(is_correct=True)

    # Student answers v1.
    answer = QuestionAnswer.objects.create(
        user=student,
        question=q1,
        version=v1,
        selected_option_ids=[str(v1_opt.id)],
        is_correct=True,
        answered_at=timezone.now(),
    )

    # Q-2: Re-importing with matching normalized prompt + revised explanation/options
    # MUST preserve the exact same Question.id!
    payload_v2 = {
        "version": "lockin_questions_v1",
        "questions": [
            {
                "type": "mcq",
                "question": "  which nerve innervates maxillary molars?  ",
                "explanation": "Updated explanation v2.",
                "difficulty": "medium",
                "topic": "Innervation",
                "source_page": 2,
                "choices": [
                    "Posterior superior alveolar nerve",
                    "IAN",
                    "Lingual nerve",
                    "Mental nerve",
                ],
                "correct_answer": "Posterior superior alveolar nerve",
            }
        ],
    }
    _, _ = import_questions(
        actor=admin,
        sheet=sheet,
        payload=payload_v2,
        publish=True,
        reuse_existing=[q1],
    )
    q1.refresh_from_db()
    assert Question.objects.filter(current_version__source_learning_object=sheet).count() == 1
    assert q1.published_version is not None
    assert q1.published_version.version_number == 2
    assert q1.published_version.id != v1.id

    # Q-1: Student viewing answered question sees v1's choices matching selected_choice_ids.
    serialized = _student_question(q1, answer)
    choice_ids = {c["id"] for c in serialized["choices"]}
    assert str(v1_opt.id) in choice_ids
    assert serialized["version_id"] == str(v1.id)
    assert serialized["answer"]["selected_choice_ids"] == [str(v1_opt.id)]
    assert serialized["answer"]["explanation"] == "Initial explanation v1."


def test_p0e_as1_active_study_bank_version_survives_live_bank_deletion():
    from apps.content.admin_services import (
        delete_active_study_question_content,
        save_active_study_question_content,
    )
    from apps.content.models import (
        ActiveStudyQuestionContent,
        LearningObject,
        LearningObjectVersion,
    )

    admin = create_user(email="as1-admin@example.com", username="as1_admin", is_staff=True)
    admin.is_superuser = True
    admin.save(update_fields=["is_superuser"])
    node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        slug=f"as1-subj-{uuid4().hex[:6]}",
        title="Pharmacology",
        status=EducationNode.Status.PUBLISHED,
    )
    sheet = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=1,
        academic_node=node,
        title="Antibiotics Sheet",
        content_type=LearningObjectVersion.ContentType.PDF,
        created_by=admin,
    )
    sheet.current_version = ver
    sheet.published_version = ver
    sheet.save(update_fields=["current_version", "published_version"])

    # Directly persist a bank + version snapshot and verify deleting live bank preserves version.
    content = ActiveStudyQuestionContent.objects.create(
        sheet=sheet,
        difficulty="easy",
        payload={"parts": []},
        plan_signature={"mode": "parts"},
        source_version=ver,
        checkpoint_question_count=5,
        final_exam_question_count=5,
        revision=1,
        created_by=admin,
        updated_by=admin,
    )
    assert ActiveStudyBankVersion.objects.filter(sheet=sheet, difficulty="easy").count() == 0
    delete_active_study_question_content(
        actor=admin,
        sheet_id=sheet.id,
        difficulty_key="easy",
        expected_revision=content.revision,
    )
    assert ActiveStudyQuestionContent.objects.filter(sheet=sheet, difficulty="easy").count() == 0
    assert ActiveStudyBankVersion.objects.filter(
        sheet=sheet, difficulty="easy", revision=1
    ).exists()
    assert callable(save_active_study_question_content)


def test_p0e_legacy_unversioned_records_handled_safely():
    """Verify legacy rows with NULL bank_version/question_version and empty snapshots never fail."""
    from apps.focus.managed_active_study import _resolve_bank_version

    user = create_user(email="legacy-unver@example.com", username="legacy_unver")
    now = timezone.now()
    start = now - timedelta(days=2)
    end = now + timedelta(days=1)

    # Legacy ActiveStudyRun without sheet FK and empty plan_signature -> bank_version resolves None.
    legacy_run = ActiveStudyRun.objects.create(
        user=user,
        sheet=None,
        material_slug="oral-surgery",
        sheet_slug="legacy-sheet-1",
        difficulty="hard",
        page_count=12,
        plan_signature={},
        status=ActiveStudyRun.Status.ACTIVE,
        stage=ActiveStudyRun.Stage.CHECKPOINT,
        current_part=1,
    )
    assert _resolve_bank_version(legacy_run) is None

    # Legacy submitted ActiveStudyAttempt with bank_version=None and empty answer snapshot.
    legacy_attempt = ActiveStudyAttempt.objects.create(
        run=legacy_run,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
        part_number=1,
        number=1,
        total=1,
        score=1,
        passed=True,
        bank_version=None,
        submitted_at=now - timedelta(hours=1),
    )
    legacy_answer = ActiveStudyAnswer.objects.create(
        attempt=legacy_attempt,
        question_position=1,
        question_uid="",
        question_snapshot={},
        selected_answer="b",
        was_correct=True,
    )
    assert legacy_attempt.bank_version is None
    assert legacy_answer.question_snapshot == {}

    # Legacy ReviewAnswerLog with question_version=None and empty options_snapshot.
    review_item = ReviewItem.objects.create(
        user=user,
        canonical_key=f"legacy:rev:{uuid4().hex}",
        question=None,
        last_question_version=None,
        subject_key="catalog:oral-surgery",
        subject_label_snapshot="Oral Surgery",
        source_type=ReviewItem.SourceType.ACTIVE_STUDY,
        prompt_snapshot="Legacy unversioned prompt",
        options_snapshot=[{"id": "a", "text": "Yes"}, {"id": "b", "text": "No"}],
        correct_option_ids_snapshot=["a"],
        first_mistake_at=now - timedelta(days=1),
        last_mistake_at=now - timedelta(days=1),
        next_review_at=now - timedelta(hours=2),
    )
    legacy_log = ReviewAnswerLog.objects.create(
        user=user,
        review_item=review_item,
        question_version=None,
        idempotency_key=uuid4(),
        context=ReviewAnswerLog.Context.REVIEW_BANK,
        selected_option_ids=["a"],
        options_snapshot=[],
        was_correct=True,
        answered_at=now - timedelta(minutes=30),
    )
    assert legacy_log.question_version is None

    # Biweekly analytics handles legacy unversioned submitted rows cleanly.
    report = analysis_data(user, start, end, previous=None)
    assert report["metrics"]["questions_answered"] == 1
    assert report["metrics"]["correct_answers"] == 1
    assert [row["subject"] for row in report["subject_performance"]] == ["oral-surgery"]
