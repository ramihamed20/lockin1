"""Durable, lease-fenced background grading for single-question WrittenAttempts.

Guarantees:
- Atomic job claiming via ``select_for_update(skip_locked=True)`` + unique
  ``claim_token`` fencing token + ``claim_expires_at`` lease.
- Zero PostgreSQL row locks held during external Cloudflare Workers AI calls.
- Stale workers whose lease expired are fenced out on save (``claim_token``
  mismatch) and cannot overwrite newer results or emit duplicate events.
- Bounded retries with exponential backoff + jitter; terminal fallback to
  ``status="review"`` on retry exhaustion or suspended user accounts.
"""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from platform_core.events import publish_after_commit

from .events import WrittenAttemptGraded
from .models import WrittenAttempt
from .written_grading import ProviderUnavailable, classify, score

DEFAULT_LEASE_SECONDS = 90
MAX_RETRIES = 3
BASE_RETRY_SECONDS = 20
MAX_RETRY_SECONDS = 300


@dataclass(frozen=True)
class ClaimedAttempt:
    attempt_id: uuid.UUID
    claim_token: uuid.UUID
    snapshot: dict[str, Any]
    answer: str
    verdicts: list[str]


def _retry_delay(retry_count: int) -> timedelta:
    base = min(MAX_RETRY_SECONDS, BASE_RETRY_SECONDS * (2 ** max(0, retry_count - 1)))
    jitter = secrets.SystemRandom().uniform(0.8, 1.2)
    return timedelta(seconds=max(5, round(base * jitter)))


def claim_next_written_attempt(
    *,
    min_age_seconds: int = 0,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    now: datetime | None = None,
) -> ClaimedAttempt | None:
    """Atomically claim one eligible processing WrittenAttempt with a unique lease."""
    ref_now = now or timezone.now()
    cutoff = ref_now - timedelta(seconds=max(0, min_age_seconds))
    with transaction.atomic():
        attempt = (
            WrittenAttempt.objects.select_for_update(skip_locked=True)
            .select_related("user")
            .filter(status="processing", created_at__lte=cutoff)
            .filter(Q(claim_expires_at__isnull=True) | Q(claim_expires_at__lte=ref_now))
            .filter(Q(next_attempt_at__isnull=True) | Q(next_attempt_at__lte=ref_now))
            .order_by("created_at", "id")
            .first()
        )
        if attempt is None:
            return None
        if not attempt.user.is_active:
            attempt.status = "review"
            attempt.claim_token = None
            attempt.claim_expires_at = None
            attempt.next_attempt_at = None
            attempt.save(
                update_fields=["status", "claim_token", "claim_expires_at", "next_attempt_at"]
            )
            return None
        token = uuid.uuid4()
        attempt.claim_token = token
        attempt.claim_expires_at = ref_now + timedelta(seconds=max(15, lease_seconds))
        attempt.save(update_fields=["claim_token", "claim_expires_at"])
        return ClaimedAttempt(
            attempt_id=attempt.pk,
            claim_token=token,
            snapshot=dict(attempt.snapshot),
            answer=attempt.answer,
            verdicts=list(attempt.verdicts),
        )


def complete_claimed_written_attempt(
    *,
    claim: ClaimedAttempt,
    verdicts: list[str],
) -> bool:
    """Persist graded verdicts only if our fencing token still owns the attempt."""
    with transaction.atomic():
        locked = (
            WrittenAttempt.objects.select_for_update()
            .filter(pk=claim.attempt_id, status="processing", claim_token=claim.claim_token)
            .first()
        )
        if locked is None:
            return False
        locked.verdicts = verdicts
        locked.score_tenths = score(claim.snapshot["rubric"], verdicts)
        locked.status = "review" if "uncertain" in verdicts else "final"
        locked.claim_token = None
        locked.claim_expires_at = None
        locked.next_attempt_at = None
        locked.save(
            update_fields=[
                "verdicts",
                "score_tenths",
                "status",
                "claim_token",
                "claim_expires_at",
                "next_attempt_at",
            ]
        )
        if locked.status == "final":
            from apps.intelligence.backfill import build_written_attempt_event_kwargs
            from apps.intelligence.events import emit_learning_event

            emit_learning_event(**build_written_attempt_event_kwargs(locked))
            publish_after_commit(
                WrittenAttemptGraded(user_id=locked.user_id, attempt_id=locked.pk)
            )
        return True


def fail_claimed_written_attempt(
    *,
    claim: ClaimedAttempt,
    now: datetime | None = None,
) -> bool:
    """Record a bounded retry with jitter or fall back to manual review on exhaustion."""
    ref_now = now or timezone.now()
    with transaction.atomic():
        locked = (
            WrittenAttempt.objects.select_for_update()
            .filter(pk=claim.attempt_id, status="processing", claim_token=claim.claim_token)
            .first()
        )
        if locked is None:
            return False
        locked.retry_count += 1
        locked.claim_token = None
        locked.claim_expires_at = None
        if locked.retry_count >= MAX_RETRIES:
            locked.status = "review"
            locked.next_attempt_at = None
        else:
            locked.next_attempt_at = ref_now + _retry_delay(locked.retry_count)
        locked.save(
            update_fields=[
                "retry_count",
                "status",
                "claim_token",
                "claim_expires_at",
                "next_attempt_at",
            ]
        )
        return True


def grade_pending_written_attempts(
    *,
    limit: int = 10,
    min_age_seconds: int = 0,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> int:
    """Claim and grade up to ``limit`` pending/stale WrittenAttempts safely."""
    processed = 0
    for _ in range(max(1, limit)):
        claim = claim_next_written_attempt(
            min_age_seconds=min_age_seconds,
            lease_seconds=lease_seconds,
        )
        if claim is None:
            break
        try:
            verdicts = classify(claim.snapshot, claim.answer, claim.verdicts)
        except ProviderUnavailable:
            fail_claimed_written_attempt(claim=claim)
            continue
        if complete_claimed_written_attempt(claim=claim, verdicts=verdicts):
            processed += 1
    return processed
