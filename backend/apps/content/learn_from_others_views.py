from typing import Any, cast
from uuid import UUID

from django.db import models
from django.http.response import HttpResponseBase
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.files.services import managed_file_delivery_ready
from apps.questions.answering import AnswerRejected, validate_choice_selection
from apps.questions.models import Question, QuestionVersion
from platform_core.api.permissions import FeatureEnabledPermission

from .editions import primary_role
from .learn_from_others import (
    QUESTION_SOURCES,
    available_routes,
    destination_subjects,
    question_sources,
    selected_route,
)
from .models import (
    CatalogDocument,
    CatalogSubject,
    LearnFromOthersAnswer,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
    LearningObjectVersion,
)
from .policies import is_version_available
from .views import (
    AnswerInvalid,
    _answer_payload,
    _filter_question_source,
    _published_documents_by_subject,
    _student_question,
    _subject_for_path,
    _user,
)


class PreferenceSerializer(serializers.Serializer[dict[str, Any]]):
    destination_id = serializers.UUIDField(allow_null=True)


class _LearnFromOthersView(APIView):
    permission_classes = [IsAuthenticated, FeatureEnabledPermission]

    def finalize_response(
        self, request: Request, response: Response, *args: Any, **kwargs: Any
    ) -> Response:
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        return response


class LearnFromOthersOptionsView(_LearnFromOthersView):
    """Read and update a student's opt-in using the authenticated account."""

    def get(self, request: Request) -> Response:
        return self._payload(request)

    def put(self, request: Request) -> Response:
        user = _user(request)
        serializer = PreferenceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        destination_id = serializer.validated_data["destination_id"]
        if destination_id is None:
            LearnFromOthersPreference.objects.filter(user=user, enabled=True).update(enabled=False)
        else:
            route = available_routes(user).filter(destination_id=destination_id).first()
            if route is None or not (route.sheets or question_sources(route)):
                raise serializers.ValidationError(
                    {"destination_id": "This curriculum is unavailable."}
                )
            LearnFromOthersPreference.objects.update_or_create(
                user=user, defaults={"route": route, "enabled": True}
            )
        return self._payload(request)

    def _payload(self, request: Request) -> Response:
        user = _user(request)
        selected_route = (
            LearnFromOthersPreference.objects.filter(user=user, enabled=True)
            .values_list("route_id", flat=True)
            .first()
        )
        results = []
        selected = None
        for route in available_routes(user):
            sources = question_sources(route)
            if not (route.sheets or sources):
                continue
            cohort = route.destination
            item = {
                "id": str(cohort.id),
                "program_name_ar": cohort.program.name_ar,
                "program_name_en": cohort.program.name_en,
                "question_sources": sources,
                "sheets": route.sheets,
            }
            results.append(item)
            if route.pk == selected_route:
                selected = item
        return Response({"results": results, "selected": selected})


class LearnFromOthersSheetsView(_LearnFromOthersView):
    """Read published PDFs through the pilot without broadening reader access."""

    def get(
        self, request: Request, destination_id: UUID, document_id: UUID | None = None
    ) -> HttpResponseBase:
        route = selected_route(_user(request), destination_id, "sheets")
        if document_id is not None:
            return self._file(request, route, document_id)

        subjects = destination_subjects(route)
        documents = _published_documents_by_subject(subjects)
        results = []
        for subject in subjects:
            sheets = [
                {
                    "id": str(document.id),
                    "title": document.version.title,
                    "edition": document.edition,
                    "learningObjectId": str(document.version.learning_object_id),
                    "pageCount": document.version.page_count,
                }
                for document in documents.get(subject.id, [])
                if self._available(document)
            ]
            if sheets:
                results.append(
                    {"slug": subject.material_slug, "title": subject.title, "sheets": sheets}
                )
        return Response({"results": results})

    @staticmethod
    def _available(document: CatalogDocument) -> bool:
        version = document.version
        return (
            version.content_type == LearningObjectVersion.ContentType.PDF
            and version.academic_node.is_discoverable
            and is_version_available(version)
            and any(
                asset.role == primary_role(document.edition)
                and asset.managed_file_id == document.managed_file_id
                for asset in version.assets.all()
            )
            and managed_file_delivery_ready(document.managed_file)
        )

    def _file(
        self, request: Request, route: LearnFromOthersRoute, document_id: UUID
    ) -> HttpResponseBase:
        from apps.files.views import ManagedFileDeliveryView

        document = get_object_or_404(
            CatalogDocument.objects.filter(
                is_active=True,
                version__learning_object__published_version_id=models.F("version_id"),
                version__learning_object__archived_at__isnull=True,
            )
            .select_related("version__academic_node", "managed_file")
            .prefetch_related("version__assets"),
            pk=document_id,
        )
        subject = _subject_for_path(
            destination_subjects(route), document.version.academic_node.path
        )
        if (
            subject is None
            or subject.material_slug != document.material_slug
            or not self._available(document)
        ):
            raise NotFound("This document is unavailable.")
        return ManagedFileDeliveryView.deliver(
            request, managed_file=document.managed_file, is_download=False
        )


