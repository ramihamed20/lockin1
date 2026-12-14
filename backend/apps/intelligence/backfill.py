"""WP-03 Resumable, Idempotent Historical Backfill & Canonical Payload Builders.

Design invariants:
- Both live domain hooks and historical backfill call the SAME payload/key builders so
  `(source_system, source_record_id, event_type)` and `payload_digest` match 100%:
  re-running backfill over live-emitted rows is strictly idempotent (`duplicate`), never
  creating double evidence or 409 digest conflicts.
- Supports ALL approved historical sources:
  `questions`, `question_retries`, `assessments`, `active_study`, `learn_from_others`,
  `review`, `written`, `explain_attempts`, `focus_sessions` (incl. `FocusSessionParticipant`).
- Legacy unversioned rows are NEVER reconstructed from mutable live content; they are
  explicitly skipped and counted under `skipped_unversioned`.
- Automatically reconciles the external Privacy Suppression Ledger BEFORE scanning
  historical rows on live runs so post-restore gaps can NEVER resurrect erased/reset users.
- Suppressed, memory-reset (`occurred_at <= memory_reset_at`), and deleted users are
  strictly skipped (`skipped_suppressed`) and never resurrected.
- Persists resumable keyset cursors in `BackfillJobCursor` (non-personal metadata) and
  supports `--dry-run` for exact reconciliation before writing a single row.
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db import connection, transaction
from django.db.models import Q
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.accounts.models import User
from apps.assessments.models import Attempt, AttemptQuestion
from apps.content.models import LearnFromOthersAnswer, SheetSummary, StudyAssistanceIdea
from apps.focus.models import ActiveStudyAnswer, FocusSession, FocusSessionParticipant
from apps.knowledge.models import ExplainAttempt
from apps.questions.models import (
    QuestionAnswer,
    QuestionRetryLog,
    WrittenAttempt,
    WrittenExamSession,
)
from apps.questions.written_grading import score as score_written_rubric
from apps.review.models import ReviewAnswerLog

from .events import _is_suppressed_for_user, emit_learning_event
from .flags import is_flag_enabled
from .models import BackfillJobCursor, LearningEvent, LearningOutboxEvent
from .suppression_ledger import reconcile_external_suppression_ledger

TRIPOLI_TZ = ZoneInfo("Africa/Tripoli")

ALL_BACKFILL_SOURCES = (
    "questions",
    "question_retries",
    "assessments",
    "active_study",
    "learn_from_others",
    "review",
    "written",
    "written_exams",
    "explain_attempts",
    "focus_sessions",
)


def _normalize_option_set(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    return sorted(str(item) for item in raw if item is not None)


def build_question_answer_event_kwargs(answer: QuestionAnswer) -> dict[str, Any]:
    """Canonical event parameters for `questions.QuestionAnswer` (live & backfill)."""
    version = answer.version
    return {
        "user": answer.user,
        "event_type": LearningEvent.EventType.QUESTION_ANSWERED,
        "source_system": "questions",
        "source_record_id": str(answer.pk),
        "idempotency_key": f"questions:answer:{answer.pk}",
        "occurred_at": answer.answered_at,
        "content_version_id": answer.version_id,
        "payload": {
            "target_type": "question_version",
            "target_id": str(answer.version_id),
            "question_id": str(answer.question_id),
            "item_key": f"question:{answer.question_id}",
            "was_correct": bool(answer.is_correct),
            "difficulty": str(getattr(version, "difficulty", "medium") or "medium").lower(),
            "item_type": str(
                getattr(version, "question_type", "single_choice") or "single_choice"
            ).lower(),
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_question_retry_event_kwargs(retry: QuestionRetryLog) -> dict[str, Any]:
    """Canonical event parameters for `questions.QuestionRetryLog`."""
    version = retry.version
    return {
        "user": retry.user,
        "event_type": LearningEvent.EventType.QUESTION_RETRIED,
        "source_system": "questions",
        "source_record_id": str(retry.pk),
        "idempotency_key": f"questions:retry:{retry.pk}",
        "occurred_at": retry.answered_at,
        "content_version_id": retry.version_id,
        "payload": {
            "target_type": "question_version",
            "target_id": str(retry.version_id),
            "question_id": str(retry.question_id),
            "item_key": f"question:{retry.question_id}",
            "was_correct": bool(retry.is_correct),
            "source_context": str(retry.source_context or "study_plan")[:32],
            "difficulty": str(getattr(version, "difficulty", "medium") or "medium").lower(),
            "item_type": str(
                getattr(version, "question_type", "single_choice") or "single_choice"
            ).lower(),
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_learn_from_others_answer_event_kwargs(
    answer: LearnFromOthersAnswer,
) -> dict[str, Any]:
    """Canonical event for authorized cross-university `content.LearnFromOthersAnswer`.

    Contributes to concept-level learning memory when mapped to verified CanonicalConcepts,
    while strictly keeping `counts_for_primary_curriculum=False` to preserve Study Plan
    and primary curriculum isolation.
    """
    version = answer.version
    return {
        "user": answer.user,
        "event_type": LearningEvent.EventType.QUESTION_ANSWERED,
        "source_system": "learn_from_others",
        "source_record_id": str(answer.pk),
        "idempotency_key": f"learn_from_others:answer:{answer.pk}",
        "occurred_at": answer.answered_at,
        "content_version_id": answer.version_id,
        "payload": {
            "target_type": "question_version",
            "target_id": str(answer.version_id),
            "question_id": str(version.question_id),
            "item_key": f"question:{version.question_id}",
            "was_correct": bool(answer.is_correct),
            "difficulty": str(getattr(version, "difficulty", "medium") or "medium").lower(),
            "item_type": str(
                getattr(version, "question_type", "single_choice") or "single_choice"
            ).lower(),
            "learning_scope": "learn_from_others",
            "counts_for_primary_curriculum": False,
            "pilot_route_id": str(answer.route_id),
        },
    }


def build_attempt_question_event_kwargs(
    aq: AttemptQuestion,
    *,
    selected_option_ids: list[Any],
    submitted_at: datetime,
) -> dict[str, Any]:
    """Canonical event parameters for graded `assessments.AttemptQuestion`."""
    was_correct = _normalize_option_set(selected_option_ids) == _normalize_option_set(
        aq.correct_option_ids
    )
    qv = aq.question_version
    question_id = getattr(qv, "question_id", None) if qv is not None else None
    return {
        "user": aq.attempt.user,
        "event_type": LearningEvent.EventType.QUIZ_QUESTION_ANSWERED,
        "source_system": "assessments",
        "source_record_id": str(aq.pk),
        "idempotency_key": f"assessments:aq:{aq.pk}",
        "occurred_at": submitted_at,
        "content_version_id": aq.question_version_id,
        "session_id": aq.attempt_id,
        "payload": {
            "target_type": "question_version",
            "target_id": str(aq.question_version_id),
            "attempt_id": str(aq.attempt_id),
            "quiz_id": str(aq.attempt.quiz_id),
            "item_key": f"question:{question_id}"
            if question_id
            else f"qv:{aq.question_version_id}",
            "was_correct": bool(was_correct),
            "difficulty": str(aq.difficulty or "medium").lower(),
            "item_type": str(aq.question_type or "single_choice").lower(),
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_active_study_answer_event_kwargs(answer: ActiveStudyAnswer) -> dict[str, Any]:
    """Canonical event parameters for `focus.ActiveStudyAnswer` (primary & Learn From Others)."""
    attempt = answer.attempt
    run = attempt.run
    snapshot = answer.question_snapshot if isinstance(answer.question_snapshot, dict) else {}
    difficulty = str(snapshot.get("difficulty") or run.difficulty or "medium").lower()
    if difficulty not in ("easy", "medium", "hard"):
        difficulty = "medium"
    item_key = (
        f"active_study:{answer.question_uid}"
        if answer.question_uid
        else (
            f"active_study:{attempt.bank_version_id}:{attempt.kind}:"
            f"{attempt.part_number or 0}:{answer.question_position}"
        )
    )
    target_id = answer.question_uid or str(attempt.bank_version_id or attempt.pk)
    is_pilot = run.pilot_route_id is not None
    payload: dict[str, Any] = {
        "target_type": "active_study_key",
        "target_id": target_id[:160],
        "item_key": item_key[:180],
        "kind": str(attempt.kind),
        "was_correct": bool(answer.was_correct),
        "difficulty": difficulty,
        "item_type": "single_choice",
        "learning_scope": "learn_from_others" if is_pilot else "primary_curriculum",
        "counts_for_primary_curriculum": not is_pilot,
    }
    if is_pilot:
        payload["pilot_route_id"] = str(run.pilot_route_id)
    return {
        "user": run.user,
        "event_type": LearningEvent.EventType.ACTIVE_STUDY_ANSWERED,
        "source_system": "focus",
        "source_record_id": str(answer.pk),
        "idempotency_key": f"focus:active_answer:{answer.pk}",
        "occurred_at": answer.answered_at,
        "content_version_id": attempt.bank_version_id,
        "session_id": attempt.pk,
        "payload": payload,
    }


def build_review_answer_event_kwargs(log: ReviewAnswerLog) -> dict[str, Any]:
    """Canonical event parameters for `review.ReviewAnswerLog`."""
    qv = log.question_version
    question_id = getattr(qv, "question_id", None) if qv is not None else None
    return {
        "user": log.user,
        "event_type": LearningEvent.EventType.REVIEW_RECALLED,
        "source_system": "review",
        "source_record_id": str(log.pk),
        "idempotency_key": f"review:log:{log.pk}",
        "occurred_at": log.answered_at,
        "content_version_id": log.question_version_id,
        "payload": {
            "target_type": "question_version",
            "target_id": str(log.question_version_id),
            "review_item_id": str(log.review_item_id),
            "item_key": f"question:{question_id}"
            if question_id
            else f"review:{log.review_item_id}",
            "context": str(log.context),
            "was_correct": bool(log.was_correct),
            "confidence": str(log.confidence or ""),
            "difficulty": str(getattr(qv, "difficulty", "medium") or "medium").lower(),
            "item_type": str(
                getattr(qv, "question_type", "single_choice") or "single_choice"
            ).lower(),
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_written_attempt_event_kwargs(attempt: WrittenAttempt) -> dict[str, Any]:
    """Canonical event for `questions.WrittenAttempt` — NEVER includes raw answer text."""
    score = round(max(0.0, min(1.0, float(attempt.score_tenths) / 100.0)), 4)
    return {
        "user": attempt.user,
        "event_type": LearningEvent.EventType.GRADE_FINALIZED,
        "source_system": "written",
        "source_record_id": str(attempt.pk),
        "idempotency_key": f"written:attempt:{attempt.pk}",
        "occurred_at": attempt.created_at,
        "content_version_id": None,
        "payload": {
            "target_type": "written_question",
            "target_id": str(attempt.question_id),
            "item_key": f"written:{attempt.question_id}",
            "score": score,
            "grading_status": str(attempt.status or "review")[:24],
            "difficulty": "medium",
            "item_type": "written_rubric",
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_explain_attempt_event_kwargs(item: ExplainAttempt) -> dict[str, Any]:
    """Canonical event for `knowledge.ExplainAttempt` (weight=0.0 self-reported, zero free text)."""
    canonical_ids = sorted(
        {
            str(cid)
            for cid in item.question.concepts.filter(
                canonical_concept_id__isnull=False
            ).values_list("canonical_concept_id", flat=True)
        }
    )
    return {
        "user": item.owner,
        "event_type": LearningEvent.EventType.EXPLAIN_SELF_REVIEWED,
        "source_system": "knowledge",
        "source_record_id": str(item.pk),
        "idempotency_key": f"knowledge:explain:{item.pk}",
        "occurred_at": item.created_at,
        "content_version_id": None,
        "payload": {
            "target_type": "explain_question",
            "target_id": str(item.question_id),
            "self_rating": str(item.self_rating or "")[:32],
            "confidence": str(item.confidence or "")[:32],
            "concept_ids": canonical_ids,
        },
    }


def build_focus_session_event_kwargs(session: FocusSession) -> dict[str, Any]:
    """Canonical exposure-only event for completed `focus.FocusSession` (weight=0.0)."""
    ts = session.ended_at or session.last_activity_at or session.started_at
    return {
        "user": session.user,
        "event_type": LearningEvent.EventType.SESSION_COMPLETED,
        "source_system": "focus_session",
        "source_record_id": f"session:{session.pk}",
        "idempotency_key": f"focus:session:{session.pk}",
        "occurred_at": ts,
        "content_version_id": None,
        "session_id": session.pk,
        "payload": {
            "role": "owner",
            "session_type": str(session.session_type)[:24],
            "context_type": str(session.context_type)[:24],
            "planned_duration_seconds": int(session.planned_duration_seconds or 0),
            "counts_for_mastery": False,
        },
    }


def build_focus_participant_event_kwargs(
    participant: FocusSessionParticipant,
) -> dict[str, Any]:
    """Canonical exposure-only event for `focus.FocusSessionParticipant` (weight=0.0)."""
    ts = (
        participant.credited_at
        or participant.left_at
        or participant.last_seen_at
        or participant.joined_at
    )
    return {
        "user": participant.user,
        "event_type": LearningEvent.EventType.SESSION_COMPLETED,
        "source_system": "focus_participant",
        "source_record_id": f"participant:{participant.pk}",
        "idempotency_key": f"focus:participant:{participant.pk}",
        "occurred_at": ts,
        "content_version_id": None,
        "session_id": participant.session_id,
        "payload": {
            "role": "participant",
            "active_seconds": int(participant.active_microseconds // 1_000_000),
            "completed_pages": int(participant.completed_pages or 0),
            "counts_for_mastery": False,
        },
    }


def build_written_exam_answer_event_kwargs(
    session: WrittenExamSession,
    *,
    question_index: int,
) -> dict[str, Any] | None:
    """Canonical rubric-graded event for Written Questions 2.0 (`WrittenExamSession`).

    NEVER includes raw student answer text. Maps via the sheet's `published_version_id`
    (if available) and `target_type='written_question'` for concept resolution.
    """
    snapshot = session.snapshot if isinstance(session.snapshot, dict) else {}
    raw_questions = snapshot.get("questions")
    questions: list[Any] = raw_questions if isinstance(raw_questions, list) else []
    grades = session.grades if isinstance(session.grades, list) else []
    if question_index < 0 or question_index >= len(questions) or question_index >= len(grades):
        return None
    q_spec = questions[question_index]
    grade = grades[question_index]
    if not isinstance(q_spec, dict) or not isinstance(grade, dict):
        return None
    rubric = q_spec.get("rubric")
    verdicts = grade.get("verdicts")
    if not isinstance(rubric, list) or not isinstance(verdicts, list) or not rubric:
        return None
    tenths = score_written_rubric(rubric, verdicts)
    normalized_score = round(max(0.0, min(1.0, float(tenths) / 100.0)), 4)
    sheet_version_id = getattr(session.exam.sheet, "published_version_id", None)
    occurred_at = session.completed_at or session.submitted_at or session.updated_at
    q_kind = str(q_spec.get("kind") or "short")[:24]
    return {
        "user": session.user,
        "event_type": LearningEvent.EventType.GRADE_FINALIZED,
        "source_system": "written_exams",
        "source_record_id": f"{session.pk}:{question_index}",
        "idempotency_key": f"written_exams:{session.pk}:q{question_index}",
        "occurred_at": occurred_at,
        "content_version_id": sheet_version_id,
        "session_id": session.pk,
        "payload": {
            "target_type": "written_question",
            "target_id": f"written_exam:{session.exam_id}:q{question_index}",
            "exam_id": str(session.exam_id),
            "sheet_id": str(session.exam.sheet_id),
            "question_index": int(question_index),
            "question_kind": q_kind,
            "item_key": f"written_exam:{session.exam_id}:q{question_index}",
            "score": normalized_score,
            "grading_status": str(session.status or "completed")[:24],
            "difficulty": "medium",
            "item_type": "written_rubric",
            "learning_scope": "primary_curriculum",
            "counts_for_primary_curriculum": True,
        },
    }


def build_reading_progress_event_kwargs(
    *,
    user: User,
    document_version_id: UUID,
    page: int,
    reading_mode: bool = False,
    occurred_at: datetime | None = None,
) -> dict[str, Any]:
    """Canonical passive exposure event for Focus Workspace / Reading Mode (weight=0.0).

    Daily-deduped per `(user, document_version_id, page, Africa/Tripoli date)` so autosaves
    never spam the outbox or inflate mastery.
    """
    ts = occurred_at or timezone.now()
    day_key = timezone.localtime(ts, TRIPOLI_TZ).date().isoformat()
    safe_page = max(1, int(page))
    mode_tag = "rm" if bool(reading_mode) else "ws"
    record_key = f"{user.pk}:{document_version_id}:p{safe_page}:{mode_tag}:{day_key}"
    return {
        "user": user,
        "event_type": LearningEvent.EventType.READING_PROGRESS,
        "source_system": "content_reading",
        "source_record_id": record_key,
        "idempotency_key": f"content_reading:{record_key}",
        "occurred_at": ts,
        "content_version_id": document_version_id,
        "payload": {
            "target_type": "sheet_page",
            "target_id": f"{document_version_id}:p{safe_page}",
            "page": safe_page,
            "reading_mode": bool(reading_mode),
            "counts_for_mastery": False,
        },
    }


def build_sheet_summary_event_kwargs(summary: SheetSummary) -> dict[str, Any]:
    """Canonical self-reported event for finished `SheetSummary` (weight=0.0, zero text)."""
    ts = summary.finished_at or summary.updated_at or timezone.now()
    version_id = getattr(summary.document, "version_id", None)
    return {
        "user": summary.user,
        "event_type": LearningEvent.EventType.SUMMARY_SUBMITTED,
        "source_system": "sheet_summary",
        "source_record_id": str(summary.pk),
        "idempotency_key": f"sheet_summary:{summary.pk}",
        "occurred_at": ts,
        "content_version_id": version_id,
        "payload": {
            "target_type": "sheet_page",
            "target_id": str(version_id or summary.document_id),
            "summary_mode": str(summary.mode or "keyboard")[:24],
            "page_count": len(summary.pages or {}) if isinstance(summary.pages, dict) else 0,
            "counts_for_mastery": False,
        },
    }


def build_companion_saved_event_kwargs(
    *,
    user: User,
    idea: StudyAssistanceIdea,
    occurred_at: datetime | None = None,
) -> dict[str, Any]:
    """Canonical passive exposure event for saving a Study Companion card (weight=0.0)."""
    ts = occurred_at or timezone.now()
    return {
        "user": user,
        "event_type": LearningEvent.EventType.READING_PROGRESS,
        "source_system": "study_companion",
        "source_record_id": f"{user.pk}:saved:{idea.pk}",
        "idempotency_key": f"study_companion:{user.pk}:saved:{idea.pk}",
        "occurred_at": ts,
        "content_version_id": idea.source_version_id,
        "payload": {
            "target_type": "companion_idea",
            "target_id": str(idea.pk),
            "page": int(idea.page or 1),
            "card_kind": str(idea.kind or "understand")[:24],
            "counts_for_mastery": False,
        },
    }


@dataclass
class SourceBackfillStats:
    source_name: str
    dry_run: bool
    scanned: int = 0
    emitted: int = 0
    duplicates: int = 0
    skipped_suppressed: int = 0
    skipped_unversioned: int = 0
    completed: bool = False
    cancelled: bool = False
    busy: bool = False


def _keyset_filter(ts_field: str, last_ts: datetime | None, last_id: str) -> Q:
    if last_ts is None:
        return Q()
    if last_id:
        return Q(**{f"{ts_field}__gt": last_ts}) | (Q(**{ts_field: last_ts}) & Q(id__gt=last_id))
    return Q(**{f"{ts_field}__gt": last_ts})


def _record_backfill_candidate(
    *,
    kwargs: dict[str, Any],
    stats: SourceBackfillStats,
    dry_run: bool,
) -> None:
    user = kwargs["user"]
    occurred_at = kwargs["occurred_at"]
    suppressed, _reason = _is_suppressed_for_user(
        user=user,
        occurred_at=occurred_at,
        claimed_memory_epoch=None,
    )
    if suppressed:
        stats.skipped_suppressed += 1
        return

    if dry_run:
        exists = LearningEvent.objects.filter(
            Q(user=user, idempotency_key=kwargs["idempotency_key"])
            | Q(
                source_system=kwargs["source_system"],
                source_record_id=kwargs["source_record_id"],
                event_type=kwargs["event_type"],
            )
        ).exists()
        if exists:
            stats.duplicates += 1
        else:
            stats.emitted += 1
        return

    res = emit_learning_event(
        **kwargs,
        provenance=LearningEvent.Provenance.BACKFILL,
        priority=LearningOutboxEvent.Priority.RECOMPUTE,
        bypass_flag_check=True,
    )
    if res.status == "created":
        stats.emitted += 1
    elif res.status == "duplicate":
        stats.duplicates += 1
    elif res.status in ("dropped_post_reset", "dropped_deleted"):
        stats.skipped_suppressed += 1


@contextmanager
def _source_ownership(source_name: str, *, dry_run: bool) -> Iterator[bool]:
    """Keep checkpoint ownership across independently committed pages."""
    if dry_run or connection.vendor != "postgresql":
        yield True
        return
    key = f"lockin.intelligence.backfill:{source_name}"
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", [key])
        row = cursor.fetchone()
        acquired = bool(row[0]) if row is not None else False
    try:
        yield acquired
    finally:
        if acquired:
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_unlock(hashtextextended(%s, 0))", [key])


def _run_single_source(
    *,
    source_name: str,
    batch_size: int,
    max_batches: int | None,
    dry_run: bool,
    reset_cursor: bool,
    user_id: UUID | None,
    bypass_flag_check: bool,
) -> SourceBackfillStats:
    stats = SourceBackfillStats(source_name=source_name, dry_run=dry_run)
    cursor = None
    if user_id is not None:
        # Global keysets cannot represent a filtered scan. Replay scoped jobs
        # idempotently without persisting an account identifier in job metadata.
        last_ts = None
        last_id = ""
    elif not dry_run:
        cursor, _ = BackfillJobCursor.objects.get_or_create(source_name=source_name)
        if reset_cursor:
            cursor.last_cursor_ts = None
            cursor.last_cursor_id = ""
            cursor.status = BackfillJobCursor.Status.IDLE
            cursor.total_scanned = 0
            cursor.total_emitted = 0
            cursor.total_skipped_suppressed = 0
            cursor.total_skipped_unversioned = 0
            cursor.total_duplicates = 0
            cursor.last_error = ""
            cursor.save()
        cursor.status = BackfillJobCursor.Status.RUNNING
        cursor.save(update_fields=["status", "updated_at"])
        last_ts = cursor.last_cursor_ts
        last_id = cursor.last_cursor_id
    else:
        existing = BackfillJobCursor.objects.filter(source_name=source_name).first()
        last_ts = None if (reset_cursor or existing is None) else existing.last_cursor_ts
        last_id = "" if (reset_cursor or existing is None) else existing.last_cursor_id

    batches_done = 0
    batch_limit = batch_size
    try:
        while True:
            if max_batches is not None and batches_done >= max_batches:
                break

            if not bypass_flag_check and not is_flag_enabled("history_backfill", fresh=True):
                stats.cancelled = True
                break

            started_batch = time.monotonic()
            rows: list[tuple[datetime, str, dict[str, Any] | None]] = []

            if source_name == "questions":
                qa_qs = (
                    QuestionAnswer.objects.select_related("user", "version")
                    .filter(_keyset_filter("answered_at", last_ts, last_id))
                    .order_by("answered_at", "id")
                )
                if user_id is not None:
                    qa_qs = qa_qs.filter(user_id=user_id)
                for qa_item in qa_qs[:batch_size]:
                    if not getattr(qa_item, "version_id", None):
                        rows.append((qa_item.answered_at, str(qa_item.pk), None))
                    else:
                        rows.append(
                            (
                                qa_item.answered_at,
                                str(qa_item.pk),
                                build_question_answer_event_kwargs(qa_item),
                            )
                        )

            elif source_name == "question_retries":
                qr_qs = (
                    QuestionRetryLog.objects.select_related("user", "version")
                    .filter(_keyset_filter("answered_at", last_ts, last_id))
                    .order_by("answered_at", "id")
                )
                if user_id is not None:
                    qr_qs = qr_qs.filter(user_id=user_id)
                for qr_item in qr_qs[:batch_size]:
                    if not getattr(qr_item, "version_id", None):
                        rows.append((qr_item.answered_at, str(qr_item.pk), None))
                    else:
                        rows.append(
                            (
                                qr_item.answered_at,
                                str(qr_item.pk),
                                build_question_retry_event_kwargs(qr_item),
                            )
                        )

            elif source_name == "assessments":
                aq_qs = (
                    AttemptQuestion.objects.select_related("attempt__user", "answer")
                    .filter(
                        attempt__status__in=(
                            Attempt.Status.SUBMITTED,
                            Attempt.Status.EXPIRED,
                        ),
                        attempt__completed_at__isnull=False,
                        answer__isnull=False,
                    )
                    .filter(_keyset_filter("attempt__completed_at", last_ts, last_id))
                    .order_by("attempt__completed_at", "id")
                )
                if user_id is not None:
                    aq_qs = aq_qs.filter(attempt__user_id=user_id)
                for aq_item in aq_qs[:batch_size]:
                    ts = aq_item.attempt.completed_at or aq_item.attempt.updated_at
                    if not getattr(aq_item, "question_version_id", None):
                        rows.append((ts, str(aq_item.pk), None))
                    else:
                        rows.append(
                            (
                                ts,
                                str(aq_item.pk),
                                build_attempt_question_event_kwargs(
                                    aq_item,
                                    selected_option_ids=list(
                                        aq_item.answer.selected_option_ids or []
                                    ),
                                    submitted_at=ts,
                                ),
                            )
                        )

            elif source_name == "active_study":
                as_qs = (
                    ActiveStudyAnswer.objects.select_related("attempt__run__user")
                    .filter(_keyset_filter("answered_at", last_ts, last_id))
                    .order_by("answered_at", "id")
                )
                if user_id is not None:
                    as_qs = as_qs.filter(attempt__run__user_id=user_id)
                for as_item in as_qs[:batch_size]:
                    has_immutable_id = bool(as_item.question_uid) or (
                        as_item.attempt.bank_version_id is not None
                    )
                    if not has_immutable_id:
                        rows.append((as_item.answered_at, str(as_item.pk), None))
                    else:
                        rows.append(
                            (
                                as_item.answered_at,
                                str(as_item.pk),
                                build_active_study_answer_event_kwargs(as_item),
                            )
                        )

            elif source_name == "learn_from_others":
                lfo_qs = (
                    LearnFromOthersAnswer.objects.select_related("user", "version")
                    .filter(_keyset_filter("answered_at", last_ts, last_id))
                    .order_by("answered_at", "id")
                )
                if user_id is not None:
                    lfo_qs = lfo_qs.filter(user_id=user_id)
                for lfo_item in lfo_qs[:batch_size]:
                    if not getattr(lfo_item, "version_id", None):
                        rows.append((lfo_item.answered_at, str(lfo_item.pk), None))
                    else:
                        rows.append(
                            (
                                lfo_item.answered_at,
                                str(lfo_item.pk),
                                build_learn_from_others_answer_event_kwargs(lfo_item),
                            )
                        )

            elif source_name == "review":
                rev_qs = (
                    ReviewAnswerLog.objects.select_related("user", "question_version")
                    .filter(_keyset_filter("answered_at", last_ts, last_id))
                    .order_by("answered_at", "id")
                )
                if user_id is not None:
                    rev_qs = rev_qs.filter(user_id=user_id)
                for rev_item in rev_qs[:batch_size]:
                    if rev_item.question_version_id is None:
                        rows.append((rev_item.answered_at, str(rev_item.pk), None))
                    else:
                        rows.append(
                            (
                                rev_item.answered_at,
                                str(rev_item.pk),
                                build_review_answer_event_kwargs(rev_item),
                            )
                        )

            elif source_name == "written":
                wr_qs = (
                    WrittenAttempt.objects.select_related("user")
                    .filter(_keyset_filter("created_at", last_ts, last_id))
                    .order_by("created_at", "id")
                )
                if user_id is not None:
                    wr_qs = wr_qs.filter(user_id=user_id)
                for wr_item in wr_qs[:batch_size]:
                    if not isinstance(wr_item.snapshot, dict) or not wr_item.snapshot:
                        rows.append((wr_item.created_at, str(wr_item.pk), None))
                    else:
                        rows.append(
                            (
                                wr_item.created_at,
                                str(wr_item.pk),
                                build_written_attempt_event_kwargs(wr_item),
                            )
                        )

            elif source_name == "written_exams":
                we_qs = (
                    WrittenExamSession.objects.select_related("user", "exam__sheet")
                    .filter(status=WrittenExamSession.Status.COMPLETED)
                    .exclude(snapshot__has_key="preview")
                    .annotate(cursor_time=Coalesce("completed_at", "submitted_at", "updated_at"))
                    .filter(_keyset_filter("cursor_time", last_ts, last_id))
                    .order_by("cursor_time", "id")
                )
                if user_id is not None:
                    we_qs = we_qs.filter(user_id=user_id)
                written_exam_batch = list(we_qs[:batch_size])
                for we_session in written_exam_batch:
                    snap = we_session.snapshot if isinstance(we_session.snapshot, dict) else {}
                    raw_qs = snap.get("questions")
                    q_list = raw_qs if isinstance(raw_qs, list) else []
                    if not q_list or not isinstance(we_session.grades, list):
                        rows.append((we_session.cursor_time, str(we_session.pk), None))
                        continue
                    for q_idx in range(len(q_list)):
                        kw = build_written_exam_answer_event_kwargs(
                            we_session, question_index=q_idx
                        )
                        rows.append((we_session.cursor_time, str(we_session.pk), kw))

            elif source_name == "explain_attempts":
                ex_qs = (
                    ExplainAttempt.objects.select_related("owner", "question")
                    .prefetch_related("question__concepts")
                    .filter(_keyset_filter("created_at", last_ts, last_id))
                    .order_by("created_at", "id")
                )
                if user_id is not None:
                    ex_qs = ex_qs.filter(owner_id=user_id)
                for ex_item in ex_qs[:batch_size]:
                    rows.append(
                        (
                            ex_item.created_at,
                            str(ex_item.pk),
                            build_explain_attempt_event_kwargs(ex_item),
                        )
                    )

            elif source_name == "focus_sessions":
                # Completed FocusSessions + credited FocusSessionParticipants (both weight=0.0).
                fs_qs = (
                    FocusSession.objects.select_related("user")
                    .filter(status=FocusSession.Status.COMPLETED)
                    .filter(_keyset_filter("ended_at", last_ts, last_id))
                    .order_by("ended_at", "id")
                )
                if user_id is not None:
                    fs_qs = fs_qs.filter(
                        Q(user_id=user_id) | Q(participants__user_id=user_id)
                    ).distinct()
                session_batch = list(fs_qs[:batch_size])
                participants: dict[UUID, list[FocusSessionParticipant]] = {}
                fp_qs = FocusSessionParticipant.objects.select_related("user", "session").filter(
                    session_id__in=[session.pk for session in session_batch]
                )
                if user_id is not None:
                    fp_qs = fp_qs.filter(user_id=user_id)
                for fp in fp_qs:
                    if fp.user_id != fp.session.user_id:
                        participants.setdefault(fp.session_id, []).append(fp)
                # Emit grouped by session so a participant from an earlier session
                # can never rewind the checkpoint at the end of a batch.
                for fs_item in session_batch:
                    ended_at = fs_item.ended_at
                    if ended_at is None:
                        continue
                    if user_id is None or fs_item.user_id == user_id:
                        rows.append(
                            (
                                ended_at,
                                str(fs_item.pk),
                                build_focus_session_event_kwargs(fs_item),
                            )
                        )
                    for fp_item in participants.get(fs_item.pk, []):
                        rows.append(
                            (
                                ended_at,
                                str(fs_item.pk),
                                build_focus_participant_event_kwargs(fp_item),
                            )
                        )
            else:
                raise ValueError(f"Unknown backfill source: {source_name}")

            if not rows:
                stats.completed = True
                break

            with transaction.atomic():
                batch_emitted = 0
                batch_dup = 0
                batch_sup = 0
                batch_unv = 0
                for row_ts, row_id, kwargs in rows:
                    stats.scanned += 1
                    last_ts = row_ts
                    last_id = row_id
                    if kwargs is None:
                        stats.skipped_unversioned += 1
                        batch_unv += 1
                        continue
                    prev_emitted = stats.emitted
                    prev_dup = stats.duplicates
                    prev_sup = stats.skipped_suppressed
                    _record_backfill_candidate(kwargs=kwargs, stats=stats, dry_run=dry_run)
                    batch_emitted += stats.emitted - prev_emitted
                    batch_dup += stats.duplicates - prev_dup
                    batch_sup += stats.skipped_suppressed - prev_sup

                if not dry_run and cursor is not None:
                    cursor.last_cursor_ts = last_ts
                    cursor.last_cursor_id = last_id
                    cursor.total_scanned += len(rows)
                    cursor.total_emitted += batch_emitted
                    cursor.total_duplicates += batch_dup
                    cursor.total_skipped_suppressed += batch_sup
                    cursor.total_skipped_unversioned += batch_unv
                    cursor.save()

            batches_done += 1
            if source_name == "focus_sessions":
                source_batch_len = len(session_batch)
            elif source_name == "written_exams":
                source_batch_len = len(written_exam_batch)
            else:
                source_batch_len = len(rows)
            if source_batch_len < batch_size:
                stats.completed = True
                break
            if not dry_run:
                elapsed = time.monotonic() - started_batch
                # Scale toward a short transaction while capping ramp-up to 25%.
                if elapsed > 0:
                    batch_size = max(
                        1,
                        min(
                            batch_limit,
                            batch_size + max(1, batch_size // 4),
                            int(batch_size * 0.25 / elapsed),
                        ),
                    )

        if not dry_run and cursor is not None:
            cursor.status = (
                BackfillJobCursor.Status.COMPLETED
                if stats.completed
                else BackfillJobCursor.Status.IDLE
            )
            cursor.last_error = ""
            cursor.save(update_fields=["status", "last_error", "updated_at"])
    except Exception as exc:
        if not dry_run and cursor is not None:
            cursor.status = BackfillJobCursor.Status.FAILED
            cursor.last_error = type(exc).__name__
            cursor.save(update_fields=["status", "last_error", "updated_at"])
        raise

    return stats


def run_historical_backfill(
    *,
    sources: list[str] | tuple[str, ...] | None = None,
    batch_size: int = 200,
    max_batches: int | None = None,
    dry_run: bool = False,
    reset_cursor: bool = False,
    user_id: UUID | None = None,
    bypass_flag_check: bool = False,
) -> dict[str, Any]:
    """Run resumable, idempotent historical backfill across selected sources."""
    if not bypass_flag_check and not is_flag_enabled("history_backfill"):
        return {
            "enabled": False,
            "dry_run": dry_run,
            "message": "Feature flag 'history_backfill' (or parent 'intelligence_core') is OFF.",
            "sources": {},
        }

    # Always reconcile external durable suppression ledger BEFORE scanning historical rows
    # on live runs so older-backup restorations can never resurrect erased/reset accounts.
    if not dry_run:
        reconcile_external_suppression_ledger()

    selected = list(sources) if sources else list(ALL_BACKFILL_SOURCES)
    for src in selected:
        if src not in ALL_BACKFILL_SOURCES:
            raise ValueError(
                f"Unsupported backfill source '{src}'. Choose from {ALL_BACKFILL_SOURCES}."
            )

    started_at = timezone.now()
    per_source: dict[str, dict[str, Any]] = {}
    totals = {
        "scanned": 0,
        "emitted": 0,
        "duplicates": 0,
        "skipped_suppressed": 0,
        "skipped_unversioned": 0,
    }
    for src in selected:
        with _source_ownership(src, dry_run=dry_run) as acquired:
            if not acquired:
                per_source[src] = asdict(SourceBackfillStats(src, dry_run, busy=True))
                continue
            st = _run_single_source(
                source_name=src,
                batch_size=max(1, min(batch_size, 1000)),
                max_batches=max_batches,
                dry_run=dry_run,
                reset_cursor=reset_cursor,
                user_id=user_id,
                bypass_flag_check=bypass_flag_check,
            )
        per_source[src] = asdict(st)
        totals["scanned"] += st.scanned
        totals["emitted"] += st.emitted
        totals["duplicates"] += st.duplicates
        totals["skipped_suppressed"] += st.skipped_suppressed
        totals["skipped_unversioned"] += st.skipped_unversioned
        if st.cancelled:
            break

    return {
        "enabled": True,
        "dry_run": dry_run,
        "started_at": started_at.isoformat(),
        "finished_at": timezone.now().isoformat(),
        "totals": totals,
        "sources": per_source,
    }
