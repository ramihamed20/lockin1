from contextlib import suppress
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.audit.services import record_audit
from apps.content.added_subjects import student_subjects
from apps.content.models import CatalogSubject
from platform_core.api.serializers import StrictSerializer
from platform_core.events import publish_after_commit

from .admin_views import _AssessmentPermissionView
from .events import WrittenAttemptGraded
from .models import WrittenAIBudget, WrittenAttempt, WrittenExamAIRequest, WrittenQuestion
from .written_grading import (
    ProviderUnavailable,
    classify,
    configured,
    grade_responses,
    normalize,
    score,
)

REVIEW_PAGE_SIZE = 25
WRITTEN_SUBJECT_LIMIT = 500


class CriterionSerializer(StrictSerializer):
    concept = serializers.CharField(max_length=180)
    points = serializers.DecimalField(
        max_digits=3, decimal_places=1, min_value=Decimal("0.1"), max_value=Decimal("10")
    )
    phrases = serializers.ListField(
        child=serializers.CharField(max_length=120), min_length=1, max_length=6
    )


class QuestionSerializer(StrictSerializer):
    prompt = serializers.CharField(max_length=1200)
    kind = serializers.ChoiceField(choices=WrittenQuestion.Kind.choices, default="explain")
    response_slots = serializers.IntegerField(min_value=1, max_value=10, default=1)
    reference_answer = serializers.CharField(max_length=2000)
    rubric = CriterionSerializer(many=True, min_length=1, max_length=12)  # type: ignore[call-arg]

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        kind, slots = attrs["kind"], attrs["response_slots"]
        count = len(attrs["rubric"])
        if kind == "complete":
            if slots not in (1, 2) or count != slots or attrs["prompt"].count("___") != slots:
                raise ValidationError("Use one or two ___ blanks and one rubric per blank.")
        elif kind == "enumerate":
            if count != slots:
                raise ValidationError("Provide one criterion per expected point (up to ten).")
        elif slots != 1:
            raise ValidationError("Free writing uses one response field.")
        return attrs

    def validate_rubric(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if sum(row["points"] for row in rows) != 10:
            raise ValidationError("Rubric points must total exactly 10.")
        seen: set[str] = set()
        result = []
        for row in rows:
            phrases = {normalize(value) for value in row["phrases"]}
            if "" in phrases or seen & phrases:
                raise ValidationError("Use distinct non-empty phrases for each criterion.")
            seen.update(phrases)
            result.append(
                {
                    "concept": row["concept"],
                    "weight": int(row["points"] * 10),
                    "phrases": row["phrases"],
                }
            )
        return result


class WrittenImportSerializer(StrictSerializer):
    schema_version = serializers.ChoiceField(choices=["lockin.written.v1"])
    questions = QuestionSerializer(many=True, min_length=1, max_length=50)  # type: ignore[call-arg]

    def validate_questions(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        keys: set[tuple[str, str]] = set()
        for row in rows:
            key = (row["kind"], normalize(row["prompt"]))
            if key in keys:
                raise ValidationError("Duplicate question in this batch.")
            keys.add(key)
        return rows


class PublicationSerializer(StrictSerializer):
    is_published = serializers.BooleanField()
    expected_revision = serializers.IntegerField(min_value=1)


class AnswerSerializer(StrictSerializer):
    practice_round = serializers.UUIDField(required=False)
    answer = serializers.CharField(max_length=2400, required=False)
    responses = serializers.ListField(
        child=serializers.CharField(max_length=600, allow_blank=True),
        max_length=10,
        required=False,
    )
    allow_ai = serializers.BooleanField(default=False)


class ReviewSerializer(StrictSerializer):
    supported_indices = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=11), max_length=12
    )
    reason = serializers.CharField(max_length=500)
    expected_verdicts = serializers.ListField(
        child=serializers.ChoiceField(choices=["supported", "missing", "uncertain"]),
        min_length=1,
        max_length=12,
        required=False,
    )


class ReviewListSerializer(StrictSerializer):
    state = serializers.ChoiceField(choices=["pending", "final"], default="pending")
    page = serializers.IntegerField(min_value=1, default=1)


