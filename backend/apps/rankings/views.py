from typing import cast

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.roles import Role, user_has_role

from .live import live_ranking
from .models import RankingDefinition
from .selectors import current_ranking
from .serializers import LiveRankingQuerySerializer, RankingProfileSerializer
from .services import build_snapshot, get_or_create_profile


class CurrentRankingResponseSerializer(serializers.Serializer[dict[str, object]]):
    code = serializers.CharField()
    entries = serializers.ListField(child=serializers.DictField())
    viewer_entry = serializers.DictField(allow_null=True, required=False)


class RankingBuildResponseSerializer(serializers.Serializer[dict[str, object]]):
    id = serializers.UUIDField()
    status = serializers.CharField()
    generated_at = serializers.DateTimeField()


class CurrentRankingView(APIView):
    @extend_schema(
        operation_id="rankings_current_retrieve",
        parameters=[
            OpenApiParameter(
                name="code",
                type=str,
                location=OpenApiParameter.QUERY,
                required=False,
                description="Ranking definition code (defaults to learning_all_time).",
            )
        ],
        responses={200: CurrentRankingResponseSerializer},
    )
    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        return Response(
            current_ranking(viewer=user, code=request.query_params.get("code", "learning_all_time"))
        )


class LiveRankingView(APIView):
    @extend_schema(parameters=[LiveRankingQuerySerializer], responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        query = LiveRankingQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        response = Response(
            live_ranking(viewer=cast(User, request.user), period=query.validated_data["period"])
        )
        response["Cache-Control"] = "private, no-store"
        return response


class RankingProfileView(APIView):
    @extend_schema(
        operation_id="rankings_profile_retrieve",
        responses={200: RankingProfileSerializer},
    )
    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        return Response(RankingProfileSerializer(get_or_create_profile(user=user)).data)

    @extend_schema(
        operation_id="rankings_profile_update",
        request=RankingProfileSerializer,
        responses={200: RankingProfileSerializer},
    )
    def put(self, request: Request) -> Response:
        profile = get_or_create_profile(user=cast(User, request.user))
        serializer = RankingProfileSerializer(profile, data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class RankingBuildView(APIView):
    @extend_schema(
        operation_id="rankings_snapshot_build",
        request=None,
        responses={200: RankingBuildResponseSerializer},
    )
    def post(self, request: Request, code: str) -> Response:
        user = cast(User, request.user)
        if not user_has_role(user, Role.ADMINISTRATOR):
            raise PermissionDenied()
        definition = RankingDefinition.objects.get(code=code, is_active=True)
        snapshot = build_snapshot(definition=definition)
        return Response(
            {"id": snapshot.id, "status": snapshot.status, "generated_at": snapshot.generated_at}
        )
