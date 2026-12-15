"""A bounded PostgreSQL-backed grading tick. No provider work runs in a request."""

from datetime import timedelta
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
from .written_exam_ai import InferenceError, infer, inference_payload, validate_assessments
from .written_exam_grading import BATCH_SIZE, UNSAFE_TO_FORWARD, local_grade
from .written_exams import Status, ai_available, complete, feature_enabled, responses_for
from .written_grading import normalize


@transaction.atomic
def claim() -> WrittenExamSession | None:
    now = timezone.now()
    eligible = WrittenExamSession.objects.filter(
        status__in=(Status.SUBMITTED, Status.QUEUED, Status.ANALYZING, Status.GRADING),
    ).filter(Q(lease_until__isnull=True) | Q(lease_until__lt=now))
    session = eligible.select_for_update(skip_locked=True).order_by("updated_at", "id").first()
    if session is None:
        return None
    if session.status == Status.SUBMITTED:
        session.status = Status.QUEUED
        session.save(update_fields=("status", "updated_at"))
        return session
    session.status = Status.ANALYZING if not session.grades else Status.GRADING
    session.lease_until = now + timedelta(minutes=2)
    session.save(update_fields=("status", "lease_until", "updated_at"))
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
            criteria.append(
                {
                    "criterion": index,
                    "concept": row["concept"],
                    "terms": row["phrases"],
                    "eligible_slots": eligible,
                    "local_signal": grade["local_signals"].get(index, "none"),
                }
            )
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


@transaction.atomic
def reserve(
    session: WrittenExamSession,
    batch: int,
    size: int,
    previous: WrittenExamAIRequest | None,
) -> WrittenExamAIRequest | None:
    now = timezone.now()
    sequence = previous.sequence + 1 if previous else 1
    if (
        is_free_access_v1_enabled()
        and not session.snapshot.get("preview")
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
            dedupe_key=f"written-exam-ai:{session.pk}:{batch}:{sequence}",
            at=now,
        )
        if not allowed:
            return None
    budget, _ = WrittenAIBudget.objects.get_or_create(day=now.date())
    budget = WrittenAIBudget.objects.select_for_update().get(pk=budget.pk)
    counts = (
        WrittenExamAIRequest.objects.filter(
            session__user_id=session.user_id, created_at__date=now.date()
        ).count()
        + WrittenAttempt.objects.filter(
            user_id=session.user_id, ai_reserved=True, created_at__date=now.date()
        ).count()
    )
    if (
        budget.reserved_calls >= settings.WRITTEN_AI_SITE_DAILY_LIMIT
        or counts >= settings.WRITTEN_AI_USER_DAILY_LIMIT
    ):
        transaction.set_rollback(True)
        return None
    budget.reserved_calls += 1
    budget.save(update_fields=("reserved_calls",))
    return WrittenExamAIRequest.objects.create(
        session=session,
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
) -> None:
    session = WrittenExamSession.objects.select_for_update().get(pk=claimed.pk)
    if session.lease_until != claimed.lease_until or session.status != Status.GRADING:
        return
    session.grades = grades
    session.lease_until = None
    if state == Status.COMPLETED:
        complete(session)
        return
    session.status = state
    session.failure = failure
    session.revision += 1
    session.save(
        update_fields=("grades", "status", "failure", "lease_until", "updated_at", "revision")
    )


def grade_claimed(session: WrittenExamSession) -> None:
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
    recent: dict[int, WrittenExamAIRequest] = {}
    for row in session.ai_calls.order_by("batch", "-sequence"):
        recent.setdefault(row.batch, row)
    sent = False
    failure = ""
    retryable = False
    for offset in range(0, len(questions), BATCH_SIZE):
        batch = [
            candidates[index] for index in range(offset, offset + BATCH_SIZE) if index in candidates
        ]
        if not batch:
            continue
        batch_no = offset // BATCH_SIZE
        prior = recent.get(batch_no)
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
            if prior is not None and (
                prior.state != "rejected" or session.retries < prior.sequence
            ):
                failure = prior.state if prior.state != "reserved" else "delivery_unknown"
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
                call.state = "rejected" if error.retryable else error.code
                call.save(update_fields=("state",))
                failure, retryable = error.code, error.retryable
                break
            WrittenExamAIRequest.objects.filter(pk=call.pk).update(
                state="succeeded",
                assessments=assessments,
                **usage,
            )
        for key, items in assessments.items():
            index = int(key)
            merge_assessments(questions[index], answers[index], grades[index], items)
    if not any("uncertain" in grade["verdicts"] for grade in grades):
        persist(session, grades, Status.COMPLETED)
    elif retryable:
        persist(session, grades, Status.FAILED, failure)
    else:
        persist(session, grades, Status.REVIEW, failure or "ambiguous_evidence")


def tick() -> bool:
    if not feature_enabled():
        return False
    session = claim()
    if session is None:
        return False
    if session.status != Status.QUEUED:
        grade_claimed(session)
    return True
