"""Written exam access and durable attempt state transitions."""

from typing import Any, cast
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, NotFound, ValidationError

from apps.accounts.models import User
from apps.content.added_subjects import student_subjects
from apps.content.models import CatalogSubject, LearningObject
from apps.content.planning import published_planning_sheets
from apps.entitlements.free_access_policy import (
    has_question_bank_access,
    is_free_access_v1_enabled,
    resolve_free_sheet_ids_for_subjects,
)
from platform_core.events import publish_after_commit

from .events import WrittenExamCompleted
from .models import WrittenExam, WrittenExamSession, WrittenExamSettings
from .written_exam_ai import credentials_ready
from .written_exam_grading import DISCUSS_LIMIT, SHORT_LIMIT, final_score
from .written_grading import contains, normalize, score

Status = WrittenExamSession.Status


class StaleExam(APIException):
    status_code = 409
    default_detail = "This attempt changed. Reload before saving again."
    default_code = "written_exam_stale"


def switches() -> WrittenExamSettings:
    return WrittenExamSettings.objects.filter(pk=1).first() or WrittenExamSettings()


def feature_enabled() -> bool:
    return bool(settings.WRITTEN_EXAMS_ENABLED and switches().enabled)


def ai_available() -> bool:
    return bool(settings.WRITTEN_AI_ENABLED and credentials_ready() and switches().ai_enabled)


def subject_scope(user: User) -> QuerySet[CatalogSubject]:
    if not user.is_active or user.status != User.Status.ACTIVE:
        return CatalogSubject.objects.none()
    return student_subjects(user).select_related("source_node").order_by("position", "title", "id")


def _json_array_length_expr(field_name: str) -> Any:
    from django.db import connection
    from django.db.models import Func, IntegerField

    function = "jsonb_array_length" if connection.vendor == "postgresql" else "json_array_length"
    return Func(field_name, function=function, output_field=IntegerField())


def visible_sheets(
    user: User,
    subjects: list[CatalogSubject],
    *,
    free_by_subject: dict[UUID, set[UUID]] | None = None,
    has_access: bool | None = None,
) -> dict[UUID, list[LearningObject]]:
    eligible = published_planning_sheets(user=user, subjects=subjects, include_assets=False)
    if not is_free_access_v1_enabled() or (
        has_access if has_access is True else has_question_bank_access(user)
    ):
        return eligible
    resolved_free = (
        free_by_subject
        if free_by_subject is not None
        else resolve_free_sheet_ids_for_subjects(subjects)
    )
    return {
        subject_id: [sheet for sheet in sheets if sheet.pk in resolved_free.get(subject_id, ())]
        for subject_id, sheets in eligible.items()
    }


def published_question_counts(sheet_ids: set[UUID]) -> dict[tuple[UUID, UUID], int]:
    if not sheet_ids:
        return {}
    from django.db.models import Sum

    rows = (
        WrittenExam.objects.filter(is_published=True, sheet_id__in=sheet_ids)
        .values("subject_id", "sheet_id")
        .annotate(total_questions=Sum(_json_array_length_expr("questions")))
    )
    return {
        (row["subject_id"], row["sheet_id"]): int(row["total_questions"] or 0) for row in rows
    }


def exam_public(exam: WrittenExam) -> dict[str, Any]:
    annotated_count = getattr(exam, "question_count", None)
    return {
        "id": str(exam.pk),
        "title": exam.title,
        "total": exam.total,
        "question_count": int(annotated_count)
        if annotated_count is not None
        else len(exam.questions),
    }


def session_summary(session: WrittenExamSession) -> dict[str, Any]:
    return {
        "id": str(session.pk),
        "status": session.status,
        "created_at": session.created_at,
        "total": session.snapshot["total"],
        "title": session.snapshot["title"],
        "question_count": len(session.snapshot["questions"]),
        "answered": sum(any(value.strip() for value in row) for row in session.responses.values()),
        "score": session.score_hundredths / 100 if session.score_hundredths is not None else None,
    }


def result(session: WrittenExamSession) -> dict[str, Any]:
    questions = session.snapshot["questions"]
    by_type: dict[str, dict[str, Any]] = {}
    counts = {"correct": 0, "partial": 0, "incorrect": 0}
    details = []
    for number, (question, grade) in enumerate(zip(questions, session.grades, strict=True)):
        verdicts = grade["verdicts"]
        points = score(question["rubric"], verdicts)
        counts["correct" if points == 100 else "partial" if points else "incorrect"] += 1
        group = by_type.setdefault(question["kind"], {"count": 0, "points": 0})
        group["count"] += 1
        group["points"] += points
        details.append(
            {
                "prompt": question["prompt"],
                "kind": question["kind"],
                "score": points / 10,
                "reference_answer": question["reference_answer"],
                "responses": responses_for(session, number),
                "corrections": grade["corrections"],
                "assessment": [row for row in grade["assessment"] if row["verdict"] != "uncertain"],
                "criteria": [
                    {"concept": row["concept"], "points": row["weight"] / 10, "verdict": verdict}
                    for row, verdict in zip(question["rubric"], verdicts, strict=True)
                ],
            }
        )
    return {
        "percentage": round(sum(group["points"] for group in by_type.values()) / len(questions), 2),
        "counts": counts,
        "by_type": {
            kind: {"count": data["count"], "average": round(data["points"] / data["count"] / 10, 2)}
            for kind, data in by_type.items()
        },
        "questions": details,
    }


