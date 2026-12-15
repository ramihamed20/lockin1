"""Study Plan 3.0 API views mounted at `/api/v1/study-plan/v3/*`.

Extends `APIView.permission_classes` so global session auth, CSRF, and
`SubscriptionProtectedPermission(content.premium)` remain enforced on every route.
"""

from __future__ import annotations

import importlib
from datetime import timedelta
from typing import Any
from uuid import UUID

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .serializers import StudyPlanRangeSerializer
from .services import plan_today, profile_for
from .v3_models import PlanRevision, StudyPlan
from .v3_serializers import (
    V3AssistantConfirmSerializer,
    V3AssistantMessageSerializer,
    V3AvailabilityWriteSerializer,
    V3FeasibilityPreviewSerializer,
    V3PlanPauseSerializer,
    V3RevisionRollbackSerializer,
    V3StudyPlanCreateSerializer,
    V3StudyPlanUpdateSerializer,
    V3TaskDeferSerializer,
    V3TaskDismissSerializer,
    V3TaskProgressSerializer,
    V3TaskReplaceSerializer,
    V3TaskUpdateSerializer,
)
from .v3_services import (
    _serialize_plan,
    assistant_quota_status,
    availability_payload,
    complete_manual_task,
    create_study_plan,
    defer_task,
    dismiss_task,
    is_v3_enabled_for_user,
    pause_study_plan,
    record_v3_progress,
    replace_task,
    restore_task,
    resume_study_plan,
    rollback_plan_revision,
    save_availability,
    update_study_plan,
    update_v3_task,
    v3_calendar_payload,
    v3_pool_payload,
    v3_today_payload,
)
from .views import _user
from .workload_v3 import preview_plan_feasibility


class StudyPlanV3Permission(BasePermission):
    message = "Study Plan 3.0 is not enabled for your cohort yet."

    def has_permission(self, request: Request, view: APIView) -> bool:
        user = request.user
        if not isinstance(user, User) or not user.is_authenticated:
            return False
        enabled, _ = is_v3_enabled_for_user(user)
        return enabled


class StudyPlanV3View(APIView):
    # Extend default permissions so SubscriptionProtectedPermission(content.premium) stays active.
    permission_classes = (*APIView.permission_classes, StudyPlanV3Permission)


class V3AvailabilityView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        return Response(availability_payload(profile_for(_user(request))))

    @extend_schema(request=V3AvailabilityWriteSerializer, responses={200: OpenApiTypes.OBJECT})
    def put(self, request: Request) -> Response:
        serializer = V3AvailabilityWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(save_availability(_user(request), serializer.validated_data))


class V3PlanCollectionView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user = _user(request)
        plans = (
            StudyPlan.objects.filter(user=user)
            .exclude(status=StudyPlan.Status.ARCHIVED)
            .prefetch_related(
                "scopes__catalog_subject",
                "scopes__sheets",
                "exclusions__sheet__published_version",
                "exclusions__sheet__current_version",
            )
        )
        return Response({"results": [_serialize_plan(p) for p in plans]})

    @extend_schema(request=V3StudyPlanCreateSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = V3StudyPlanCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = create_study_plan(_user(request), serializer.validated_data)
        return Response(payload, status=status.HTTP_201_CREATED)


class V3PlanDetailView(StudyPlanV3View):
    @extend_schema(request=V3StudyPlanUpdateSerializer, responses={200: OpenApiTypes.OBJECT})
    def patch(self, request: Request, plan_id: UUID) -> Response:
        serializer = V3StudyPlanUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(update_study_plan(_user(request), plan_id, serializer.validated_data))


class V3PlanPauseView(StudyPlanV3View):
    @extend_schema(request=V3PlanPauseSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, plan_id: UUID) -> Response:
        serializer = V3PlanPauseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            pause_study_plan(
                _user(request), plan_id, paused_until=serializer.validated_data.get("paused_until")
            )
        )


class V3PlanResumeView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, plan_id: UUID) -> Response:
        return Response(resume_study_plan(_user(request), plan_id))


