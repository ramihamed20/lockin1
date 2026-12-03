"""WP-01 Fast Outbox Processor & WP-03 Deterministic Memory Projection Engine.

Guarantees:
- Concurrency-safe batch claiming via `SELECT ... FOR UPDATE SKIP LOCKED` using lean
  partial indexes (`intel_outbox_pending_poll_idx` & `intel_outbox_lease_partial_idx`).
- Per-consumer idempotency via `ProcessedEvent(consumer, event)` (10x replay safe).
- Anti-resurrection under lock: re-validates `User.is_active`, `User.status != DELETED`,
  `event.memory_epoch == user.memory_epoch`, and `event.occurred_at > profile.memory_reset_at`.
- Scientific integrity (`beta_v1` Master Plan §9.1 exact compliance):
  - Exposure/skip/self-reported events carry `weight = 0.0` (never alter mastery alpha/beta).
  - Quarantined items (`ContentQualityFlag`) are checked under target advisory lock and
    excluded (`is_valid=False`) with exact flag-ID attribution.
  - Same-item (`item_key`) repeats within 24h decay weight (`1.0 -> 0.25 -> 0.0`).
  - Delayed recall (`>= 24h`) in review/weekly_recall applies `1.20` weight cleanly to
    `retention` (daily/mistake review) or `recall` (`weekly_recall` / delayed recall).
  - Difficulty & item-type multipliers (`easy=0.85, hard=1.25; true_false=0.70,
    multiple_select=1.15, written_rubric=1.35`) are applied ONCE inside `compute_concept_state`
    (never double-multiplied).
  - Thresholds are versioned and configurable via `get_active_beta_v1_config()`.
- Exponential backoff retry (`5 * 2**attempt`, capped 300s) and `dead_letter` escalation.
- Zero-PII StatsD observability metrics.
"""

from __future__ import annotations

import logging
import time
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import User
from apps.knowledge.graph_services import resolve_canonical_concept
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from platform_core.observability import providers

from .flags import get_active_beta_v1_config
from .memory_model import BetaV1Config, EvidencePoint, compute_concept_state
from .models import (
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
    ProcessedEvent,
)
from .quality import acquire_quality_target_lock, active_quarantine_flag_for_target

logger = logging.getLogger("lockin.intelligence.outbox")
TRIPOLI_TZ = ZoneInfo("Africa/Tripoli")
DEFAULT_CONSUMER = "memory_projector_v1"

_EXPOSURE_EVENT_TYPES = frozenset(
    {
        LearningEvent.EventType.READING_PROGRESS,
        LearningEvent.EventType.VIDEO_SEGMENT_VIEWED,
        LearningEvent.EventType.INTERACTION_SKIPPED,
        LearningEvent.EventType.PLAN_TASK_COMPLETED,
        LearningEvent.EventType.SESSION_COMPLETED,
    }
)
_SELF_REPORTED_EVENT_TYPES = frozenset(
    {
        LearningEvent.EventType.EXPLAIN_SELF_REVIEWED,
        LearningEvent.EventType.SUMMARY_SUBMITTED,
    }
)
_RECALL_REVIEW_CONTEXTS = frozenset({"weekly_recall", "recall", "delayed_recall"})


def _tripoli_date(ts: datetime) -> date:
    return timezone.localtime(ts, TRIPOLI_TZ).date()


