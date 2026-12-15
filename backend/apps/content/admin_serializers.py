import json

from rest_framework import serializers

from apps.questions.importing import MAX_IMPORT_QUESTIONS
from platform_core.api.serializers import StrictSerializer


class AdminSheetCreateSerializer(StrictSerializer):
    title = serializers.CharField(max_length=220, trim_whitespace=True)
    summary = serializers.CharField(
        max_length=6000,
        trim_whitespace=True,
        required=False,
        default="",
    )
    primary_file_id = serializers.UUIDField()
    summary_file_id = serializers.UUIDField(allow_null=True, required=False, default=None)
    position = serializers.IntegerField(min_value=0, max_value=1_000_000, default=0)
    publish = serializers.BooleanField(default=False)
    notify_students = serializers.BooleanField(default=False)
    allow_download = serializers.BooleanField(default=False)
    block_file_export = serializers.BooleanField(default=False)
    reject_duplicate_pdf = serializers.BooleanField(default=False)


class AdminAutomationDraftUploadSerializer(StrictSerializer):
    title = serializers.CharField(max_length=220, trim_whitespace=True)
    pdf = serializers.FileField(write_only=True)


class AdminSheetUpdateSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    title = serializers.CharField(max_length=220, trim_whitespace=True, required=False)
    summary = serializers.CharField(max_length=6000, trim_whitespace=True, required=False)
    position = serializers.IntegerField(min_value=0, max_value=1_000_000, required=False)
    block_file_export = serializers.BooleanField(required=False)
    exam_classification = serializers.ChoiceField(
        choices=("unclassified", "midterm", "final", "both"), required=False
    )

    def validate(self, attrs):  # type: ignore[no-untyped-def]
        if len(attrs) == 1:
            raise serializers.ValidationError("Provide at least one sheet field to update.")
        return attrs


class AdminSheetActionSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    action = serializers.ChoiceField(choices=("publish", "unpublish", "archive"))
    notify_students = serializers.BooleanField(default=False)


class AdminSheetReplacePdfSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    primary_file_id = serializers.UUIDField()
    notify_students = serializers.BooleanField(default=False)


class AdminSheetSummaryPdfSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    summary_file_id = serializers.UUIDField()


class AdminSheetDeletePdfSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)


class AdminSheetReorderSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    target_sheet_id = serializers.UUIDField()
    placement = serializers.ChoiceField(choices=("before", "after"))


class AdminActiveStudySettingsSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=0)
    enabled = serializers.BooleanField()
    total_pdf_pages = serializers.IntegerField(
        min_value=1, max_value=10_000, allow_null=True, required=False
    )
    # No defaults: an omitted or blank field means "keep the stored value", so a
    # stale Admin form cannot silently reset saved page boundaries to zero.
    excluded_start_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )
    excluded_end_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )
    questions_per_checkpoint = serializers.IntegerField(min_value=1, max_value=200, required=False)
    final_exam_questions = serializers.IntegerField(min_value=1, max_value=200, required=False)
    confirm_boundary_change = serializers.BooleanField(required=False, default=False)


class AdminSheetLockinPdfSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=0)
    lockin_file_id = serializers.UUIDField()


class AdminActiveStudyPlanPreviewSerializer(StrictSerializer):
    """Unsaved boundaries to plan.  Every field is optional: an omitted field
    keeps the stored value instead of resetting it to a default."""

    total_pdf_pages = serializers.IntegerField(
        min_value=1, max_value=10_000, allow_null=True, required=False
    )
    excluded_start_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )
    excluded_end_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )
    questions_per_checkpoint = serializers.IntegerField(min_value=1, max_value=200, required=False)
    final_exam_questions = serializers.IntegerField(min_value=1, max_value=200, required=False)


class AdminActiveStudyQuestionValidateSerializer(StrictSerializer):
    payload = serializers.JSONField()


class AdminActiveStudyQuestionSaveSerializer(AdminActiveStudyQuestionValidateSerializer):
    expected_revision = serializers.IntegerField(min_value=0)


class AdminActiveStudyQuestionDeleteSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)


class AdminAllQuestionsValidateSerializer(StrictSerializer):
    """One All Questions document plus the choices the prompt was built from."""

    payload = serializers.JSONField(required=False)
    payload_file = serializers.FileField(required=False, write_only=True)
    sheet_question_count = serializers.IntegerField(min_value=0, max_value=MAX_IMPORT_QUESTIONS)
    # Omitted keeps the edition's saved exclusions, as the Active Study preview does.
    excluded_start_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )
    excluded_end_pages = serializers.IntegerField(
        min_value=0, max_value=9_999, allow_null=True, required=False
    )

    def to_internal_value(self, data):  # type: ignore[no-untyped-def]
        if hasattr(data, "getlist"):
            data = {key: data.get(key) for key in data}
            for key in ("payload", "expected_revisions"):
                if key in data:
                    try:
                        data[key] = json.loads(data[key])
                    except (ValueError, TypeError, RecursionError) as error:
                        raise serializers.ValidationError({key: "Expected valid JSON."}) from error
        return super().to_internal_value(data)

    def validate(self, attrs):  # type: ignore[no-untyped-def]
        has_payload = "payload" in attrs
        upload = attrs.pop("payload_file", None)
        if has_payload == (upload is not None):
            raise serializers.ValidationError(
                "Supply exactly one question document: payload or payload_file."
            )
        if upload is not None:
            maximum = 16 * 1024 * 1024
            if upload.size > maximum:
                raise serializers.ValidationError(
                    {"payload_file": "The JSON file must be at most 16 MB."}
                )
            try:
                attrs["payload"] = json.loads(upload.read(maximum + 1).decode("utf-8-sig"))
            except (ValueError, UnicodeError, RecursionError) as error:
                raise serializers.ValidationError(
                    {"payload_file": "Upload one valid UTF-8 JSON document."}
                ) from error
        return attrs


class AdminAllQuestionsSaveSerializer(AdminAllQuestionsValidateSerializer):
    settings_revision = serializers.IntegerField(min_value=0)
    expected_revisions = serializers.DictField(
        child=serializers.IntegerField(min_value=0), allow_empty=True
    )
    publish_sheet_questions = serializers.BooleanField(default=True)
    draft_sheet_revision = serializers.IntegerField(min_value=1, required=False)

    def validate_expected_revisions(self, value):  # type: ignore[no-untyped-def]
        unknown = sorted(set(value) - {"easy", "medium", "hard"})
        if unknown:
            raise serializers.ValidationError(f"Unknown difficulty: {', '.join(unknown)}.")
        return value
