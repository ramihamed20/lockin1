"""PostgreSQL 18.4 regression tests for Intelligence, Scheduler, Written, and XP 0.1.6 hardening."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone

from apps.accounts.tests.helpers import create_user
from apps.intelligence.backfill import (
    build_companion_saved_event_kwargs,
    build_reading_progress_event_kwargs,
)
from apps.intelligence.decision_engine import (
    process_dirty_concepts_batch,
    respond_to_intervention,
)
from apps.intelligence.events import emit_learning_event
from apps.intelligence.models import (
    DirtyConceptQueue,
    Intervention,
    LearningDecision,
    LearningEvent,
    LearningEvidence,
)
from apps.intelligence.outbox import _evidence_spec_for_event
from apps.knowledge.models import CanonicalConcept
from apps.operations_integrations.management.commands.run_operations_scheduler import JOBS
from apps.operations_integrations.models import ScheduledJobState
from apps.operations_integrations.services import claim_scheduled_job
from apps.questions.models import WrittenQuestion
from apps.questions.written_grading import grade_responses, score
from apps.study_plans.tests.test_api import authenticated_client
from apps.xp.models import XpBalance, XpTransaction
from apps.xp.services import rebuild_balance

pytestmark = pytest.mark.django_db


def _make_concept(prefix: str) -> CanonicalConcept:
    return CanonicalConcept.objects.create(
        canonical_key=f"{prefix}-{uuid4().hex[:8]}",
        title_en=f"{prefix} EN",
        title_ar=f"{prefix} AR",
        domain="dentistry",
        status=CanonicalConcept.Status.PUBLISHED,
    )


def test_p0_reading_progress_and_companion_idempotency_scoped_by_user_and_mode():
    u1 = create_user(email="hardening-r1@example.com", username="hardening_r1")
    u2 = create_user(email="hardening-r2@example.com", username="hardening_r2")
    doc_ver_id = uuid4()
    now = timezone.now()

    # Same document, same page, same day: two users must NOT collide.
    ev1 = emit_learning_event(
        bypass_flag_check=True,
        **build_reading_progress_event_kwargs(
            user=u1,
            document_version_id=doc_ver_id,
            page=3,
            reading_mode=False,
            occurred_at=now,
        ),
    )
    ev2 = emit_learning_event(
        bypass_flag_check=True,
        **build_reading_progress_event_kwargs(
            user=u2,
            document_version_id=doc_ver_id,
            page=3,
            reading_mode=False,
            occurred_at=now,
        ),
    )
    assert ev1.event is not None and ev2.event is not None
    assert ev1.event.event_id != ev2.event.event_id

    # Same user toggling reading_mode on the same page/day must NOT raise 409 conflict.
    ev1_rm = emit_learning_event(
        bypass_flag_check=True,
        **build_reading_progress_event_kwargs(
            user=u1,
            document_version_id=doc_ver_id,
            page=3,
            reading_mode=True,
            occurred_at=now,
        ),
    )
    assert ev1_rm.event is not None
    assert ev1_rm.event.event_id != ev1.event.event_id

    # Companion saved event keys are user-scoped.
    class _FakeIdea:
        pk = uuid4()
        source_version_id = doc_ver_id
        title = "Key Summary"
        page = 2
        kind = "understand"

    idea = _FakeIdea()
    k1 = build_companion_saved_event_kwargs(user=u1, idea=idea, occurred_at=now)
    k2 = build_companion_saved_event_kwargs(user=u2, idea=idea, occurred_at=now)
    assert k1["source_record_id"] != k2["source_record_id"]
    assert k1["idempotency_key"] != k2["idempotency_key"]


def test_outbox_24h_decay_counts_distinct_events_not_concept_fanout():
    user = create_user(email="hardening-decay@example.com", username="hardening_decay")
    now = timezone.now()
    c1 = _make_concept("decay-c1")
    c2 = _make_concept("decay-c2")
    first_ev = LearningEvent.objects.create(
        user=user,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id=f"qa:{uuid4().hex}",
        idempotency_key=f"qa:{uuid4().hex}",
        occurred_at=now - timedelta(hours=1),
        payload={"is_correct": True, "item_key": "question:abc"},
    )
    # One event fanned out to TWO concepts -> should count as 1 prior event, NOT 2!
    for concept in (c1, c2):
        LearningEvidence.objects.create(
            user=user,
            concept=concept,
            event=first_ev,
            dimension=LearningEvidence.Dimension.UNDERSTANDING,
            evidence_kind=LearningEvidence.EvidenceKind.OBJECTIVE,
            outcome=1.0,
            weight=1.0,
            item_key="question:abc",
            session_day=first_ev.occurred_at.date(),
            occurred_at=first_ev.occurred_at,
        )

    second_ev = LearningEvent.objects.create(
        user=user,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id=f"qa:{uuid4().hex}",
        idempotency_key=f"qa:{uuid4().hex}",
        occurred_at=now,
        payload={"is_correct": True, "item_key": "question:abc"},
    )
    _, _, _, weight_repeat, _, _, _ = _evidence_spec_for_event(event=second_ev, user_id=user.pk)
    base_ev = LearningEvent.objects.create(
        user=user,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id=f"qa:{uuid4().hex}",
        idempotency_key=f"qa:{uuid4().hex}",
        occurred_at=now,
        payload={"is_correct": True, "item_key": "question:brand-new"},
    )
    _, _, _, weight_base, _, _, _ = _evidence_spec_for_event(event=base_ev, user_id=user.pk)
    # With prior_same_day == 1 (distinct events), weight is min(base, 0.25), NOT 0.0 (>= 2).
    assert weight_repeat == pytest.approx(min(weight_base, 0.25))


def test_recommendations_hide_active_snoozed_and_respond_rejects_terminal_status():
    user = create_user(email="hardening-iv@example.com", username="hardening_iv")
    c_future = _make_concept("iv-future")
    c_expired = _make_concept("iv-expired")
    now = timezone.now()
    d_future = LearningDecision.objects.create(
        user=user,
        concept=c_future,
        decision_type=LearningDecision.DecisionType.PREVENTIVE_REVIEW,
        priority_score=0.8,
    )
    d_expired = LearningDecision.objects.create(
        user=user,
        concept=c_expired,
        decision_type=LearningDecision.DecisionType.TARGETED_RECOVERY,
        priority_score=0.75,
    )
    snoozed_future = Intervention.objects.create(
        user=user,
        concept=c_future,
        decision=d_future,
        intervention_type=Intervention.InterventionType.PREVENTIVE_REVIEW,
        status=Intervention.Status.SNOOZED,
        snoozed_until=now + timedelta(hours=12),
        priority_score=0.8,
        title_en="Snoozed Future",
        title_ar="مؤجل",
    )
    snoozed_expired = Intervention.objects.create(
        user=user,
        concept=c_expired,
        decision=d_expired,
        intervention_type=Intervention.InterventionType.TARGETED_RECOVERY,
        status=Intervention.Status.SNOOZED,
        snoozed_until=now - timedelta(minutes=5),
        priority_score=0.75,
        title_en="Snoozed Expired",
        title_ar="منتهي التأجيل",
    )

    client = authenticated_client(user)
    with (
        patch("apps.intelligence.p2_views._require_premium", return_value=None),
        patch("apps.intelligence.p2_views.is_flag_enabled", return_value=True),
    ):
        resp = client.get("/api/v1/intelligence/recommendations")
    assert resp.status_code == 200
    returned_ids = {row["id"] for row in resp.json()["items"]}
    assert str(snoozed_future.pk) not in returned_ids
    assert str(snoozed_expired.pk) in returned_ids

    # Dismissing moves to terminal status; subsequent respond must raise ValueError.
    with patch(
        "apps.intelligence.decision_engine._has_premium_entitlement",
        return_value=True,
    ):
        respond_to_intervention(user=user, intervention_id=snoozed_expired.pk, action="dismiss")
        with pytest.raises(ValueError, match="Cannot modify"):
            respond_to_intervention(user=user, intervention_id=snoozed_expired.pk, action="accept")


def test_dirty_concept_queue_backoff_and_drop_after_five_failures():
    user = create_user(email="hardening-dcq@example.com", username="hardening_dcq")
    concept = _make_concept("dcq")
    row = DirtyConceptQueue.objects.create(
        user=user, concept=concept, dirty_since=timezone.now(), attempts=0
    )

    with patch(
        "apps.intelligence.decision_engine.evaluate_concept_for_user",
        side_effect=RuntimeError("boom"),
    ):
        # Attempt 1 -> locked_until set in the future with backoff, attempts=1.
        process_dirty_concepts_batch(batch_size=10, max_seconds=5.0, force=True)
        row.refresh_from_db()
        assert row.attempts == 1
        assert row.locked_until is not None and row.locked_until > timezone.now()

        # Simulate 5th failure -> row is dropped from queue instead of infinite retry loop.
        DirtyConceptQueue.objects.filter(pk=row.pk).update(attempts=4, locked_until=None)
        process_dirty_concepts_batch(batch_size=10, max_seconds=5.0, force=True)
        assert not DirtyConceptQueue.objects.filter(pk=row.pk).exists()


def test_operations_scheduler_per_job_leases_are_bounded():
    by_code = {job.code: job for job in JOBS}
    assert by_code["intelligence_outbox_fast"].lease_seconds == 60
    assert by_code["intelligence_decisions"].lease_seconds == 60
    assert by_code["intelligence_suppression_sync"].lease_seconds == 120
    assert by_code["study_plan_replan_tick"].lease_seconds == 180
    assert by_code["study_plan_ai_tick"].lease_seconds == 180
    assert by_code["written_exams"].lease_seconds == 120

    # Claiming with effective lease stores a bounded next_run_at lease window (not 7200s).
    before = timezone.now()
    claim = claim_scheduled_job(
        code="intelligence_outbox_fast",
        interval_seconds=10,
        lease_seconds=60,
        minimum_interval_seconds=5,
    )
    assert claim is not None
    state = ScheduledJobState.objects.get(code="intelligence_outbox_fast")
    assert state.status == ScheduledJobState.Status.RUNNING
    assert (state.next_run_at - before).total_seconds() <= 75


def test_written_question_rubric_validation_and_defensive_grading():
    bad_q = WrittenQuestion(
        kind=WrittenQuestion.Kind.EXPLAIN,
        prompt="Explain enamel.",
        reference_answer="Enamel is mineralized.",
        rubric=[{"label": "Missing concept and phrases"}],
    )
    with pytest.raises(DjangoValidationError):
        bad_q.clean()

    good_q = WrittenQuestion(
        kind=WrittenQuestion.Kind.EXPLAIN,
        prompt="Explain enamel.",
        reference_answer="Enamel is mineralized.",
        rubric=[{"concept": "Enamel", "phrases": ["mineralized tissue"], "weight": 10}],
    )
    good_q.clean()

    # Defensive grading handles malformed legacy rubric dicts without KeyError.
    verdicts, _, _ = grade_responses(
        ["enamel is mineralized tissue"],
        [{"concept": "Legacy", "phrases": ["mineralized tissue"]}, {"concept": "No phrases"}],
        "explain",
    )
    assert verdicts == ["supported", "uncertain"]
    assert score([{"concept": "Legacy"}, {"concept": "No phrases"}], verdicts) == 10


def test_xp_rebuild_balance_reconciles_authoritative_transactions():
    user = create_user(email="hardening-xp@example.com", username="hardening_xp")
    now = timezone.now()
    XpTransaction.objects.create(
        user=user,
        rule_code="question.correct",
        source_key=f"q:{uuid4().hex}",
        points=15,
        ranking_eligible=True,
        occurred_at=now,
    )
    XpTransaction.objects.create(
        user=user,
        rule_code="bonus.nonrank",
        source_key=f"b:{uuid4().hex}",
        points=10,
        ranking_eligible=False,
        occurred_at=now,
    )
    # Corrupt balance projection intentionally, then rebuild.
    XpBalance.objects.update_or_create(
        user=user,
        defaults={"total_points": 999, "ranking_points": 999, "transaction_count": 99},
    )
    rebuilt = rebuild_balance(user=user)
    assert rebuilt.total_points == 25
    assert rebuilt.ranking_points == 15
    assert rebuilt.transaction_count == 2
