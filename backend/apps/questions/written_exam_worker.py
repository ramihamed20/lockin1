"""A bounded PostgreSQL-backed grading tick. No provider work runs in a request."""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.entitlements.free_access_policy import (
    has_question_bank_access,
    is_free_access_v1_enabled,
    is_sheet_free,
    reserve_free_written_ai_call,
)

from .models import WrittenAIBudget, WrittenAttempt, WrittenExamAIRequest, WrittenExamSession
from .written_ai_observability import (
    record_grading_finished,
    record_quota_exhausted,
    record_retry_exhausted,
    record_retry_scheduled,
)
from .written_exam_ai import InferenceError, infer, inference_payload, validate_assessments
from .written_exam_grading import BATCH_SIZE, UNSAFE_TO_FORWARD, local_grade
from .written_exams import Status, ai_available, complete, feature_enabled, responses_for
from .written_grading import normalize

# Maximum additional automatic attempts per failed batch (1 initial + 2 retries = 3 total).
MAX_BATCH_AUTO_RETRIES = 2
# Hard safety ceiling across all failure types per batch to prevent infinite retry loops.
MAX_TOTAL_BATCH_CALLS = 5
# Non-blocking backoff delays (seconds) for automatic retries 1 and 2.
AUTO_RETRY_BACKOFF_SECONDS = (15, 45)

AUTO_RETRYABLE_CALL_STATES = frozenset(
    {
        "invalid_envelope",
        "missing_content",
        "unsupported_response",
        "incomplete_output",
        "invalid_json",
        "invalid_schema",
    }
)

_AI_CALL_USAGE_FIELDS = (
    "input_tokens",
    "output_tokens",
    "duration_ms",
    "reserved_neurons",
    "provider_neurons",
    "diagnostic",
)


def auto_retry_backoff(format_failures: int) -> timedelta:
    index = max(0, min(format_failures - 1, len(AUTO_RETRY_BACKOFF_SECONDS) - 1))
    return timedelta(seconds=AUTO_RETRY_BACKOFF_SECONDS[index])


@transaction.atomic
def claim() -> WrittenExamSession | None:
    now = timezone.now()
    eligible = (
        WrittenExamSession.objects.select_related("exam", "exam__subject", "exam__sheet", "user")
        .filter(
            status__in=(Status.SUBMITTED, Status.QUEUED, Status.ANALYZING, Status.GRADING),
        )
        .filter(Q(lease_until__isnull=True) | Q(lease_until__lt=now))
        .filter(Q(next_attempt_at__isnull=True) | Q(next_attempt_at__lte=now))
    )
    session = (
        eligible.select_for_update(of=("self",), skip_locked=True)
        .order_by("updated_at", "id")
        .first()
    )
    if session is None:
        return None
    if session.status == Status.SUBMITTED:
        session.status = Status.QUEUED
        session.next_attempt_at = None
        session.save(update_fields=("status", "next_attempt_at", "updated_at"))
        return session
    session.status = Status.ANALYZING if not session.grades else Status.GRADING
    session.lease_until = now + timedelta(minutes=2)
    session.next_attempt_at = None
    session.save(update_fields=("status", "lease_until", "next_attempt_at", "updated_at"))
    return session


