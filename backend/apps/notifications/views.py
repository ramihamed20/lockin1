from typing import cast
from uuid import UUID

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import APIException, PermissionDenied
from rest_framework.generics import ListAPIView
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.roles import Role, user_has_role

from .models import Notification
from .pagination import NotificationCursorPagination
from .selectors import notification_summary, notifications_for_user, preferences_for_user
from .serializers import NotificationSerializer, PlatformNoticeSerializer, PreferenceSerializer
from .services import (
    NotificationTargetUnavailable,
    create_notification,
    mark_all_read,
    mark_read,
    resolve_target,
    set_preferences,
)


def _user(request: Request) -> User:
    return cast(User, request.user)


class NotificationTargetGone(APIException):
    status_code = status.HTTP_410_GONE
    default_code = "notification_target_unavailable"


class NotificationSummaryResponseSerializer(serializers.Serializer[dict[str, object]]):
    unread_count = serializers.IntegerField()
    has_unread = serializers.BooleanField()


class NotificationReadAllResponseSerializer(serializers.Serializer[dict[str, object]]):
    updated = serializers.IntegerField()


class NotificationOpenResponseSerializer(serializers.Serializer[dict[str, object]]):
    route = serializers.CharField()


class PlatformNoticeSkippedResponseSerializer(serializers.Serializer[dict[str, object]]):
    created = serializers.BooleanField()
    detail = serializers.CharField()


class NotificationListView(ListAPIView[Notification]):
    serializer_class = NotificationSerializer
    pagination_class = NotificationCursorPagination

    def get_queryset(self):  # type: ignore[no-untyped-def]
        return notifications_for_user(
            user=_user(self.request),
            unread_only=self.request.query_params.get("unread") == "true",
        )


class NotificationSummaryView(APIView):
    @extend_schema(
        operation_id="notifications_summary_retrieve",
        responses={200: NotificationSummaryResponseSerializer},
    )
    def get(self, request: Request) -> Response:
        user = _user(request)
        summary = notification_summary(user=user)
        etag = f'W/"notif-{user.id}-{summary["revision"]}-{summary["unread_count"]}"'
        if etag in request.headers.get("If-None-Match", ""):
            not_modified = Response(status=status.HTTP_304_NOT_MODIFIED)
            not_modified["ETag"] = etag
            not_modified["Cache-Control"] = "private, no-cache"
            not_modified["Vary"] = "Cookie"
            return not_modified
        response = Response(summary)
        response["ETag"] = etag
        response["Cache-Control"] = "private, no-cache"
        response["Vary"] = "Cookie"
        return response


class NotificationReadView(APIView):
    @extend_schema(
        operation_id="notifications_mark_read",
        request=None,
        responses={200: NotificationSerializer},
    )
    def post(self, request: Request, notification_id: UUID) -> Response:
        user = _user(request)
        try:
            notification = mark_read(user=user, notification_id=notification_id)
        except Notification.DoesNotExist as error:
            raise Http404 from error
        return Response(NotificationSerializer(notification).data)


class NotificationReadAllView(APIView):
    @extend_schema(
        operation_id="notifications_mark_all_read",
        request=None,
        responses={200: NotificationReadAllResponseSerializer},
    )
    def post(self, request: Request) -> Response:
        return Response({"updated": mark_all_read(user=_user(request))})


class NotificationOpenView(APIView):
    @extend_schema(
        operation_id="notifications_open_target",
        request=None,
        responses={200: NotificationOpenResponseSerializer},
    )
    def post(self, request: Request, notification_id: UUID) -> Response:
        user = _user(request)
        try:
            notification = mark_read(user=user, notification_id=notification_id)
        except Notification.DoesNotExist as error:
            raise Http404 from error
        try:
            route = resolve_target(user=user, notification=notification)
        except NotificationTargetUnavailable as error:
            raise NotificationTargetGone(str(error)) from error
        return Response({"route": route})


class NotificationPreferenceView(APIView):
    """Authenticated readers manage only their own delivery preferences."""

    @extend_schema(
        operation_id="notifications_preferences_list",
        responses={200: PreferenceSerializer(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response(preferences_for_user(user=_user(request)))

    @extend_schema(
        operation_id="notifications_preferences_update",
        request=PreferenceSerializer(many=True),
        responses={200: PreferenceSerializer(many=True)},
    )
    def put(self, request: Request) -> Response:
        user = _user(request)
        serializer = PreferenceSerializer(data=request.data, many=True)
        serializer.is_valid(raise_exception=True)
        try:
            set_preferences(user=user, preferences=serializer.validated_data)
        except ValueError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(preferences_for_user(user=user))


class PlatformNoticeView(APIView):
    @extend_schema(
        operation_id="notifications_platform_notice_create",
        request=PlatformNoticeSerializer,
        responses={
            201: NotificationSerializer,
            202: PlatformNoticeSkippedResponseSerializer,
        },
    )
    def post(self, request: Request) -> Response:
        user = _user(request)
        if not user_has_role(user, Role.ADMINISTRATOR):
            raise PermissionDenied()
        serializer = PlatformNoticeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        notification, _ = create_notification(
            recipient_id=data["recipient_id"],
            category=Notification.Category.PLATFORM,
            template_key="platform.notice",
            title=str(data["title"]),
            body=str(data["body"]),
            deduplication_key=f"platform:{data['notice_key']}",
            required=bool(data["is_required"]),
        )
        if notification is None:
            return Response(
                {
                    "created": False,
                    "detail": "The recipient disabled this optional notification category.",
                },
                status=status.HTTP_202_ACCEPTED,
            )
        return Response(NotificationSerializer(notification).data, status=status.HTTP_201_CREATED)