def user_for(request: Request) -> User:
    if not isinstance(request.user, User):
        raise PermissionDenied()
    return request.user


def available_questions(user: User) -> QuerySet[WrittenQuestion]:
    return WrittenQuestion.objects.filter(
        is_published=True, subject__in=student_subjects(user)
    ).select_related("subject")


def public_question(item: WrittenQuestion) -> dict[str, Any]:
    return {
        "id": str(item.id),
        "prompt": item.prompt,
        "kind": item.kind,
        "response_slots": item.response_slots,
    }


def admin_question(item: WrittenQuestion) -> dict[str, Any]:
    return {
        **public_question(item),
        "reference_answer": item.reference_answer,
        "rubric": [
            {
                "concept": str(row.get("concept") or row.get("label") or ""),
                "points": int(row.get("weight", 10)) / 10,
                "phrases": list(row.get("phrases") or []),
            }
            for row in (item.rubric or [])
        ],
        "is_published": item.is_published,
        "revision": item.revision,
    }


def result_payload(item: WrittenAttempt, *, staff: bool = False) -> dict[str, Any]:
    final = item.status == "final"
    return {
        "id": str(item.id),
        "answer": item.answer,
        "responses": item.snapshot.get("responses", [item.answer]),
        "corrections": item.snapshot.get("corrections", []),
        "kind": item.snapshot.get("kind", "explain"),
        "status": item.status,
        "score": item.score_tenths / 10,
        "final": final,
        "reference_answer": item.snapshot.get("reference_answer") if final or staff else None,
        "criteria": [
            {
                "concept": str(row.get("concept") or row.get("label") or ""),
                "points": int(row.get("weight", 10)) / 10,
                "verdict": verdict,
            }
            for row, verdict in zip(item.snapshot.get("rubric", []), item.verdicts, strict=True)
        ],
    }


def audit(
    user: User,
    action: str,
    target: UUID,
    reason: str,
    *,
    previous_state: dict[str, Any] | None = None,
    new_state: dict[str, Any] | None = None,
) -> None:
    record_audit(
        actor=user,
        action=f"questions.written_{action}",
        domain="questions",
        target_type="written_attempt"
        if action in {"reviewed", "corrected"}
        else "written_question",
        target_id=str(target),
        reason=reason,
        source="admin",
        previous_state=previous_state,
        new_state=new_state,
    )


def reserve_ai(user: User) -> bool:
    now = timezone.now()
    budget, _ = WrittenAIBudget.objects.get_or_create(day=now.date())
    budget = WrittenAIBudget.objects.select_for_update().get(pk=budget.pk)
    own_count = WrittenAttempt.objects.filter(
        user=user, ai_reserved=True, created_at__date=now.date()
    ).count()
    own_count += WrittenExamAIRequest.objects.filter(
        session__user=user, created_at__date=now.date()
    ).count()
    if (
        budget.reserved_calls >= settings.WRITTEN_AI_SITE_DAILY_LIMIT
        or own_count >= settings.WRITTEN_AI_USER_DAILY_LIMIT
    ):
        return False
    budget.reserved_calls += 1
    budget.save(update_fields=["reserved_calls"])
    return True


class WrittenDirectoryView(APIView):
    def get(self, request: Request) -> Response:
        from apps.entitlements.free_access_policy import (
            has_question_bank_access,
            resolve_free_sheet_ids_for_subjects,
        )

        user = user_for(request)
        full_access = has_question_bank_access(user)
        user_subjects = list(student_subjects(user).select_related("source_node"))
        free_map = resolve_free_sheet_ids_for_subjects(user_subjects)
        rows = (
            available_questions(user)
            .values("subject_id", "subject__title", "kind")
            .annotate(total=Count("id"))
        )
        subjects: dict[str, dict[str, Any]] = {}
        for row in rows:
            key = str(row["subject_id"])
            is_free = bool(free_map.get(row["subject_id"]))
            item = subjects.setdefault(
                key,
                {
                    "id": key,
                    "title": row["subject__title"],
                    "count": 0,
                    "counts": {},
                    "is_free": is_free,
                    "is_locked": not full_access and not is_free,
                },
            )
            row_total = int(row["total"])
            item["count"] += row_total
            counts = item["counts"]
            counts[row["kind"]] = counts.get(row["kind"], 0) + row_total
        return Response({"results": list(subjects.values()), "ai_available": configured()})


