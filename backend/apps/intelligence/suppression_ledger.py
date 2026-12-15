"""Automatic durable external Privacy Suppression Ledger (WP-03 / §4 Anti-Resurrection).

Provides crash-safe, fsync-flushed, HMAC-SHA256-authenticated, hash-chained persistence
of every `accounts.PrivacySuppressionRecord` outside PostgreSQL backups so database
recovery-point gaps (PITR / older backup restores) can NEVER resurrect erased
accounts or reset learning memory, while rolled-back DB transactions NEVER falsely
erase valid student data.

Legal & Privacy Classification:
- Contains opaque `subject_user_id` UUIDs (zero direct email/name/answers).
- Explicitly classified as `pseudonymized_personal_linked_not_anonymous` —
  NEVER classified as anonymous data.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any, TextIO
from uuid import UUID

from django.conf import settings
from django.core.files import locks
from django.db import connection, transaction
from django.utils import timezone

from apps.accounts.models import PrivacySuppressionRecord, User

from .models import (
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvidence,
    LearningOutboxEvent,
    PrivacySuppressionLedgerReceipt,
    StarmoNudgeDelivery,
)

LEDGER_CLASSIFICATION = "pseudonymized_personal_linked_not_anonymous"
GENESIS_HASH = "0" * 64
_HMAC_DOMAIN = b"lockin:privacy_suppression_ledger:v2"


class SuppressionLedgerIntegrityError(ValueError):
    """Raised fail-closed when the ledger is corrupt, tampered, rolled back, or unwritable."""


def _acquire_file_lock(file: TextIO, flags: int) -> None:
    if not locks.lock(file, flags):
        raise OSError("Could not acquire the suppression ledger file lock.")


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


def _hmac_key() -> bytes:
    raw = (
        getattr(settings, "PRIVACY_SUPPRESSION_LEDGER_HMAC_KEY", None)
        or os.environ.get("LOCKIN_PRIVACY_SUPPRESSION_LEDGER_HMAC_KEY", "")
        or getattr(settings, "SECRET_KEY", "")
    )
    return hashlib.sha256(_HMAC_DOMAIN + str(raw).encode("utf-8")).digest()


def _canonical_json(obj: dict[str, Any]) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def _compute_entry_hash(entry_without_hash: dict[str, Any]) -> str:
    return hashlib.sha256(_canonical_json(entry_without_hash)).hexdigest()


def _compute_entry_mac(entry_without_mac: dict[str, Any]) -> str:
    return hmac.new(_hmac_key(), _canonical_json(entry_without_mac), hashlib.sha256).hexdigest()


def _enforce_secure_permissions(path: Path, *, is_dir: bool = False) -> None:
    with contextlib.suppress(OSError):
        os.chmod(path, 0o700 if is_dir else 0o600)


def _ensure_parent_dir(target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    _enforce_secure_permissions(target.parent, is_dir=True)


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


def _current_pg_xid() -> int | None:
    """Return PostgreSQL's 64-bit monotonic transaction ID for two-phase rollback verification."""
    if connection.vendor != "postgresql":
        return None
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_current_xact_id()::text")
            row = cursor.fetchone()
            return int(row[0]) if row and row[0] is not None else None
    except Exception:  # noqa: BLE001
        return None


def _pg_xid_commit_status(pg_xid: int | None) -> str:
    """Inspect PostgreSQL commit log (`pg_xact`) to distinguish committed vs aborted transactions.

    Returns one of: 'committed', 'aborted', 'in_progress', 'future_or_unknown'.
    On an older-backup restore, `pg_xid >= snapshot_xmax` returns 'future_or_unknown' so recovery
    fails closed and promotes the suppression intent.
    """
    if pg_xid is None or connection.vendor != "postgresql":
        return "future_or_unknown"
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_snapshot_xmax(pg_current_snapshot())::text")
            row = cursor.fetchone()
            xmax = int(row[0]) if row and row[0] is not None else 0
            if int(pg_xid) >= xmax:
                return "future_or_unknown"
            cursor.execute("SELECT pg_xact_status(%s::text::xid8)", [str(int(pg_xid))])
            st_row = cursor.fetchone()
            status = str(st_row[0]) if st_row and st_row[0] is not None else ""
            if status == "aborted":
                return "aborted"
            if status == "in progress":
                return "in_progress"
            if status == "committed":
                return "committed"
            return "future_or_unknown"
    except Exception:  # noqa: BLE001
        return "future_or_unknown"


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
                    f"Corrupt or truncated suppression ledger JSON at line {lineno}"
                ) from exc
            if not isinstance(obj, dict):
                raise SuppressionLedgerIntegrityError(
                    f"Invalid suppression ledger record structure at line {lineno}"
                )
            entries.append(obj)
    return entries


