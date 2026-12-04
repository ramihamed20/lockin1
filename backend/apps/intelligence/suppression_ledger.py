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


class SuppressionLedgerIntegrityError(ValueError):
    """Raised fail-closed when the suppression ledger is corrupt, tampered, or unwritable."""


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


def get_suppression_intent_path(ledger_path: Path | None = None) -> Path:
    """Independent pre-commit WAL intent file paired with the external hash-chained ledger."""
    target = ledger_path or get_suppression_ledger_path()
    return target.with_suffix(".intent.ndjson")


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
                raise SuppressionLedgerIntegrityError(
                    f"Corrupt suppression ledger JSON at line {lineno}"
                ) from exc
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
            raise SuppressionLedgerIntegrityError(f"Suppression ledger sequence gap at entry {idx}")
        if str(entry.get("prev_hash", "")) != prev_hash:
            raise SuppressionLedgerIntegrityError(
                f"Suppression ledger prev_hash mismatch at seq {idx}"
            )
        if str(entry.get("classification", "")) != LEDGER_CLASSIFICATION:
            raise SuppressionLedgerIntegrityError(
                f"Suppression ledger invalid classification at seq {idx}"
            )
        recorded_hash = str(entry.get("entry_hash", ""))
        body = {k: v for k, v in entry.items() if k != "entry_hash"}
        expected_hash = _compute_entry_hash(body)
        if recorded_hash != expected_hash:
            raise SuppressionLedgerIntegrityError(
                f"Suppression ledger tamper detected at seq {idx}"
            )
        prev_hash = recorded_hash

    return {
        "path": str(target),
        "exists": True,
        "entry_count": len(entries),
        "chain_valid": True,
        "head_hash": prev_hash,
        "classification": LEDGER_CLASSIFICATION,
    }


def write_durable_suppression_intent(
    record: PrivacySuppressionRecord,
    *,
    ledger_path: Path | None = None,
) -> dict[str, Any]:
    """Phase 1 (pre-commit WAL): fsync suppression intent to independent storage before DB commit.

    Closes the crash window between PostgreSQL COMMIT and `transaction.on_commit()` external ACK.
    If the worker crashes immediately after DB commit, recovery promotes this durable intent
    into the hash-chained ledger and enforces it fail-closed.
    """
    target = ledger_path or get_suppression_ledger_path()
    intent_path = get_suppression_intent_path(target)
    intent_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = target.with_suffix(".lock")
    body: dict[str, Any] = {
        "schema_version": 1,
        "phase": "pre_commit_intent",
        "classification": LEDGER_CLASSIFICATION,
        "record_id": str(record.pk),
        "subject_user_id": str(record.subject_user_id),
        "action": str(record.action),
        "min_memory_epoch": int(record.min_memory_epoch),
        "effective_at": record.effective_at.isoformat(),
        "reason": str(record.reason or "")[:120],
        "recorded_at": timezone.now().isoformat(),
    }
    intent_entry = {**body, "intent_hash": _compute_entry_hash(body)}
    line = json.dumps(intent_entry, sort_keys=True, separators=(",", ":")) + "\n"
    try:
        with lock_path.open("a+", encoding="utf-8") as lock_fh:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX)
            try:
                with intent_path.open("a", encoding="utf-8") as out_fh:
                    out_fh.write(line)
                    out_fh.flush()
                    os.fsync(out_fh.fileno())
                _fsync_directory(intent_path.parent)
            finally:
                fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to write durable pre-commit suppression intent to {intent_path}: {exc}"
        ) from exc
    return intent_entry


