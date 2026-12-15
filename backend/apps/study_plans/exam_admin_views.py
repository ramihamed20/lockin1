"""Audited exam calendar administration using the existing planner models."""

from typing import Any
from uuid import UUID

from django.core.exceptions import ValidationError as ModelValidationError
from django.db import IntegrityError, models, transaction
from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.administration.catalog import Capability
from apps.audit.services import record_audit
from apps.content.models import CatalogSubject, LearningObject
from apps.content.selectors import published_learning_objects
from apps.education.models import EducationNode, StudentCohort
from platform_core.api.serializers import StrictSerializer

from .admin_views import AdminStudyPlanBaseView, _require_cap
from .exam_models import ExamPeriod, ExamSchedule, ExamSyllabusScope
from .learning_snapshot import schedule_payload
from .views import _user


class ExamPeriodWriteSerializer(StrictSerializer):
    title = serializers.CharField(max_length=180)
    kind = serializers.ChoiceField(choices=ExamPeriod.Kind.choices)
    starts_on = serializers.DateField()
    ends_on = serializers.DateField(allow_null=True)
    status = serializers.ChoiceField(choices=ExamPeriod.Status.choices)
    reason = serializers.CharField(min_length=8, max_length=500)


class ExamPeriodCreateSerializer(ExamPeriodWriteSerializer):
    institution_id = serializers.UUIDField()
    cohort_id = serializers.UUIDField()


class ExamSubjectWriteSerializer(StrictSerializer):
    exam_type = serializers.ChoiceField(choices=ExamSchedule.ExamType.choices)
    scheduled_on = serializers.DateField()
    starts_at = serializers.TimeField(allow_null=True)
    ends_at = serializers.TimeField(allow_null=True)
    timezone = serializers.CharField(max_length=80, default="Africa/Tripoli")
    status = serializers.ChoiceField(choices=ExamPeriod.Status.choices)
    include_future_sheets = serializers.BooleanField()
    sheet_ids = serializers.ListField(child=serializers.UUIDField(), max_length=250)
    reason = serializers.CharField(min_length=8, max_length=500)


def _validate(instance: models.Model) -> None:
    try:
        instance.full_clean()
    except ModelValidationError as exc:
        raise ValidationError(exc.message_dict) from exc


def _period_payload(period: ExamPeriod) -> dict[str, Any]:
    return {
        "id": str(period.pk),
        "title": period.title,
        "institution_id": str(period.institution_id),
        "institution_title": period.institution.title,
        "cohort_id": str(period.cohort_id),
        "cohort_name_en": period.cohort.name_en,
        "cohort_name_ar": period.cohort.name_ar,
        "program_name_en": period.cohort.program.name_en,
        "program_name_ar": period.cohort.program.name_ar,
        "kind": period.kind,
        "starts_on": period.starts_on.isoformat(),
        "ends_on": period.ends_on.isoformat() if period.ends_on else None,
        "status": period.status,
        "carryover_period_id": (
            str(period.carryover_period_id) if period.carryover_period_id else None
        ),
    }


def _subjects(period: ExamPeriod) -> QuerySet[CatalogSubject]:
    return CatalogSubject.objects.filter(
        cohort_id=period.cohort_id,
        is_active=True,
        source_node__is_discoverable=True,
        source_node__path__startswith=period.institution.path,
    ).select_related("source_node")


def _available_sheets(subject: CatalogSubject) -> QuerySet[LearningObject]:
    if subject.source_node is None:
        return LearningObject.objects.none()
    return published_learning_objects(content_type="pdf").filter(
        published_version__academic_node__path__startswith=subject.source_node.path
    )


def _subject_payload(period: ExamPeriod, subject: CatalogSubject) -> dict[str, Any]:
    scope = ExamSyllabusScope.objects.filter(period=period, subject=subject).first()
    sheets = _available_sheets(subject)
    selected = [str(pk) for pk in scope.sheets.values_list("pk", flat=True)] if scope else []
    return {
        "subject_id": str(subject.pk),
        "schedules": [
            schedule_payload(row)
            for row in ExamSchedule.objects.filter(period=period, subject=subject)
        ],
        "include_future_sheets": scope.include_future_sheets if scope else True,
        "sheet_ids": selected,
        "sheets": [
            {"id": str(sheet.pk), "title": sheet.published_version.title}
            for sheet in sheets
            if sheet.published_version is not None
        ],
    }


