"""Controlled, auditable recovery service for eligible pending Written Exam sessions."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.audit.services import record_audit

from .models import WrittenAIBudget, WrittenExamAIRequest, WrittenExamSession
from .written_ai_budget import DAILY_LIMIT
from .written_ai_observability import record_recovery_outcome
from .written_exam_grading import BATCH_SIZE, local_grade
from .written_exam_worker import (
    AUTO_RETRYABLE_CALL_STATES,
    MAX_BATCH_AUTO_RETRIES,
    MAX_TOTAL_BATCH_CALLS,
    provider_question,
)
from .written_exams import Status, ai_available, feature_enabled, responses_for

RECOVERABLE_REVIEW_FAILURES = frozenset(
    {
        *AUTO_RETRYABLE_CALL_STATES,
        "ai_disabled",
    }
)
RECOVERABLE_FAILED_FAILURES = frozenset(
    {
        "daily_limit",
        "provider_429",
        "ai_disabled",
    }
)


@dataclass
class RecoveryReport:
    dry_run: bool
    feature_enabled: bool
    ai_available: bool
    budget_exhausted: bool
    inspected: int = 0
    eligible: list[dict[str, Any]] = field(default_factory=list)
    recovered: list[dict[str, Any]] = field(default_factory=list)
    skipped: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "dry_run": self.dry_run,
            "feature_enabled": self.feature_enabled,
            "ai_available": self.ai_available,
            "budget_exhausted": self.budget_exhausted,
            "inspected": self.inspected,
            "eligible_count": len(self.eligible),
            "recovered_count": len(self.recovered),
            "skipped_count": len(self.skipped),
            "eligible": self.eligible,
            "recovered": self.recovered,
            "skipped": self.skipped,
        }


def _budget_exhausted_today() -> bool:
    today = timezone.now().astimezone(UTC).date()
    budget = WrittenAIBudget.objects.filter(day=today).first()
    if budget is None:
        return False
    neuron_limit = min(DAILY_LIMIT, settings.WRITTEN_AI_DAILY_NEURON_LIMIT)
    return bool(
        budget.provider_exhausted
        or budget.reserved_calls >= settings.WRITTEN_AI_SITE_DAILY_LIMIT
        or budget.reserved_neurons >= neuron_limit
    )


def evaluate_recovery_eligibility(
    session: WrittenExamSession,
    *,
    calls: list[WrittenExamAIRequest] | None = None,
) -> tuple[bool, str]:
    """Return (eligible, reason). Never mutates state and never forces allow_ai=True."""
    if isinstance(session.snapshot, dict) and session.snapshot.get("preview"):
        return False, "preview_session"
    if session.status == Status.COMPLETED:
        return False, "already_completed"
    if session.status in (Status.SUBMITTED, Status.QUEUED, Status.ANALYZING, Status.GRADING):
        return False, "already_active"
    if session.status in (Status.IN_PROGRESS, Status.DISCARDED):
        return False, f"status_{session.status}"
    if not session.allow_ai:
        return False, "consent_missing"
    if session.status == Status.REVIEW:
        if session.failure not in RECOVERABLE_REVIEW_FAILURES:
            return False, f"unrecoverable_failure:{session.failure or 'unspecified'}"
    elif session.status == Status.FAILED:
        if session.failure not in RECOVERABLE_FAILED_FAILURES:
            return False, f"unrecoverable_failure:{session.failure or 'unspecified'}"
    else:
        return False, f"status_{session.status}"

    ai_calls = calls if calls is not None else list(session.ai_calls.order_by("batch", "sequence"))
    calls_by_batch: dict[int, list[WrittenExamAIRequest]] = {}
    for row in ai_calls:
        calls_by_batch.setdefault(row.batch, []).append(row)

    questions = session.snapshot.get("questions") if isinstance(session.snapshot, dict) else None
    if not isinstance(questions, list) or not questions:
        return False, "invalid_snapshot"
    private_answers = set(session.snapshot.get("private_answers", []))
    answers = [responses_for(session, idx) for idx in range(len(questions))]
    grades = [
        local_grade(question, answer) for question, answer in zip(questions, answers, strict=True)
    ]
    candidates = {
        idx: item
        for idx, (question, answer, grade) in enumerate(
            zip(questions, answers, grades, strict=True)
        )
        if idx not in private_answers
        and (item := provider_question(idx, question, answer, grade)) is not None
    }

    needs_ai_batch = False
    for offset in range(0, len(questions), BATCH_SIZE):
        batch = [candidates[idx] for idx in range(offset, offset + BATCH_SIZE) if idx in candidates]
        if not batch:
            continue
        batch_no = offset // BATCH_SIZE
        batch_calls = calls_by_batch.get(batch_no, [])
        if not batch_calls:
            needs_ai_batch = True
            continue
        prior = batch_calls[-1]
        if prior.state == "succeeded":
            continue
        needs_ai_batch = True
        if len(batch_calls) >= MAX_TOTAL_BATCH_CALLS:
            return False, "max_total_calls_reached"
        if prior.state == "reserved":
            return False, "delivery_unknown"
        if prior.state in AUTO_RETRYABLE_CALL_STATES:
            format_failures = sum(
                1 for row in batch_calls if row.state in AUTO_RETRYABLE_CALL_STATES
            )
            if format_failures >= 1 + MAX_BATCH_AUTO_RETRIES:
                return False, "auto_retries_exhausted"
        elif prior.state == "rejected":
            if session.retries >= 2:
                return False, "manual_retries_exhausted"
        else:
            return False, f"non_retryable_call_state:{prior.state}"

    if not needs_ai_batch and any("uncertain" in grade["verdicts"] for grade in grades):
        return False, "manual_review_required"

    return True, "eligible"


def recover_pending_sessions(
    *,
    session_ids: list[UUID] | None = None,
    exam_id: UUID | None = None,
    failure_filter: str = "",
    limit: int = 50,
    dry_run: bool = True,
    actor: User | None = None,
    reason: str = "Written exam AI recovery",
    source: str = "management_command",
) -> RecoveryReport:
    """Inspect and optionally requeue eligible pending/failed WrittenExamSession rows."""
    enabled = feature_enabled()
    ai_ready = ai_available()
    budget_exhausted = _budget_exhausted_today()
    report = RecoveryReport(
        dry_run=dry_run,
        feature_enabled=enabled,
        ai_available=ai_ready,
        budget_exhausted=budget_exhausted,
    )

    queryset = (
        WrittenExamSession.objects.select_related("exam", "user")
        .prefetch_related("ai_calls")
        .exclude(snapshot__has_key="preview")
        .order_by("created_at", "id")
    )
    if session_ids:
        queryset = queryset.filter(pk__in=session_ids)
    else:
        queryset = queryset.filter(status__in=(Status.REVIEW, Status.FAILED))
    if exam_id is not None:
        queryset = queryset.filter(exam_id=exam_id)
    if failure_filter:
        queryset = queryset.filter(failure=failure_filter)

    candidates = list(queryset[: max(1, limit)])
    seen_ids = {row.pk for row in candidates}
    if session_ids:
        for requested_id in session_ids:
            if requested_id not in seen_ids:
                report.skipped.append(
                    {
                        "session_id": str(requested_id),
                        "status": None,
                        "failure": None,
                        "reason": "not_found",
                    }
                )

    for candidate in candidates:
        report.inspected += 1
        prefetched_calls = sorted(
            candidate.ai_calls.all(), key=lambda row: (row.batch, row.sequence)
        )
        eligible, detail = evaluate_recovery_eligibility(candidate, calls=prefetched_calls)
        if not eligible:
            report.skipped.append(
                {
                    "session_id": str(candidate.pk),
                    "status": candidate.status,
                    "failure": candidate.failure,
                    "reason": detail,
                }
            )
            record_recovery_outcome(source=source, outcome="skipped", reason=detail)
            continue

        if not enabled:
            skip_reason = "feature_disabled"
            report.skipped.append(
                {
                    "session_id": str(candidate.pk),
                    "status": candidate.status,
                    "failure": candidate.failure,
                    "reason": skip_reason,
                }
            )
            record_recovery_outcome(source=source, outcome="skipped", reason=skip_reason)
            continue

        if not ai_ready:
            skip_reason = "ai_unavailable"
            report.skipped.append(
                {
                    "session_id": str(candidate.pk),
                    "status": candidate.status,
                    "failure": candidate.failure,
                    "reason": skip_reason,
                }
            )
            record_recovery_outcome(source=source, outcome="skipped", reason=skip_reason)
            continue

        if budget_exhausted:
            skip_reason = "daily_budget_exhausted"
            report.skipped.append(
                {
                    "session_id": str(candidate.pk),
                    "status": candidate.status,
                    "failure": candidate.failure,
                    "reason": skip_reason,
                }
            )
            record_recovery_outcome(source=source, outcome="skipped", reason=skip_reason)
            continue

        entry = {
            "session_id": str(candidate.pk),
            "previous_status": candidate.status,
            "previous_failure": candidate.failure,
            "allow_ai": candidate.allow_ai,
        }
        report.eligible.append(entry)
        if dry_run:
            continue

        with transaction.atomic():
            locked = (
                WrittenExamSession.objects.select_for_update(of=("self",))
                .select_related("exam", "user")
                .get(pk=candidate.pk)
            )
            locked_calls = list(locked.ai_calls.order_by("batch", "sequence"))
            still_eligible, recheck_reason = evaluate_recovery_eligibility(
                locked, calls=locked_calls
            )
            if not still_eligible:
                report.skipped.append(
                    {
                        "session_id": str(locked.pk),
                        "status": locked.status,
                        "failure": locked.failure,
                        "reason": recheck_reason,
                    }
                )
                record_recovery_outcome(source=source, outcome="skipped", reason=recheck_reason)
                continue
            before = {
                "status": locked.status,
                "failure": locked.failure,
                "revision": locked.revision,
                "retries": locked.retries,
            }
            if locked.status == Status.FAILED and any(
                call.state == "rejected" for call in locked_calls
            ):
                locked.retries += 1
            locked.status = Status.QUEUED
            locked.failure = ""
            locked.lease_until = None
            locked.next_attempt_at = None
            locked.revision += 1
            locked.save(
                update_fields=(
                    "status",
                    "failure",
                    "lease_until",
                    "next_attempt_at",
                    "retries",
                    "revision",
                    "updated_at",
                )
            )
            after = {
                "status": locked.status,
                "failure": locked.failure,
                "revision": locked.revision,
                "retries": locked.retries,
            }
            record_audit(
                actor=actor,
                action="questions.written_exam_recovered",
                domain="questions",
                target_type="written_exam_session",
                target_id=str(locked.pk),
                reason=reason,
                source=source,
                previous_state=before,
                new_state=after,
            )
            report.recovered.append(
                {
                    **entry,
                    "new_status": locked.status,
                    "revision": locked.revision,
                }
            )
            record_recovery_outcome(
                source=source,
                outcome="recovered",
                reason=str(before["failure"] or "requeued"),
            )

    return report