class V3PlanFeasibilityPreviewView(StudyPlanV3View):
    @extend_schema(request=V3FeasibilityPreviewSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        user = _user(request)
        serializer = V3FeasibilityPreviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(preview_plan_feasibility(user=user, data=serializer.validated_data))


class V3TodayView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        return Response(v3_today_payload(_user(request)))


class V3CalendarView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user = _user(request)
        if "from" in request.query_params or "to" in request.query_params:
            serializer = StudyPlanRangeSerializer(
                data={
                    "from_date": request.query_params.get("from"),
                    "to_date": request.query_params.get("to"),
                }
            )
            serializer.is_valid(raise_exception=True)
            start = serializer.validated_data["from"]
            end = serializer.validated_data["to"]
        else:
            start = plan_today(profile_for(user))
            end = start + timedelta(days=13)
        return Response(v3_calendar_payload(user, start, end))


def _parse_uuid_param(raw: Any, field: str) -> UUID | None:
    if raw is None or raw == "":
        return None
    try:
        return UUID(str(raw))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ValidationError({field: f"Invalid UUID for {field}."}) from exc


def _parse_int_param(raw: Any, field: str, *, default: int) -> int:
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool):
        raise ValidationError({field: f"Invalid integer for {field}."})
    try:
        return int(raw)
    except (TypeError, ValueError) as exc:
        raise ValidationError({field: f"Invalid integer for {field}."}) from exc


class V3PoolView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        qp = request.query_params
        plan_id = _parse_uuid_param(qp.get("plan_id"), "plan_id")
        subject_id = _parse_uuid_param(qp.get("subject_id"), "subject_id")
        limit = _parse_int_param(qp.get("limit"), "limit", default=50)
        offset = _parse_int_param(qp.get("offset"), "offset", default=0)
        if limit < 1 or limit > 200:
            raise ValidationError({"limit": "Limit must be between 1 and 200."})
        if offset < 0:
            raise ValidationError({"offset": "Offset must be zero or positive."})
        return Response(
            v3_pool_payload(
                _user(request),
                tier=qp.get("tier") or None,
                state=qp.get("state") or None,
                plan_id=plan_id,
                subject_id=subject_id,
                limit=limit,
                offset=offset,
            )
        )


class V3TaskDismissView(StudyPlanV3View):
    @extend_schema(request=V3TaskDismissSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        serializer = V3TaskDismissSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            dismiss_task(
                _user(request),
                task_id,
                plan_id=serializer.validated_data.get("plan_id"),
                reason=serializer.validated_data.get("reason", ""),
            )
        )


class V3TaskRestoreView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        return Response(restore_task(_user(request), task_id))


class V3TaskDeferView(StudyPlanV3View):
    @extend_schema(request=V3TaskDeferSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        serializer = V3TaskDeferSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            defer_task(_user(request), task_id, until_date=serializer.validated_data["until_date"])
        )


class V3TaskReplaceView(StudyPlanV3View):
    @extend_schema(request=V3TaskReplaceSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        serializer = V3TaskReplaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            replace_task(
                _user(request),
                task_id,
                replacement_pool_item_id=serializer.validated_data.get("replacement_pool_item_id"),
            )
        )


class V3TaskCompleteManualView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        return Response(complete_manual_task(_user(request), task_id))


class V3TaskProgressView(StudyPlanV3View):
    @extend_schema(request=V3TaskProgressSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, task_id: UUID) -> Response:
        serializer = V3TaskProgressSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(record_v3_progress(_user(request), task_id, **serializer.validated_data))


class V3TaskUpdateView(StudyPlanV3View):
    @extend_schema(request=V3TaskUpdateSerializer, responses={200: OpenApiTypes.OBJECT})
    def patch(self, request: Request, task_id: UUID) -> Response:
        serializer = V3TaskUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(update_v3_task(_user(request), task_id, **serializer.validated_data))


