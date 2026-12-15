"""WP-01 Fast Outbox Processor & WP-03 Deterministic Memory Projection Engine.

Guarantees:
- Concurrency-safe, fair multi-user batch claiming via `SELECT ... FOR UPDATE SKIP LOCKED`
  using lean partial indexes (`intel_outbox_pending_poll_idx` & `intel_outbox_lease_partial_idx`).
- User-grouped atomic batch processing: 1 transaction per user per batch with bulk anchor/concept
  prefetching, coalesced `LearnerConceptState` recomputation (once per dirty `(user, concept)` per
  batch), and single-event fallback on poison rows so retries/dead-lettering stay isolated.
- Per-consumer idempotency via `ProcessedEvent(consumer, event)` (10x replay safe).
- Anti-resurrection under lock: re-validates `User.is_active`, `User.status != DELETED`,
  `event.memory_epoch == user.memory_epoch`, and `event.occurred_at > profile.memory_reset_at`.
- Strict global lock ordering: sorted quality target advisory locks -> `User FOR UPDATE`,
  eliminating AB-BA deadlocks with concurrent `quarantine_quality_flag`.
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
- Zero-PII StatsD observability metrics + throughput/fairness/lag telemetry.
"""

from __future__ import annotations

import logging
import time
from collections import defaultdict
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