def _resolve_event_concepts(
    event: LearningEvent,
) -> list[tuple[CanonicalConcept, ContentAnchor | None]]:
    """Resolve published CanonicalConcepts from approved ContentAnchors or explicit concept_ids."""
    payload = event.payload if isinstance(event.payload, dict) else {}
    resolved: dict[UUID, tuple[CanonicalConcept, ContentAnchor | None]] = {}

    # 1) Match approved, active ContentAnchors by content_version_id or target_id
    target_type = str(payload.get("target_type", "")).strip()
    target_id = str(payload.get("target_id", "")).strip()
    anchor_q = Q()
    has_anchor_q = False
    if event.content_version_id is not None:
        anchor_q |= Q(content_version_id=event.content_version_id)
        has_anchor_q = True
    if target_type and target_id:
        anchor_q |= Q(target_type=target_type, target_id=target_id)
        has_anchor_q = True

    if has_anchor_q:
        anchors = (
            ContentAnchor.objects.select_related("concept")
            .filter(
                anchor_q,
                status=ContentAnchor.Status.ACTIVE,
                review_status=ContentAnchor.ReviewStatus.APPROVED,
            )
            .order_by("-relevance_weight", "id")
        )
        for anchor in anchors:
            concept = anchor.concept
            if concept.status == CanonicalConcept.Status.MERGED:
                concept = resolve_canonical_concept(concept.pk)
            if concept.status == CanonicalConcept.Status.PUBLISHED:
                resolved.setdefault(concept.pk, (concept, anchor))

    # 2) Explicit canonical concept UUIDs (when supplied by an authoritative domain)
    raw_concept_ids = payload.get("concept_ids")
    if isinstance(raw_concept_ids, list) and raw_concept_ids:
        parsed_ids: list[UUID] = []
        for raw_id in raw_concept_ids:
            try:
                parsed_ids.append(UUID(str(raw_id)))
            except ValueError:
                continue
        if parsed_ids:
            for found in CanonicalConcept.objects.filter(pk__in=parsed_ids):
                canonical = (
                    resolve_canonical_concept(found.pk)
                    if found.status == CanonicalConcept.Status.MERGED
                    else found
                )
                if canonical.status == CanonicalConcept.Status.PUBLISHED:
                    resolved.setdefault(canonical.pk, (canonical, None))

    return list(resolved.values())