def _verify_against_db_receipts(*, target: Path, entries: list[dict[str, Any]]) -> None:
    """Fail closed if the external filesystem ledger was rolled back or truncated relative to DB."""
    receipts = list(
        PrivacySuppressionLedgerReceipt.objects.filter(ledger_path=str(target)[:255]).order_by(
            "ledger_seq"
        )
    )
    if not receipts:
        return
    max_receipt_seq = max(int(r.ledger_seq) for r in receipts)
    if len(entries) < max_receipt_seq:
        raise SuppressionLedgerIntegrityError(
            "External suppression ledger filesystem rollback or truncation detected: "
            f"external entry_count={len(entries)} < acknowledged DB receipt seq={max_receipt_seq}."
        )
    by_seq = {int(e.get("seq", -1)): e for e in entries}
    for receipt in receipts:
        ext = by_seq.get(int(receipt.ledger_seq))
        if ext is None:
            raise SuppressionLedgerIntegrityError(
                f"External suppression ledger missing acknowledged seq={receipt.ledger_seq}."
            )
        if str(ext.get("record_id", "")) != str(receipt.suppression_record_id) or str(
            ext.get("entry_hash", "")
        ) != str(receipt.entry_hash):
            raise SuppressionLedgerIntegrityError(
                f"External suppression ledger divergence/rollback at seq={receipt.ledger_seq}."
            )


def verify_external_ledger(
    *,
    ledger_path: Path | None = None,
    check_db_receipts: bool = True,
) -> dict[str, Any]:
    """Verify hash-chain, HMAC-SHA256 authentication, classification & DB-receipt monotonicity."""
    target = ledger_path or get_suppression_ledger_path()
    if not target.exists():
        if check_db_receipts:
            _verify_against_db_receipts(target=target, entries=[])
        return {
            "path": str(target),
            "exists": False,
            "entry_count": 0,
            "chain_valid": True,
            "hmac_verified": True,
            "head_hash": GENESIS_HASH,
            "classification": LEDGER_CLASSIFICATION,
        }

    _ensure_parent_dir(target)
    lock_path = target.with_suffix(".lock")
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        _enforce_secure_permissions(lock_path)
        _acquire_file_lock(lock_fh, locks.LOCK_SH)
        try:
            entries = _read_ledger_entries_locked(target)
        finally:
            locks.unlock(lock_fh)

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
        body = {k: v for k, v in entry.items() if k not in ("entry_hash", "entry_mac")}
        expected_hash = _compute_entry_hash(body)
        if not hmac.compare_digest(recorded_hash, expected_hash):
            raise SuppressionLedgerIntegrityError(
                f"Suppression ledger hash tamper detected at seq {idx}"
            )
        recorded_mac = str(entry.get("entry_mac", ""))
        schema_ver = int(entry.get("schema_version", 1))
        if schema_ver >= 2 or recorded_mac:
            mac_body = {k: v for k, v in entry.items() if k != "entry_mac"}
            expected_mac = _compute_entry_mac(mac_body)
            if not recorded_mac or not hmac.compare_digest(recorded_mac, expected_mac):
                raise SuppressionLedgerIntegrityError(
                    f"Suppression ledger HMAC authentication failure at seq {idx}"
                )
        prev_hash = recorded_hash

    if check_db_receipts:
        _verify_against_db_receipts(target=target, entries=entries)

    return {
        "path": str(target),
        "exists": True,
        "entry_count": len(entries),
        "chain_valid": True,
        "hmac_verified": True,
        "head_hash": prev_hash,
        "classification": LEDGER_CLASSIFICATION,
    }


