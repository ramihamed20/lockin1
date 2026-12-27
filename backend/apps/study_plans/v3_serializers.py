"""DRF serializers for Study Plan 3.0 endpoints."""

from __future__ import annotations

from datetime import date
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from rest_framework import serializers

from platform_core.api.serializers import StrictSerializer

from .models import StudyPlanProfile
from .v3_models import PlanScopeExclusion, StudyPlan
from .v3_services import DAILY_TECHNICAL_CAP_MINUTES, MAX_SESSION_MINUTES


class V3AssistantMessageSerializer(StrictSerializer):
    message = serializers.CharField(max_length=600)
    client_request_id = serializers.UUIDField(required=False)
    language = serializers.ChoiceField(choices=("ar", "en"), default="en")
    thread_token = serializers.CharField(max_length=1024, allow_blank=True, required=False)


class V3AssistantConfirmSerializer(StrictSerializer):
    confirm_token = serializers.CharField(max_length=64)


class V3AvailabilityWriteSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=0, required=False)
    mode = serializers.ChoiceField(choices=StudyPlanProfile.Mode.choices, required=False)
    daily_minutes = serializers.IntegerField(min_value=10, max_value=DAILY_TECHNICAL_CAP_MINUTES)
    session_minutes = serializers.IntegerField(
        min_value=10, max_value=MAX_SESSION_MINUTES, required=False
    )
    weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6),
        max_length=7,
        required=False,
    )
    weekly_minutes = serializers.DictField(
        child=serializers.IntegerField(min_value=0, max_value=DAILY_TECHNICAL_CAP_MINUTES),
        required=False,
    )
    date_minutes = serializers.DictField(
        child=serializers.IntegerField(min_value=0, max_value=DAILY_TECHNICAL_CAP_MINUTES),
        required=False,
    )
    timezone = serializers.CharField(max_length=80, required=False)
    study_rhythm = serializers.ChoiceField(
        choices=("mixed", "fragmented", "continuous"), required=False
    )
    gradual_growth = serializers.BooleanField(required=False)
    post_exam_study_enabled = serializers.BooleanField(required=False)
    post_exam_capacity_pct = serializers.IntegerField(min_value=0, max_value=100, required=False)
    daily_review_share_pct = serializers.IntegerField(min_value=5, max_value=50, required=False)
    auto_replan_hour_local = serializers.IntegerField(
        min_value=0, max_value=23, allow_null=True, required=False
    )
    acknowledge_over_8h = serializers.BooleanField(required=False, default=False)

    def validate_timezone(self, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as exc:
            raise serializers.ValidationError("Choose a valid IANA timezone.") from exc
        return value

    def validate_weekly_minutes(self, value: dict[str, int]) -> dict[str, int]:
        if any(key not in {str(i) for i in range(7)} for key in value):
            raise serializers.ValidationError("Choose weekdays 0-6.")
        return value

    def validate_date_minutes(self, value: dict[str, int]) -> dict[str, int]:
        if len(value) > 90:
            raise serializers.ValidationError("Too many date overrides (max 90).")
        for key in value:
            try:
                if date.fromisoformat(key).isoformat() != key:
                    raise ValueError
            except ValueError as exc:
                raise serializers.ValidationError(f"Invalid ISO date: {key}") from exc
        return value


class V3PlanScopeInputSerializer(StrictSerializer):
    catalog_subject_id = serializers.UUIDField()
    sheet_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list, max_length=250
    )
    include_future_sheets = serializers.BooleanField(required=False, default=True)
    priority_order = serializers.IntegerField(min_value=0, max_value=100, required=False, default=0)
    subject_deadline = serializers.DateField(required=False, allow_null=True)


class V3PlanExclusionInputSerializer(StrictSerializer):
    sheet_id = serializers.UUIDField()
    reason = serializers.ChoiceField(
        choices=PlanScopeExclusion.Reason.choices,
        required=False,
        default=PlanScopeExclusion.Reason.STUDIED_EXTERNALLY,
    )


class V3StudyPlanCreateSerializer(StrictSerializer):
    client_request_id = serializers.UUIDField(required=False)
    availability = V3AvailabilityWriteSerializer(required=False)
    title = serializers.CharField(max_length=180, trim_whitespace=True, required=False)
    mode = serializers.ChoiceField(
        choices=StudyPlan.Mode.choices, required=False, default=StudyPlan.Mode.NORMAL
    )
    goal_type = serializers.ChoiceField(choices=StudyPlan.GoalType.choices, required=False)
    exam_period_id = serializers.UUIDField(required=False, allow_null=True)
    target_date = serializers.DateField(required=False, allow_null=True)
    edition = serializers.ChoiceField(
        choices=("university", "lockin"), required=False, default="university"
    )
    intensity = serializers.ChoiceField(
        choices=StudyPlan.Intensity.choices,
        required=False,
        default=StudyPlan.Intensity.BALANCED,
    )
    auto_replan_enabled = serializers.BooleanField(required=False, default=True)
    include_companion = serializers.BooleanField(required=False, default=False)
    include_lockin_summary = serializers.BooleanField(required=False, default=False)
    scopes = V3PlanScopeInputSerializer(many=True, required=False)
    exclusions = V3PlanExclusionInputSerializer(many=True, required=False, default=list)


