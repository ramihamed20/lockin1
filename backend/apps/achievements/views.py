from typing import cast

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .selectors import achievement_catalog_for_user


class AchievementCatalogResponseSerializer(serializers.Serializer[dict[str, object]]):
    unlocked_count = serializers.IntegerField()
    total_count = serializers.IntegerField()
    achievements = serializers.ListField(child=serializers.DictField())


class AchievementCatalogView(APIView):
    @extend_schema(
        operation_id="achievements_catalog_retrieve",
        responses={200: AchievementCatalogResponseSerializer},
    )
    def get(self, request: Request) -> Response:
        user = cast(User, request.user)
        return Response(achievement_catalog_for_user(user=user, language=user.preferred_language))