class WrittenSubjectView(APIView):
    def get(self, request: Request, subject_id: UUID) -> Response:
        from apps.entitlements.free_access_policy import (
            has_question_bank_access,
            is_free_access_v1_enabled,
            resolve_free_sheet_ids_for_subjects,
        )

        user = user_for(request)
        subject = get_object_or_404(
            student_subjects(user).select_related("source_node"), pk=subject_id
        )
        questions = (
            available_questions(user)
            .select_related("source_learning_object__published_version")
            .filter(subject=subject)
        )
        task_id = request.query_params.get("plan_task")
        if task_id:
            from apps.study_plans.models import StudyPlanItem

            try:
                task_uuid = UUID(task_id)
            except ValueError as error:
                raise NotFound("Written question batch is unavailable.") from error
            task = StudyPlanItem.objects.filter(
                pk=task_uuid,
                user=user,
                catalog_subject=subject,
                activity=StudyPlanItem.Activity.WRITTEN,
                status__in=(
                    StudyPlanItem.Status.PLANNED,
                    StudyPlanItem.Status.IN_PROGRESS,
                    StudyPlanItem.Status.COMPLETED,
                ),
            ).first()
            if task is None or not task.question_ids:
                raise NotFound("Written question batch is unavailable.")
            try:
                expected = [UUID(str(item)) for item in task.question_ids]
            except ValueError as error:
                raise NotFound("Written question batch is unavailable.") from error
            available = {row.pk: row for row in questions.filter(pk__in=expected)}
            if len(available) != len(expected):
                raise NotFound("Written question batch is unavailable.")
            rows = [available[key] for key in expected]
        else:
            sheet_id = request.query_params.get("sheet")
            if sheet_id == "general":
                questions = questions.filter(source_learning_object__isnull=True)
            elif sheet_id:
                try:
                    sheet_uuid = UUID(sheet_id)
                except ValueError as error:
                    raise NotFound("Written question sheet is unavailable.") from error
                questions = questions.filter(source_learning_object_id=sheet_uuid)
            rows = list(questions[:WRITTEN_SUBJECT_LIMIT])
        full_access = has_question_bank_access(user)
        if not full_access:
            if is_free_access_v1_enabled():
                free_sheet_ids = resolve_free_sheet_ids_for_subjects([subject]).get(
                    subject.id, set()
                )
                accessible_rows = [
                    row
                    for row in rows
                    if (
                        row.source_learning_object_id in free_sheet_ids
                        if row.source_learning_object_id is not None
                        else bool(free_sheet_ids)
                    )
                ]
            else:
                accessible_rows = []
            if rows and not accessible_rows:
                locked_detail: Any = {
                    "message": "A subscription is required for these written questions.",
                    "code": "subscription_required",
                    "locked": True,
                }
                raise PermissionDenied(locked_detail)
            rows = accessible_rows
        sheets: dict[str, dict[str, Any]] = {}
        if not task_id:
            for row in rows:
                source = row.source_learning_object
                key = str(source.pk) if source else "general"
                version = source.published_version if source else None
                group = sheets.setdefault(
                    key,
                    {
                        "id": key,
                        "title": version.title if version else "",
                        "count": 0,
                    },
                )
                group["count"] += 1
        attempt_rows = WrittenAttempt.objects.filter(user=user, question__in=rows)
        round_id = request.query_params.get("practice_round")
        if round_id and not task_id:
            try:
                practice_round = UUID(round_id)
            except ValueError as error:
                raise NotFound("Written practice round is unavailable.") from error
            attempt_rows = attempt_rows.filter(practice_round=practice_round)
        attempts: dict[UUID, WrittenAttempt] = {}
        for attempt in attempt_rows.order_by("-created_at", "id"):
            attempts.setdefault(attempt.question_id, attempt)
        return Response(
            {
                "title": subject.title,
                "sheets": list(sheets.values()),
                "ai_available": configured(),
                "results": [
                    {
                        **public_question(row),
                        "is_free": not full_access,
                        "is_locked": False,
                        "result": result_payload(attempts[row.id]) if row.id in attempts else None,
                    }
                    for row in rows
                ],
            }
        )