def session_payload(session: WrittenExamSession) -> dict[str, Any]:
    data = {
        **session_summary(session),
        "exam": str(session.exam_id),
        "revision": session.revision,
        "subject": str(session.exam.subject_id),
        "sheet": str(session.exam.sheet_id),
        "graded": sum("uncertain" not in row["verdicts"] for row in session.grades),
        "retry_available": can_retry(session),
        "practice_available": session.exam.is_published,
    }
    if session.status == Status.IN_PROGRESS:
        data.update(
            {
                "questions": [
                    {field: row[field] for field in ("prompt", "kind", "response_slots", "ordered")}
                    for row in session.snapshot["questions"]
                ],
                "position": session.position,
                "responses": session.responses,
                "ai_available": ai_available(),
            }
        )
    if session.status == Status.COMPLETED:
        data["result"] = result(session)
    return data


def can_retry(session: WrittenExamSession) -> bool:
    return bool(session.status == Status.FAILED and session.retries < 2 and session.allow_ai)


def owned_session(user: User, session_id: UUID, *, lock: bool = False) -> WrittenExamSession:
    query = WrittenExamSession.objects.select_related("exam").filter(
        user=user, exam__subject__in=subject_scope(user)
    )
    query = query.exclude(snapshot__has_key="preview")
    if lock:
        query = query.select_for_update(of=("self",))
    return get_object_or_404(query, pk=session_id)


@transaction.atomic
def start_session(
    user: User, exam_id: UUID, key: UUID, *, previous: UUID | None, discard_draft: bool = False
) -> WrittenExamSession:
    User.objects.select_for_update().get(pk=user.pk)
    exam = get_object_or_404(
        WrittenExam.objects.select_for_update(of=("self",))
        .select_related("subject__source_node")
        .filter(subject__in=subject_scope(user)),
        pk=exam_id,
    )
    sessions = WrittenExamSession.objects.filter(exam=exam, user=user).exclude(
        snapshot__has_key="preview"
    )
    repeated = sessions.filter(start_key=key).first()
    if repeated is not None:
        return repeated
    latest = sessions.select_for_update().first()
    if latest is not None:
        if latest.pk != previous:
            return latest
        is_open = latest.status == Status.IN_PROGRESS
        if is_open != discard_draft:
            return latest
    if (
        not exam.is_published
        or not exam.questions
        or not any(
            sheet.pk == exam.sheet_id
            for sheet in visible_sheets(user, [exam.subject])[exam.subject_id]
        )
    ):
        raise NotFound("This exam is unavailable.")
    if latest is not None and discard_draft:
        latest.status = Status.DISCARDED
        latest.responses = {}
        latest.position = 0
        latest.revision += 1
        latest.save(update_fields=("status", "responses", "position", "revision", "updated_at"))
    return WrittenExamSession.objects.create(
        exam=exam,
        user=user,
        start_key=key,
        snapshot={
            "title": exam.title,
            "total": exam.total,
            "revision": exam.revision,
            "questions": exam.questions,
        },
    )


def responses_for(session: WrittenExamSession, index: int) -> list[str]:
    return cast(
        list[str],
        session.responses.get(
            str(index), [""] * session.snapshot["questions"][index]["response_slots"]
        ),
    )


def apply_responses(session: WrittenExamSession, changes: dict[str, list[str]]) -> None:
    questions = session.snapshot["questions"]
    for key, values in changes.items():
        if key not in {str(index) for index in range(len(questions))}:
            raise ValidationError("Unknown exam question.")
        question = questions[int(key)]
        limit = DISCUSS_LIMIT if question["kind"] == "discuss" else SHORT_LIMIT
        if len(values) != question["response_slots"] or any(len(value) > limit for value in values):
            raise ValidationError("Invalid answer fields.")
    session.responses = {
        key: row
        for key, row in {**session.responses, **changes}.items()
        if any(value.strip() for value in row)
    }


def save_session(
    session: WrittenExamSession,
    *,
    revision: int,
    changes: dict[str, list[str]],
    position: int | None = None,
    submit: bool = False,
    allow_ai: bool = False,
) -> None:
    if session.status != Status.IN_PROGRESS:
        if submit and session.status != Status.DISCARDED:
            return
        raise StaleExam()
    if revision != session.revision:
        raise StaleExam()
    apply_responses(session, changes)
    if position is not None:
        if not 0 <= position < len(session.snapshot["questions"]):
            raise ValidationError("Unknown exam question.")
        session.position = position
    if submit:
        session.status = Status.SUBMITTED
        session.submitted_at = timezone.now()
        session.allow_ai = allow_ai
        if allow_ai:
            name = normalize(session.user.full_name)
            if len(name.split()) > 1:
                session.snapshot["private_answers"] = [
                    int(key)
                    for key, row in session.responses.items()
                    if contains(normalize(" ".join(row)), name)
                ]
    session.revision += 1
    session.save(
        update_fields=(
            "responses",
            "position",
            "status",
            "submitted_at",
            "allow_ai",
            "snapshot",
            "revision",
            "updated_at",
        )
    )


def complete(session: WrittenExamSession) -> None:
    first_completion = session.completed_at is None
    session.score_hundredths = final_score(session.snapshot, session.grades)
    session.status = Status.COMPLETED
    session.failure = ""
    session.completed_at = session.completed_at or timezone.now()
    session.revision += 1
    session.save(
        update_fields=(
            "score_hundredths",
            "status",
            "failure",
            "completed_at",
            "grades",
            "revision",
            "updated_at",
            "lease_until",
        )
    )
    if first_completion and session.responses and not session.snapshot.get("preview"):
        publish_after_commit(WrittenExamCompleted(user_id=session.user_id, session_id=session.pk))