def write_durable_suppression_intent(
    record: PrivacySuppressionRecord,
    *,
    ledger_path: Path | None = None,
) -> dict[str, Any]:
    """Phase 1 (pre-commit WAL): fsync authenticated suppression intent before DB commit.

    Records PostgreSQL's `pg_xid` so crash recovery distinguishes committed transactions
    (promote & enforce fail-closed) from rolled-back transactions (do not erase valid data).
    """
    target = ledger_path or get_suppression_ledger_path()
    intent_path = get_suppression_intent_path(target)
    try:
        _ensure_parent_dir(intent_path)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to prepare durable suppression ledger directory {intent_path.parent}: {exc}"
        ) from exc
    lock_path = target.with_suffix(".lock")
    body: dict[str, Any] = {
        "schema_version": 2,
        "phase": "pre_commit_intent",
        "classification": LEDGER_CLASSIFICATION,
        "record_id": str(record.pk),
        "subject_user_id": str(record.subject_user_id),
        "action": str(record.action),
        "min_memory_epoch": int(record.min_memory_epoch),
        "effective_at": record.effective_at.isoformat(),
        "reason": str(record.reason or "")[:120],
        "pg_xid": _current_pg_xid(),
        "recorded_at": timezone.now().isoformat(),
    }
    with_hash = {**body, "intent_hash": _compute_entry_hash(body)}
    intent_entry = {**with_hash, "intent_mac": _compute_entry_mac(with_hash)}
    line = json.dumps(intent_entry, sort_keys=True, separators=(",", ":")) + "\n"
    try:
        with lock_path.open("a+", encoding="utf-8") as lock_fh:
            _enforce_secure_permissions(lock_path)
            _acquire_file_lock(lock_fh, locks.LOCK_EX)
            try:
                with intent_path.open("a", encoding="utf-8") as out_fh:
                    out_fh.write(line)
                    out_fh.flush()
                    os.fsync(out_fh.fileno())
                _enforce_secure_permissions(intent_path)
                _fsync_directory(intent_path.parent)
            finally:
                locks.unlock(lock_fh)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to write durable pre-commit suppression intent to {intent_path}: {exc}"
        ) from exc
    return intent_entry


def write_durable_suppression_abort(
    *,
    record_id: UUID | str,
    reason: str = "db_transaction_rolled_back",
    ledger_path: Path | None = None,
) -> dict[str, Any]:
    """Append an authenticated rollback_abort marker so rolled-back TXs never erase valid data."""
    target = ledger_path or get_suppression_ledger_path()
    intent_path = get_suppression_intent_path(target)
    _ensure_parent_dir(intent_path)
    lock_path = target.with_suffix(".lock")
    body: dict[str, Any] = {
        "schema_version": 2,
        "phase": "rollback_abort",
        "classification": LEDGER_CLASSIFICATION,
        "record_id": str(record_id),
        "reason": str(reason or "db_transaction_rolled_back")[:120],
        "recorded_at": timezone.now().isoformat(),
    }
    with_hash = {**body, "intent_hash": _compute_entry_hash(body)}
    abort_entry = {**with_hash, "intent_mac": _compute_entry_mac(with_hash)}
    line = json.dumps(abort_entry, sort_keys=True, separators=(",", ":")) + "\n"
    try:
        with lock_path.open("a+", encoding="utf-8") as lock_fh:
            _enforce_secure_permissions(lock_path)
            _acquire_file_lock(lock_fh, locks.LOCK_EX)
            try:
                with intent_path.open("a", encoding="utf-8") as out_fh:
                    out_fh.write(line)
                    out_fh.flush()
                    os.fsync(out_fh.fileno())
                _enforce_secure_permissions(intent_path)
                _fsync_directory(intent_path.parent)
            finally:
                locks.unlock(lock_fh)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to write suppression rollback abort marker to {intent_path}: {exc}"
        ) from exc
    return abort_entry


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
    """Append one HMAC-authenticated suppression entry to the hash-chained NDJSON under LOCK_EX."""
    prev_hash = GENESIS_HASH
    for entry in existing_entries:
        if str(entry.get("record_id")) == record_id:
            return entry
        prev_hash = str(entry.get("entry_hash", prev_hash))

    seq = len(existing_entries) + 1
    body: dict[str, Any] = {
        "schema_version": 2,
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
    with_hash = {**body, "entry_hash": entry_hash}
    matched = {**with_hash, "entry_mac": _compute_entry_mac(with_hash)}
    line = json.dumps(matched, sort_keys=True, separators=(",", ":")) + "\n"
    try:
        with target.open("a", encoding="utf-8") as out_fh:
            out_fh.write(line)
            out_fh.flush()
            os.fsync(out_fh.fileno())
        _enforce_secure_permissions(target)
        _fsync_directory(target.parent)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to append durable suppression record to {target}: {exc}"
        ) from exc
    existing_entries.append(matched)
    return matched