class WrittenAnswerView(APIView):
    def post(self, request: Request, question_id: UUID) -> Response:
        from apps.entitlements.free_access_policy import (
            can_access_written_question,
            record_free_access_event,
            reserve_free_written_ai_call,
        )
        from apps.entitlements.models import FreeAccessEvent

        user = user_for(request)
        serializer = AnswerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            User.objects.select_for_update().get(pk=user.pk)
            question = get_object_or_404(
                available_questions(user)
                .select_related("subject__source_node", "source_learning_object")
                .select_for_update(of=("self",)),
                pk=question_id,
            )
            access_decision = can_access_written_question(user=user, written_question=question)
            if not access_decision.allowed:
                record_free_access_event(
                    event_type=FreeAccessEvent.EventType.LOCKED_ATTEMPT,
                    user=user,
                    subject=question.subject,
                    learning_object=question.source_learning_object,
                    dedupe_key=f"locked:written:{user.id}:{question.id}:{timezone.now().strftime('%Y%m%d%H')}",
                    metadata={"action": "written"},
                )
                denied_detail: Any = {
                    "message": "An active subscription is required for this written question.",
                    "code": access_decision.reason,
                    "locked": True,
                }
                raise PermissionDenied(denied_detail)
            practice_round = data.get("practice_round")
            prior = WrittenAttempt.objects.filter(user=user, question=question)
            existing = (
                prior.filter(practice_round=practice_round).first()
                if practice_round
                else prior.first()
            )
            if existing:
                return Response(result_payload(existing))
            if question.kind == WrittenQuestion.Kind.EXPLAIN:
                if "responses" in data or not data.get("answer"):
                    raise ValidationError("Write your answer.")
                responses = [data["answer"]]
            else:
                responses = data.get("responses", [])
                if (
                    "answer" in data
                    or len(responses) != question.response_slots
                    or not any(value.strip() for value in responses)
                ):
                    raise ValidationError("Submit the expected number of answer fields.")
            if sum(len(value) for value in responses) > 2400:
                raise ValidationError("Keep your total answer within 2,400 characters.")
            answer = "\n".join(responses)
            verdicts, corrections, matches = grade_responses(
                responses, question.rubric, question.kind
            )
            snapshot = {
                "kind": question.kind,
                "responses": responses,
                "matches": matches,
                "corrections": corrections,
                "prompt": question.prompt,
                "reference_answer": question.reference_answer,
                "rubric": question.rubric,
                "revision": question.revision,
            }
            uncertain = "uncertain" in verdicts
            can_ai = uncertain and data["allow_ai"] and configured()
            if can_ai and access_decision.is_free_preview:
                budget_ok, _, _ = reserve_free_written_ai_call(
                    user=user,
                    subject=question.subject,
                    learning_object=question.source_learning_object,
                    dedupe_key=(
                        f"written-ai:{user.id}:{question.id}:{practice_round}"
                        if practice_round
                        else f"written-ai:{user.id}:{question.id}"
                    ),
                    metadata={"question_id": str(question.id)},
                )
                use_ai = budget_ok and reserve_ai(user)
            else:
                use_ai = can_ai and reserve_ai(user)
            attempt = WrittenAttempt.objects.create(
                question=question,
                user=user,
                practice_round=practice_round,
                answer=answer,
                snapshot=snapshot,
                verdicts=verdicts,
                score_tenths=score(question.rubric, verdicts),
                status="processing" if use_ai else ("review" if uncertain else "final"),
                ai_reserved=use_ai,
            )
            if access_decision.is_free_preview:
                record_free_access_event(
                    event_type=FreeAccessEvent.EventType.QUESTION_ANSWERED,
                    user=user,
                    subject=question.subject,
                    learning_object=question.source_learning_object,
                    dedupe_key=f"written:{user.id}:{question.id}:{timezone.now().strftime('%Y%m%d')}",
                    metadata={"kind": question.kind},
                )
        if use_ai and not getattr(settings, "WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED", False):
            with suppress(ProviderUnavailable):
                verdicts = classify(snapshot, attempt.answer, verdicts)
            with transaction.atomic():
                attempt = WrittenAttempt.objects.select_for_update().get(pk=attempt.pk)
                if attempt.status == "processing":
                    attempt.verdicts = verdicts
                    attempt.score_tenths = score(snapshot["rubric"], verdicts)
                    attempt.status = "review" if "uncertain" in verdicts else "final"
                    attempt.save(update_fields=["verdicts", "score_tenths", "status"])
        if attempt.status == "final":
            from apps.intelligence.backfill import build_written_attempt_event_kwargs
            from apps.intelligence.events import emit_learning_event

            with transaction.atomic():
                emit_learning_event(**build_written_attempt_event_kwargs(attempt))
                publish_after_commit(WrittenAttemptGraded(user_id=user.pk, attempt_id=attempt.pk))
        return Response(result_payload(attempt), status=status.HTTP_201_CREATED)