def _append_entry_to_chain_locked(
    *,
    target: Path,
    existing_entries: list[dict[str, Any]],
    record_id: str,
    subject_user_id: str,
    action: str,
    min_memory_epoch: int,
    effective_at_iso: str,
    reason: str,
) -> dict[str, Any]:
    """Append a single suppression entry to the hash-chained NDJSON file under LOCK_EX."""
    prev_hash = GENESIS_HASH
    for entry in existing_entries:
        if str(entry.get("record_id")) == record_id:
            return entry
        prev_hash = str(entry.get("entry_hash", prev_hash))

    seq = len(existing_entries) + 1
    body: dict[str, Any] = {
        "schema_version": 1,
        "seq": seq,
        "classification": LEDGER_CLASSIFICATION,
        "prev_hash": prev_hash,
        "record_id": record_id,
        "subject_user_id": subject_user_id,
        "action": action,
        "min_memory_epoch": int(min_memory_epoch),
        "effective_at": effective_at_iso,
        "reason": reason[:120],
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
    existing_entries.append(matched)
    return matched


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
            matched = _append_entry_to_chain_locked(
                target=target,
                existing_entries=existing_entries,
                record_id=rec_id_str,
                subject_user_id=str(record.subject_user_id),
                action=str(record.action),
                min_memory_epoch=int(record.min_memory_epoch),
                effective_at_iso=record.effective_at.isoformat(),
                reason=str(record.reason or "")[:120],
            )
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


def _promote_unacked_intents(*, ledger_path: Path) -> int:
    """Promote any crash-interrupted pre-commit durable intents into the hash-chained ledger."""
    intent_path = get_suppression_intent_path(ledger_path)
    if not intent_path.exists():
        return 0
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = ledger_path.with_suffix(".lock")
    promoted = 0
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX)
        try:
            intents = _read_ledger_entries_locked(intent_path)
            if not intents:
                return 0
            existing_entries = _read_ledger_entries_locked(ledger_path)
            known_ids = {str(e.get("record_id")) for e in existing_entries}
            for item in intents:
                rec_id = str(item.get("record_id", "")).strip()
                if not rec_id or rec_id in known_ids:
                    continue
                if str(item.get("classification", "")) != LEDGER_CLASSIFICATION:
                    raise SuppressionLedgerIntegrityError(
                        f"Invalid intent classification for record {rec_id}"
                    )
                recorded_intent_hash = str(item.get("intent_hash", ""))
                body = {k: v for k, v in item.items() if k != "intent_hash"}
                if recorded_intent_hash != _compute_entry_hash(body):
                    raise SuppressionLedgerIntegrityError(
                        f"Tampered suppression intent detected for record {rec_id}"
                    )
                _append_entry_to_chain_locked(
                    target=ledger_path,
                    existing_entries=existing_entries,
                    record_id=rec_id,
                    subject_user_id=str(item["subject_user_id"]),
                    action=str(item["action"]),
                    min_memory_epoch=int(item["min_memory_epoch"]),
                    effective_at_iso=str(item["effective_at"]),
                    reason=str(item.get("reason", ""))[:120],
                )
                known_ids.add(rec_id)
                promoted += 1
        finally:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
    return promoted


def suppression_ledger_health(*, ledger_path: Path | None = None) -> dict[str, Any]:
    """Return zero-PII durability & crash-recovery health for Admin 3.0 observability."""
    target = ledger_path or get_suppression_ledger_path()
    try:
        ver = verify_external_ledger(ledger_path=target)
        chain_error = ""
    except SuppressionLedgerIntegrityError as exc:
        ver = {
            "path": str(target),
            "exists": target.exists(),
            "entry_count": 0,
            "chain_valid": False,
            "head_hash": "",
            "classification": LEDGER_CLASSIFICATION,
        }
        chain_error = str(exc)[:240]

    acked_ids = set(
        PrivacySuppressionLedgerReceipt.objects.values_list("suppression_record_id", flat=True)
    )
    unacked_db = PrivacySuppressionRecord.objects.exclude(pk__in=acked_ids).count()

    intent_path = get_suppression_intent_path(target)
    pending_intents = 0
    if intent_path.exists():
        try:
            lock_path = target.with_suffix(".lock")
            with lock_path.open("a+", encoding="utf-8") as lock_fh:
                fcntl.flock(lock_fh.fileno(), fcntl.LOCK_SH)
                try:
                    existing_ids = {
                        str(e.get("record_id")) for e in _read_ledger_entries_locked(target)
                    }
                    intent_entries = _read_ledger_entries_locked(intent_path)
                    pending_intents = sum(
                        1
                        for it in intent_entries
                        if str(it.get("record_id", "")) not in existing_ids
                    )
                finally:
                    fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
        except SuppressionLedgerIntegrityError:
            ver["chain_valid"] = False
            pending_intents = -1

    return {
        **ver,
        "unacknowledged_db_records": unacked_db,
        "pending_intents": pending_intents,
        "healthy": bool(ver["chain_valid"] and unacked_db == 0 and pending_intents == 0),
        "chain_error": chain_error,
    }