def persist_suppression_record_durably(
    record: PrivacySuppressionRecord,
    *,
    ledger_path: Path | None = None,
) -> PrivacySuppressionLedgerReceipt:
    """Append a PrivacySuppressionRecord to the fsync-durable external ledger and record ACK."""
    target = ledger_path or get_suppression_ledger_path()
    try:
        _ensure_parent_dir(target)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to create durable suppression ledger directory {target.parent}: {exc}"
        ) from exc
    lock_path = target.with_suffix(".lock")

    rec_id_str = str(record.pk)
    try:
        with lock_path.open("a+", encoding="utf-8") as lock_fh:
            _enforce_secure_permissions(lock_path)
            _acquire_file_lock(lock_fh, locks.LOCK_EX)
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
                locks.unlock(lock_fh)
    except OSError as exc:
        raise SuppressionLedgerIntegrityError(
            f"Unable to lock/write durable suppression ledger {target}: {exc}"
        ) from exc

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


def _verify_intent_entry(item: dict[str, Any]) -> None:
    rec_id = str(item.get("record_id", "")).strip()
    if str(item.get("classification", "")) != LEDGER_CLASSIFICATION:
        raise SuppressionLedgerIntegrityError(f"Invalid intent classification for record {rec_id}")
    recorded_intent_hash = str(item.get("intent_hash", ""))
    body = {k: v for k, v in item.items() if k not in ("intent_hash", "intent_mac")}
    if not hmac.compare_digest(recorded_intent_hash, _compute_entry_hash(body)):
        raise SuppressionLedgerIntegrityError(
            f"Tampered suppression intent hash detected for record {rec_id}"
        )
    recorded_mac = str(item.get("intent_mac", ""))
    if int(item.get("schema_version", 1)) >= 2 or recorded_mac:
        mac_body = {k: v for k, v in item.items() if k != "intent_mac"}
        if not recorded_mac or not hmac.compare_digest(recorded_mac, _compute_entry_mac(mac_body)):
            raise SuppressionLedgerIntegrityError(
                f"Tampered suppression intent HMAC detected for record {rec_id}"
            )


