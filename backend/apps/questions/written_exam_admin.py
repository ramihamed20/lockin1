from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.administration.catalog import Capability
from apps.audit.services import record_audit
from apps.content.models import CatalogSubject, LearningObject
from apps.content.selectors import published_learning_objects
from apps.education.models import EducationNode
from platform_core.api.serializers import StrictSerializer

from .admin_views import _AssessmentPermissionView
from .models import WrittenExam, WrittenExamAIRequest, WrittenExamSession, WrittenExamSettings
from .written_exam_grading import QUESTION_LIMIT, SLOT_LIMIT, local_grade
from .written_exam_views import DraftSerializer, StartThrottle
from .written_exams import (
    StaleExam,
    Status,
    ai_available,
    apply_responses,
    complete,
    exam_public,
    feature_enabled,
    responses_for,
    session_summary,
    switches,
)
from .written_grading import normalize, score
from .written_views import CriterionSerializer, user_for


class ExamQuestionSerializer(StrictSerializer):
    kind = serializers.ChoiceField(choices=("mention", "discuss", "complete"))
    prompt = serializers.CharField(max_length=1200)
    reference_answer = serializers.CharField(max_length=2000)
    response_slots = serializers.IntegerField(min_value=1, max_value=SLOT_LIMIT)
    ordered = serializers.BooleanField(default=False)
    rubric = CriterionSerializer(many=True, min_length=1, max_length=12)  # type: ignore[call-arg]
    source_quote = serializers.CharField(max_length=1600, allow_blank=True, default="")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        kind, slots, rows = attrs["kind"], attrs["response_slots"], attrs["rubric"]
        blanks = attrs["prompt"].count("___")
        if kind == "complete" and blanks != slots:
            raise ValidationError("Use exactly one ___ per blank.")
        if kind != "complete" and blanks:
            raise ValidationError("Only Complete uses inline blanks.")
        if (kind == "discuss" and slots != 1) or (kind != "discuss" and slots != len(rows)):
            raise ValidationError(
                "Use one field for Discuss and one criterion per Mention/Complete field."
            )
        if attrs["ordered"] and kind != "mention":
            raise ValidationError("Only Mention has an optional ordering rule.")
        if sum(row["points"] for row in rows) != Decimal("10"):
            raise ValidationError("Each rubric must total exactly 10 points.")
        concepts: set[str] = set()
        seen: set[str] = set()
        for row in rows:
            concept = normalize(row["concept"])
            phrases = {normalize(value) for value in row["phrases"]}
            if not concept or concept in concepts or "" in phrases:
                raise ValidationError("Use distinct concepts and non-empty accepted phrases.")
            if kind != "complete" and seen & phrases:
                raise ValidationError(
                    "An accepted phrase cannot award credit for multiple concepts."
                )
            concepts.add(concept)
            seen.update(phrases)
            row["weight"] = int(row.pop("points") * 10)
        return attrs