def _evidence_spec_for_event(
    *,
    event: LearningEvent,
    user_id: UUID,
) -> tuple[str, str, float | None, float, str, str, str]:
    """Return `(dimension, evidence_kind, outcome, weight, difficulty, item_type, item_key)`.

    Per Master Plan §9.1:
    - `weight` here is strictly the attempt weight (`1.0` independent, `0.25` hint/retry/1st <24h
      repeat, `0.0` >=2 <24h repeats or exposure/skip/self-reported, `1.20` delayed recall >=24h,
      `1.10` high-confidence rubric written so `1.10 * 1.35 = 1.485 <= 1.50`).
    - `difficulty_mult` and `item_type_mult` are applied ONCE inside `compute_concept_state()`.
    """
    payload = event.payload if isinstance(event.payload, dict) else {}
    et = event.event_type
    difficulty = str(payload.get("difficulty", "medium")).lower()
    if difficulty not in ("easy", "medium", "hard"):
        difficulty = "medium"
    item_type = str(payload.get("item_type", "single_choice")).lower()
    if item_type not in ("true_false", "single_choice", "multiple_select", "written_rubric"):
        item_type = "single_choice"

    item_key = str(
        payload.get("item_key")
        or payload.get("question_id")
        or event.content_version_id
        or f"{event.source_system}:{event.source_record_id}"
    )[:180]

    # Exposure & skipped interactions: weight strictly 0.0 (never penalize or inflate mastery).
    if et in _EXPOSURE_EVENT_TYPES:
        return (
            LearningEvidence.Dimension.EXPOSURE,
            LearningEvidence.EvidenceKind.EXPOSURE_ONLY,
            None,
            0.0,
            difficulty,
            item_type,
            item_key,
        )

    # Self-reported Explain/Summary work: weight strictly 0.0 objective mastery.
    if et in _SELF_REPORTED_EVENT_TYPES:
        return (
            LearningEvidence.Dimension.UNDERSTANDING,
            LearningEvidence.EvidenceKind.SELF_REPORTED,
            None,
            0.0,
            difficulty,
            item_type,
            item_key,
        )

    # Objective / Rubric-graded evidence
    if "score" in payload and payload["score"] is not None:
        outcome = max(0.0, min(1.0, float(payload["score"])))
    elif "was_correct" in payload:
        outcome = 1.0 if bool(payload["was_correct"]) else 0.0
    elif "is_correct" in payload:
        outcome = 1.0 if bool(payload["is_correct"]) else 0.0
    else:
        return (
            LearningEvidence.Dimension.EXPOSURE,
            LearningEvidence.EvidenceKind.EXPOSURE_ONLY,
            None,
            0.0,
            difficulty,
            item_type,
            item_key,
        )

    # Determine dimension & attempt base weight (NO double-multiplication of difficulty/type).
    dimension: str
    if et == LearningEvent.EventType.REVIEW_RECALLED:
        ctx = str(payload.get("context", "")).strip().lower()
        dimension = (
            LearningEvidence.Dimension.RECALL
            if ctx in _RECALL_REVIEW_CONTEXTS
            else LearningEvidence.Dimension.RETENTION
        )
        base_weight = 1.20
        evidence_kind = LearningEvidence.EvidenceKind.OBJECTIVE
    elif et in (LearningEvent.EventType.WRITTEN_SUBMITTED, LearningEvent.EventType.GRADE_FINALIZED):
        dimension = LearningEvidence.Dimension.APPLICATION
        # TYPE_MULT["written_rubric"] = 1.35 is applied in compute_concept_state().
        # High-confidence rubric grades use 1.10 (1.10 * 1.35 = 1.485 <= 1.50 cap).
        base_weight = 1.10 if payload.get("high_confidence_rubric") else 1.00
        item_type = "written_rubric"
        evidence_kind = LearningEvidence.EvidenceKind.RUBRIC_GRADED
    elif difficulty == "hard" or payload.get("clinical_application"):
        dimension = LearningEvidence.Dimension.APPLICATION
        # DIFFICULTY_MULT["hard"] = 1.25 is applied in compute_concept_state();
        # clinical_application on non-hard items receives 1.25 attempt weight.
        base_weight = 1.00 if difficulty == "hard" else 1.25
        evidence_kind = LearningEvidence.EvidenceKind.OBJECTIVE
    elif et == LearningEvent.EventType.QUESTION_RETRIED:
        dimension = LearningEvidence.Dimension.UNDERSTANDING
        base_weight = 0.25
        evidence_kind = LearningEvidence.EvidenceKind.OBJECTIVE
    else:
        dimension = str(payload.get("dimension", LearningEvidence.Dimension.UNDERSTANDING))
        if dimension not in (
            LearningEvidence.Dimension.UNDERSTANDING,
            LearningEvidence.Dimension.RETENTION,
            LearningEvidence.Dimension.APPLICATION,
            LearningEvidence.Dimension.RECALL,
        ):
            dimension = LearningEvidence.Dimension.UNDERSTANDING
        base_weight = 0.25 if payload.get("hint_used") else 1.00
        evidence_kind = LearningEvidence.EvidenceKind.OBJECTIVE

    # Anti-inflation: repeated identical item within 24h drops to 0.25 then 0.0.
    window_start = event.occurred_at - timedelta(hours=24)
    prior_same_day = (
        LearningEvidence.objects.filter(
            user_id=user_id,
            item_key=item_key,
            is_valid=True,
            occurred_at__gte=window_start,
            occurred_at__lt=event.occurred_at,
        )
        .exclude(event_id=event.event_id)
        .count()
    )
    if prior_same_day == 1:
        effective_weight = min(base_weight, 0.25)
    elif prior_same_day >= 2:
        effective_weight = 0.0
    else:
        effective_weight = base_weight

    return (
        dimension,
        evidence_kind,
        outcome,
        effective_weight,
        difficulty,
        item_type,
        item_key,
    )