def _promote_unacked_intents(*, ledger_path: Path) -> tuple[int, int]:
    """Promote committed crash-interrupted intents while discarding rolled-back DB transactions.

    Returns `(promoted_count, aborted_skipped_count)`.
    """
    intent_path = get_suppression_intent_path(ledger_path)
    if not intent_path.exists():
        return 0, 0
    _ensure_parent_dir(ledger_path)
    lock_path = ledger_path.with_suffix(".lock")
    promoted = 0
    aborted_skipped = 0
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        _enforce_secure_permissions(lock_path)
        _acquire_file_lock(lock_fh, locks.LOCK_EX)
        try:
            intents = _read_ledger_entries_locked(intent_path)
            if not intents:
                return 0, 0

            # Verify every intent/abort record fail-closed first.
            aborted_ids: set[str] = set()
            pending_candidates: list[dict[str, Any]] = []
            for item in intents:
                _verify_intent_entry(item)
                rec_id = str(item.get("record_id", "")).strip()
                if item.get("phase") == "rollback_abort":
                    if rec_id:
                        aborted_ids.add(rec_id)
                else:
                    pending_candidates.append(item)

            existing_entries = _read_ledger_entries_locked(ledger_path)
            known_ids = {str(e.get("record_id")) for e in existing_entries}
            newly_aborted_lines: list[str] = []

            for item in pending_candidates:
                rec_id = str(item.get("record_id", "")).strip()
                if not rec_id or rec_id in known_ids:
                    continue
                if rec_id in aborted_ids:
                    aborted_skipped += 1
                    continue

                pg_xid_raw = item.get("pg_xid")
                pg_xid = int(pg_xid_raw) if pg_xid_raw is not None else None
                tx_status = _pg_xid_commit_status(pg_xid)

                if tx_status == "aborted":
                    # PostgreSQL commit log confirms this transaction rolled back cleanly!
                    aborted_ids.add(rec_id)
                    aborted_skipped += 1
                    abort_body = {
                        "schema_version": 2,
                        "phase": "rollback_abort",
                        "classification": LEDGER_CLASSIFICATION,
                        "record_id": rec_id,
                        "reason": "pg_xact_status_aborted",
                        "recorded_at": timezone.now().isoformat(),
                    }
                    with_h = {**abort_body, "intent_hash": _compute_entry_hash(abort_body)}
                    abort_entry = {**with_h, "intent_mac": _compute_entry_mac(with_h)}
                    newly_aborted_lines.append(
                        json.dumps(abort_entry, sort_keys=True, separators=(",", ":")) + "\n"
                    )
                    continue

                if tx_status == "in_progress":
                    # Transaction is still executing right now; do not promote prematurely.
                    continue

                # tx_status is 'committed' or 'future_or_unknown' (backup restore / non-PG):
                # fail closed -> promote to durable hash-chained ledger!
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

            if newly_aborted_lines:
                with intent_path.open("a", encoding="utf-8") as out_fh:
                    out_fh.writelines(newly_aborted_lines)
                    out_fh.flush()
                    os.fsync(out_fh.fileno())
                _enforce_secure_permissions(intent_path)
                _fsync_directory(intent_path.parent)
        finally:
            locks.unlock(lock_fh)
    return promoted, aborted_skipped