def provider_question(
    number: int, question: dict[str, Any], responses: list[str], grade: dict[str, Any]
) -> dict[str, Any] | None:
    text = [*responses, question["prompt"], question["reference_answer"]]
    for row in question["rubric"]:
        text.extend([row["concept"], *row["phrases"]])
    if UNSAFE_TO_FORWARD.search("\n".join(text)):
        return None
    used = {normalize(responses[i]) for i in grade["matches"] if i is not None}
    criteria = []
    for index, (row, verdict) in enumerate(zip(question["rubric"], grade["verdicts"], strict=True)):
        if verdict != "uncertain":
            continue
        if question["kind"] == "complete" or question.get("ordered"):
            eligible = [index]
        elif question["kind"] == "mention":
            eligible = [
                i
                for i, value in enumerate(responses)
                if i not in grade["blocked_slots"]
                and normalize(value)
                and normalize(value) not in used
            ]
        else:
            eligible = [0]
        if eligible:
            item: dict[str, Any] = {
                "criterion": index,
                "concept": row["concept"],
                "terms": row["phrases"],
                "eligible_slots": eligible,
            }
            signal = grade["local_signals"].get(index)
            if signal and signal != "none":
                item["local_signal"] = signal
            criteria.append(item)
    if not criteria:
        return None
    return {
        "question": number,
        "kind": question["kind"],
        "prompt": question["prompt"],
        "reference": question["reference_answer"],
        "responses": responses,
        "criteria": criteria,
    }


def merge_assessments(
    question: dict[str, Any],
    responses: list[str],
    grade: dict[str, Any],
    assessments: list[dict[str, Any]],
) -> None:
    used = {normalize(responses[i]) for i in grade["matches"] if i is not None}
    seen_evidence: set[str] = set()
    for row in sorted(assessments, key=lambda item: item["criterion"]):
        index, verdict = row["criterion"], row["verdict"]
        if verdict == "supported":
            evidence = normalize(row["evidence"])
            value = normalize(responses[row["slot"]])
            if (question["kind"] == "mention" and value in used) or (
                question["kind"] == "discuss" and evidence in seen_evidence
            ):
                verdict = "uncertain"
            else:
                used.add(value)
                seen_evidence.add(evidence)
        grade["verdicts"][index] = "missing" if verdict == "incorrect" else verdict
        grade["assessment"].append({**row, "verdict": verdict})


def _batch_retry_gate(
    session: WrittenExamSession,
    calls: list[WrittenExamAIRequest],
) -> tuple[bool, str]:
    """Return (allowed, failure_code) for starting another AI call on a batch."""
    if not calls:
        return True, ""
    prior = calls[-1]
    if len(calls) >= MAX_TOTAL_BATCH_CALLS:
        return False, prior.state if prior.state != "reserved" else "delivery_unknown"
    if prior.state == "reserved":
        return False, "delivery_unknown"
    if prior.state == "rejected":
        rejected_count = sum(1 for row in calls if row.state == "rejected")
        if session.retries < rejected_count:
            return False, "rejected"
        return True, ""
    if prior.state in AUTO_RETRYABLE_CALL_STATES:
        format_failures = sum(1 for row in calls if row.state in AUTO_RETRYABLE_CALL_STATES)
        if format_failures >= 1 + MAX_BATCH_AUTO_RETRIES:
            return False, prior.state
        return True, ""
    return False, prior.state


def _usage_update_fields(usage: dict[str, Any] | None) -> dict[str, Any]:
    if not usage:
        return {}
    updates: dict[str, Any] = {}
    for field in _AI_CALL_USAGE_FIELDS:
        if field in usage and usage[field] is not None:
            value = usage[field]
            if field == "diagnostic":
                value = str(value)[:64]
            updates[field] = value
    return updates