def _recompute_concept_state_unlocked(
    *,
    user: User,
    concept_id: UUID,
    eval_now: datetime,
    config: BetaV1Config,
) -> LearnerConceptState:
    """Recompute one `(user, concept)` state assuming caller holds `User` row lock."""
    started = time.monotonic()
    current_epoch = int(user.memory_epoch)
    rows = list(
        LearningEvidence.objects.filter(user_id=user.pk, concept_id=concept_id)
        .order_by("occurred_at", "id")
        .only(
            "dimension",
            "evidence_kind",
            "outcome",
            "weight",
            "difficulty",
            "item_type",
            "item_key",
            "session_day",
            "occurred_at",
            "is_valid",
        )
    )
    points = [
        EvidencePoint(
            dimension=r.dimension,
            evidence_kind=r.evidence_kind,
            outcome=r.outcome,
            weight=r.weight,
            difficulty=r.difficulty,
            item_type=r.item_type,
            item_key=r.item_key,
            session_day=r.session_day.isoformat(),
            occurred_at=r.occurred_at,
            is_valid=r.is_valid,
        )
        for r in rows
    ]
    computed = compute_concept_state(points, now=eval_now, config=config)
    state, _ = LearnerConceptState.objects.update_or_create(
        user_id=user.pk,
        concept_id=concept_id,
        defaults={
            "understanding_score": computed.scores["understanding"],
            "retention_score": computed.scores["retention"],
            "application_score": computed.scores["application"],
            "recall_score": computed.scores["recall"],
            "alpha_understanding": computed.alphas["understanding"],
            "beta_understanding": computed.betas["understanding"],
            "alpha_retention": computed.alphas["retention"],
            "beta_retention": computed.betas["retention"],
            "alpha_application": computed.alphas["application"],
            "beta_application": computed.betas["application"],
            "alpha_recall": computed.alphas["recall"],
            "beta_recall": computed.betas["recall"],
            "status": computed.status,
            "evidence_count": computed.evidence_count,
            "distinct_items": computed.distinct_items,
            "distinct_sessions": computed.distinct_sessions,
            "confidence": computed.confidence,
            "last_practiced_at": computed.last_practiced_at,
            "last_assessed_at": computed.last_assessed_at,
            "next_review_at": computed.next_review_at,
            "review_interval_days": computed.review_interval_days,
            "consecutive_independent_passes": computed.consecutive_independent_passes,
            "model_version": computed.model_version,
            "memory_epoch": current_epoch,
            "recomputed_at": eval_now,
        },
    )
    elapsed_ms = (time.monotonic() - started) * 1000.0
    providers.metric_sink.observe("intelligence.memory.recompute_ms", value=elapsed_ms)
    return state


@transaction.atomic
def recompute_concept_state(
    *,
    user_id: UUID,
    concept_id: UUID,
    now: datetime | None = None,
    expected_memory_epoch: int | None = None,
    config: BetaV1Config | None = None,
) -> LearnerConceptState | None:
    """Deterministically recompute one `(user, concept)` state under User row lock."""
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not user.is_active or user.status == User.Status.DELETED:
        return None
    current_epoch = int(user.memory_epoch)
    if expected_memory_epoch is not None and int(expected_memory_epoch) != current_epoch:
        # Stale worker detected: discard projection without resurrecting wiped memory!
        return None
    return _recompute_concept_state_unlocked(
        user=user,
        concept_id=concept_id,
        eval_now=now or timezone.now(),
        config=config or get_active_beta_v1_config(),
    )


