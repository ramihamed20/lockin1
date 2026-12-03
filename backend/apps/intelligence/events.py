"""WP-01 Unified LearningEvent emission & Transactional Outbox insertion.

Enforces:
- Strict feature-flag short-circuit (`intelligence_core` OFF -> O(1) cached no-op, 0 DB queries).
- Strictly structured, PII-free payload validation (rejects raw student text/emails/names).
- Deterministic canonical SHA-256 `payload_digest`.
- Idempotent `(user, idempotency_key)` and `(source_system, source_record_id, event_type)`
  handling; identical key + different digest raises `EventConflictError` (HTTP 409).
- Memory epoch & `memory_reset_at` anti-resurrection gate (drops stale offline/backfill events).
- Runs inside the caller's existing `@transaction.atomic` for true ACID transactional outbox.
- PostgreSQL 18.4 fast path collapses suppression gate + LearningEvent insert +
  LearningOutboxEvent insert into ONE atomic data-modifying CTE (1 SQL roundtrip, 0 savepoints).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from django.db import IntegrityError, connection, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException, ValidationError

from apps.accounts.models import PrivacySuppressionRecord, User

from .flags import is_flag_enabled
from .models import LearnerMemoryProfile, LearningEvent, LearningOutboxEvent

_CTX_PROVENANCE: ContextVar[str | None] = ContextVar("intel_event_provenance", default=None)
_CTX_CLAIMED_EPOCH: ContextVar[int | None] = ContextVar("intel_event_claimed_epoch", default=None)


@contextmanager
def event_emission_context(
    *,
    provenance: str | None = None,
    claimed_memory_epoch: int | None = None,
) -> Iterator[None]:
    """Propagate provenance/memory_epoch into nested domain service hooks (e.g. offline replay)."""
    t_prov = _CTX_PROVENANCE.set(provenance)
    t_epoch = _CTX_CLAIMED_EPOCH.set(claimed_memory_epoch)
    try:
        yield
    finally:
        _CTX_PROVENANCE.reset(t_prov)
        _CTX_CLAIMED_EPOCH.reset(t_epoch)


FORBIDDEN_PAYLOAD_KEYS = frozenset(
    {
        "answer_text",
        "raw_text",
        "free_text",
        "student_text",
        "prompt",
        "prompt_text",
        "email",
        "full_name",
        "username",
        "phone",
        "password",
        "notes",
        "comment",
        "transcript",
    }
)


class EventConflictError(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "learning_event_digest_conflict"
    default_detail = "Idempotency key already used with a different event payload."


@dataclass(frozen=True, slots=True)
class EmitResult:
    status: str  # "created" | "duplicate" | "disabled" | "dropped_post_reset" | "dropped_deleted"
    event: LearningEvent | None = None


def _validate_structured_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Reject raw free-text or PII fields so LearningEvent stays strictly structured."""
    if not isinstance(payload, dict):
        raise ValidationError({"payload": ["Event payload must be a JSON object."]})
    for key, val in payload.items():
        lowered = str(key).strip().lower()
        if lowered in FORBIDDEN_PAYLOAD_KEYS:
            raise ValidationError(
                {"payload": [f"Forbidden raw text or PII key in learning event: {key}"]}
            )
        if isinstance(val, str) and len(val) > 256:
            raise ValidationError(
                {"payload": [f"Payload string value for '{key}' exceeds structured limit (256)."]}
            )
        if isinstance(val, dict):
            _validate_structured_payload(val)
    return payload