@transaction.atomic
def reserve(
    session: WrittenExamSession,
    batch: int,
    size: int,
    previous: WrittenExamAIRequest | None,
) -> WrittenExamAIRequest | None:
    locked = WrittenExamSession.objects.select_for_update().get(pk=session.pk)
    if locked.lease_until != session.lease_until or locked.status != Status.GRADING:
        return None
    now = timezone.now()
    sequence = previous.sequence + 1 if previous else 1
    if WrittenExamAIRequest.objects.filter(
        session=locked, batch=batch, sequence__gte=sequence
    ).exists():
        return None
    if (
        is_free_access_v1_enabled()
        and not locked.snapshot.get("preview")
        and not has_question_bank_access(session.user, at=now)
    ):
        if not session.user.is_active or session.user.status != session.user.Status.ACTIVE:
            return None
        if not is_sheet_free(session.exam.sheet, subject=session.exam.subject, at=now):
            return None
        allowed, _, _ = reserve_free_written_ai_call(
            user=session.user,
            subject=session.exam.subject,
            learning_object=session.exam.sheet,
            dedupe_key=f"written-exam-ai:{locked.pk}:{batch}:{sequence}",
            at=now,
        )
        if not allowed:
            record_quota_exhausted(scope="free_access", model=settings.WRITTEN_AI_MODEL)
            return None
    budget, _ = WrittenAIBudget.objects.get_or_create(day=now.date())
    budget = WrittenAIBudget.objects.select_for_update().get(pk=budget.pk)
    counts = (
        WrittenExamAIRequest.objects.filter(
            session__user_id=locked.user_id, created_at__date=now.date()
        ).count()
        + WrittenAttempt.objects.filter(
            user_id=locked.user_id, ai_reserved=True, created_at__date=now.date()
        ).count()
    )
    if budget.reserved_calls >= settings.WRITTEN_AI_SITE_DAILY_LIMIT:
        record_quota_exhausted(scope="site", model=settings.WRITTEN_AI_MODEL)
        transaction.set_rollback(True)
        return None
    if counts >= settings.WRITTEN_AI_USER_DAILY_LIMIT:
        record_quota_exhausted(scope="user", model=settings.WRITTEN_AI_MODEL)
        transaction.set_rollback(True)
        return None
    budget.reserved_calls += 1
    budget.save(update_fields=("reserved_calls",))
    return WrittenExamAIRequest.objects.create(
        session=locked,
        batch=batch,
        sequence=sequence,
        model=settings.WRITTEN_AI_MODEL,
        input_bytes=size,
    )


@transaction.atomic
def persist(
    claimed: WrittenExamSession,
    grades: list[dict[str, Any]],
    state: str,
    failure: str = "",
    *,
    next_attempt_at: datetime | None = None,
) -> None:
    session = WrittenExamSession.objects.select_for_update().get(pk=claimed.pk)
    if session.lease_until != claimed.lease_until or session.status != Status.GRADING:
        return
    session.grades = grades
    session.lease_until = None
    session.next_attempt_at = next_attempt_at
    if state == Status.COMPLETED:
        complete(session)
        return
    session.status = state
    session.failure = failure[:32]
    session.revision += 1
    session.save(
        update_fields=(
            "grades",
            "status",
            "failure",
            "lease_until",
            "next_attempt_at",
            "updated_at",
            "revision",
        )
    )