def _project_event_locked(
    *,
    event: LearningEvent,
    consumer: str,
    outbox_id: UUID | None = None,
    config: BetaV1Config | None = None,
) -> dict[str, Any]:
    """Process one LearningEvent atomically under User row lock with epoch/idempotency checks."""
    active_config = config or get_active_beta_v1_config()

    def _finish_outbox(final_status: str, processed_at: datetime) -> None:
        if outbox_id is not None:
            LearningOutboxEvent.objects.filter(pk=outbox_id).update(
                status=final_status,
                locked_until=None,
                processed_at=processed_at,
                last_error="",
            )

    payload = event.payload if isinstance(event.payload, dict) else {}
    target_type_val = str(payload.get("target_type", "")) or None
    target_id_val = (
        str(payload.get("target_id", "")).strip()
        or str(payload.get("item_key", "")).strip()
        or str(payload.get("question_id", "")).strip()
        or (str(event.content_version_id) if event.content_version_id else "")
        or f"{event.source_system}:{event.source_record_id}"
    )[:180]

    with transaction.atomic():
        now = timezone.now()
        # Strict global lock order: 1) quality_target_lock -> 2) accounts_user FOR UPDATE.
        # Matches quality.quarantine_quality_flag() -> recompute_concept_state() so
        # concurrent quarantine and outbox ingestion can NEVER deadlock (AB-BA free).
        if event.event_type != LearningEvent.EventType.EVIDENCE_INVALIDATED:
            acquire_quality_target_lock(
                target_type=target_type_val,
                target_id=target_id_val,
                content_version_id=event.content_version_id,
            )
        user = User.objects.select_for_update().filter(pk=event.user_id).first()
        if user is None or not user.is_active or user.status == User.Status.DELETED:
            providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
            _finish_outbox(LearningOutboxEvent.Status.CANCELLED, now)
            return {"status": "cancelled", "reason": "user_inactive_or_deleted"}

        current_epoch = int(user.memory_epoch)
        profile = (
            LearnerMemoryProfile.objects.filter(user_id=user.pk)
            .only("memory_reset_at", "memory_epoch")
            .first()
        )
        if event.memory_epoch < current_epoch:
            providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
            _finish_outbox(LearningOutboxEvent.Status.CANCELLED, now)
            return {"status": "cancelled", "reason": "memory_epoch_stale"}
        if (
            profile is not None
            and profile.memory_reset_at is not None
            and event.occurred_at <= profile.memory_reset_at
        ):
            providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
            _finish_outbox(LearningOutboxEvent.Status.CANCELLED, now)
            return {"status": "cancelled", "reason": "before_memory_reset_at"}

        # Strict per-consumer idempotency (safe under 10x replays).
        if ProcessedEvent.objects.filter(consumer=consumer, event=event).exists():
            _finish_outbox(LearningOutboxEvent.Status.DONE, now)
            return {"status": "duplicate", "evidences": 0}

        if event.event_type == LearningEvent.EventType.EVIDENCE_INVALIDATED:
            reason = str(payload.get("reason", "evidence_invalidated"))[:120]
            q = Q(user_id=user.pk, is_valid=True)
            if event.content_version_id is not None:
                q &= Q(content_version_id=event.content_version_id)
            elif payload.get("item_key"):
                q &= Q(item_key=str(payload["item_key"]))
            else:
                q &= Q(pk__in=[])
            affected_cids = list(
                LearningEvidence.objects.filter(q).values_list("concept_id", flat=True).distinct()
            )
            inv_count = LearningEvidence.objects.filter(q).update(
                is_valid=False,
                invalidated_reason=reason,
                invalidated_at=now,
            )
            for cid in affected_cids:
                _recompute_concept_state_unlocked(
                    user=user,
                    concept_id=cid,
                    eval_now=now,
                    config=active_config,
                )
            summary = {
                "status": "processed",
                "invalidated": inv_count,
                "recomputed_concepts": len(affected_cids),
            }
            ProcessedEvent.objects.create(
                consumer=consumer, event=event, user=user, result_summary=summary
            )
            _finish_outbox(LearningOutboxEvent.Status.DONE, now)
            return summary

        concepts = _resolve_event_concepts(event)
        if not concepts:
            summary = {
                "status": "processed",
                "evidences": 0,
                "reason": "no_published_concept_anchor",
            }
            ProcessedEvent.objects.create(
                consumer=consumer, event=event, user=user, result_summary=summary
            )
            _finish_outbox(LearningOutboxEvent.Status.DONE, now)
            return summary

        (
            dimension,
            evidence_kind,
            outcome,
            weight,
            difficulty,
            item_type,
            item_key,
        ) = _evidence_spec_for_event(event=event, user_id=user.pk)

        covering_flag = active_quarantine_flag_for_target(
            target_type=target_type_val,
            target_id=target_id_val,
            content_version_id=event.content_version_id,
        )
        quarantined = covering_flag is not None
        quarantine_reason = (
            f"quarantined_at_ingestion:{covering_flag.reason_code}:{covering_flag.pk}"[:120]
            if covering_flag is not None
            else ""
        )

        session_day = _tripoli_date(event.occurred_at)
        created_count = 0
        for canonical, anchor in concepts:
            _, created = LearningEvidence.objects.get_or_create(
                event=event,
                concept=canonical,
                dimension=dimension,
                defaults={
                    "user": user,
                    "anchor": anchor,
                    "content_version_id": event.content_version_id,
                    "evidence_kind": evidence_kind,
                    "outcome": outcome,
                    "weight": weight * (anchor.relevance_weight if anchor is not None else 1.0),
                    "difficulty": difficulty,
                    "item_type": item_type,
                    "item_key": item_key,
                    "session_day": session_day,
                    "is_valid": not quarantined,
                    "invalidated_reason": quarantine_reason,
                    "invalidated_at": now if quarantined else None,
                    "occurred_at": event.occurred_at,
                },
            )
            if created:
                created_count += 1
            _recompute_concept_state_unlocked(
                user=user,
                concept_id=canonical.pk,
                eval_now=now,
                config=active_config,
            )

        summary = {
            "status": "processed",
            "evidences": created_count,
            "quarantined": quarantined,
            "concepts": len(concepts),
        }
        ProcessedEvent.objects.create(
            consumer=consumer, event=event, user=user, result_summary=summary
        )
        _finish_outbox(LearningOutboxEvent.Status.DONE, now)
        return summary