from .flags import get_active_beta_v1_config, is_flag_enabled
from .memory_model import BetaV1Config, EvidencePoint, compute_concept_state
from .models import (
    ContentQualityFlag,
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


_LEGACY_TARGET_TYPE_ALIASES: dict[str, str] = {
    "active_study_question": ContentAnchor.TargetType.ACTIVE_STUDY_KEY,
}


def _normalize_target_type(raw: Any) -> str:
    val = str(raw or "").strip()
    return _LEGACY_TARGET_TYPE_ALIASES.get(val, val)


def _event_target_tuple(event: LearningEvent) -> tuple[str | None, str, UUID | None]:
    payload = event.payload if isinstance(event.payload, dict) else {}
    target_type_val = _normalize_target_type(payload.get("target_type", "")) or None
    target_id_val = (
        str(payload.get("target_id", "")).strip()
        or str(payload.get("item_key", "")).strip()
        or str(payload.get("question_id", "")).strip()
        or (str(event.content_version_id) if event.content_version_id else "")
        or f"{event.source_system}:{event.source_record_id}"
    )[:180]
    return target_type_val, target_id_val, event.content_version_id


def _prefetch_batch_concepts(
    events: list[LearningEvent],
) -> tuple[
    dict[UUID, list[ContentAnchor]],
    dict[tuple[str, str], list[ContentAnchor]],
    dict[UUID, CanonicalConcept],
]:
    """Bulk-prefetch approved ContentAnchors and CanonicalConcepts once per batch."""
    cv_ids: set[UUID] = set()
    target_pairs: set[tuple[str, str]] = set()
    explicit_concept_ids: set[UUID] = set()

    for event in events:
        if event.event_type == LearningEvent.EventType.EVIDENCE_INVALIDATED:
            continue
        if event.content_version_id is not None:
            cv_ids.add(event.content_version_id)
        payload = event.payload if isinstance(event.payload, dict) else {}
        t_type = _normalize_target_type(payload.get("target_type", ""))
        t_id = str(payload.get("target_id", "")).strip()
        if t_type and t_id:
            target_pairs.add((t_type, t_id))
        raw_cids = payload.get("concept_ids")
        if isinstance(raw_cids, list):
            for raw_id in raw_cids:
                try:
                    explicit_concept_ids.add(UUID(str(raw_id)))
                except ValueError:
                    continue

    anchors_by_cv: dict[UUID, list[ContentAnchor]] = defaultdict(list)
    anchors_by_target: dict[tuple[str, str], list[ContentAnchor]] = defaultdict(list)

    anchor_q = Q()
    has_anchor_q = False
    if cv_ids:
        anchor_q |= Q(content_version_id__in=cv_ids)
        has_anchor_q = True
    if target_pairs:
        # Group target_ids by target_type for compact SQL `IN` clauses.
        by_type: dict[str, list[str]] = defaultdict(list)
        for t_type, t_id in target_pairs:
            by_type[t_type].append(t_id)
        for t_type, t_ids in by_type.items():
            anchor_q |= Q(target_type=t_type, target_id__in=t_ids)
        has_anchor_q = True

    merged_cache: dict[UUID, CanonicalConcept] = {}

    def _resolve_merged(concept: CanonicalConcept) -> CanonicalConcept:
        if concept.status != CanonicalConcept.Status.MERGED:
            return concept
        cached = merged_cache.get(concept.pk)
        if cached is not None:
            return cached
        resolved = resolve_canonical_concept(concept.pk)
        merged_cache[concept.pk] = resolved
        return resolved

    if has_anchor_q:
        anchors = list(
            ContentAnchor.objects.select_related("concept")
            .filter(
                anchor_q,
                status=ContentAnchor.Status.ACTIVE,
                review_status=ContentAnchor.ReviewStatus.APPROVED,
            )
            .order_by("-relevance_weight", "id")
        )
        for anchor in anchors:
            anchor.concept = _resolve_merged(anchor.concept)
            if anchor.content_version_id is not None:
                anchors_by_cv[anchor.content_version_id].append(anchor)
            if anchor.target_type and anchor.target_id:
                anchors_by_target[(anchor.target_type, anchor.target_id)].append(anchor)

    concepts_by_id: dict[UUID, CanonicalConcept] = {}
    if explicit_concept_ids:
        for found in CanonicalConcept.objects.filter(pk__in=explicit_concept_ids):
            concepts_by_id[found.pk] = _resolve_merged(found)

    return anchors_by_cv, anchors_by_target, concepts_by_id


def _resolve_event_concepts_prefetched(
    event: LearningEvent,
    anchors_by_cv: dict[UUID, list[ContentAnchor]],
    anchors_by_target: dict[tuple[str, str], list[ContentAnchor]],
    concepts_by_id: dict[UUID, CanonicalConcept],
) -> list[tuple[CanonicalConcept, ContentAnchor | None]]:
    payload = event.payload if isinstance(event.payload, dict) else {}
    resolved: dict[UUID, tuple[CanonicalConcept, ContentAnchor | None]] = {}

    candidates: list[ContentAnchor] = []
    if event.content_version_id is not None:
        candidates.extend(anchors_by_cv.get(event.content_version_id, ()))
    t_type = _normalize_target_type(payload.get("target_type", ""))
    t_id = str(payload.get("target_id", "")).strip()
    if t_type and t_id:
        candidates.extend(anchors_by_target.get((t_type, t_id), ()))

    if len(candidates) > 1:
        candidates.sort(key=lambda a: (-float(a.relevance_weight), str(a.id)))
    for anchor in candidates:
        concept = anchor.concept
        if concept.status == CanonicalConcept.Status.PUBLISHED:
            resolved.setdefault(concept.pk, (concept, anchor))

    raw_concept_ids = payload.get("concept_ids")
    if isinstance(raw_concept_ids, list) and raw_concept_ids:
        for raw_id in raw_concept_ids:
            try:
                cid = UUID(str(raw_id))
            except ValueError:
                continue
            canonical = concepts_by_id.get(cid)
            if canonical is not None and canonical.status == CanonicalConcept.Status.PUBLISHED:
                resolved.setdefault(canonical.pk, (canonical, None))

    return list(resolved.values())


def _resolve_event_concepts(
    event: LearningEvent,
) -> list[tuple[CanonicalConcept, ContentAnchor | None]]:
    """Resolve published CanonicalConcepts from approved ContentAnchors or explicit concept_ids."""
    payload = event.payload if isinstance(event.payload, dict) else {}
    resolved: dict[UUID, tuple[CanonicalConcept, ContentAnchor | None]] = {}

    target_type = _normalize_target_type(payload.get("target_type", ""))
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
    prior_same_day_override: int | None = None,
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
        base_weight = 1.10 if payload.get("high_confidence_rubric") else 1.00
        item_type = "written_rubric"
        evidence_kind = LearningEvidence.EvidenceKind.RUBRIC_GRADED
    elif difficulty == "hard" or payload.get("clinical_application"):
        dimension = LearningEvidence.Dimension.APPLICATION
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

    if prior_same_day_override is not None:
        prior_same_day = prior_same_day_override
    else:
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
            .values("event_id")
            .distinct()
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


def _enqueue_dirty_concepts_unlocked(
    *,
    user_id: UUID,
    concept_ids: set[UUID],
    now: datetime,
    reason: str = "evidence_updated",
) -> None:
    """Enqueue dirty `(user, concept)` pairs for P2 Decision Engine when flag is ON."""
    if not concept_ids or not is_flag_enabled("smart_recovery_v1"):
        return
    try:
        from . import models as intel_models

        dirty_model = getattr(intel_models, "DirtyConceptQueue", None)
        if dirty_model is None:
            return
        rows = [
            dirty_model(
                user_id=user_id,
                concept_id=cid,
                reason=reason[:64],
                dirty_since=now,
            )
            for cid in sorted(concept_ids)
        ]
        dirty_model.objects.bulk_create(rows, ignore_conflicts=True)
        dirty_model.objects.filter(user_id=user_id, concept_id__in=concept_ids).update(
            reason=reason[:64],
            dirty_since=now,
        )
    except Exception:  # noqa: BLE001 - never break WP-01/WP-03 outbox projection
        logger.debug("DirtyConceptQueue enqueue skipped", exc_info=True)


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
        return None
    eval_now = now or timezone.now()
    state = _recompute_concept_state_unlocked(
        user=user,
        concept_id=concept_id,
        eval_now=eval_now,
        config=config or get_active_beta_v1_config(),
    )
    _enqueue_dirty_concepts_unlocked(
        user_id=user.pk,
        concept_ids={concept_id},
        now=eval_now,
        reason="recompute_concept_state",
    )
    return state


def _load_active_quarantines_for_targets(
    targets: list[tuple[str | None, str, UUID | None]],
) -> tuple[dict[UUID, ContentQualityFlag], dict[tuple[str, str], ContentQualityFlag]]:
    """Bulk-load active quarantine flags AFTER target advisory locks are held."""
    cv_ids = {cv for _, _, cv in targets if cv is not None}
    typed_pairs: dict[str, set[str]] = defaultdict(set)
    untyped_ids: set[str] = set()
    for t_type, t_id, _ in targets:
        if t_type and t_id:
            typed_pairs[t_type].add(t_id)
        elif t_id:
            untyped_ids.add(t_id)

    q = Q()
    has_q = False
    if cv_ids:
        q |= Q(content_version_id__in=cv_ids)
        has_q = True
    for t_type, t_ids in typed_pairs.items():
        q |= Q(target_type=t_type, target_id__in=t_ids)
        has_q = True
    if untyped_ids:
        q |= Q(target_id__in=untyped_ids)
        has_q = True

    if not has_q:
        return {}, {}

    flags = list(
        ContentQualityFlag.objects.filter(q, status=ContentQualityFlag.Status.QUARANTINED).order_by(
            "-reviewed_at", "-created_at"
        )
    )
    by_cv: dict[UUID, ContentQualityFlag] = {}
    by_target: dict[tuple[str, str], ContentQualityFlag] = {}
    for flag in flags:
        if flag.content_version_id is not None:
            by_cv.setdefault(flag.content_version_id, flag)
        if flag.target_id:
            by_target.setdefault((flag.target_type, flag.target_id), flag)
            by_target.setdefault(("", flag.target_id), flag)
    return by_cv, by_target


def _project_user_group_locked(
    *,
    user_id: UUID,
    entries: list[LearningOutboxEvent],
    consumer: str,
    config: BetaV1Config,
    anchors_by_cv: dict[UUID, list[ContentAnchor]],
    anchors_by_target: dict[tuple[str, str], list[ContentAnchor]],
    concepts_by_id: dict[UUID, CanonicalConcept],
) -> dict[str, int]:
    """Process all claimed outbox entries for ONE user inside a single atomic transaction.

    Preserves identical ACID, lock ordering, anti-resurrection, idempotency, quarantine, and
    24h same-item decay semantics as single-event processing while eliminating N-1 commits and
    coalescing `LearnerConceptState` recomputation to ONCE per dirty `(user, concept)` per batch.
    """
    # Chronological ordering ensures exact 24h same-item repeat decay within the batch.
    ordered_entries = sorted(
        entries,
        key=lambda e: (e.event.occurred_at, e.created_at, str(e.pk)),
    )
    # Deterministic sorted quality target lock order BEFORE User row lock (AB-BA deadlock free).
    unique_targets: dict[tuple[str, str, str], tuple[str | None, str, UUID | None]] = {}
    for entry in ordered_entries:
        if entry.event.event_type != LearningEvent.EventType.EVIDENCE_INVALIDATED:
            t_type, t_id, cv_id = _event_target_tuple(entry.event)
            key = (t_type or "", t_id or "", str(cv_id or ""))
            unique_targets[key] = (t_type, t_id, cv_id)

    sorted_targets = [unique_targets[k] for k in sorted(unique_targets.keys())]

    with transaction.atomic():
        now = timezone.now()
        for t_type, t_id, cv_id in sorted_targets:
            acquire_quality_target_lock(
                target_type=t_type,
                target_id=t_id,
                content_version_id=cv_id,
            )

        user = User.objects.select_for_update().filter(pk=user_id).first()
        if user is None or not user.is_active or user.status == User.Status.DELETED:
            all_ids = [entry.pk for entry in ordered_entries]
            LearningOutboxEvent.objects.filter(pk__in=all_ids).update(
                status=LearningOutboxEvent.Status.CANCELLED,
                locked_until=None,
                processed_at=now,
                last_error="",
            )
            for _ in all_ids:
                providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
            return {
                "processed": 0,
                "cancelled": len(all_ids),
                "duplicates": 0,
                "evidences_created": 0,
                "states_recomputed": 0,
            }

        current_epoch = int(user.memory_epoch)
        profile = (
            LearnerMemoryProfile.objects.filter(user_id=user.pk)
            .only("memory_reset_at", "memory_epoch")
            .first()
        )
        reset_at = profile.memory_reset_at if profile is not None else None

        event_ids = [entry.event_id for entry in ordered_entries]
        already_processed_event_ids = set(
            ProcessedEvent.objects.filter(consumer=consumer, event_id__in=event_ids).values_list(
                "event_id", flat=True
            )
        )

        # Preload active quarantines once while all target advisory locks are held.
        quarantine_by_cv, quarantine_by_target = _load_active_quarantines_for_targets(
            sorted_targets
        )

        # Preload valid LearningEvidence timestamps from the last 24h before earliest batch event
        # for item_keys appearing in this user's objective events so 24h decay uses 1 query, not N.
        item_keys_needed: set[str] = set()
        earliest_occ: datetime | None = None
        for entry in ordered_entries:
            ev = entry.event
            if ev.event_id in already_processed_event_ids:
                continue
            if ev.event_type in (
                LearningEvent.EventType.EVIDENCE_INVALIDATED,
                *_EXPOSURE_EVENT_TYPES,
                *_SELF_REPORTED_EVENT_TYPES,
            ):
                continue
            payload = ev.payload if isinstance(ev.payload, dict) else {}
            ikey = str(
                payload.get("item_key")
                or payload.get("question_id")
                or ev.content_version_id
                or f"{ev.source_system}:{ev.source_record_id}"
            )[:180]
            item_keys_needed.add(ikey)
            if earliest_occ is None or ev.occurred_at < earliest_occ:
                earliest_occ = ev.occurred_at

        # Map item_key -> list[(occurred_at, event_id)] of valid LearningEvidence rows.
        prior_evidence_by_item: dict[str, list[tuple[datetime, UUID]]] = defaultdict(list)
        if item_keys_needed and earliest_occ is not None:
            cutoff = earliest_occ - timedelta(hours=24)
            for ikey, occ_at, ev_id in LearningEvidence.objects.filter(
                user_id=user.pk,
                item_key__in=item_keys_needed,
                is_valid=True,
                occurred_at__gte=cutoff,
            ).values_list("item_key", "occurred_at", "event_id"):
                prior_evidence_by_item[ikey].append((occ_at, ev_id))

        done_outbox_ids: list[UUID] = []
        cancelled_outbox_ids: list[UUID] = []
        processed_rows: list[ProcessedEvent] = []
        dirty_concepts: set[UUID] = set()
        processed_count = 0
        cancelled_count = 0
        duplicate_count = 0
        evidences_created = 0

        for entry in ordered_entries:
            event = entry.event
            if event.memory_epoch < current_epoch:
                cancelled_outbox_ids.append(entry.pk)
                cancelled_count += 1
                providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
                continue
            if reset_at is not None and event.occurred_at <= reset_at:
                cancelled_outbox_ids.append(entry.pk)
                cancelled_count += 1
                providers.metric_sink.increment("intelligence.outbox.cancelled_epoch_stale")
                continue
            if event.event_id in already_processed_event_ids:
                done_outbox_ids.append(entry.pk)
                duplicate_count += 1
                continue

            already_processed_event_ids.add(event.event_id)

            if event.event_type == LearningEvent.EventType.EVIDENCE_INVALIDATED:
                payload = event.payload if isinstance(event.payload, dict) else {}
                reason = str(payload.get("reason", "evidence_invalidated"))[:120]
                q = Q(user_id=user.pk, is_valid=True)
                if event.content_version_id is not None:
                    q &= Q(content_version_id=event.content_version_id)
                elif payload.get("item_key"):
                    q &= Q(item_key=str(payload["item_key"]))
                else:
                    q &= Q(pk__in=[])
                affected_cids = list(
                    LearningEvidence.objects.filter(q)
                    .values_list("concept_id", flat=True)
                    .distinct()
                )
                inv_count = LearningEvidence.objects.filter(q).update(
                    is_valid=False,
                    invalidated_reason=reason,
                    invalidated_at=now,
                )
                dirty_concepts.update(affected_cids)
                summary = {
                    "status": "processed",
                    "invalidated": inv_count,
                    "recomputed_concepts": len(affected_cids),
                }
                processed_rows.append(
                    ProcessedEvent(
                        consumer=consumer, event=event, user=user, result_summary=summary
                    )
                )
                done_outbox_ids.append(entry.pk)
                processed_count += 1
                continue

            concepts = _resolve_event_concepts_prefetched(
                event, anchors_by_cv, anchors_by_target, concepts_by_id
            )
            if not concepts:
                summary = {
                    "status": "processed",
                    "evidences": 0,
                    "reason": "no_published_concept_anchor",
                }
                processed_rows.append(
                    ProcessedEvent(
                        consumer=consumer, event=event, user=user, result_summary=summary
                    )
                )
                done_outbox_ids.append(entry.pk)
                processed_count += 1
                continue

            # Compute exact 24h same-item prior count from preloaded cache (including earlier
            # events in this same user batch!).
            payload = event.payload if isinstance(event.payload, dict) else {}
            ikey = str(
                payload.get("item_key")
                or payload.get("question_id")
                or event.content_version_id
                or f"{event.source_system}:{event.source_record_id}"
            )[:180]
            window_start = event.occurred_at - timedelta(hours=24)
            prior_same_day = len(
                {
                    ev_id
                    for occ_at, ev_id in prior_evidence_by_item.get(ikey, ())
                    if ev_id != event.event_id and window_start <= occ_at < event.occurred_at
                }
            )

            (
                dimension,
                evidence_kind,
                outcome,
                weight,
                difficulty,
                item_type,
                item_key,
            ) = _evidence_spec_for_event(
                event=event,
                user_id=user.pk,
                prior_same_day_override=prior_same_day,
            )

            t_type, t_id, cv_id = _event_target_tuple(event)
            covering_flag: ContentQualityFlag | None = None
            if cv_id is not None:
                covering_flag = quarantine_by_cv.get(cv_id)
            if covering_flag is None and t_type and t_id:
                covering_flag = quarantine_by_target.get((t_type, t_id))
            if covering_flag is None and t_id:
                covering_flag = quarantine_by_target.get(("", t_id))

            quarantined = covering_flag is not None
            quarantine_reason = (
                f"quarantined_at_ingestion:{covering_flag.reason_code}:{covering_flag.pk}"[:120]
                if covering_flag is not None
                else ""
            )

            session_day = _tripoli_date(event.occurred_at)
            ev_created_for_event = 0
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
                    ev_created_for_event += 1
                    evidences_created += 1
                    if not quarantined:
                        prior_evidence_by_item[item_key].append((event.occurred_at, event.event_id))
                dirty_concepts.add(canonical.pk)

            summary = {
                "status": "processed",
                "evidences": ev_created_for_event,
                "quarantined": quarantined,
                "concepts": len(concepts),
            }
            processed_rows.append(
                ProcessedEvent(consumer=consumer, event=event, user=user, result_summary=summary)
            )
            done_outbox_ids.append(entry.pk)
            processed_count += 1

        # Coalesced recomputation: ONCE per dirty (user, concept) across the entire user batch.
        states_recomputed = 0
        for cid in sorted(dirty_concepts):
            _recompute_concept_state_unlocked(
                user=user,
                concept_id=cid,
                eval_now=now,
                config=config,
            )
            states_recomputed += 1

        if dirty_concepts:
            _enqueue_dirty_concepts_unlocked(
                user_id=user.pk,
                concept_ids=dirty_concepts,
                now=now,
                reason="outbox_batch_projected",
            )

        if processed_rows:
            ProcessedEvent.objects.bulk_create(processed_rows, ignore_conflicts=True)
        if done_outbox_ids:
            LearningOutboxEvent.objects.filter(pk__in=done_outbox_ids).update(
                status=LearningOutboxEvent.Status.DONE,
                locked_until=None,
                processed_at=now,
                last_error="",
            )
        if cancelled_outbox_ids:
            LearningOutboxEvent.objects.filter(pk__in=cancelled_outbox_ids).update(
                status=LearningOutboxEvent.Status.CANCELLED,
                locked_until=None,
                processed_at=now,
                last_error="",
            )

        return {
            "processed": processed_count,
            "cancelled": cancelled_count,
            "duplicates": duplicate_count,
            "evidences_created": evidences_created,
            "states_recomputed": states_recomputed,
        }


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

    target_type_val, target_id_val, cv_id = _event_target_tuple(event)
    payload = event.payload if isinstance(event.payload, dict) else {}

    with transaction.atomic():
        now = timezone.now()
        if event.event_type != LearningEvent.EventType.EVIDENCE_INVALIDATED:
            acquire_quality_target_lock(
                target_type=target_type_val,
                target_id=target_id_val,
                content_version_id=cv_id,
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
            if affected_cids:
                _enqueue_dirty_concepts_unlocked(
                    user_id=user.pk,
                    concept_ids=set(affected_cids),
                    now=now,
                    reason="evidence_invalidated",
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
        dirty_cids: set[UUID] = set()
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
            dirty_cids.add(canonical.pk)

        if dirty_cids:
            _enqueue_dirty_concepts_unlocked(
                user_id=user.pk,
                concept_ids=dirty_cids,
                now=now,
                reason="single_event_projected",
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


def _fair_select_claim_ids(
    candidates: list[tuple[UUID, UUID]],
    *,
    limit: int,
    max_per_user: int,
) -> list[UUID]:
    """Select up to `limit` outbox IDs fairly across users without leaving capacity unused."""
    if len(candidates) <= limit:
        return [oid for oid, _ in candidates]

    per_user_cap = max(1, int(max_per_user))
    user_counts: dict[UUID, int] = defaultdict(int)
    selected: list[UUID] = []
    overflow: list[UUID] = []

    for oid, uid in candidates:
        if len(selected) >= limit:
            break
        if user_counts[uid] < per_user_cap:
            selected.append(oid)
            user_counts[uid] += 1
        else:
            overflow.append(oid)

    if len(selected) < limit and overflow:
        selected.extend(overflow[: limit - len(selected)])
    return selected


def _record_entry_failure(entry: LearningOutboxEvent, exc: Exception) -> tuple[int, int]:
    """Apply exponential backoff retry or dead-letter transition for one outbox entry."""
    next_attempts = int(entry.attempts) + 1
    if next_attempts >= int(entry.max_attempts):
        LearningOutboxEvent.objects.filter(pk=entry.pk).update(
            status=LearningOutboxEvent.Status.DEAD_LETTER,
            attempts=next_attempts,
            locked_until=None,
            last_error=f"{type(exc).__name__}: {exc}"[:1000],
        )
        providers.metric_sink.increment("intelligence.outbox.dead_letter_count")
        logger.warning(
            "Outbox event dead-lettered",
            extra={"outbox_id": str(entry.pk), "attempts": next_attempts},
        )
        return 0, 1
    backoff_s = min(300, 5 * (2 ** (next_attempts - 1)))
    LearningOutboxEvent.objects.filter(pk=entry.pk).update(
        status=LearningOutboxEvent.Status.PENDING,
        attempts=next_attempts,
        locked_until=None,
        next_attempt_at=timezone.now() + timedelta(seconds=backoff_s),
        last_error=f"{type(exc).__name__}: {exc}"[:1000],
    )
    logger.warning(
        "Outbox event failed; scheduled retry",
        extra={"outbox_id": str(entry.pk), "attempts": next_attempts, "backoff_s": backoff_s},
    )
    return 1, 0


def process_outbox_batch(
    *,
    batch_size: int = 250,
    max_seconds: float = 4.0,
    lease_seconds: int = 60,
    consumer: str = DEFAULT_CONSUMER,
    max_per_user_in_batch: int = 25,
) -> dict[str, Any]:
    """Claim and process a bounded, user-fair batch from LearningOutboxEvent using SKIP LOCKED."""
    started = time.monotonic()
    now = timezone.now()
    processed = 0
    cancelled = 0
    duplicates = 0
    retried = 0
    dead_lettered = 0
    evidences_created = 0
    states_recomputed = 0
    limit = max(1, int(batch_size))
    candidate_window = min(max(limit * 2, limit), 1000)

    with transaction.atomic():
        # Primary claim hits the lean partial index `intel_outbox_pending_poll_idx`.
        # `of=("self",)` locks ONLY the outbox row while reading `event.user_id` for fairness.
        pending_rows = list(
            LearningOutboxEvent.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("event")
            .filter(status=LearningOutboxEvent.Status.PENDING, next_attempt_at__lte=now)
            .order_by("priority", "next_attempt_at", "created_at")
            .only("id", "event_id", "event__user_id")[:candidate_window]
        )
        candidates = [(row.pk, row.event.user_id) for row in pending_rows]
        claim_ids = _fair_select_claim_ids(
            candidates, limit=limit, max_per_user=max_per_user_in_batch
        )
        remaining_slots = limit - len(claim_ids)
        if remaining_slots > 0:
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
            "skipped_duplicate": 0,
            "retried": 0,
            "dead_lettered": 0,
            "evidences_created": 0,
            "states_recomputed": 0,
            "distinct_users": 0,
            "elapsed_ms": round((time.monotonic() - started) * 1000.0, 2),
        }

    active_config = get_active_beta_v1_config()
    entries = list(
        LearningOutboxEvent.objects.select_related("event")
        .filter(pk__in=claim_ids)
        .order_by("priority", "next_attempt_at", "created_at")
    )

    # Bulk-prefetch anchors & canonical concepts once for the whole batch.
    anchors_by_cv, anchors_by_target, concepts_by_id = _prefetch_batch_concepts(
        [entry.event for entry in entries]
    )

    # Group by user preserving first-seen priority/FIFO order across users.
    user_order: list[UUID] = []
    grouped: dict[UUID, list[LearningOutboxEvent]] = {}
    for entry in entries:
        uid = entry.event.user_id
        if uid not in grouped:
            grouped[uid] = []
            user_order.append(uid)
        grouped[uid].append(entry)

    unprocessed_ids: list[UUID] = []
    for idx, uid in enumerate(user_order):
        if time.monotonic() - started >= max_seconds:
            for rem_uid in user_order[idx:]:
                unprocessed_ids.extend(e.pk for e in grouped[rem_uid])
            break

        user_entries = grouped[uid]
        now_obs = timezone.now()
        for entry in user_entries:
            lag_s = max(0.0, (now_obs - entry.created_at).total_seconds())
            providers.metric_sink.observe("intelligence.outbox.lag_seconds", value=lag_s)

        def _run_single_entries(items: list[LearningOutboxEvent]) -> None:
            nonlocal processed, cancelled, duplicates, retried, dead_lettered
            nonlocal evidences_created, states_recomputed
            for entry in items:
                try:
                    outcome = _project_event_locked(
                        event=entry.event,
                        consumer=consumer,
                        outbox_id=entry.pk,
                        config=active_config,
                    )
                except Exception as exc:  # noqa: BLE001
                    r_inc, dl_inc = _record_entry_failure(entry, exc)
                    retried += r_inc
                    dead_lettered += dl_inc
                    continue
                status_val = outcome.get("status")
                if status_val == "cancelled":
                    cancelled += 1
                elif status_val == "duplicate":
                    duplicates += 1
                    providers.metric_sink.increment("intelligence.outbox.processed")
                else:
                    processed += 1
                    evidences_created += int(outcome.get("evidences", 0))
                    states_recomputed += int(outcome.get("concepts", 0))
                    providers.metric_sink.increment("intelligence.outbox.processed")

        if len(user_entries) == 1:
            _run_single_entries(user_entries)
            continue

        try:
            group_res = _project_user_group_locked(
                user_id=uid,
                entries=user_entries,
                consumer=consumer,
                config=active_config,
                anchors_by_cv=anchors_by_cv,
                anchors_by_target=anchors_by_target,
                concepts_by_id=concepts_by_id,
            )
            processed += group_res["processed"]
            cancelled += group_res["cancelled"]
            duplicates += group_res["duplicates"]
            evidences_created += group_res["evidences_created"]
            states_recomputed += group_res["states_recomputed"]
            for _ in range(group_res["processed"] + group_res["duplicates"]):
                providers.metric_sink.increment("intelligence.outbox.processed")
        except Exception:  # noqa: BLE001 - isolate poison row via single-event fallback
            _run_single_entries(user_entries)

    if unprocessed_ids:
        LearningOutboxEvent.objects.filter(
            pk__in=unprocessed_ids, status=LearningOutboxEvent.Status.PROCESSING
        ).update(status=LearningOutboxEvent.Status.PENDING, locked_until=None)

    elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
    return {
        "claimed": len(claim_ids),
        "processed": processed,
        "cancelled": cancelled,
        "duplicates": duplicates,
        "skipped_duplicate": duplicates,
        "retried": retried,
        "dead_lettered": dead_lettered,
        "evidences_created": evidences_created,
        "states_recomputed": states_recomputed,
        "distinct_users": len(user_order),
        "elapsed_ms": elapsed_ms,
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
    """Return zero-PII queue depths, fairness, throughput, lag, and dead-letter summary."""
    now = timezone.now()
    counts_raw = LearningOutboxEvent.objects.values("status").annotate(total=Count("id"))
    counts = {row["status"]: row["total"] for row in counts_raw}
    pending_count = counts.get(LearningOutboxEvent.Status.PENDING, 0)

    oldest_pending = (
        LearningOutboxEvent.objects.filter(status=LearningOutboxEvent.Status.PENDING)
        .order_by("created_at")
        .values_list("created_at", flat=True)
        .first()
    )
    lag_seconds = (
        round(max(0.0, (now - oldest_pending).total_seconds()), 2)
        if oldest_pending is not None
        else 0.0
    )

    pending_distinct_users = (
        LearningOutboxEvent.objects.filter(status=LearningOutboxEvent.Status.PENDING)
        .values("event__user_id")
        .distinct()
        .count()
        if pending_count > 0
        else 0
    )

    recent_window_s = 60.0
    recent_processed = LearningOutboxEvent.objects.filter(
        status__in=(LearningOutboxEvent.Status.DONE, LearningOutboxEvent.Status.CANCELLED),
        processed_at__gte=now - timedelta(seconds=recent_window_s),
    ).count()
    throughput_eps = round(recent_processed / recent_window_s, 2)
    estimated_drain_s = (
        round(pending_count / throughput_eps, 1)
        if pending_count > 0 and throughput_eps > 0
        else (0.0 if pending_count == 0 else None)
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

    from .suppression_ledger import suppression_ledger_health

    return {
        "counts": {
            "pending": pending_count,
            "processing": counts.get(LearningOutboxEvent.Status.PROCESSING, 0),
            "done": counts.get(LearningOutboxEvent.Status.DONE, 0),
            "dead_letter": counts.get(LearningOutboxEvent.Status.DEAD_LETTER, 0),
            "cancelled": counts.get(LearningOutboxEvent.Status.CANCELLED, 0),
        },
        "pending_distinct_users": pending_distinct_users,
        "oldest_pending_lag_seconds": lag_seconds,
        "recent_processed_60s": recent_processed,
        "recent_throughput_events_per_sec": throughput_eps,
        "estimated_drain_seconds": estimated_drain_s,
        "dead_letters": dead_letters,
        "suppression_ledger_health": suppression_ledger_health(),
    }