class LearnFromOthersQuestionsView(_LearnFromOthersView):
    """Only the selected, enabled route may expose its published question bank."""

    @staticmethod
    def questions(subjects: list[CatalogSubject], source: str) -> models.QuerySet[Question]:
        scope = models.Q(pk__in=[])
        for subject in subjects:
            if subject.source_node is None:
                continue
            path = subject.source_node.path
            scope |= models.Q(
                published_version__academic_node__path__startswith=path,
                published_version__source_learning_object__published_version__academic_node__path__startswith=path,
            )
        now = timezone.now()
        return _filter_question_source(
            Question.objects.filter(scope).filter(
                models.Q(
                    published_version__source_learning_object__published_version__available_from__isnull=True
                )
                | models.Q(
                    published_version__source_learning_object__published_version__available_from__lte=now
                ),
                models.Q(
                    published_version__source_learning_object__published_version__available_until__isnull=True
                )
                | models.Q(
                    published_version__source_learning_object__published_version__available_until__gt=now
                ),
                retired_at__isnull=True,
                published_version__academic_node__is_discoverable=True,
                published_version__source_learning_object__archived_at__isnull=True,
                published_version__source_learning_object__published_version__academic_node__is_discoverable=True,
            ),
            source,
            version="published_version",
        )

    def get(
        self, request: Request, destination_id: UUID, source: str, sheet_id: UUID | None = None
    ) -> Response:
        user = _user(request)
        if source not in QUESTION_SOURCES:
            raise NotFound("This question bank is unavailable.")
        route = selected_route(user, destination_id, source)
        subjects = destination_subjects(route)
        questions = self.questions(subjects, source)
        if sheet_id is None:
            rows = (
                questions.values(
                    "published_version__source_learning_object_id",
                    "published_version__source_learning_object__published_version__title",
                    "published_version__source_learning_object__published_version__academic_node__path",
                )
                .annotate(question_count=models.Count("id"))
                .order_by(
                    "published_version__source_learning_object__published_version__title",
                    "published_version__source_learning_object_id",
                )
            )
            by_subject: dict[UUID, list[dict[str, object]]] = {
                subject.id: [] for subject in subjects
            }
            for row in rows:
                subject = _subject_for_path(
                    subjects,
                    row[
                        "published_version__source_learning_object__published_version__academic_node__path"
                    ],
                )
                if subject is not None:
                    by_subject[subject.id].append(
                        {
                            "id": row["published_version__source_learning_object_id"],
                            "title": row[
                                "published_version__source_learning_object__published_version__title"
                            ],
                            "questionCount": row["question_count"],
                        }
                    )
            return Response(
                {
                    "results": [
                        {
                            "slug": subject.material_slug,
                            "title": subject.title,
                            "sheets": by_subject[subject.id],
                        }
                        for subject in subjects
                        if by_subject[subject.id]
                    ]
                }
            )

        entries = list(
            questions.filter(
                published_version__source_learning_object_id=sheet_id,
            )
            .select_related(
                "published_version__source_learning_object__published_version",
            )
            .prefetch_related("published_version__options")
            .order_by(
                "published_version__source_page",
                "created_at",
                "id",
            )
        )
        if not entries:
            raise NotFound("This question set is unavailable.")
        first_version = cast(QuestionVersion, entries[0].published_version)
        sheet = first_version.source_learning_object
        if sheet is None or sheet.published_version is None:
            raise NotFound("This question set is unavailable.")
        answers = {
            answer.version_id: answer
            for answer in LearnFromOthersAnswer.objects.filter(
                user=user,
                route=route,
                version_id__in=[question.published_version_id for question in entries],
            )
            .select_related("version")
            .prefetch_related("version__options")
        }
        return Response(
            {
                "title": sheet.published_version.title,
                "results": [
                    _student_question(
                        question, answers.get(cast(UUID, question.published_version_id)), pilot=True
                    )
                    for question in entries
                ],
            }
        )


class LearnFromOthersQuestionAnswerView(LearnFromOthersQuestionsView):
    http_method_names = ["post", "options"]

    def post(
        self, request: Request, destination_id: UUID, source: str, sheet_id: UUID, question_id: UUID
    ) -> Response:
        user = _user(request)
        if source not in QUESTION_SOURCES:
            raise NotFound("This question bank is unavailable.")
        route = selected_route(user, destination_id, source)
        question = get_object_or_404(
            self.questions(destination_subjects(route), source)
            .select_related(
                "published_version",
            )
            .prefetch_related("published_version__options"),
            id=question_id,
            published_version__source_learning_object_id=sheet_id,
        )
        version = cast(QuestionVersion, question.published_version)
        choices = request.data.get("choice_ids") if isinstance(request.data, dict) else None
        if not isinstance(choices, list):
            raise AnswerInvalid("Choose an answer.")
        try:
            selected = validate_choice_selection(version, (UUID(str(choice)) for choice in choices))
        except (AnswerRejected, ValueError) as error:
            raise AnswerInvalid(str(error)) from error
        correct = {option.id for option in version.options.all() if option.is_correct}
        from django.db import transaction

        with transaction.atomic():
            answer, created = LearnFromOthersAnswer.objects.get_or_create(
                user=user,
                route=route,
                version=version,
                defaults={
                    "selected_option_ids": [str(choice) for choice in selected],
                    "is_correct": set(selected) == correct,
                },
            )
            if created:
                from apps.intelligence.backfill import (
                    build_learn_from_others_answer_event_kwargs,
                )
                from apps.intelligence.events import emit_learning_event

                emit_learning_event(**build_learn_from_others_answer_event_kwargs(answer))
        return Response({"answer": _answer_payload(answer)}, status=201 if created else 200)