class AdminWrittenBankView(_AssessmentPermissionView):
    def get(self, request: Request, subject_id: UUID) -> Response:
        subject = get_object_or_404(CatalogSubject, pk=subject_id, is_active=True)
        rows = WrittenQuestion.objects.filter(subject=subject)
        return Response(
            {
                "title": subject.title,
                "results": [admin_question(row) for row in rows[:WRITTEN_SUBJECT_LIMIT]],
            }
        )

    @transaction.atomic
    def post(self, request: Request, subject_id: UUID) -> Response:
        subject = get_object_or_404(
            CatalogSubject.objects.select_for_update(), pk=subject_id, is_active=True
        )
        serializer = QuestionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if WrittenQuestion.objects.filter(subject=subject).count() >= WRITTEN_SUBJECT_LIMIT:
            raise ValidationError(
                f"This subject has reached its {WRITTEN_SUBJECT_LIMIT} written question limit."
            )
        user = user_for(request)
        item = WrittenQuestion.objects.create(
            subject=subject, created_by=user, **serializer.validated_data
        )
        audit(user, "created", item.id, "Created written question draft.")
        return Response(admin_question(item), status=status.HTTP_201_CREATED)


class AdminWrittenImportView(_AssessmentPermissionView):
    """Validate and import a complete batch as unpublished drafts, atomically."""

    @transaction.atomic
    def post(self, request: Request, subject_id: UUID) -> Response:
        subject = get_object_or_404(
            CatalogSubject.objects.select_for_update(), pk=subject_id, is_active=True
        )
        serializer = WrittenImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rows = serializer.validated_data["questions"]
        existing = list(
            WrittenQuestion.objects.filter(subject=subject).values_list("kind", "prompt")
        )
        if len(existing) + len(rows) > WRITTEN_SUBJECT_LIMIT:
            raise ValidationError(
                f"This import would exceed the subject's {WRITTEN_SUBJECT_LIMIT} question limit."
            )
        keys = {(kind, normalize(prompt)) for kind, prompt in existing}
        if any((row["kind"], normalize(row["prompt"])) in keys for row in rows):
            raise ValidationError("A question already exists in this subject.")
        user = user_for(request)
        items = WrittenQuestion.objects.bulk_create(
            [WrittenQuestion(subject=subject, created_by=user, **row) for row in rows]
        )
        audit(user, "imported", subject.id, f"Imported {len(items)} written question drafts.")
        return Response(
            {"count": len(items), "results": [admin_question(item) for item in items]},
            status=status.HTTP_201_CREATED,
        )


class AdminWrittenImportValidateView(_AssessmentPermissionView):
    def post(self, request: Request, subject_id: UUID) -> Response:
        get_object_or_404(CatalogSubject, pk=subject_id, is_active=True)
        serializer = WrittenImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rows = serializer.validated_data["questions"]
        existing = list(
            WrittenQuestion.objects.filter(subject_id=subject_id).values_list("kind", "prompt")
        )
        keys = {(kind, normalize(prompt)) for kind, prompt in existing}
        if len(existing) + len(rows) > WRITTEN_SUBJECT_LIMIT:
            raise ValidationError(
                f"This import would exceed the subject's {WRITTEN_SUBJECT_LIMIT} question limit."
            )
        if any((row["kind"], normalize(row["prompt"])) in keys for row in rows):
            raise ValidationError("A question already exists in this subject.")
        counts = {kind: 0 for kind in WrittenQuestion.Kind.values}
        for row in rows:
            counts[row["kind"]] += 1
        return Response({"valid": True, "count": len(rows), "counts": counts})


