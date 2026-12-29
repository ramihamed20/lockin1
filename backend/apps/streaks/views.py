from typing import cast

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .selectors import streak_summary_for_user


class StreakSummaryResponseSerializer(serializers.Serializer[dict[str, object]]):
    current_streak = serializers.IntegerField()
    longest_streak = serializers.IntegerField()
    active_today = serializers.BooleanField()
    last_active_date = serializers.DateField(allow_null=True, required=False)


class StreakSummaryView(APIView):
    @extend_schema(
        operation_id="streaks_summary_retrieve",
        responses={200: StreakSummaryResponseSerializer},
    )
    def get(self, request: Request) -> Response:
        return Response(streak_summary_for_user(user=cast(User, request.user)))
