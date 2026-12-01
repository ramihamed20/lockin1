"""Automatic durable external Privacy Suppression Ledger (WP-03 / §4 Anti-Resurrection).

Provides crash-safe, fsync-flushed, hash-chained persistence of every
`accounts.PrivacySuppressionRecord` outside PostgreSQL backups so database
recovery-point gaps (PITR / older backup restores) can NEVER resurrect erased
accounts or reset learning memory.

Legal & Privacy Classification:
- Contains opaque `subject_user_id` UUIDs (zero direct email/name/answers).
- Explicitly classified as `pseudonymized_personal_linked_not_anonymous` —
  NEVER classified as anonymous data.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import PrivacySuppressionRecord, User

from .models import (
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvidence,
    LearningOutboxEvent,
    PrivacySuppressionLedgerReceipt,
)

LEDGER_CLASSIFICATION = "pseudonymized_personal_linked_not_anonymous"
GENESIS_HASH = "0" * 64


def get_suppression_ledger_path() -> Path:
    """Resolve the independent external suppression ledger file path."""
    configured = getattr(settings, "PRIVACY_SUPPRESSION_LEDGER_PATH", None)
    if configured:
        return Path(configured)
    env_path = os.environ.get("LOCKIN_PRIVACY_SUPPRESSION_LEDGER_PATH", "").strip()
    if env_path:
        return Path(env_path)
    default_media = Path(getattr(settings, "BASE_DIR", Path.cwd())) / "media"
    media_root = Path(getattr(settings, "MEDIA_ROOT", default_media))
    return media_root / "_privacy_suppression_ledger" / "suppression_ledger.ndjson"


def _compute_entry_hash(entry_without_hash: dict[str, Any]) -> str:
    canonical = json.dumps(
        entry_without_hash,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _fsync_directory(directory: Path) -> None:
    try:
        dir_fd = os.open(str(directory), os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    except OSError:
        # Some virtual filesystems disallow directory fsync; file fsync still succeeded.
        pass


def _read_ledger_entries_locked(ledger_path: Path) -> list[dict[str, Any]]:
    if not ledger_path.exists():
        return []
    entries: list[dict[str, Any]] = []
    with ledger_path.open("r", encoding="utf-8") as fh:
        for lineno, raw_line in enumerate(fh, start=1):
            line = raw_line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"Corrupt suppression ledger JSON at line {lineno}") from exc
            entries.append(obj)
    return entries


def verify_external_ledger(*, ledger_path: Path | None = None) -> dict[str, Any]:
    """Verify hash-chain integrity and classification of the external suppression ledger."""
    target = ledger_path or get_suppression_ledger_path()
    if not target.exists():
        return {
            "path": str(target),
            "exists": False,
            "entry_count": 0,
            "chain_valid": True,
            "head_hash": GENESIS_HASH,
            "classification": LEDGER_CLASSIFICATION,
        }

    target.parent.mkdir(parents=True, exist_ok=True)
    lock_path = target.with_suffix(".lock")
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_SH)
        try:
            entries = _read_ledger_entries_locked(target)
        finally:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)

    prev_hash = GENESIS_HASH
    for idx, entry in enumerate(entries, start=1):
        if int(entry.get("seq", -1)) != idx:
            raise ValueError(f"Suppression ledger sequence gap at entry {idx}")
        if str(entry.get("prev_hash", "")) != prev_hash:
            raise ValueError(f"Suppression ledger prev_hash mismatch at seq {idx}")
        if str(entry.get("classification", "")) != LEDGER_CLASSIFICATION:
            raise ValueError(f"Suppression ledger invalid classification at seq {idx}")
        recorded_hash = str(entry.get("entry_hash", ""))
        body = {k: v for k, v in entry.items() if k != "entry_hash"}
        expected_hash = _compute_entry_hash(body)
        if recorded_hash != expected_hash:
            raise ValueError(f"Suppression ledger tamper detected at seq {idx}")
        prev_hash = recorded_hash

    return {
        "path": str(target),
        "exists": True,
        "entry_count": len(entries),
        "chain_valid": True,
        "head_hash": prev_hash,
        "classification": LEDGER_CLASSIFICATION,
    }


def persist_suppression_record_durably(
    record: PrivacySuppressionRecord,
    *,
    ledger_path: Path | None = None,
) -> PrivacySuppressionLedgerReceipt:
    """Append a PrivacySuppressionRecord to the fsync-durable external ledger and record ACK."""
    target = ledger_path or get_suppression_ledger_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    lock_path = target.with_suffix(".lock")

    rec_id_str = str(record.pk)
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX)
        try:
            existing_entries = _read_ledger_entries_locked(target)
            matched: dict[str, Any] | None = None
            prev_hash = GENESIS_HASH
            for entry in existing_entries:
                if str(entry.get("record_id")) == rec_id_str:
                    matched = entry
                prev_hash = str(entry.get("entry_hash", prev_hash))

            if matched is None:
                seq = len(existing_entries) + 1
                body: dict[str, Any] = {
                    "schema_version": 1,
                    "seq": seq,
                    "classification": LEDGER_CLASSIFICATION,
                    "prev_hash": prev_hash,
                    "record_id": rec_id_str,
                    "subject_user_id": str(record.subject_user_id),
                    "action": str(record.action),
                    "min_memory_epoch": int(record.min_memory_epoch),
                    "effective_at": record.effective_at.isoformat(),
                    "reason": str(record.reason or "")[:120],
                    "recorded_at": timezone.now().isoformat(),
                }
                entry_hash = _compute_entry_hash(body)
                matched = {**body, "entry_hash": entry_hash}
                line = json.dumps(matched, sort_keys=True, separators=(",", ":")) + "\n"
                with target.open("a", encoding="utf-8") as out_fh:
                    out_fh.write(line)
                    out_fh.flush()
                    os.fsync(out_fh.fileno())
                _fsync_directory(target.parent)
        finally:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)

    receipt, _ = PrivacySuppressionLedgerReceipt.objects.get_or_create(
        suppression_record_id=record.pk,
        defaults={
            "subject_user_id": record.subject_user_id,
            "ledger_seq": int(matched["seq"]),
            "prev_hash": str(matched["prev_hash"]),
            "entry_hash": str(matched["entry_hash"]),
            "ledger_path": str(target)[:255],
            "classification": LEDGER_CLASSIFICATION,
        },
    )
    return receipt


def reconcile_external_suppression_ledger(
    *,
    ledger_path: Path | None = None,
) -> dict[str, Any]:
    """Bi-directional durable sync & PITR backup-gap recovery.

    1. Pushes any un-acknowledged DB `PrivacySuppressionRecord` rows to the external ledger.
    2. Verifies the external ledger hash chain and automatically rehydrates & enforces any
       suppression record missing from PostgreSQL (covering older-backup restores).
    """
    from apps.accounts.privacy_suppression import apply_privacy_suppression_records

    target = ledger_path or get_suppression_ledger_path()

    # Step 1: Ensure every DB suppression record has an fsync-acked external ledger entry.
    acked_ids = set(
        PrivacySuppressionLedgerReceipt.objects.values_list("suppression_record_id", flat=True)
    )
    unacked = list(
        PrivacySuppressionRecord.objects.exclude(pk__in=acked_ids).order_by(
            "effective_at", "created_at"
        )
    )
    pushed_to_external = 0
    for rec in unacked:
        persist_suppression_record_durably(rec, ledger_path=target)
        pushed_to_external += 1

    # Step 2: Verify external hash chain & detect backup-gap records missing from DB.
    verification = verify_external_ledger(ledger_path=target)
    if not verification["exists"]:
        return {
            "ledger_path": str(target),
            "pushed_to_external": pushed_to_external,
            "rehydrated_from_external": 0,
            "intelligence_evidences_purged": 0,
            "intelligence_states_purged": 0,
            "outbox_cancelled": 0,
            "chain_valid": True,
            "classification": LEDGER_CLASSIFICATION,
        }

    lock_path = target.with_suffix(".lock")
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_SH)
        try:
            entries = _read_ledger_entries_locked(target)
        finally:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)

    rehydrated_count = 0
    intelligence_evidences_purged = 0
    intelligence_states_purged = 0
    outbox_cancelled = 0

    with transaction.atomic():
        rehydrated_records: list[PrivacySuppressionRecord] = []
        for entry in entries:
            rec_id = UUID(str(entry["record_id"]))
            uid = UUID(str(entry["subject_user_id"]))
            effective_at = datetime.fromisoformat(str(entry["effective_at"]))
            rec, created = PrivacySuppressionRecord.objects.get_or_create(
                pk=rec_id,
                defaults={
                    "subject_user_id": uid,
                    "action": str(entry["action"]),
                    "min_memory_epoch": int(entry["min_memory_epoch"]),
                    "effective_at": effective_at,
                    "reason": str(entry.get("reason", ""))[:120],
                },
            )
            if created:
                rehydrated_count += 1
            PrivacySuppressionLedgerReceipt.objects.get_or_create(
                suppression_record_id=rec.pk,
                defaults={
                    "subject_user_id": uid,
                    "ledger_seq": int(entry["seq"]),
                    "prev_hash": str(entry["prev_hash"]),
                    "entry_hash": str(entry["entry_hash"]),
                    "ledger_path": str(target)[:255],
                    "classification": LEDGER_CLASSIFICATION,
                },
            )
            rehydrated_records.append(rec)

        subject_ids = {rec.subject_user_id for rec in rehydrated_records}
        ev_before = LearningEvidence.objects.filter(user_id__in=subject_ids).count()
        st_before = LearnerConceptState.objects.filter(user_id__in=subject_ids).count()

        base_stats = apply_privacy_suppression_records(rehydrated_records)

        now = timezone.now()
        for rec in rehydrated_records:
            uid = rec.subject_user_id
            user = User.objects.select_for_update().filter(pk=uid).first()
            if user is None:
                continue
            target_epoch = max(int(user.memory_epoch), int(rec.min_memory_epoch))
            profile, _ = LearnerMemoryProfile.objects.select_for_update().get_or_create(
                user=user,
                defaults={"memory_epoch": target_epoch, "memory_reset_at": rec.effective_at},
            )
            if (
                profile.memory_epoch < target_epoch
                or profile.memory_reset_at is None
                or profile.memory_reset_at < rec.effective_at
            ):
                profile.memory_epoch = target_epoch
                profile.memory_reset_at = rec.effective_at
                profile.save(update_fields=["memory_epoch", "memory_reset_at", "updated_at"])

            outbox_cancelled += LearningOutboxEvent.objects.filter(
                user_id=uid,
                status__in=(
                    LearningOutboxEvent.Status.PENDING,
                    LearningOutboxEvent.Status.PROCESSING,
                ),
            ).update(
                status=LearningOutboxEvent.Status.CANCELLED,
                locked_until=None,
                processed_at=now,
            )
            if rec.action == PrivacySuppressionRecord.Action.ACCOUNT_ERASURE:
                ev_del, _ = LearningEvidence.objects.filter(user_id=uid).delete()
                st_del, _ = LearnerConceptState.objects.filter(user_id=uid).delete()
            else:
                ev_del, _ = LearningEvidence.objects.filter(
                    user_id=uid, occurred_at__lte=rec.effective_at
                ).delete()
                st_del, _ = LearnerConceptState.objects.filter(
                    user_id=uid, recomputed_at__lte=rec.effective_at
                ).delete()
                if not LearningEvidence.objects.filter(user_id=uid).exists():
                    extra_st, _ = LearnerConceptState.objects.filter(user_id=uid).delete()
                    st_del += extra_st
            intelligence_evidences_purged += ev_del
            intelligence_states_purged += st_del

        ev_after = LearningEvidence.objects.filter(user_id__in=subject_ids).count()
        st_after = LearnerConceptState.objects.filter(user_id__in=subject_ids).count()
        intelligence_evidences_purged = max(intelligence_evidences_purged, ev_before - ev_after)
        intelligence_states_purged = max(intelligence_states_purged, st_before - st_after)

    return {
        **base_stats,
        "ledger_path": str(target),
        "entry_count": verification["entry_count"],
        "head_hash": verification["head_hash"],
        "chain_valid": True,
        "classification": LEDGER_CLASSIFICATION,
        "pushed_to_external": pushed_to_external,
        "rehydrated_from_external": rehydrated_count,
        "intelligence_evidences_purged": intelligence_evidences_purged,
        "intelligence_states_purged": intelligence_states_purged,
        "outbox_cancelled": outbox_cancelled,
    }