class AdminExamPeriodsView(AdminStudyPlanBaseView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        institutions = EducationNode.objects.filter(
            kind=EducationNode.Kind.INSTITUTION, is_discoverable=True
        )
        placements = []
        for institution in institutions:
            cohorts = (
                StudentCohort.objects.filter(
                    is_active=True,
                    program__is_active=True,
                    catalog_subjects__is_active=True,
                    catalog_subjects__source_node__is_discoverable=True,
                    catalog_subjects__source_node__path__startswith=institution.path,
                )
                .select_related("program")
                .distinct()
            )
            for cohort in cohorts:
                placements.append(
                    {
                        "institution_id": str(institution.pk),
                        "institution_title": institution.title,
                        "cohort_id": str(cohort.pk),
                        "cohort_name_en": cohort.name_en,
                        "cohort_name_ar": cohort.name_ar,
                        "program_name_en": cohort.program.name_en,
                        "program_name_ar": cohort.program.name_ar,
                    }
                )
        periods = ExamPeriod.objects.select_related("institution", "cohort__program").order_by(
            "-starts_on", "id"
        )
        return Response(
            {"placements": placements, "results": [_period_payload(row) for row in periods]}
        )

    @extend_schema(request=ExamPeriodCreateSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        serializer = ExamPeriodCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        reason = data.pop("reason")
        institution = get_object_or_404(
            EducationNode,
            pk=data.pop("institution_id"),
            kind=EducationNode.Kind.INSTITUTION,
            is_discoverable=True,
        )
        cohort = get_object_or_404(
            StudentCohort, pk=data.pop("cohort_id"), is_active=True, program__is_active=True
        )
        period = ExamPeriod(institution=institution, cohort=cohort, **data)
        if not _subjects(period).exists():
            raise ValidationError(
                {"cohort_id": "No active subjects in this institution and cohort."}
            )
        with transaction.atomic():
            _validate(period)
            period.save()
            payload = _period_payload(period)
            record_audit(
                actor=actor,
                action="study_plan.exam_period.created",
                domain="study_plan",
                target_type="exam_period",
                target_id=str(period.pk),
                reason=reason,
                source="admin_study_plan",
                new_state=payload,
            )
        return Response(payload, status=status.HTTP_201_CREATED)


class AdminExamPeriodDetailView(AdminStudyPlanBaseView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request, period_id: UUID) -> Response:
        period = get_object_or_404(
            ExamPeriod.objects.select_related("institution", "cohort__program"), pk=period_id
        )
        return Response(
            {
                **_period_payload(period),
                "subjects": [
                    {"id": str(subject.pk), "title": subject.title}
                    for subject in _subjects(period)
                ],
            }
        )

    @extend_schema(request=ExamPeriodWriteSerializer, responses={200: OpenApiTypes.OBJECT})
    def put(self, request: Request, period_id: UUID) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        serializer = ExamPeriodWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        reason = data.pop("reason")
        with transaction.atomic():
            period = get_object_or_404(ExamPeriod.objects.select_for_update(), pk=period_id)
            previous = _period_payload(period)
            for key, value in data.items():
                setattr(period, key, value)
            _validate(period)
            period.save()
            payload = _period_payload(period)
            record_audit(
                actor=actor,
                action="study_plan.exam_period.updated",
                domain="study_plan",
                target_type="exam_period",
                target_id=str(period.pk),
                reason=reason,
                source="admin_study_plan",
                previous_state=previous,
                new_state=payload,
            )
        return Response(payload)


class AdminExamSubjectView(AdminStudyPlanBaseView):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request, period_id: UUID, subject_id: UUID) -> Response:
        period = get_object_or_404(ExamPeriod, pk=period_id)
        subject = get_object_or_404(_subjects(period), pk=subject_id)
        return Response(_subject_payload(period, subject))

    @extend_schema(request=ExamSubjectWriteSerializer, responses={200: OpenApiTypes.OBJECT})
    def put(self, request: Request, period_id: UUID, subject_id: UUID) -> Response:
        actor = _user(request)
        _require_cap(actor, Capability.STUDY_PLAN_MANAGE)
        serializer = ExamSubjectWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        reason = data.pop("reason")
        include_future = data.pop("include_future_sheets")
        sheet_ids = set(data.pop("sheet_ids"))
        exam_type = data.pop("exam_type")
        try:
            with transaction.atomic():
                period = get_object_or_404(ExamPeriod.objects.select_for_update(), pk=period_id)
                subject = get_object_or_404(_subjects(period), pk=subject_id)
                previous = _subject_payload(period, subject)
                # Retain archived sheets already explicitly selected, but do not
                # allow a new ID from another subject or an unpublished sheet.
                allowed = set(
                    _available_sheets(subject)
                    .filter(pk__in=sheet_ids)
                    .values_list("pk", flat=True)
                )
                allowed.update(UUID(pk) for pk in previous["sheet_ids"])
                if not sheet_ids.issubset(allowed):
                    raise ValidationError({"sheet_ids": "Choose sheets from this subject."})
                if not include_future and not sheet_ids:
                    raise ValidationError({"sheet_ids": "Select at least one sheet."})
                row = ExamSchedule.objects.filter(
                    period=period, subject=subject, exam_type=exam_type
                ).first()
                if row is None:
                    row = ExamSchedule(period=period, subject=subject, exam_type=exam_type)
                for key, value in data.items():
                    setattr(row, key, value)
                _validate(row)
                row.save()
                scope = ExamSyllabusScope.objects.filter(period=period, subject=subject).first()
                if scope is None:
                    scope = ExamSyllabusScope(period=period, subject=subject)
                scope.include_future_sheets = include_future
                _validate(scope)
                scope.save()
                scope.sheets.set(sheet_ids)
                payload = _subject_payload(period, subject)
                # Only record schedule and selection metadata, not the entire catalog.
                record_audit(
                    actor=actor,
                    action="study_plan.exam_subject.updated",
                    domain="study_plan",
                    target_type="exam_schedule",
                    target_id=str(row.pk),
                    reason=reason,
                    source="admin_study_plan",
                    previous_state={
                        key: val for key, val in previous.items() if key != "sheets"
                    },
                    new_state={key: val for key, val in payload.items() if key != "sheets"},
                )
        except IntegrityError as exc:
            raise ValidationError(
                {"exam_type": "Conflicting exam update. Reload and try again."}
            ) from exc
        return Response(payload)