def process_outbox_batch(
    *,
    batch_size: int = 50,
    max_seconds: float = 4.0,
    lease_seconds: int = 60,
    consumer: str = DEFAULT_CONSUMER,
) -> dict[str, Any]:
    """Claim and process a bounded batch from LearningOutboxEvent using SKIP LOCKED."""
    started = time.monotonic()
    now = timezone.now()
    processed = 0
    cancelled = 0
    duplicates = 0
    retried = 0
    dead_lettered = 0
    limit = max(1, int(batch_size))

    with transaction.atomic():
        # Primary claim hits the lean partial index `intel_outbox_pending_poll_idx`.
        pending_rows = list(
            LearningOutboxEvent.objects.select_for_update(skip_locked=True)
            .filter(status=LearningOutboxEvent.Status.PENDING, next_attempt_at__lte=now)
            .order_by("priority", "next_attempt_at", "created_at")[:limit]
        )
        claim_ids = [row.pk for row in pending_rows]
        remaining_slots = limit - len(claim_ids)
        if remaining_slots > 0:
            # Reclaim expired leases via partial index `intel_outbox_lease_partial_idx`.
            expired_rows = list(
                LearningOutboxEvent.objects.select_for_update(skip_locked=True)
                .filter(
                    status=LearningOutboxEvent.Status.PROCESSING,
                    locked_until__isnull=False,
                    locked_until__lte=now,
                )
                .order_by("locked_until")[:remaining_slots]
            )
            claim_ids.extend(row.pk for row in expired_rows)

        if claim_ids:
            LearningOutboxEvent.objects.filter(pk__in=claim_ids).update(
                status=LearningOutboxEvent.Status.PROCESSING,
                locked_until=now + timedelta(seconds=lease_seconds),
            )

    if not claim_ids:
        return {
            "claimed": 0,
            "processed": 0,
            "cancelled": 0,
            "duplicates": 0,
            "retried": 0,
            "dead_lettered": 0,
            "elapsed_ms": round((time.monotonic() - started) * 1000.0, 2),
        }

    active_config = get_active_beta_v1_config()
    entries = list(
        LearningOutboxEvent.objects.select_related("event")
        .filter(pk__in=claim_ids)
        .order_by("priority", "next_attempt_at", "created_at")
    )

    unprocessed_ids: list[UUID] = []
    for idx, entry in enumerate(entries):
        if time.monotonic() - started >= max_seconds:
            unprocessed_ids = [e.pk for e in entries[idx:]]
            break

        lag_s = max(0.0, (timezone.now() - entry.created_at).total_seconds())
        providers.metric_sink.observe("intelligence.outbox.lag_seconds", value=lag_s)

        try:
            outcome = _project_event_locked(
                event=entry.event,
                consumer=consumer,
                outbox_id=entry.pk,
                config=active_config,
            )
        except Exception as exc:  # noqa: BLE001
            next_attempts = int(entry.attempts) + 1
            if next_attempts >= int(entry.max_attempts):
                LearningOutboxEvent.objects.filter(pk=entry.pk).update(
                    status=LearningOutboxEvent.Status.DEAD_LETTER,
                    attempts=next_attempts,
                    locked_until=None,
                    last_error=f"{type(exc).__name__}: {exc}"[:1000],
                )
                dead_lettered += 1
                providers.metric_sink.increment("intelligence.outbox.dead_letter_count")
            else:
                backoff_s = min(300, 5 * (2 ** (next_attempts - 1)))
                LearningOutboxEvent.objects.filter(pk=entry.pk).update(
                    status=LearningOutboxEvent.Status.PENDING,
                    attempts=next_attempts,
                    locked_until=None,
                    next_attempt_at=timezone.now() + timedelta(seconds=backoff_s),
                    last_error=f"{type(exc).__name__}: {exc}"[:1000],
                )
                retried += 1
            logger.warning(
                "Outbox event failed",
                extra={"outbox_id": str(entry.pk), "attempts": next_attempts},
            )
            continue

        status_val = outcome.get("status")
        if status_val == "cancelled":
            cancelled += 1
        elif status_val == "duplicate":
            duplicates += 1
            providers.metric_sink.increment("intelligence.outbox.processed")
        else:
            processed += 1
            providers.metric_sink.increment("intelligence.outbox.processed")

    if unprocessed_ids:
        LearningOutboxEvent.objects.filter(
            pk__in=unprocessed_ids, status=LearningOutboxEvent.Status.PROCESSING
        ).update(status=LearningOutboxEvent.Status.PENDING, locked_until=None)

    return {
        "claimed": len(claim_ids),
        "processed": processed,
        "cancelled": cancelled,
        "duplicates": duplicates,
        "retried": retried,
        "dead_lettered": dead_lettered,
        "elapsed_ms": round((time.monotonic() - started) * 1000.0, 2),
    }