def canonical_payload_digest(
    *,
    schema_version: int,
    event_type: str,
    source_system: str,
    source_record_id: str,
    content_version_id: UUID | None,
    payload: dict[str, Any],
) -> str:
    canonical = json.dumps(
        {
            "schema_version": int(schema_version),
            "event_type": event_type,
            "source_system": source_system,
            "source_record_id": source_record_id,
            "content_version_id": str(content_version_id) if content_version_id else None,
            "payload": payload,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _is_suppressed_for_user(
    *,
    user: User,
    occurred_at: datetime,
    claimed_memory_epoch: int | None,
) -> tuple[bool, str]:
    """Check account deletion, memory_epoch mismatch, memory_reset_at, and suppression ledger."""
    # Re-read live user status & memory_epoch to catch concurrent deletion/reset.
    db_user = (
        User.objects.filter(pk=user.pk).values_list("is_active", "status", "memory_epoch").first()
    )
    if db_user is None:
        return True, "dropped_deleted"
    db_active, db_status, db_epoch = db_user
    if not db_active or db_status == User.Status.DELETED:
        return True, "dropped_deleted"
    if not user.is_active or user.status == User.Status.DELETED:
        return True, "dropped_deleted"

    current_epoch = max(int(getattr(user, "memory_epoch", 1)), int(db_epoch))
    if claimed_memory_epoch is not None and int(claimed_memory_epoch) < current_epoch:
        return True, "dropped_post_reset"

    profile = (
        LearnerMemoryProfile.objects.filter(user_id=user.pk)
        .only("memory_reset_at", "memory_epoch")
        .first()
    )
    if profile is not None:
        if profile.memory_reset_at is not None and occurred_at <= profile.memory_reset_at:
            return True, "dropped_post_reset"
        if claimed_memory_epoch is not None and int(claimed_memory_epoch) < int(
            profile.memory_epoch
        ):
            return True, "dropped_post_reset"

    # Durable suppression record check (guards against post-restore/backfill gaps).
    suppression = (
        PrivacySuppressionRecord.objects.filter(subject_user_id=user.pk)
        .order_by("-effective_at")
        .first()
    )
    if suppression is not None:
        if suppression.action == PrivacySuppressionRecord.Action.ACCOUNT_ERASURE:
            return True, "dropped_deleted"
        if occurred_at <= suppression.effective_at:
            return True, "dropped_post_reset"

    return False, ""


_PG_EMIT_CTE_SQL = """
WITH supp AS (
    SELECT
        COALESCE(
            BOOL_OR(
                s.action = %s
                OR %s <= s.effective_at
                OR (%s::integer IS NOT NULL AND %s::integer < s.min_memory_epoch)
            ),
            FALSE
        ) AS blocked,
        COALESCE(MAX(s.min_memory_epoch), 1) AS min_epoch
    FROM accounts_privacysuppressionrecord s
    WHERE s.subject_user_id = %s
),
ins_ev AS (
    INSERT INTO intelligence_learningevent (
        event_id, schema_version, user_id, memory_epoch, event_type,
        occurred_at, received_at, source_system, source_record_id,
        content_version_id, session_id, idempotency_key, payload_digest,
        payload, provenance
    )
    SELECT
        %s, %s, %s, GREATEST(%s, supp.min_epoch), %s,
        %s, %s, %s, %s,
        %s, %s, %s, %s,
        %s::jsonb, %s
    FROM supp
    WHERE NOT supp.blocked
      AND (%s::integer IS NULL OR %s::integer >= GREATEST(%s, supp.min_epoch))
    ON CONFLICT DO NOTHING
    RETURNING event_id, memory_epoch
)
INSERT INTO intelligence_learningoutboxevent (
    id, event_id, user_id, memory_epoch, priority, status,
    attempts, max_attempts, next_attempt_at, locked_until,
    last_error, created_at, processed_at
)
SELECT
    %s, ins_ev.event_id, %s, ins_ev.memory_epoch, %s, %s,
    0, 5, %s, NULL,
    '', %s, NULL
FROM ins_ev
RETURNING event_id, memory_epoch
"""


def _emit_postgres_fast(
    *,
    user: User,
    event_type: str,
    source_system: str,
    source_record_id: str,
    idempotency_key: str,
    digest: str,
    clean_payload: dict[str, Any],
    payload_json: str,
    ts: datetime,
    now: datetime,
    content_version_id: UUID | None,
    session_id: UUID | None,
    provenance: str,
    priority: int,
    schema_version: int,
    claimed_memory_epoch: int | None,
) -> EmitResult | None:
    """Single-roundtrip PostgreSQL CTE for suppression gate + event + outbox ACID insert."""
    new_event_id = uuid.uuid4()
    new_outbox_id = uuid.uuid4()
    src_sys = source_system[:32]
    src_rec = str(source_record_id)[:128]
    idem_key = str(idempotency_key)[:160]
    user_epoch = int(getattr(user, "memory_epoch", 1))
    claimed_int = int(claimed_memory_epoch) if claimed_memory_epoch is not None else None

    with connection.cursor() as cursor:
        cursor.execute(
            _PG_EMIT_CTE_SQL,
            [
                # supp params
                PrivacySuppressionRecord.Action.ACCOUNT_ERASURE,
                ts,
                claimed_int,
                claimed_int,
                user.pk,
                # ins_ev params
                new_event_id,
                int(schema_version),
                user.pk,
                user_epoch,
                event_type,
                ts,
                now,
                src_sys,
                src_rec,
                content_version_id,
                session_id,
                idem_key,
                digest,
                payload_json,
                provenance,
                claimed_int,
                claimed_int,
                user_epoch,
                # ins_outbox params
                new_outbox_id,
                user.pk,
                int(priority),
                LearningOutboxEvent.Status.PENDING,
                now,
                now,
            ],
        )
        row = cursor.fetchone()

    if row is None:
        return None

    inserted_event_id, live_epoch = row
    event = LearningEvent(
        event_id=inserted_event_id,
        schema_version=schema_version,
        user=user,
        memory_epoch=int(live_epoch),
        event_type=event_type,
        occurred_at=ts,
        received_at=now,
        source_system=src_sys,
        source_record_id=src_rec,
        content_version_id=content_version_id,
        session_id=session_id,
        idempotency_key=idem_key,
        payload_digest=digest,
        payload=clean_payload,
        provenance=provenance,
    )
    event._state.adding = False
    event._state.db = connection.alias
    return EmitResult(status="created", event=event)


def emit_learning_event(
    *,
    user: User,
    event_type: str,
    source_system: str,
    source_record_id: str,
    idempotency_key: str,
    payload: dict[str, Any],
    occurred_at: datetime | None = None,
    content_version_id: UUID | None = None,
    session_id: UUID | None = None,
    provenance: str = LearningEvent.Provenance.LIVE,
    priority: int = LearningOutboxEvent.Priority.MEMORY,
    schema_version: int = 1,
    claimed_memory_epoch: int | None = None,
    bypass_flag_check: bool = False,
) -> EmitResult:
    """Emit a LearningEvent + LearningOutboxEvent inside the current atomic transaction."""
    if not bypass_flag_check and not is_flag_enabled("intelligence_core"):
        return EmitResult(status="disabled", event=None)

    if event_type not in LearningEvent.EventType.values:
        raise ValidationError({"event_type": [f"Unsupported event_type: {event_type}"]})

    if provenance == LearningEvent.Provenance.LIVE:
        ctx_prov = _CTX_PROVENANCE.get()
        if ctx_prov is not None:
            provenance = ctx_prov
    if claimed_memory_epoch is None:
        claimed_memory_epoch = _CTX_CLAIMED_EPOCH.get()

    if not user.is_active or user.status == User.Status.DELETED:
        return EmitResult(status="dropped_deleted", event=None)

    now = timezone.now()
    ts = occurred_at or now
    clean_payload = _validate_structured_payload(payload)
    digest = canonical_payload_digest(
        schema_version=schema_version,
        event_type=event_type,
        source_system=source_system,
        source_record_id=source_record_id,
        content_version_id=content_version_id,
        payload=clean_payload,
    )

    # PostgreSQL 18.4 single-roundtrip atomic CTE fast path (0 savepoints, 1 SQL call).
    if connection.vendor == "postgresql":
        payload_json = json.dumps(clean_payload, separators=(",", ":"), ensure_ascii=False)
        fast = _emit_postgres_fast(
            user=user,
            event_type=event_type,
            source_system=source_system,
            source_record_id=source_record_id,
            idempotency_key=idempotency_key,
            digest=digest,
            clean_payload=clean_payload,
            payload_json=payload_json,
            ts=ts,
            now=now,
            content_version_id=content_version_id,
            session_id=session_id,
            provenance=provenance,
            priority=priority,
            schema_version=schema_version,
            claimed_memory_epoch=claimed_memory_epoch,
        )
        if fast is not None:
            return fast

        # Fast path inserted 0 rows -> disambiguate suppression vs duplicate vs 409 conflict.
        suppressed, reason = _is_suppressed_for_user(
            user=user,
            occurred_at=ts,
            claimed_memory_epoch=claimed_memory_epoch,
        )
        if suppressed:
            return EmitResult(status=reason, event=None)

        existing = (
            LearningEvent.objects.filter(
                user=user, idempotency_key=str(idempotency_key)[:160]
            ).first()
            or LearningEvent.objects.filter(
                source_system=source_system[:32],
                source_record_id=str(source_record_id)[:128],
                event_type=event_type,
            ).first()
        )
        if existing is not None:
            if existing.payload_digest != digest:
                raise EventConflictError()
            return EmitResult(status="duplicate", event=existing)

        return EmitResult(status="dropped_post_reset", event=None)

    # Non-PostgreSQL unit runner fallback (SQLite convenience runs only).
    suppressed, reason = _is_suppressed_for_user(
        user=user,
        occurred_at=ts,
        claimed_memory_epoch=claimed_memory_epoch,
    )
    if suppressed:
        return EmitResult(status=reason, event=None)

    existing_by_key = LearningEvent.objects.filter(
        user=user, idempotency_key=idempotency_key
    ).first()
    if existing_by_key is not None:
        if existing_by_key.payload_digest != digest:
            raise EventConflictError()
        return EmitResult(status="duplicate", event=existing_by_key)

    existing_by_source = LearningEvent.objects.filter(
        source_system=source_system,
        source_record_id=source_record_id,
        event_type=event_type,
    ).first()
    if existing_by_source is not None:
        if existing_by_source.payload_digest != digest:
            raise EventConflictError()
        return EmitResult(status="duplicate", event=existing_by_source)

    current_epoch = int(getattr(user, "memory_epoch", 1))
    try:
        with transaction.atomic():
            event = LearningEvent.objects.create(
                schema_version=schema_version,
                user=user,
                memory_epoch=current_epoch,
                event_type=event_type,
                occurred_at=ts,
                source_system=source_system[:32],
                source_record_id=str(source_record_id)[:128],
                content_version_id=content_version_id,
                session_id=session_id,
                idempotency_key=str(idempotency_key)[:160],
                payload_digest=digest,
                payload=clean_payload,
                provenance=provenance,
            )
            LearningOutboxEvent.objects.create(
                event=event,
                user=user,
                memory_epoch=current_epoch,
                priority=priority,
                status=LearningOutboxEvent.Status.PENDING,
                next_attempt_at=now,
            )
            return EmitResult(status="created", event=event)
    except IntegrityError:
        raced = (
            LearningEvent.objects.filter(user=user, idempotency_key=idempotency_key).first()
            or LearningEvent.objects.filter(
                source_system=source_system,
                source_record_id=source_record_id,
                event_type=event_type,
            ).first()
        )
        if raced is not None:
            if raced.payload_digest != digest:
                raise EventConflictError() from None
            return EmitResult(status="duplicate", event=raced)
        raise