def _purge_p2_user_rows(
    *,
    user_id: UUID,
    effective_at: datetime | None,
    now: datetime,
) -> None:
    """Purge P2 derived intelligence rows on account erasure or post-backup memory reset replay."""
    from apps.study_plans.v3_models import PlanPatchProposal

    from .models import (
        DiagnosticHypothesis,
        DirtyConceptQueue,
        Intervention,
        LearningDecision,
        PersonalBundle,
        StrategyOutcomeRecord,
    )

    if effective_at is None:
        DirtyConceptQueue.objects.filter(user_id=user_id).delete()
        PersonalBundle.objects.filter(user_id=user_id).delete()
        Intervention.objects.filter(user_id=user_id).delete()
        LearningDecision.objects.filter(user_id=user_id).delete()
        DiagnosticHypothesis.objects.filter(user_id=user_id).delete()
        StrategyOutcomeRecord.objects.filter(user_id=user_id).delete()
        PlanPatchProposal.objects.filter(user_id=user_id).delete()
        return

    DirtyConceptQueue.objects.filter(user_id=user_id, dirty_since__lte=effective_at).delete()
    PersonalBundle.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
    Intervention.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
    LearningDecision.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
    DiagnosticHypothesis.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
    StrategyOutcomeRecord.objects.filter(user_id=user_id, recorded_at__lte=effective_at).delete()
    PlanPatchProposal.objects.filter(
        user_id=user_id,
        status=PlanPatchProposal.Status.PROPOSED,
        created_at__lte=effective_at,
    ).update(status=PlanPatchProposal.Status.CANCELLED, confirm_token="", updated_at=now)


def reconcile_external_suppression_ledger(
    *,
    ledger_path: Path | None = None,
    fail_closed: bool = True,
) -> dict[str, Any]:
    """Bi-directional durable sync, crash-intent promotion & PITR backup-gap recovery.

    1. Verifies existing external hash chain fail-closed before mutating anything.
    2. Promotes any crash-interrupted pre-commit durable intents (closing DB-commit->ACK crash gap).
    3. Pushes any un-acknowledged DB `PrivacySuppressionRecord` rows to the external ledger.
    4. Re-verifies the external hash chain and automatically rehydrates & enforces any
       suppression record missing from PostgreSQL (covering older-backup restores).
    """
    from apps.accounts.privacy_suppression import apply_privacy_suppression_records

    target = ledger_path or get_suppression_ledger_path()

    # Step 0: Fail-closed integrity check BEFORE promoting or mutating.
    if target.exists():
        try:
            verify_external_ledger(ledger_path=target)
        except SuppressionLedgerIntegrityError:
            if fail_closed:
                raise

    # Step 1: Promote crash-interrupted durable pre-commit intents into the hash chain.
    intents_promoted = _promote_unacked_intents(ledger_path=target)

    # Step 2: Ensure every DB suppression record has an fsync-acked external ledger entry.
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

    # Step 3: Verify external hash chain & detect backup-gap records missing from DB.
    verification = verify_external_ledger(ledger_path=target)
    if not verification["exists"]:
        return {
            "ledger_path": str(target),
            "intents_promoted": intents_promoted,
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
                _purge_p2_user_rows(user_id=uid, effective_at=None, now=now)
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
                _purge_p2_user_rows(user_id=uid, effective_at=rec.effective_at, now=now)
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
        "intents_promoted": intents_promoted,
        "pushed_to_external": pushed_to_external,
        "rehydrated_from_external": rehydrated_count,
        "intelligence_evidences_purged": intelligence_evidences_purged,
        "intelligence_states_purged": intelligence_states_purged,
        "outbox_cancelled": outbox_cancelled,
    }
