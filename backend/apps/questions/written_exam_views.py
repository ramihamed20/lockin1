from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Count, OuterRef, Q, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from platform_core.api.serializers import StrictSerializer

from .models import WrittenExam, WrittenExamSession, WrittenQuestion
from .written_exam_grading import DISCUSS_LIMIT, QUESTION_LIMIT, SLOT_LIMIT
from .written_exams import (
    Status,
    ai_available,
    authorize_session_ai,
    can_retry,
    exam_public,
    feature_enabled,
    owned_session,
    published_question_counts,
    save_session,
    session_payload,
    session_summary,
    start_session,
    subject_scope,
    visible_sheets,
)
from .written_views import user_for


class StartSerializer(StrictSerializer):
    key = serializers.UUIDField()
    previous = serializers.UUIDField(required=False)
    discard_draft = serializers.BooleanField(default=False)


class DraftSerializer(StrictSerializer):
    revision = serializers.IntegerField(min_value=1)
    position = serializers.IntegerField(min_value=0, max_value=QUESTION_LIMIT - 1, required=False)
    responses = serializers.DictField(
        child=serializers.ListField(
            child=serializers.CharField(
                max_length=DISCUSS_LIMIT, allow_blank=True, trim_whitespace=False
            ),
            min_length=1,
            max_length=SLOT_LIMIT,
        ),
        default=dict,
    )


class SubmitSerializer(DraftSerializer):
    allow_ai = serializers.BooleanField(default=False)


class AuthorizeAISerializer(StrictSerializer):
    allow_ai = serializers.BooleanField()
    revision = serializers.IntegerField(min_value=1, required=False)


class StartThrottle(UserRateThrottle):
    rate = "20/hour"
    scope = "written_exam_start"


class RetryThrottle(UserRateThrottle):
    rate = "8/hour"
    scope = "written_exam_retry"


class WrittenExamView(APIView):
    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        super().initial(request, *args, **kwargs)
        if not feature_enabled():
            raise NotFound("Written exams are unavailable.")

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        return response


class ExamDirectoryView(APIView):
    def get(self, request: Request) -> Response:
        if not feature_enabled():
            return Response({"enabled": False, "results": []})
        user = user_for(request)
        subjects = list(subject_scope(user))
        grouped = visible_sheets(user, subjects)
        sheet_ids = {sheet.pk for sheets in grouped.values() for sheet in sheets}
        exams = published_question_counts(sheet_ids)
        legacy = set(
            WrittenQuestion.objects.filter(is_published=True, subject__in=subjects)
            .values_list("subject_id", flat=True)
            .distinct()
        )
        practice = {
            (row["subject_id"], row["source_learning_object_id"]): row["count"]
            for row in WrittenQuestion.objects.filter(
                is_published=True, subject__in=subjects, source_learning_object_id__in=sheet_ids
            )
            .values("subject_id", "source_learning_object_id")
            .annotate(count=Count("pk"))
        }
        rows = []
        for subject in subjects:
            counts = [exams.get((subject.pk, sheet.pk), 0) for sheet in grouped[subject.pk]]
            rows.append(
                {
                    "id": str(subject.pk),
                    "title": subject.title,
                    "sheets": len(counts),
                    "exam_sheets": sum(bool(count) for count in counts),
                    "questions": sum(counts),
                    "has_legacy": subject.pk in legacy,
                    "practice_questions": sum(
                        practice.get((subject.pk, sheet.pk), 0) for sheet in grouped[subject.pk]
                    ),
                }
            )
        return Response({"enabled": True, "results": rows})


class ExamSubjectView(WrittenExamView):
    def get(self, request: Request, subject_id: UUID) -> Response:
        user = user_for(request)
        subject = get_object_or_404(subject_scope(user), pk=subject_id)
        sheets = visible_sheets(user, [subject])[subject.pk]
        sheet_ids = [sheet.pk for sheet in sheets]
        practice = {
            row["source_learning_object_id"]: row["count"]
            for row in WrittenQuestion.objects.filter(
                subject=subject, is_published=True, source_learning_object_id__in=sheet_ids
            )
            .values("source_learning_object_id")
            .annotate(count=Count("pk"))
        }
        history = WrittenExamSession.objects.filter(user=user, exam__subject=subject).exclude(
            snapshot__has_key="preview"
        )
        exams = (
            WrittenExam.objects.filter(subject=subject)
            .filter(
                Q(is_published=True, sheet_id__in=sheet_ids)
                | Q(pk__in=history.order_by().values("exam_id"))
            )
            .select_related("sheet__published_version", "sheet__current_version")
        )
        latest = history.filter(exam_id=OuterRef("pk"))
        exams = exams.annotate(
            latest_id=Subquery(latest.values("id")[:1]),
            latest_status=Subquery(latest.values("status")[:1]),
            latest_score=Subquery(latest.values("score_hundredths")[:1]),
        )
        grouped: dict[UUID, list[dict[str, Any]]] = {sheet.pk: [] for sheet in sheets}
        labels = {
            sheet.pk: sheet.published_version.title for sheet in sheets if sheet.published_version
        }
        for exam in exams:
            entry = {
                **exam_public(exam),
                "available": exam.is_published and exam.sheet_id in sheet_ids,
            }
            if exam.latest_id:
                points = exam.latest_score
                entry.update(
                    session=str(exam.latest_id),
                    status=exam.latest_status,
                    score=points / 100 if points is not None else None,
                )
            grouped.setdefault(exam.sheet_id, []).append(entry)
            version = exam.sheet.published_version or exam.sheet.current_version
            labels.setdefault(exam.sheet_id, version.title if version else exam.title)
        return Response(
            {
                "title": subject.title,
                "results": [
                    {
                        "id": str(key),
                        "title": labels[key],
                        "exams": values,
                        "practice_count": practice.get(key, 0),
                    }
                    for key, values in grouped.items()
                ],
                "has_legacy": WrittenQuestion.objects.filter(
                    subject=subject, is_published=True
                ).exists(),
            }
        )