def suppression_ledger_health(*, ledger_path: Path | None = None) -> dict[str, Any]:
    """Return zero-PII durability & crash-recovery health for Admin 3.0 observability."""
    target = ledger_path or get_suppression_ledger_path()
    try:
        ver = verify_external_ledger(ledger_path=target, check_db_receipts=True)
        chain_error = ""
    except SuppressionLedgerIntegrityError as exc:
        ver = {
            "path": str(target),
            "exists": target.exists(),
            "entry_count": 0,
            "chain_valid": False,
            "hmac_verified": False,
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
                _enforce_secure_permissions(lock_path)
                _acquire_file_lock(lock_fh, locks.LOCK_SH)
                try:
                    existing_ids = {
                        str(e.get("record_id")) for e in _read_ledger_entries_locked(target)
                    }
                    intent_entries = _read_ledger_entries_locked(intent_path)
                    aborted_ids = {
                        str(it.get("record_id", ""))
                        for it in intent_entries
                        if it.get("phase") == "rollback_abort"
                    }
                    pending_intents = sum(
                        1
                        for it in intent_entries
                        if it.get("phase") != "rollback_abort"
                        and str(it.get("record_id", "")) not in existing_ids
                        and str(it.get("record_id", "")) not in aborted_ids
                    )
                finally:
                    locks.unlock(lock_fh)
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
    """Purge P2 derived intelligence rows & reconcile intelligence Study Plan tasks."""
    from apps.study_plans.intelligence_adapter import reconcile_intelligence_plan_tasks_for_user
    from apps.study_plans.v3_models import PlanPatchProposal

    from .models import (
        AIGeneratedArtifact,
        DiagnosticHypothesis,
        DirtyConceptQueue,
        Intervention,
        LearningDecision,
        PersonalBundle,
        StrategyOutcomeRecord,
    )

    if effective_at is None:
        AIGeneratedArtifact.objects.filter(owner_id=user_id).delete()
        DirtyConceptQueue.objects.filter(user_id=user_id).delete()
        PersonalBundle.objects.filter(user_id=user_id).delete()
        Intervention.objects.filter(user_id=user_id).delete()
        LearningDecision.objects.filter(user_id=user_id).delete()
        DiagnosticHypothesis.objects.filter(user_id=user_id).delete()
        StrategyOutcomeRecord.objects.filter(user_id=user_id).delete()
        StarmoNudgeDelivery.objects.filter(user_id=user_id).delete()
        PlanPatchProposal.objects.filter(user_id=user_id).delete()
    else:
        AIGeneratedArtifact.objects.filter(owner_id=user_id, created_at__lte=effective_at).delete()
        DirtyConceptQueue.objects.filter(user_id=user_id, dirty_since__lte=effective_at).delete()
        PersonalBundle.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
        Intervention.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
        LearningDecision.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
        DiagnosticHypothesis.objects.filter(user_id=user_id, created_at__lte=effective_at).delete()
        StrategyOutcomeRecord.objects.filter(
            user_id=user_id, recorded_at__lte=effective_at
        ).delete()
        StarmoNudgeDelivery.objects.filter(user_id=user_id, delivered_at__lte=effective_at).delete()
        PlanPatchProposal.objects.filter(
            user_id=user_id,
            status=PlanPatchProposal.Status.PROPOSED,
            created_at__lte=effective_at,
        ).update(status=PlanPatchProposal.Status.CANCELLED, confirm_token="", updated_at=now)

    u = User.objects.filter(pk=user_id).first()
    if u is not None:
        reconcile_intelligence_plan_tasks_for_user(user=u, reason="privacy_suppression_reconcile")


def reconcile_external_suppression_ledger(
    *,
    ledger_path: Path | None = None,
    fail_closed: bool = True,
) -> dict[str, Any]:
    """Bi-directional durable sync, crash-intent promotion & PITR backup-gap recovery.

    1. Verifies existing external hash chain, HMAC-SHA256 & DB-receipt monotonicity fail-closed.
    2. Promotes committed crash-interrupted intents while discarding rolled-back TX intents.
    3. Pushes any un-acknowledged DB `PrivacySuppressionRecord` rows to the external ledger.
    4. Re-verifies external chain & automatically rehydrates/enforces any suppression record
       missing from PostgreSQL (covering older-backup restores).
    """
    from apps.accounts.privacy_suppression import apply_privacy_suppression_records

    target = ledger_path or get_suppression_ledger_path()

    # Step 0: Fail-closed integrity & filesystem-rollback check BEFORE promoting or mutating.
    try:
        verify_external_ledger(ledger_path=target, check_db_receipts=True)
    except SuppressionLedgerIntegrityError:
        if fail_closed:
            raise

    # Step 1: Promote crash-interrupted committed intents (discarding rolled-back TX intents).
    intents_promoted, intents_aborted = _promote_unacked_intents(ledger_path=target)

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
    verification = verify_external_ledger(ledger_path=target, check_db_receipts=True)
    if not verification["exists"]:
        return {
            "ledger_path": str(target),
            "intents_promoted": intents_promoted,
            "intents_aborted": intents_aborted,
            "pushed_to_external": pushed_to_external,
            "rehydrated_from_external": 0,
            "intelligence_evidences_purged": 0,
            "intelligence_states_purged": 0,
            "outbox_cancelled": 0,
            "chain_valid": True,
            "hmac_verified": True,
            "classification": LEDGER_CLASSIFICATION,
        }

    lock_path = target.with_suffix(".lock")
    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        _enforce_secure_permissions(lock_path)
        _acquire_file_lock(lock_fh, locks.LOCK_SH)
        try:
            entries = _read_ledger_entries_locked(target)
        finally:
            locks.unlock(lock_fh)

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
        "hmac_verified": True,
        "classification": LEDGER_CLASSIFICATION,
        "intents_promoted": intents_promoted,
        "intents_aborted": intents_aborted,
        "pushed_to_external": pushed_to_external,
        "rehydrated_from_external": rehydrated_count,
        "intelligence_evidences_purged": intelligence_evidences_purged,
        "intelligence_states_purged": intelligence_states_purged,
        "outbox_cancelled": outbox_cancelled,
    }