class ExamEditorSerializer(StrictSerializer):
    title = serializers.CharField(max_length=180)
    total = serializers.ChoiceField(choices=(10, 20))
    questions = ExamQuestionSerializer(many=True, min_length=1, max_length=QUESTION_LIMIT)  # type: ignore[call-arg]
    source_reviewed = serializers.BooleanField(default=False)
    revision = serializers.IntegerField(min_value=1, required=False)

    def validate_questions(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        prompts = [normalize(row["prompt"]) for row in rows]
        if any(not prompt for prompt in prompts) or len(set(prompts)) != len(prompts):
            raise ValidationError("Each question must have a distinct non-empty prompt.")
        return rows


class ExamImportSerializer(ExamEditorSerializer):
    schema_version = serializers.ChoiceField(choices=("lockin.written-exam.v2",))
    source_text = serializers.CharField(max_length=80_000)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        source = f" {normalize(attrs.pop('source_text'))} "
        for row in attrs["questions"]:
            quote = normalize(row["source_quote"])
            if len(quote) < 12 or f" {quote} " not in source:
                raise ValidationError(
                    "Each source_quote must be present in the supplied sheet text."
                )
        attrs.pop("schema_version")
        attrs["source_reviewed"] = False
        return attrs


class PublicationItemSerializer(StrictSerializer):
    id = serializers.UUIDField()
    revision = serializers.IntegerField(min_value=1)


class BulkPublicationSerializer(StrictSerializer):
    exams = PublicationItemSerializer(many=True, min_length=1, max_length=50)  # type: ignore[call-arg]
    publish = serializers.BooleanField()


class ReviewGradeSerializer(StrictSerializer):
    revision = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(max_length=500)
    verdicts = serializers.ListField(
        child=serializers.ListField(
            child=serializers.ChoiceField(choices=("supported", "missing")),
            min_length=1,
            max_length=12,
        ),
        min_length=1,
        max_length=QUESTION_LIMIT,
    )


class SettingsSerializer(StrictSerializer):
    enabled = serializers.BooleanField()
    ai_enabled = serializers.BooleanField()
    reason = serializers.CharField(max_length=500)


def audit(
    request: Request,
    action: str,
    target: object,
    before: dict[str, Any],
    after: dict[str, Any],
    reason: str,
    *,
    target_type: str = "written_exam",
) -> None:
    record_audit(
        actor=user_for(request),
        action=f"questions.{action}",
        domain="questions",
        target_type=target_type,
        target_id=str(target),
        reason=reason,
        source="admin",
        previous_state=before,
        new_state=after,
    )


def questions_for_editor(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            **row,
            "rubric": [
                {
                    "concept": criterion["concept"],
                    "phrases": criterion["phrases"],
                    "points": criterion["weight"] / 10,
                }
                for criterion in row["rubric"]
            ],
        }
        for row in rows
    ]


def exam_admin(exam: WrittenExam) -> dict[str, Any]:
    return {
        **exam_public(exam),
        "revision": exam.revision,
        "published": exam.is_published,
        "source_reviewed": exam.source_reviewed,
        "sheet": str(exam.sheet_id),
        "questions": questions_for_editor(exam.questions),
    }


def subject_sheets(subject: CatalogSubject):  # type: ignore[no-untyped-def]
    if not subject.source_node:
        return LearningObject.objects.none()
    return (
        LearningObject.objects.filter(
            archived_at__isnull=True,
            current_version__content_type="pdf",
            current_version__academic_node__path__startswith=subject.source_node.path,
        )
        .select_related("current_version")
        .order_by("position", "current_version__title", "id")
    )


class AdminExamSubjectsView(_AssessmentPermissionView):
    def get(self, request: Request) -> Response:
        institutions = list(
            EducationNode.objects.filter(kind=EducationNode.Kind.INSTITUTION).values_list(
                "path", "title"
            )
        )
        ar = request.headers.get("Accept-Language", "").startswith("ar")
        return Response(
            {
                "results": [
                    {
                        "id": str(subject.pk),
                        "title": subject.title,
                        "university": next(
                            (
                                title
                                for path, title in institutions
                                if subject.source_node and subject.source_node.path.startswith(path)
                            ),
                            "غير مصنفة" if ar else "Unassigned",
                        ),
                        "year": subject.cohort.name_ar if ar else subject.cohort.name_en,
                    }
                    for subject in CatalogSubject.objects.filter(is_active=True)
                    .select_related("source_node", "cohort")
                    .order_by("cohort__position", "position", "title")
                ]
            }
        )


class AdminExamSheetsView(_AssessmentPermissionView):
    def get(self, request: Request, subject_id: UUID) -> Response:
        subject = get_object_or_404(
            CatalogSubject.objects.select_related("source_node"), pk=subject_id
        )
        grouped: dict[UUID, list[dict[str, Any]]] = {}
        for exam in WrittenExam.objects.filter(subject=subject):
            grouped.setdefault(exam.sheet_id, []).append(
                {**exam_public(exam), "revision": exam.revision, "published": exam.is_published}
            )
        return Response(
            {
                "title": subject.title,
                "results": [
                    {
                        "id": str(sheet.pk),
                        "title": sheet.current_version.title,
                        "exams": grouped.get(sheet.pk, []),
                    }
                    for sheet in subject_sheets(subject)
                ],
            }
        )