class V3StudyPlanUpdateSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1, required=False)
    title = serializers.CharField(max_length=180, trim_whitespace=True, required=False)
    mode = serializers.ChoiceField(choices=StudyPlan.Mode.choices, required=False)
    target_date = serializers.DateField(required=False)
    edition = serializers.ChoiceField(choices=("university", "lockin"), required=False)
    intensity = serializers.ChoiceField(choices=StudyPlan.Intensity.choices, required=False)
    status = serializers.ChoiceField(
        choices=(StudyPlan.Status.ACTIVE, StudyPlan.Status.COMPLETED, StudyPlan.Status.ARCHIVED),
        required=False,
    )
    auto_replan_enabled = serializers.BooleanField(required=False)
    include_companion = serializers.BooleanField(required=False)
    include_lockin_summary = serializers.BooleanField(required=False)
    scopes = V3PlanScopeInputSerializer(many=True, required=False)
    exclusions = V3PlanExclusionInputSerializer(many=True, required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if not attrs:
            raise serializers.ValidationError(
                {"non_field_errors": ["Provide at least one field to update."]}
            )
        return attrs


class V3PlanPauseSerializer(StrictSerializer):
    paused_until = serializers.DateField(required=False, allow_null=True)


class V3TaskDismissSerializer(StrictSerializer):
    plan_id = serializers.UUIDField(required=False, allow_null=True)
    reason = serializers.CharField(max_length=120, allow_blank=True, required=False, default="")


class V3TaskDeferSerializer(StrictSerializer):
    until_date = serializers.DateField()


class V3TaskReplaceSerializer(StrictSerializer):
    replacement_pool_item_id = serializers.UUIDField(required=False, allow_null=True)


class V3TaskProgressSerializer(StrictSerializer):
    client_request_id = serializers.UUIDField(required=False)
    completed_page_end = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    minutes = serializers.IntegerField(min_value=0, max_value=480, required=False, default=0)
    mark_completed = serializers.BooleanField(required=False, default=False)


class V3TaskUpdateSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1, required=False)
    pinned = serializers.BooleanField(required=False)
    scheduled_date = serializers.DateField(required=False)
    duration_minutes = serializers.IntegerField(min_value=5, max_value=480, required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if not any(key in attrs for key in ("pinned", "scheduled_date", "duration_minutes")):
            raise serializers.ValidationError(
                {"non_field_errors": ["Provide pinned, scheduled_date, or duration_minutes."]}
            )
        return attrs


class V3RevisionRollbackSerializer(StrictSerializer):
    client_request_id = serializers.UUIDField(required=False)


class V3FeasibilityPreviewSerializer(StrictSerializer):
    availability = V3AvailabilityWriteSerializer(required=False)
    mode = serializers.ChoiceField(
        choices=StudyPlan.Mode.choices, required=False, default=StudyPlan.Mode.NORMAL
    )
    target_date = serializers.DateField(required=False)
    exam_period_id = serializers.UUIDField(required=False)
    daily_minutes = serializers.IntegerField(
        min_value=10, max_value=DAILY_TECHNICAL_CAP_MINUTES, required=False
    )
    edition = serializers.ChoiceField(
        choices=("university", "lockin"), required=False, default="university"
    )
    scopes = V3PlanScopeInputSerializer(many=True, required=False, default=list)
    exclusions = V3PlanExclusionInputSerializer(many=True, required=False, default=list)
    include_companion = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if "target_date" not in attrs and "exam_period_id" not in attrs:
            raise serializers.ValidationError({"target_date": "Choose a date or exam period."})
        return attrs


class V3ReadingTrackingPageSerializer(StrictSerializer):
    physical_page = serializers.IntegerField(min_value=1, max_value=10000)
    logical_page_label = serializers.CharField(
        max_length=32, required=False, allow_blank=True, default=""
    )
    active_seconds = serializers.IntegerField(min_value=0, max_value=1800)
    interaction_count = serializers.IntegerField(
        min_value=0, max_value=500, required=False, default=0
    )
    visible = serializers.BooleanField(required=False, default=True)


class V3ReadingTrackingSerializer(StrictSerializer):
    user_id = serializers.UUIDField()
    client_event_id = serializers.UUIDField()
    device_id = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    session_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    content_version_id = serializers.UUIDField()
    source_file_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    edition = serializers.ChoiceField(
        choices=("university", "lockin"), required=False, default="university"
    )
    activity = serializers.ChoiceField(
        choices=("reading", "active_reading", "active_study"),
        required=False,
        default="reading",
    )
    started_at = serializers.DateTimeField()
    ended_at = serializers.DateTimeField()
    pages = V3ReadingTrackingPageSerializer(many=True)