class ExamStartView(WrittenExamView):
    throttle_classes = [StartThrottle]

    def post(self, request: Request, exam_id: UUID) -> Response:
        data = StartSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        session = start_session(
            user_for(request),
            exam_id,
            data.validated_data["key"],
            previous=data.validated_data.get("previous"),
            discard_draft=data.validated_data["discard_draft"],
        )
        return Response(session_payload(session))


class ExamHistoryView(WrittenExamView):
    def get(self, request: Request, exam_id: UUID) -> Response:
        user = user_for(request)
        queryset = WrittenExamSession.objects.filter(
            user=user, exam_id=exam_id, exam__subject__in=subject_scope(user)
        ).exclude(snapshot__has_key="preview")
        before = request.query_params.get("before")
        if before:
            try:
                cursor = get_object_or_404(queryset, pk=UUID(before))
            except ValueError as error:
                raise NotFound() from error
            queryset = queryset.filter(
                Q(created_at__lt=cursor.created_at)
                | Q(created_at=cursor.created_at, pk__lt=cursor.pk)
            )
        rows = list(queryset[:21])
        return Response(
            {
                "results": [session_summary(item) for item in rows[:20]],
                "before": str(rows[19].pk) if len(rows) > 20 else None,
            }
        )


class ExamSessionView(WrittenExamView):
    def get(self, request: Request, session_id: UUID) -> Response:
        return Response(session_payload(owned_session(user_for(request), session_id)))

    @transaction.atomic
    def patch(self, request: Request, session_id: UUID) -> Response:
        data = DraftSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        session = owned_session(user_for(request), session_id, lock=True)
        save_session(
            session,
            revision=data.validated_data["revision"],
            changes=data.validated_data["responses"],
            position=data.validated_data.get("position"),
        )
        return Response(session_payload(session))


class ExamSubmitView(WrittenExamView):
    @transaction.atomic
    def post(self, request: Request, session_id: UUID) -> Response:
        data = SubmitSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        session = owned_session(user_for(request), session_id, lock=True)
        save_session(
            session,
            revision=data.validated_data["revision"],
            changes=data.validated_data["responses"],
            submit=True,
            allow_ai=data.validated_data["allow_ai"],
        )
        return Response(session_payload(session), status=status.HTTP_202_ACCEPTED)


class ExamRetryView(WrittenExamView):
    throttle_classes = [RetryThrottle]

    @transaction.atomic
    def post(self, request: Request, session_id: UUID) -> Response:
        session = owned_session(user_for(request), session_id, lock=True)
        if session.status == Status.QUEUED:
            return Response(session_payload(session))
        if not can_retry(session) or not ai_available():
            raise ValidationError("This attempt is not available for automatic retry.")
        if (
            session.failure == "daily_limit"
            and session.updated_at.date() == timezone.now().date()
            or session.failure == "provider_429"
            and timezone.now() - session.updated_at < timedelta(seconds=60)
        ):
            raise ValidationError("Please wait before retrying grading.")
        session.status = Status.QUEUED
        session.retries += 1
        session.failure = ""
        session.next_attempt_at = None
        session.save(
            update_fields=("status", "failure", "retries", "next_attempt_at", "updated_at")
        )
        return Response(session_payload(session))


class ExamAuthorizeAIView(WrittenExamView):
    throttle_classes = [RetryThrottle]

    @transaction.atomic
    def post(self, request: Request, session_id: UUID) -> Response:
        data = AuthorizeAISerializer(data=request.data)
        data.is_valid(raise_exception=True)
        if not data.validated_data["allow_ai"]:
            raise ValidationError("Explicit AI grading consent is required.")
        session = owned_session(user_for(request), session_id, lock=True)
        authorize_session_ai(session, revision=data.validated_data.get("revision"))
        return Response(session_payload(session))
