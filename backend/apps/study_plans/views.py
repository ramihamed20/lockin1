from uuid import UUID

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .models import StudyPlanItem
from .serializers import (
    StudyPlanGenerateSerializer,
    StudyPlanItemUpdateSerializer,
    StudyPlanItemWriteSerializer,
    StudyPlanPreviewSerializer,
    StudyPlanProfileWriteSerializer,
    StudyPlanRangeSerializer,
    study_plan_item_payload,
)
from .services import (
    PlanChanged,
    beginner_progress,
    generate_plan,
    plan_today,
    preview_plan,
    profile_for,
    profile_payload,
    save_profile,
    validate_day,
)


def _user(request: Request) -> User:
    if not isinstance(request.user, User):
        raise PermissionDenied()
    return request.user


class StudyPlanView(APIView):
    def get(self, request: Request) -> Response:
        query = StudyPlanRangeSerializer(
            data={
                "from_date": request.query_params.get("from"),
                "to_date": request.query_params.get("to"),
            }
        )
        query.is_valid(raise_exception=True)
        start = query.validated_data["from"]
        end = query.validated_data["to"]
        user = _user(request)
        from .task_progress import reconcile_review_tasks

        reconcile_review_tasks(user)
        profile = profile_for(user)
        items = list(
            StudyPlanItem.objects.filter(
                user=user,
                scheduled_date__range=(start, end),
                status__in=("planned", "completed"),
            ).select_related(
                "catalog_document",
                "review_item",
                "planner_run",
                "catalog_subject",
                "content_version__learning_object",
            )
        )
        today = plan_today(profile)
        overdue = StudyPlanItem.objects.filter(
            user=user, status="planned", scheduled_date__lt=today
        ).select_related(
            "catalog_document",
            "review_item",
            "planner_run",
            "catalog_subject",
            "content_version__learning_object",
        )
        completed_count = 0
        planned_minutes = 0
        completed_minutes = 0
        today_count = 0
        today_minutes = 0
        for item in items:
            planned_minutes += item.duration_minutes
            if item.status == StudyPlanItem.Status.COMPLETED:
                completed_count += 1
                completed_minutes += item.duration_minutes
            if item.scheduled_date == today:
                today_count += 1
                today_minutes += item.duration_minutes
        from datetime import timedelta

        from django.db.models import Sum

        from .availability import available_minutes
        from .evidence import remaining_minutes
        from .models import StudyEvidence

        spent = {
            row["occurred_on"]: row["total"]
            for row in StudyEvidence.objects.filter(
                user=user,
                occurred_on__range=(start, end),
            )
            .values("occurred_on")
            .annotate(total=Sum("reserved_minutes"))
        }
        day_loads = {}
        for offset in range((end - start).days + 1):
            date = start + timedelta(days=offset)
            capacity = available_minutes(profile, date)
            total = sum(
                remaining_minutes(item) for item in items if item.scheduled_date == date
            ) + spent.get(date, 0)
            day_loads[str(date)] = {
                "available": capacity,
                "planned": total,
                "remaining": max(0, capacity - total),
                "overflow": max(0, total - capacity),
            }
        return Response(
            {
                "day_loads": day_loads,
                "from": start,
                "to": end,
                "count": len(items),
                "today": today,
                "profile": profile_payload(profile),
                "progress": beginner_progress(user, today),
                "overdue_count": overdue.count(),
                "overdue": [study_plan_item_payload(item) for item in overdue[:20]],
                "summary": {
                    "planned_count": len(items),
                    "completed_count": completed_count,
                    "planned_minutes": planned_minutes,
                    "completed_minutes": completed_minutes,
                    "today_count": today_count,
                    "today_minutes": today_minutes,
                },
                "results": [study_plan_item_payload(item) for item in items],
            }
        )


class StudyPlanItemCollectionView(APIView):
    @transaction.atomic
    def post(self, request: Request) -> Response:
        serializer = StudyPlanItemWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = _user(request)
        User.objects.select_for_update().get(pk=user.pk)
        request_id = serializer.validated_data.get("client_request_id")
        existing = (
            StudyPlanItem.objects.filter(user=user, client_request_id=request_id).first()
            if request_id
            else None
        )
        if existing:
            if any(
                getattr(existing, field) != value
                for field, value in serializer.validated_data.items()
            ):
                raise PlanChanged()
            return Response(study_plan_item_payload(existing))
        validate_day(
            user,
            serializer.validated_data["scheduled_date"],
            serializer.validated_data["duration_minutes"],
        )
        item = StudyPlanItem.objects.create(user=user, **serializer.validated_data)
        return Response(study_plan_item_payload(item), status=status.HTTP_201_CREATED)