def grade_claimed(session: WrittenExamSession) -> None:
    started = time.monotonic()
    questions = session.snapshot["questions"]
    answers = [responses_for(session, index) for index in range(len(questions))]
    grades = [
        local_grade(question, answer) for question, answer in zip(questions, answers, strict=True)
    ]
    updated = WrittenExamSession.objects.filter(
        pk=session.pk,
        lease_until=session.lease_until,
        status__in=(Status.ANALYZING, Status.GRADING),
    ).update(status=Status.GRADING, **({"grades": grades} if not session.grades else {}))
    if not updated:
        return
    private_answers = set(session.snapshot.get("private_answers", []))
    candidates = {
        i: item
        for i, (question, answer, grade) in enumerate(zip(questions, answers, grades, strict=True))
        if i not in private_answers
        and (item := provider_question(i, question, answer, grade)) is not None
    }
    calls_by_batch: dict[int, list[WrittenExamAIRequest]] = {}
    for row in session.ai_calls.order_by("batch", "sequence"):
        calls_by_batch.setdefault(row.batch, []).append(row)
    sent = False
    failure = ""
    retryable = False
    scheduled_backoff: timedelta | None = None
    for offset in range(0, len(questions), BATCH_SIZE):
        batch = [
            candidates[index] for index in range(offset, offset + BATCH_SIZE) if index in candidates
        ]
        if not batch:
            continue
        batch_no = offset // BATCH_SIZE
        batch_calls = calls_by_batch.get(batch_no, [])
        prior = batch_calls[-1] if batch_calls else None
        if prior is not None and prior.state == "succeeded":
            try:
                assessments = validate_assessments(
                    {"items": [item for rows in prior.assessments.values() for item in rows]},
                    batch,
                )
            except InferenceError:
                failure = "cached_evidence_changed"
                break
        else:
            if not session.allow_ai or not ai_available():
                failure = "ai_disabled" if session.allow_ai else "consent_missing"
                retryable = session.allow_ai
                break
            allowed, gate_failure = _batch_retry_gate(session, batch_calls)
            if not allowed:
                failure = gate_failure
                break
            if sent:
                persist(session, grades, Status.GRADING)
                return
            payload = inference_payload(batch)
            if len(payload) > 36_000:
                failure = "request_too_large"
                break
            call = reserve(session, batch_no, len(payload), prior)
            if call is None:
                failure, retryable = "daily_limit", True
                break
            sent = True
            try:
                assessments, usage = infer(batch, payload)
            except InferenceError as error:
                call_state = "rejected" if error.provider_rejected else error.code[:32]
                call_updates = _usage_update_fields(error.usage)
                if error.detail and "diagnostic" not in call_updates:
                    call_updates["diagnostic"] = error.detail[:64]
                WrittenExamAIRequest.objects.filter(pk=call.pk).update(
                    state=call_state,
                    **call_updates,
                )
                failure = error.code
                if error.auto_retry and call_state in AUTO_RETRYABLE_CALL_STATES:
                    format_failures = (
                        sum(1 for row in batch_calls if row.state in AUTO_RETRYABLE_CALL_STATES) + 1
                    )
                    total_calls = len(batch_calls) + 1
                    if (
                        format_failures < 1 + MAX_BATCH_AUTO_RETRIES
                        and total_calls < MAX_TOTAL_BATCH_CALLS
                    ):
                        scheduled_backoff = auto_retry_backoff(format_failures)
                        record_retry_scheduled(
                            code=error.code,
                            attempt=format_failures,
                            backoff_seconds=int(scheduled_backoff.total_seconds()),
                        )
                    else:
                        record_retry_exhausted(code=error.code, attempts=format_failures)
                        retryable = False
                else:
                    retryable = error.retryable
                break
            WrittenExamAIRequest.objects.filter(pk=call.pk).update(
                state="succeeded",
                assessments=assessments,
                **_usage_update_fields(usage),
            )
        for key, items in assessments.items():
            index = int(key)
            merge_assessments(questions[index], answers[index], grades[index], items)

    duration_ms = round((time.monotonic() - started) * 1000)
    if not any("uncertain" in grade["verdicts"] for grade in grades):
        persist(session, grades, Status.COMPLETED)
        record_grading_finished(final_status=Status.COMPLETED, duration_ms=duration_ms)
    elif scheduled_backoff is not None:
        persist(
            session,
            grades,
            Status.GRADING,
            failure,
            next_attempt_at=timezone.now() + scheduled_backoff,
        )
        record_grading_finished(
            final_status=Status.GRADING, duration_ms=duration_ms, failure=failure
        )
    elif retryable:
        persist(session, grades, Status.FAILED, failure)
        record_grading_finished(
            final_status=Status.FAILED, duration_ms=duration_ms, failure=failure
        )
    else:
        final_failure = failure or "ambiguous_evidence"
        persist(session, grades, Status.REVIEW, final_failure)
        record_grading_finished(
            final_status=Status.REVIEW, duration_ms=duration_ms, failure=final_failure
        )


def tick() -> bool:
    if not feature_enabled():
        return False
    session = claim()
    if session is None:
        return False
    if session.status != Status.QUEUED:
        grade_claimed(session)
    return True
