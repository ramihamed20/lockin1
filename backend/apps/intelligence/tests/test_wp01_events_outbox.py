"""WP-01 Unified LearningEvent, Transactional Outbox, Idempotency & Fast Outbox Lane tests."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.db import close_old_connections, connection
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import User
from apps.intelligence.events import EventConflictError, emit_learning_event
from apps.intelligence.flags import all_p1_flags_status, is_flag_enabled
from apps.intelligence.models import (
    LearnerConceptState,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
    ProcessedEvent,
)
from apps.intelligence.outbox import (
    DEFAULT_CONSUMER,
    outbox_observability_snapshot,
    process_outbox_batch,
    retry_dead_letter_event,
)
from apps.knowledge.graph_services import create_canonical_concept, publish_canonical_concept
from apps.system_configuration.models import ConfigurationEntry


def _set_flag(key: str, value: bool) -> None:
    ConfigurationEntry.objects.update_or_create(
        key=key,
        defaults={
            "value_type": ConfigurationEntry.ValueType.BOOLEAN,
            "value": value,
        },
    )


def _create_student(email: str = "wp01_student@example.com") -> User:
    return User.objects.create_user(
        email=email,
        password="TestPassword123!",
        full_name="WP01 Student",
        is_active=True,
    )


@pytest.mark.django_db
def test_feature_flags_default_off_and_zero_writes_when_disabled():
    """All P1 flags default OFF, and domain event emission performs zero DB writes."""
    flags = all_p1_flags_status()
    assert set(flags.keys()) == {
        "intelligence_core",
        "content_quality_quarantine",
        "history_backfill",
        "knowledge_map",
    }
    assert all(entry["raw"] is False and entry["effective"] is False for entry in flags.values())
    student = _create_student("flag_off@example.com")
    res = emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="q-disabled-1",
        idempotency_key="questions:q-disabled-1",
        payload={"was_correct": True},
    )
    assert res.status == "disabled"
    assert res.event is None
    assert LearningEvent.objects.count() == 0
    assert LearningOutboxEvent.objects.count() == 0


@pytest.mark.django_db
def test_fail_closed_flag_dependency_dag():
    """Child flags stay OFF whenever parent flags are OFF (strict fail-closed DAG)."""
    _set_flag("content_quality_quarantine", True)
    _set_flag("history_backfill", True)
    _set_flag("knowledge_map", True)
    assert is_flag_enabled("intelligence_core") is False
    assert is_flag_enabled("content_quality_quarantine") is False
    assert is_flag_enabled("history_backfill") is False
    assert is_flag_enabled("knowledge_map") is False

    _set_flag("intelligence_core", True)
    assert is_flag_enabled("intelligence_core") is True
    assert is_flag_enabled("content_quality_quarantine") is True
    assert is_flag_enabled("history_backfill") is True
    assert is_flag_enabled("knowledge_map") is True

    # Turning off content_quality_quarantine must fail-close history_backfill!
    _set_flag("content_quality_quarantine", False)
    assert is_flag_enabled("history_backfill") is False
    assert is_flag_enabled("knowledge_map") is True


@pytest.mark.django_db
def test_payload_rejects_pii_and_free_text():
    """LearningEvent payload must strictly reject raw free text and PII keys."""
    _set_flag("intelligence_core", True)
    student = _create_student("pii_reject@example.com")
    for bad_key in ("answer_text", "email", "full_name", "free_text", "prompt"):
        with pytest.raises(ValidationError):
            emit_learning_event(
                user=student,
                event_type=LearningEvent.EventType.WRITTEN_SUBMITTED,
                source_system="written",
                source_record_id=f"bad-{bad_key}",
                idempotency_key=f"written:bad:{bad_key}",
                payload={bad_key: "secret student data"},
            )
    with pytest.raises(ValidationError):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.WRITTEN_SUBMITTED,
            source_system="written",
            source_record_id="too-long",
            idempotency_key="written:too-long",
            payload={"custom_tag": "x" * 300},
        )
    assert LearningEvent.objects.count() == 0


@pytest.mark.django_db
def test_idempotent_emission_10x_and_409_digest_conflict():
    """Identical 10x emission creates exactly 1 event; altered payload raises 409 conflict."""
    _set_flag("intelligence_core", True)
    student = _create_student("idem_10x@example.com")
    admin = _create_student("idem_admin@example.com")
    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.physio.frank_starling",
        title_en="Frank-Starling Law",
        title_ar="قانون فرانك ستارلينغ",
        domain="physiology",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    first = emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="ans-10x",
        idempotency_key="questions:ans-10x",
        payload={
            "was_correct": True,
            "concept_ids": [str(concept.pk)],
            "item_key": "q:10x",
        },
    )
    assert first.status == "created"
    assert first.event is not None

    for _ in range(10):
        dup = emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id="ans-10x",
            idempotency_key="questions:ans-10x",
            payload={
                "was_correct": True,
                "concept_ids": [str(concept.pk)],
                "item_key": "q:10x",
            },
        )
        assert dup.status == "duplicate"
        assert dup.event is not None
        assert dup.event.pk == first.event.pk

    with pytest.raises(EventConflictError) as exc:
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id="ans-10x",
            idempotency_key="questions:ans-10x",
            payload={
                "was_correct": False,
                "concept_ids": [str(concept.pk)],
                "item_key": "q:10x",
            },
        )
    assert exc.value.status_code == 409

    # Processing once creates 1 ProcessedEvent & 1 LearningEvidence; replay is a no-op.
    stats1 = process_outbox_batch(batch_size=50)
    assert stats1["processed"] == 1
    assert LearningEvidence.objects.filter(user=student).count() == 1
    assert ProcessedEvent.objects.filter(consumer=DEFAULT_CONSUMER, event=first.event).count() == 1

    # Simulate redelivery -> consumer skips duplicate via ProcessedEvent.
    LearningOutboxEvent.objects.filter(event=first.event).update(
        status=LearningOutboxEvent.Status.PENDING,
        next_attempt_at=timezone.now() - timedelta(seconds=1),
    )
    stats2 = process_outbox_batch(batch_size=50)
    assert stats2["duplicates"] == 1
    assert LearningEvidence.objects.filter(user=student).count() == 1


@pytest.mark.django_db
def test_outbox_retry_backoff_dead_letter_and_operator_retry():
    """Failing outbox jobs back off, reach dead_letter, and recover on operator retry."""
    _set_flag("intelligence_core", True)
    student = _create_student("dlq_student@example.com")
    admin = _create_student("dlq_admin@example.com")
    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.biochem.glycolysis",
        title_en="Glycolysis",
        title_ar="تحلل السكر",
        domain="biochemistry",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    res = emit_learning_event(
        user=student,
        event_type=LearningEvent.EventType.QUESTION_ANSWERED,
        source_system="questions",
        source_record_id="dlq-1",
        idempotency_key="questions:dlq-1",
        payload={"was_correct": True, "concept_ids": [str(concept.pk)], "item_key": "q:dlq-1"},
    )
    assert res.event is not None
    outbox = LearningOutboxEvent.objects.get(event=res.event)
    outbox.max_attempts = 2
    outbox.save(update_fields=["max_attempts"])

    with patch(
        "apps.intelligence.outbox._project_event_locked",
        side_effect=RuntimeError("simulated transient db failure"),
    ):
        r1 = process_outbox_batch(batch_size=10)
        assert r1["retried"] == 1
        outbox.refresh_from_db()
        assert outbox.status == LearningOutboxEvent.Status.PENDING
        assert outbox.attempts == 1
        assert outbox.next_attempt_at > timezone.now()

        # Fast-forward backoff window and trigger final failure -> dead_letter
        outbox.next_attempt_at = timezone.now() - timedelta(seconds=1)
        outbox.save(update_fields=["next_attempt_at"])
        r2 = process_outbox_batch(batch_size=10)
        assert r2["dead_lettered"] == 1
        outbox.refresh_from_db()
        assert outbox.status == LearningOutboxEvent.Status.DEAD_LETTER
        assert "simulated transient db failure" in outbox.last_error

    snap = outbox_observability_snapshot()
    assert snap["counts"]["dead_letter"] >= 1

    # Operator retries dead-letter event -> succeeds cleanly now
    retried = retry_dead_letter_event(outbox_id=outbox.pk)
    assert retried.status == LearningOutboxEvent.Status.PENDING
    assert retried.attempts == 0
    r3 = process_outbox_batch(batch_size=10)
    assert r3["processed"] == 1
    outbox.refresh_from_db()
    assert outbox.status == LearningOutboxEvent.Status.DONE
    assert LearnerConceptState.objects.filter(user=student, concept=concept).exists()


@pytest.mark.django_db(transaction=True)
def test_concurrent_outbox_workers_skip_locked_zero_duplicates():
    """Concurrent PostgreSQL SKIP LOCKED workers process each event once with 0 deadlocks."""
    if connection.vendor != "postgresql":
        pytest.skip("SKIP LOCKED concurrency test requires PostgreSQL")

    _set_flag("intelligence_core", True)
    student = _create_student("skip_locked_student@example.com")
    admin = _create_student("skip_locked_admin@example.com")
    concept = create_canonical_concept(
        actor=admin,
        canonical_key="med.anatomy.brachial_plexus",
        title_en="Brachial Plexus",
        title_ar="الضفيرة العضدية",
        domain="anatomy",
    )
    publish_canonical_concept(actor=admin, concept_id=concept.pk)

    for i in range(12):
        emit_learning_event(
            user=student,
            event_type=LearningEvent.EventType.QUESTION_ANSWERED,
            source_system="questions",
            source_record_id=f"conc-{i}",
            idempotency_key=f"questions:conc-{i}",
            payload={
                "was_correct": (i % 2 == 0),
                "concept_ids": [str(concept.pk)],
                "item_key": f"q:conc:{i}",
            },
        )

    def _worker() -> dict[str, int]:
        close_old_connections()
        try:
            return process_outbox_batch(batch_size=4, max_seconds=5.0)
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: _worker(), range(4)))

    # Drain any remaining items
    process_outbox_batch(batch_size=50, max_seconds=5.0)

    assert (
        LearningOutboxEvent.objects.filter(
            user=student, status=LearningOutboxEvent.Status.DONE
        ).count()
        == 12
    )
    assert LearningEvidence.objects.filter(user=student, concept=concept).count() == 12
    assert ProcessedEvent.objects.filter(user=student, consumer=DEFAULT_CONSUMER).count() == 12
    assert sum(r["dead_lettered"] for r in results) == 0