class StudyPlanItemDetailView(APIView):
    def _item(self, request: Request, item_id: UUID) -> StudyPlanItem:
        return get_object_or_404(
            StudyPlanItem.objects.exclude(status__in=("superseded", "dismissed")),
            id=item_id,
            user=_user(request),
        )

    @staticmethod
    def _reject_v3_managed(item: StudyPlanItem) -> Response | None:
        if item.pool_item_id is not None or item.plan_revision_id is not None:
            return Response(
                {
                    "detail": (
                        "This task is managed by Study Plan 3.0 "
                        "and cannot be modified via legacy endpoints."
                    ),
                    "code": "v3_managed_task",
                },
                status=status.HTTP_409_CONFLICT,
            )
        return None

    @transaction.atomic
    def patch(self, request: Request, item_id: UUID) -> Response:
        user = _user(request)
        User.objects.select_for_update().get(pk=user.pk)
        item = self._item(request, item_id)
        blocked = self._reject_v3_managed(item)
        if blocked is not None:
            return blocked
        serializer = StudyPlanItemUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        changes = dict(serializer.validated_data)
        expected = changes.pop("expected_revision", item.revision)
        if expected != item.revision:
            raise PlanChanged()
        if not changes:
            raise ValidationError("Provide at least one field to update.")
        if item.activity == "questions" and "status" in changes:
            raise ValidationError(
                {"status": "Question coverage is completed by recorded answers only."}
            )
        previous_status = item.status
        previous_date = item.scheduled_date
        previous_minutes = item.duration_minutes
        for field, value in changes.items():
            setattr(item, field, value)
        if item.activity != "review" and item.duration_minutes < 5:
            raise ValidationError({"duration_minutes": "Study sessions need at least 5 minutes."})
        if item.scheduled_date != previous_date:
            item.generated_slot = None
        if item.status == StudyPlanItem.Status.COMPLETED and item.scheduled_date > plan_today(
            profile_for(user)
        ):
            raise ValidationError(
                {"status": "Future sessions cannot be completed yet."}, code="future_session"
            )
        # Only a move or a longer session can push a day past its cap; legacy days
        # that already exceed it must still allow completing or renaming a task.
        if item.scheduled_date != previous_date or item.duration_minutes > previous_minutes:
            validate_day(user, item.scheduled_date, item.duration_minutes, exclude=item.pk)
        if previous_status == "completed" and item.status == "planned":
            from django.db.models import Max

            from .models import StudyEvidence

            confirmed_end = StudyEvidence.objects.filter(
                user=user, task=item, page_end__isnull=False
            ).aggregate(max_end=Max("page_end"))["max_end"]
            if confirmed_end is None:
                item.completed_page_end = None
            else:
                item.completed_page_end = (
                    min(confirmed_end, item.page_end) if item.page_end else confirmed_end
                )
        if item.status != previous_status:
            item.status_changed_at = timezone.now()
            item.completed_at = (
                timezone.now() if item.status == StudyPlanItem.Status.COMPLETED else None
            )
        item.revision += 1
        item.save()
        return Response(study_plan_item_payload(item))

    @transaction.atomic
    def delete(self, request: Request, item_id: UUID) -> Response:
        User.objects.select_for_update().get(pk=_user(request).pk)
        item = self._item(request, item_id)
        blocked = self._reject_v3_managed(item)
        if blocked is not None:
            return blocked
        expected = request.query_params.get("revision")
        if expected is not None and expected != str(item.revision):
            raise PlanChanged()
        # Planner-managed tasks become explicit tombstones so replanning never
        # silently resurrects deleted work (T16); manual items preserve v1 delete.
        if item.planning_key:
            item.status = StudyPlanItem.Status.DISMISSED
            item.status_changed_at = timezone.now()
            item.generated_slot = None
            item.revision += 1
            item.save(
                update_fields=[
                    "status",
                    "status_changed_at",
                    "generated_slot",
                    "revision",
                    "updated_at",
                ]
            )
        else:
            item.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StudyPlanProfileView(APIView):
    @extend_schema(request=StudyPlanProfileWriteSerializer, responses={200: OpenApiTypes.OBJECT})
    def patch(self, request: Request) -> Response:
        serializer = StudyPlanProfileWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(save_profile(_user(request), serializer.validated_data))


class StudyPlanPreviewView(APIView):
    @extend_schema(request=StudyPlanPreviewSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = StudyPlanPreviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(preview_plan(_user(request), serializer.validated_data["start_date"]))


class StudyPlanGenerateView(APIView):
    @extend_schema(request=StudyPlanGenerateSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = StudyPlanGenerateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            generate_plan(
                _user(request),
                serializer.validated_data["start_date"],
                serializer.validated_data["preview_token"],
            )
        )