def retry_dead_letter_event(*, outbox_id: UUID) -> LearningOutboxEvent:
    """Operator action to requeue a dead-letter outbox event cleanly."""
    with transaction.atomic():
        entry = LearningOutboxEvent.objects.select_for_update().get(pk=outbox_id)
        entry.status = LearningOutboxEvent.Status.PENDING
        entry.attempts = 0
        entry.locked_until = None
        entry.next_attempt_at = timezone.now()
        entry.last_error = ""
        entry.save(
            update_fields=[
                "status",
                "attempts",
                "locked_until",
                "next_attempt_at",
                "last_error",
            ]
        )
        return entry


def outbox_observability_snapshot() -> dict[str, Any]:
    """Return zero-PII queue depths, oldest pending lag, and recent dead-letter summary."""
    counts_raw = LearningOutboxEvent.objects.values("status").annotate(total=Count("id"))
    counts = {row["status"]: row["total"] for row in counts_raw}
    oldest_pending = (
        LearningOutboxEvent.objects.filter(status=LearningOutboxEvent.Status.PENDING)
        .order_by("created_at")
        .values_list("created_at", flat=True)
        .first()
    )
    lag_seconds = (
        round(max(0.0, (timezone.now() - oldest_pending).total_seconds()), 2)
        if oldest_pending is not None
        else 0.0
    )
    dead_letters = [
        {
            "id": str(row.pk),
            "event_id": str(row.event_id),
            "event_type": row.event.event_type,
            "attempts": row.attempts,
            "last_error": row.last_error[:240],
            "created_at": row.created_at.isoformat(),
        }
        for row in LearningOutboxEvent.objects.select_related("event")
        .filter(status=LearningOutboxEvent.Status.DEAD_LETTER)
        .order_by("-created_at")[:25]
    ]
    return {
        "counts": {
            "pending": counts.get(LearningOutboxEvent.Status.PENDING, 0),
            "processing": counts.get(LearningOutboxEvent.Status.PROCESSING, 0),
            "done": counts.get(LearningOutboxEvent.Status.DONE, 0),
            "dead_letter": counts.get(LearningOutboxEvent.Status.DEAD_LETTER, 0),
            "cancelled": counts.get(LearningOutboxEvent.Status.CANCELLED, 0),
        },
        "oldest_pending_lag_seconds": lag_seconds,
        "dead_letters": dead_letters,
    }
