"""WP-01 Unified LearningEvent emission & Transactional Outbox insertion.

Enforces:
- Strict feature-flag short-circuit (`intelligence_core` OFF -> O(1) no-op).
- Strictly structured, PII-free payload validation (rejects raw student text/emails/names).
- Deterministic canonical SHA-256 `payload_digest`.
- Idempotent `(user, idempotency_key)` and `(source_system, source_record_id, event_type)`
  handling; identical key + different digest raises `EventConflictError` (HTTP 409).
- Memory epoch & `memory_reset_at` anti-resurrection gate (drops stale offline/backfill events).
- Runs inside the caller's existing `@transaction.atomic` for true ACID transactional outbox.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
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
    if not user.is_active or user.status == User.Status.DELETED:
        return True, "dropped_deleted"

    current_epoch = int(getattr(user, "memory_epoch", 1))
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

    ts = occurred_at or timezone.now()
    suppressed, reason = _is_suppressed_for_user(
        user=user,
        occurred_at=ts,
        claimed_memory_epoch=claimed_memory_epoch,
    )
    if suppressed:
        return EmitResult(status=reason, event=None)

    clean_payload = _validate_structured_payload(payload)
    digest = canonical_payload_digest(
        schema_version=schema_version,
        event_type=event_type,
        source_system=source_system,
        source_record_id=source_record_id,
        content_version_id=content_version_id,
        payload=clean_payload,
    )

    # Check existing by (user, idempotency_key) first for explicit 409 conflict detection.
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
    now = timezone.now()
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
        # Handle concurrent duplicate emission racing on unique constraint cleanly.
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