class AdminWrittenPublicationView(_AssessmentPermissionView):
    @transaction.atomic
    def patch(self, request: Request, question_id: UUID) -> Response:
        item = get_object_or_404(WrittenQuestion.objects.select_for_update(), pk=question_id)
        serializer = PublicationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if item.revision != data["expected_revision"]:
            raise ValidationError("Question changed. Reload before publishing.")
        item.is_published = data["is_published"]
        item.revision += 1
        item.save(update_fields=["is_published", "revision"])
        audit(user_for(request), "publication", item.id, "Changed written question publication.")
        return Response(admin_question(item))


class AdminWrittenReviewView(_AssessmentPermissionView):
    def get(self, request: Request, subject_id: UUID) -> Response:
        get_object_or_404(CatalogSubject, pk=subject_id)
        query = ReviewListSerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        data = query.validated_data
        rows = WrittenAttempt.objects.filter(question__subject_id=subject_id)
        if data["state"] == "final":
            rows = rows.filter(status="final").order_by("-created_at", "id")
        else:
            rows = rows.filter(status__in=["review", "processing"]).order_by("created_at", "id")
        paginator = Paginator(rows, REVIEW_PAGE_SIZE)
        page = paginator.get_page(data["page"])
        return Response(
            {
                "count": paginator.count,
                "page": page.number,
                "pages": paginator.num_pages,
                "results": [
                    {
                        **result_payload(row, staff=True),
                        "prompt": row.snapshot["prompt"],
                        "created_at": row.created_at.isoformat(),
                    }
                    for row in page
                ],
            }
        )


class AdminWrittenGradeView(_AssessmentPermissionView):
    @transaction.atomic
    def post(self, request: Request, attempt_id: UUID) -> Response:
        item = get_object_or_404(WrittenAttempt.objects.select_for_update(), pk=attempt_id)
        serializer = ReviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        correcting = item.status == "final"
        expected = data.get("expected_verdicts")
        if correcting and expected is None:
            raise ValidationError("Reload the final grade before correcting it.")
        if expected is not None and expected != item.verdicts:
            raise ValidationError("This grade changed. Reload before saving.")
        rubric = item.snapshot["rubric"]
        indices = set(data["supported_indices"])
        if any(index >= len(rubric) for index in indices):
            raise ValidationError("Unknown criterion.")
        verdicts = ["supported" if index in indices else "missing" for index in range(len(rubric))]
        if correcting and item.verdicts == verdicts:
            return Response(result_payload(item, staff=True))
        previous_state = {
            "status": item.status,
            "score_tenths": item.score_tenths,
            "verdicts": item.verdicts,
        }
        item.verdicts = verdicts
        item.score_tenths = score(rubric, item.verdicts)
        item.status = "final"
        item.save(update_fields=["verdicts", "score_tenths", "status"])
        audit(
            user_for(request),
            "corrected" if correcting else "reviewed",
            item.id,
            data["reason"],
            previous_state=previous_state,
            new_state={
                "status": item.status,
                "score_tenths": item.score_tenths,
                "verdicts": item.verdicts,
            },
        )
        from apps.intelligence.backfill import build_written_attempt_event_kwargs
        from apps.intelligence.events import emit_learning_event
        from apps.intelligence.models import LearningEvent

        event_kwargs = build_written_attempt_event_kwargs(item)
        if correcting:
            correction_ts = timezone.now().isoformat()
            event_kwargs["event_type"] = LearningEvent.EventType.GRADE_CORRECTED
            event_kwargs["source_record_id"] = f"{item.pk}:corr:{item.score_tenths}:{correction_ts}"
            event_kwargs["idempotency_key"] = (
                f"written:attempt:{item.pk}:corr:{item.score_tenths}:{correction_ts}"
            )
        emit_learning_event(**event_kwargs)
        publish_after_commit(WrittenAttemptGraded(user_id=item.user_id, attempt_id=item.pk))
        return Response(result_payload(item, staff=True))
