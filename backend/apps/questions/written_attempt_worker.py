"""Durable background grading and stale-processing recovery for single-question WrittenAttempts."""

from __future__ import annotations

from contextlib import suppress
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.motivation_integrations.events import WrittenAttemptGraded
from platform_core.events.dispatcher import publish_after_commit

from .models import WrittenAttempt
from .written_grading import ProviderUnavailable, classify, score


def grade_pending_written_attempts(
    *,
    limit: int = 10,
    min_age_seconds: int = 0,
) -> int:
    """Process pending or stale-processing WrittenAttempt rows idempotently.

    Uses ``select_for_update(skip_locked=True)`` per attempt so concurrent workers
    never double-grade or block each other. Safe to run in both synchronous mode
    (reaping Gunicorn-timeout orphans with ``min_age_seconds=90``) and async mode
    (``min_age_seconds=0``).
    """
    cutoff = timezone.now() - timedelta(seconds=max(0, min_age_seconds))
    candidate_ids = list(
        WrittenAttempt.objects.filter(
            status="processing",
            created_at__lte=cutoff,
        )
        .order_by("created_at", "id")
        .values_list("id", flat=True)[: max(1, limit)]
    )
    processed = 0
    for attempt_id in candidate_ids:
        with transaction.atomic():
            attempt = (
                WrittenAttempt.objects.select_for_update(skip_locked=True)
                .filter(pk=attempt_id, status="processing")
                .first()
            )
            if attempt is None:
                continue
            snapshot = dict(attempt.snapshot)
            answer = attempt.answer
            verdicts = list(attempt.verdicts)
        with suppress(ProviderUnavailable):
            verdicts = classify(snapshot, answer, verdicts)
        with transaction.atomic():
            locked = (
                WrittenAttempt.objects.select_for_update(skip_locked=True)
                .filter(pk=attempt_id, status="processing")
                .first()
            )
            if locked is None:
                continue
            locked.verdicts = verdicts
            locked.score_tenths = score(snapshot["rubric"], verdicts)
            locked.status = "review" if "uncertain" in verdicts else "final"
            locked.save(update_fields=["verdicts", "score_tenths", "status"])
            if locked.status == "final":
                from apps.intelligence.backfill import build_written_attempt_event_kwargs
                from apps.intelligence.events import emit_learning_event

                emit_learning_event(**build_written_attempt_event_kwargs(locked))
                publish_after_commit(
                    WrittenAttemptGraded(user_id=locked.user_id, attempt_id=locked.pk)
                )
            processed += 1
    return processed