class AdminExamCreateView(_AssessmentPermissionView):
    @transaction.atomic
    def post(self, request: Request, subject_id: UUID, sheet_id: UUID) -> Response:
        subject = get_object_or_404(
            CatalogSubject.objects.select_related("source_node"), pk=subject_id
        )
        sheet = get_object_or_404(
            subject_sheets(subject).select_for_update(of=("self",)), pk=sheet_id
        )
        incoming = (
            ExamImportSerializer
            if isinstance(request.data, dict) and "schema_version" in request.data
            else ExamEditorSerializer
        )
        data = incoming(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        if "revision" in values:
            raise ValidationError("A new exam starts at revision one.")
        if any(
            normalize(title) == normalize(values["title"])
            for title in WrittenExam.objects.filter(sheet=sheet).values_list("title", flat=True)
        ):
            raise ValidationError("An exam with this title already exists on the sheet.")
        exam = WrittenExam.objects.create(subject=subject, sheet=sheet, **values)
        audit(
            request,
            "written_exam_created",
            exam.pk,
            {},
            {"revision": exam.revision},
            "Created draft",
        )
        return Response(exam_admin(exam), status=status.HTTP_201_CREATED)


class AdminExamDetailView(_AssessmentPermissionView):
    def get(self, request: Request, exam_id: UUID) -> Response:
        return Response(exam_admin(get_object_or_404(WrittenExam, pk=exam_id)))

    @transaction.atomic
    def put(self, request: Request, exam_id: UUID) -> Response:
        exam = get_object_or_404(WrittenExam.objects.select_for_update(), pk=exam_id)
        data = ExamEditorSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        if values.pop("revision", None) != exam.revision:
            raise StaleExam()
        if exam.is_published:
            raise ValidationError("Unpublish before editing the exam.")
        exam.title, exam.total, exam.questions = (
            values["title"],
            values["total"],
            values["questions"],
        )
        exam.source_reviewed = values["source_reviewed"]
        exam.revision += 1
        exam.save()
        audit(
            request,
            "written_exam_edited",
            exam.pk,
            {"revision": exam.revision - 1},
            {"revision": exam.revision},
            "Saved draft",
        )
        return Response(exam_admin(exam))


class AdminExamBulkView(_AssessmentPermissionView):
    @transaction.atomic
    def post(self, request: Request, subject_id: UUID) -> Response:
        data = BulkPublicationSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        requested = data.validated_data["exams"]
        revisions = {row["id"]: row["revision"] for row in requested}
        exams = list(
            WrittenExam.objects.select_for_update()
            .filter(subject_id=subject_id, pk__in=revisions)
            .order_by("pk")
        )
        if len(exams) != len(requested) or any(
            exam.revision != revisions[exam.pk] for exam in exams
        ):
            raise StaleExam()
        publish = data.validated_data["publish"]
        if publish:
            live = set(
                published_learning_objects(content_type="pdf")
                .filter(pk__in=[exam.sheet_id for exam in exams])
                .values_list("pk", flat=True)
            )
            if any(
                not exam.source_reviewed or not exam.questions or exam.sheet_id not in live
                for exam in exams
            ):
                raise ValidationError(
                    "Confirm source review and publish the sheet before publishing an exam."
                )
        for exam in exams:
            if exam.is_published == publish:
                continue
            exam.is_published = publish
            exam.revision += 1
            exam.save(update_fields=("is_published", "revision", "updated_at"))
            audit(
                request,
                "written_exam_publication",
                exam.pk,
                {"published": not publish},
                {"published": publish, "revision": exam.revision},
                "Bulk publication",
            )
        return Response({"results": [exam_admin(exam) for exam in exams]})


class GradePreviewSerializer(DraftSerializer):
    ai_key = serializers.UUIDField(required=False)


class AdminExamPreviewView(_AssessmentPermissionView):
    throttle_classes = [StartThrottle]

    @transaction.atomic
    def post(self, request: Request, exam_id: UUID) -> Response:
        exam = get_object_or_404(WrittenExam.objects.select_for_update(), pk=exam_id)
        data = GradePreviewSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        if values["revision"] != exam.revision:
            raise StaleExam()
        sample = WrittenExamSession(
            snapshot={
                "questions": exam.questions,
                "title": exam.title,
                "total": exam.total,
                "revision": exam.revision,
                "preview": True,
            }
        )
        apply_responses(sample, values["responses"])
        key = values.get("ai_key")
        if key is None:
            return Response(
                preview_results(
                    sample,
                    [
                        local_grade(question, responses_for(sample, index))
                        for index, question in enumerate(exam.questions)
                    ],
                )
            )
        if not feature_enabled() or not ai_available():
            raise ValidationError(
                "The exam worker and Workers AI must be enabled for an AI preview."
            )
        actor = user_for(request)
        preview = WrittenExamSession.objects.filter(
            exam=exam,
            user=actor,
            start_key=key,
            snapshot__has_key="preview",
        ).first()
        if preview is None:
            sample.exam = exam
            sample.user = actor
            sample.start_key = key
            sample.submitted_at = timezone.now()
            sample.allow_ai = True
            sample.status = Status.SUBMITTED
            sample.save(force_insert=True)
            preview = sample
        return Response(preview_results(preview, preview.grades), status=status.HTTP_202_ACCEPTED)


def preview_results(session: WrittenExamSession, grades: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": str(session.pk),
        "status": session.status,
        "failure": session.failure,
        "results": [
            {
                "verdicts": grade["verdicts"],
                "corrections": grade["corrections"],
                "assessment": grade["assessment"],
                "score": None
                if "uncertain" in grade["verdicts"]
                else score(row["rubric"], grade["verdicts"]) / 10,
            }
            for row, grade in zip(session.snapshot["questions"], grades, strict=False)
        ],
    }


class AdminExamPreviewStatusView(_AssessmentPermissionView):
    def get(self, request: Request, exam_id: UUID, session_id: UUID) -> Response:
        session = get_object_or_404(
            WrittenExamSession,
            pk=session_id,
            exam_id=exam_id,
            user=user_for(request),
            snapshot__has_key="preview",
        )
        return Response(preview_results(session, session.grades))


class AdminExamAttemptsView(_AssessmentPermissionView):
    def get(self, request: Request, exam_id: UUID) -> Response:
        exam = get_object_or_404(WrittenExam, pk=exam_id)
        queryset = exam.sessions.exclude(status__in=(Status.IN_PROGRESS, Status.DISCARDED)).exclude(
            snapshot__has_key="preview"
        )
        state = request.query_params.get("state")
        if state:
            queryset = queryset.filter(status=state)
        page = Paginator(queryset, 20).get_page(request.query_params.get("page", 1))
        return Response(
            {
                "results": [
                    {**session_summary(item), "student": str(item.user_id), "failure": item.failure}
                    for item in page.object_list
                ],
                "page": page.number,
                "pages": page.paginator.num_pages,
            }
        )


class AdminExamGradeView(_AssessmentPermissionView):
    def get(self, request: Request, session_id: UUID) -> Response:
        item = get_object_or_404(
            WrittenExamSession.objects.exclude(
                status__in=(Status.IN_PROGRESS, Status.DISCARDED)
            ).exclude(snapshot__has_key="preview"),
            pk=session_id,
        )
        return Response(
            {
                **session_summary(item),
                "revision": item.revision,
                "failure": item.failure,
                "questions": questions_for_editor(item.snapshot["questions"]),
                "responses": item.responses,
                "grades": item.grades,
            }
        )

    @transaction.atomic
    def post(self, request: Request, session_id: UUID) -> Response:
        session = get_object_or_404(
            WrittenExamSession.objects.select_for_update().exclude(snapshot__has_key="preview"),
            pk=session_id,
        )
        data = ReviewGradeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        if session.revision != data.validated_data["revision"] or session.status not in (
            Status.REVIEW,
            Status.FAILED,
            Status.COMPLETED,
        ):
            raise StaleExam()
        verdicts = data.validated_data["verdicts"]
        questions = session.snapshot["questions"]
        if len(verdicts) != len(questions) or any(
            len(row) != len(question["rubric"])
            for row, question in zip(verdicts, questions, strict=True)
        ):
            raise ValidationError("Choose a verdict for each criterion.")
        before = {
            "score_hundredths": session.score_hundredths,
            "verdicts": [grade["verdicts"] for grade in session.grades],
        }
        session.grades = [
            {
                "verdicts": row,
                "matches": [],
                "assessment": [],
                "corrections": session.grades[i]["corrections"] if i < len(session.grades) else [],
            }
            for i, row in enumerate(verdicts)
        ]
        complete(session)
        audit(
            request,
            "written_exam_graded",
            session.pk,
            before,
            {"score_hundredths": session.score_hundredths, "verdicts": verdicts},
            data.validated_data["reason"],
            target_type="written_exam_session",
        )
        return Response(session_summary(session))


class AdminExamSettingsView(_AssessmentPermissionView):
    def get_permissions(self):  # type: ignore[no-untyped-def]
        self.required_capability = (
            Capability.CONFIGURATION_VIEW
            if self.request.method in {"GET", "HEAD", "OPTIONS"}
            else Capability.CONFIGURATION_MANAGE
        )
        return [permission() for permission in self.permission_classes]

    def get(self, request: Request) -> Response:
        from datetime import UTC

        from .models import WrittenAIBudget
        from .written_ai_budget import DAILY_LIMIT
        from .written_ai_observability import credential_diagnostics, pending_session_counts

        config = switches()
        since = timezone.now() - timedelta(days=7)
        stats = list(
            WrittenExamAIRequest.objects.filter(created_at__gte=since)
            .values("model", "state")
            .annotate(
                calls=Count("id"),
                measured_calls=Count("input_tokens"),
                input_tokens=Sum("input_tokens"),
                output_tokens=Sum("output_tokens"),
                reserved_neurons=Sum("reserved_neurons"),
                provider_neurons=Sum("provider_neurons"),
            )
        )
        for row in stats:
            if row["provider_neurons"] is not None:
                row["provider_neurons"] = str(row["provider_neurons"])
            row["estimated_usd"] = (
                str(
                    (
                        Decimal(row["input_tokens"]) * Decimal("0.0000001")
                        + Decimal(row["output_tokens"]) * Decimal("0.0000003")
                    ).quantize(Decimal("0.0000001"))
                )
                if row["model"] == "@cf/google/gemma-4-26b-a4b-it"
                and row["input_tokens"] is not None
                and row["output_tokens"] is not None
                else None
            )
        today = timezone.now().astimezone(UTC).date()
        budget = WrittenAIBudget.objects.filter(day=today).first()
        diagnostics = credential_diagnostics()
        return Response(
            {
                "enabled": config.enabled,
                "ai_enabled": config.ai_enabled,
                "environment_enabled": settings.WRITTEN_EXAMS_ENABLED,
                "ai_environment_enabled": settings.WRITTEN_AI_ENABLED,
                "credentials_ready": diagnostics["credentials_ready"],
                "ai_available": diagnostics["ai_available"],
                "diagnostics": diagnostics,
                "pending_counts": pending_session_counts(),
                "budget_today": {
                    "day": today.isoformat(),
                    "reserved_calls": budget.reserved_calls if budget else 0,
                    "site_daily_limit": settings.WRITTEN_AI_SITE_DAILY_LIMIT,
                    "reserved_neurons": budget.reserved_neurons if budget else 0,
                    "daily_neuron_limit": min(DAILY_LIMIT, settings.WRITTEN_AI_DAILY_NEURON_LIMIT),
                    "provider_exhausted": bool(budget.provider_exhausted) if budget else False,
                },
                "usage_7d": stats,
            }
        )

    @transaction.atomic
    def put(self, request: Request) -> Response:
        data = SettingsSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        row, _ = WrittenExamSettings.objects.get_or_create(pk=1)
        row = WrittenExamSettings.objects.select_for_update().get(pk=row.pk)
        before = {"enabled": row.enabled, "ai_enabled": row.ai_enabled}
        row.enabled = data.validated_data["enabled"]
        row.ai_enabled = data.validated_data["ai_enabled"]
        row.save(update_fields=("enabled", "ai_enabled"))
        audit(
            request,
            "written_exam_settings",
            row.pk,
            before,
            {"enabled": row.enabled, "ai_enabled": row.ai_enabled},
            data.validated_data["reason"],
            target_type="written_exam_settings",
        )
        return self.get(request)