class V3RevisionListView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        rows = list(
            PlanRevision.objects.filter(user=_user(request)).order_by("-created_at", "-id")[:30]
        )
        return Response(
            {
                "results": [
                    {
                        "id": str(r.id),
                        "trigger": r.trigger,
                        "reason_codes": r.reason_codes,
                        "diff_summary": {
                            "superseded_count": r.diff_summary.get("superseded_count", 0),
                            "created_count": r.diff_summary.get("created_count", 0),
                        },
                        "algorithm_version": r.algorithm_version,
                        "rolled_back_from": str(r.rolled_back_from_id)
                        if r.rolled_back_from_id
                        else None,
                        "created_at": r.created_at,
                    }
                    for r in rows
                ]
            }
        )


class V3RevisionRollbackView(StudyPlanV3View):
    @extend_schema(request=V3RevisionRollbackSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request, revision_id: UUID) -> Response:
        serializer = V3RevisionRollbackSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(
            rollback_plan_revision(
                _user(request),
                revision_id,
                client_request_id=serializer.validated_data.get("client_request_id"),
            )
        )


class V3AnalyticsView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user = _user(request)
        try:
            mastery_mod = importlib.import_module("apps.study_plans.mastery_v3")
            return Response(mastery_mod.student_analytics_payload(user))
        except ModuleNotFoundError:
            return Response(
                {
                    "subjects": [],
                    "overall_readiness": None,
                    "latest_report": None,
                }
            )


class V3AssistantStatusView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user = _user(request)
        _, rule = is_v3_enabled_for_user(user)
        return Response(assistant_quota_status(user, rule=rule))


class V3AssistantMessageView(StudyPlanV3View):
    @extend_schema(request=V3AssistantMessageSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        user = _user(request)
        try:
            assistant_mod = importlib.import_module("apps.study_plans.assistant_v3")
            serializer = V3AssistantMessageSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            return Response(
                assistant_mod.handle_assistant_message(user, serializer.validated_data),
                headers={"Cache-Control": "private, no-store"},
            )
        except ModuleNotFoundError:
            return Response(
                {"detail": "Study Plan assistant is not enabled yet."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class V3AssistantConfirmView(StudyPlanV3View):
    @extend_schema(request=V3AssistantConfirmSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        user = _user(request)
        try:
            assistant_mod = importlib.import_module("apps.study_plans.assistant_v3")
            serializer = V3AssistantConfirmSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            return Response(
                assistant_mod.confirm_assistant_action(user, serializer.validated_data),
                headers={"Cache-Control": "private, no-store"},
            )
        except ModuleNotFoundError:
            return Response(
                {"detail": "Study Plan assistant is not enabled yet."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class V3ReplanView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .runner_v3 import replan_user_v3

        body = request.data if isinstance(request.data, dict) else {}
        req_id = _parse_uuid_param(body.get("client_request_id"), "client_request_id")
        return Response(replan_user_v3(_user(request), client_request_id=req_id))


class V3PullNextView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .runner_v3 import pull_next_available_task

        return Response(pull_next_available_task(_user(request)))


class V3ProfilePrivacyResetView(APIView):
    """Always available to authenticated students regardless of flags or subscription state."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .analysis_v3 import reset_learning_profile_privacy

        return Response(reset_learning_profile_privacy(_user(request)))


class V3AnalysisRefreshView(StudyPlanV3View):
    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .analysis_v3 import run_student_analysis_48h

        return Response(run_student_analysis_48h(_user(request), force=False))


class V3ReadingTrackingView(StudyPlanV3View):
    """Server-authoritative passive reading activity ingestion and reconciliation."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        return Response({"enabled": True, "user_id": str(_user(request).pk)})

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        from .tracking_v3 import record_reading_tracking_batch
        from .v3_serializers import V3ReadingTrackingSerializer

        serializer = V3ReadingTrackingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        user = _user(request)
        if data["user_id"] != user.pk:
            raise PermissionDenied("Tracking belongs to a different account.")
        result = record_reading_tracking_batch(
            user=user,
            client_event_id=data["client_event_id"],
            content_version_id=data["content_version_id"],
            source_file_id=data.get("source_file_id"),
            edition=data.get("edition", "university"),
            started_at=data["started_at"],
            ended_at=data["ended_at"],
            pages=list(data["pages"]),
            device_id=data.get("device_id", ""),
            session_id=data.get("session_id"),
            activity=data.get("activity", "reading"),
        )
        return Response(result, status=status.HTTP_200_OK)
