from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.accounts.avatars import AvatarPayload, avatar_payload
from apps.content.page_question_bank import MAX_CUSTOM_QUESTIONS
from platform_core.api.serializers import StrictSerializer

from .managed_active_study import ANSWER_KEYS
from .models import (
    FocusSession,
    FocusSessionNote,
    FocusSessionParticipant,
    FocusSessionTask,
    FocusTeam,
    FocusTeamMembership,
    FocusTeamMessage,
    FocusWorkspaceSnapshot,
)
from .validation import FOCUS_TOOLS, WORKSPACE_TOOLS


class FocusWorkspaceSerializer(serializers.ModelSerializer[FocusWorkspaceSnapshot]):
    session_id = serializers.UUIDField(read_only=True)

    class Meta:
        model = FocusWorkspaceSnapshot
        fields = (
            "session_id",
            "document_id",
            "document_version_id",
            "file_id",
            "current_page",
            "page_count",
            "zoom",
            "sidebar",
            "active_tool",
            "layout",
            "open_tabs",
            "revision",
            "updated_at",
        )
        read_only_fields = fields


class FocusSessionSerializer(serializers.ModelSerializer[FocusSession]):
    workspace = serializers.SerializerMethodField()
    team_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = FocusSession
        fields = (
            "id",
            "context_type",
            "context_id",
            "status",
            "started_at",
            "last_activity_at",
            "ended_at",
            "planned_duration_seconds",
            "break_duration_seconds",
            "session_type",
            "team_id",
            "team_name",
            "anonymous",
            "lock_in_live",
            "goal",
            "topic",
            "active_duration_seconds",
            "revision",
            "workspace",
        )
        read_only_fields = fields

    def get_workspace(self, session: FocusSession) -> dict[str, Any] | None:
        try:
            workspace = session.workspace
        except FocusWorkspaceSnapshot.DoesNotExist:
            return None
        return dict(FocusWorkspaceSerializer(workspace).data)


class FocusSessionStartSerializer(StrictSerializer):
    document_version_id = serializers.UUIDField()
    client_instance_id = serializers.UUIDField()
    planned_duration_seconds = serializers.IntegerField(
        min_value=60,
        max_value=8 * 60 * 60,
        allow_null=True,
        required=False,
        default=None,
    )


class FocusSessionActionSerializer(StrictSerializer):
    pass


class FocusSessionNoteSerializer(serializers.ModelSerializer[FocusSessionNote]):
    class Meta:
        model = FocusSessionNote
        fields = ("body", "revision", "updated_at")
        read_only_fields = fields


class FocusSessionTaskSerializer(serializers.ModelSerializer[FocusSessionTask]):
    class Meta:
        model = FocusSessionTask
        fields = ("id", "client_task_id", "title", "completed_at", "created_at")
        read_only_fields = fields


class LockInInitialTaskSerializer(StrictSerializer):
    client_task_id = serializers.UUIDField()
    title = serializers.CharField(max_length=280, trim_whitespace=True)

    def validate_title(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("A task title is required.")
        return value


class LockInStartSerializer(StrictSerializer):
    experience_version = serializers.ChoiceField(choices=[1, 2], required=False, default=1)
    edition = serializers.ChoiceField(
        choices=["university", "lockin"], required=False, default="university"
    )
    page_start = serializers.IntegerField(min_value=1, max_value=10000, required=False, default=1)
    page_end = serializers.IntegerField(
        min_value=1, max_value=10000, required=False, allow_null=True, default=None
    )
    document_version_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    client_instance_id = serializers.UUIDField()
    session_type = serializers.ChoiceField(choices=FocusSession.SessionType.choices)
    planned_duration_seconds = serializers.IntegerField(
        min_value=60, max_value=8 * 60 * 60, allow_null=True, required=False, default=None
    )
    break_duration_seconds = serializers.IntegerField(
        min_value=60, max_value=60 * 60, allow_null=True, required=False, default=None
    )
    team_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    team_name = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    anonymous = serializers.BooleanField(required=False, default=False)
    goal = serializers.CharField(max_length=280, required=False, allow_blank=True, default="")
    topic = serializers.CharField(max_length=280, required=False, allow_blank=True, default="")
    note = serializers.CharField(max_length=10_000, required=False, allow_blank=True, default="")
    tasks = serializers.ListField(
        child=LockInInitialTaskSerializer(), required=False, default=list, max_length=20
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        session_type = str(attrs["session_type"])
        planned = attrs.get("planned_duration_seconds")
        if (
            session_type in {FocusSession.SessionType.TIMED, FocusSession.SessionType.MATERIAL}
            and planned is None
        ):
            raise serializers.ValidationError(
                {"planned_duration_seconds": "A duration is required for this session type."}
            )
        if (
            session_type == FocusSession.SessionType.MATERIAL
            and attrs.get("document_version_id") is None
        ):
            raise serializers.ValidationError(
                {
                    "document_version_id": (
                        "A study material is required for a material-based session."
                    )
                }
            )
        if attrs.get("team_name", "").strip() != attrs.get("team_name", ""):
            attrs["team_name"] = attrs["team_name"].strip()
        return attrs


class LockInNoteUpdateSerializer(StrictSerializer):
    body = serializers.CharField(max_length=10_000, allow_blank=True)
    expected_revision = serializers.IntegerField(
        min_value=1, required=False, allow_null=True, default=None
    )


class LockInTaskCreateSerializer(StrictSerializer):
    client_task_id = serializers.UUIDField()
    title = serializers.CharField(max_length=280, trim_whitespace=True)

    def validate_title(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("A task title is required.")
        return value


class LockInTeamCreateSerializer(StrictSerializer):
    name = serializers.CharField(max_length=80, trim_whitespace=True)
    max_members = serializers.IntegerField(min_value=2, max_value=20, required=False, default=8)
    anonymous = serializers.BooleanField(required=False, default=False)

    def validate_name(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("A team name is required.")
        return value


class LockInTeamJoinSerializer(StrictSerializer):
    invite_code = serializers.RegexField(r"^[0-9]{6}$")
    anonymous = serializers.BooleanField(required=False, default=False)

    def validate_invite_code(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("An invite code is required.")
        return value


class LockInTeamUpdateSerializer(StrictSerializer):
    name = serializers.CharField(max_length=80, trim_whitespace=True, required=False)
    max_members = serializers.IntegerField(min_value=2, max_value=20, required=False)
    joining_locked = serializers.BooleanField(required=False)


class LockInTeamMemberActionSerializer(StrictSerializer):
    member_id = serializers.UUIDField()


class LockInPresenceSerializer(StrictSerializer):
    presence = serializers.ChoiceField(choices=FocusSessionParticipant.Presence.choices)


class LockInGoalSerializer(StrictSerializer):
    goal_pages = serializers.IntegerField(min_value=1, max_value=10_000, allow_null=True)
    completed_pages = serializers.IntegerField(min_value=0, max_value=10_000)
    expected_revision = serializers.IntegerField(min_value=1)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["completed_pages"] > (attrs["goal_pages"] or 0):
            raise serializers.ValidationError({"completed_pages": "Progress exceeds the goal."})
        return attrs


class LockInTeamMessageCreateSerializer(StrictSerializer):
    body = serializers.CharField(max_length=1000, trim_whitespace=True)

    def validate_body(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("A message is required.")
        return value


class ActiveStudyStartSerializer(StrictSerializer):
    material_slug = serializers.SlugField(max_length=80)
    sheet_slug = serializers.SlugField(max_length=80)
    difficulty = serializers.ChoiceField(choices=("easy", "medium", "hard"))
    page_count = serializers.IntegerField(min_value=1, max_value=500)


class ActiveStudySubmitSerializer(StrictSerializer):
    answers = serializers.DictField(child=serializers.CharField(max_length=64), allow_empty=False)


class ManagedActiveStudyStartSerializer(StrictSerializer):
    replace_existing = serializers.BooleanField(required=False, default=False)
    study_mode = serializers.ChoiceField(
        choices=("standard", "custom", "pomodoro"), required=False, default="standard"
    )
    pages_per_checkpoint = serializers.IntegerField(min_value=1, max_value=10000, required=False)
    questions_per_checkpoint = serializers.IntegerField(
        min_value=1, max_value=MAX_CUSTOM_QUESTIONS, required=False
    )
    sheet_id = serializers.UUIDField()
    difficulty = serializers.ChoiceField(choices=("easy", "medium", "hard"))
    # Which PDF the student is reading. Omitted means the university edition,
    # so every existing client keeps working unchanged.
    edition = serializers.ChoiceField(
        choices=("university", "lockin"), required=False, allow_null=True
    )
    page_start = serializers.IntegerField(min_value=1, max_value=10000, required=False)
    page_end = serializers.IntegerField(min_value=1, max_value=10000, required=False)


class ManagedActiveStudyReadingSerializer(StrictSerializer):
    # Pomodoro closes the pages read in this one cycle; legacy requests stay empty.
    part = serializers.IntegerField(min_value=1, max_value=10000, required=False)
    end_page = serializers.IntegerField(min_value=1, max_value=10000, required=False)
    question_count = serializers.IntegerField(min_value=1, max_value=40, required=False)


class ManagedActiveStudyPomodoroClockSerializer(StrictSerializer):
    # The shape is checked by focus.pomodoro.validate_clock.
    clock = serializers.JSONField()


class ManagedActiveStudyAnswerSerializer(StrictSerializer):
    attempt_id = serializers.UUIDField()
    position = serializers.IntegerField(min_value=1, max_value=100)
    selected_answer = serializers.ChoiceField(choices=ANSWER_KEYS)


class ManagedActiveStudySubmittedAnswerSerializer(StrictSerializer):
    position = serializers.IntegerField(min_value=1, max_value=100)
    selected_answer = serializers.ChoiceField(choices=ANSWER_KEYS)


class ManagedActiveStudySubmitSerializer(StrictSerializer):
    attempt_id = serializers.UUIDField()
    answers = ManagedActiveStudySubmittedAnswerSerializer(many=True, required=False)

    def validate_answers(self, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(value) > 100:
            raise serializers.ValidationError("Too many answers.")
        return value


class LockInTeamMessageSerializer(serializers.ModelSerializer[FocusTeamMessage]):
    author_id = serializers.SerializerMethodField()
    author_name = serializers.SerializerMethodField()
    author_avatar = serializers.SerializerMethodField()

    class Meta:
        model = FocusTeamMessage
        fields = ("id", "author_id", "author_name", "author_avatar", "body", "created_at")
        read_only_fields = fields

    def _membership(self, message: FocusTeamMessage) -> FocusTeamMembership | None:
        by_user = self.context.get("memberships_by_user")
        if isinstance(by_user, dict):
            return by_user.get(message.author_id)
        return FocusTeamMembership.objects.filter(team=message.team, user=message.author).first()

    def get_author_avatar(self, message: FocusTeamMessage) -> AvatarPayload:
        membership = self._membership(message)
        if message.author_alias or (membership and membership.anonymous):
            return {"source": "default", "default_id": "", "url": None}
        return avatar_payload(message.author)

    def get_author_name(self, message: FocusTeamMessage) -> str:
        membership = self._membership(message)
        if message.author_alias:
            return message.author_alias
        if membership and membership.anonymous:
            return membership.anonymous_alias
        return message.author.full_name

    def get_author_id(self, message: FocusTeamMessage) -> str:
        membership = self._membership(message)
        if message.author_alias:
            return str(message.author_membership_id or message.id)
        return str(membership.id) if membership and membership.anonymous else str(message.author_id)


class LockInTeamSerializer(serializers.ModelSerializer[FocusTeam]):
    image_url = serializers.SerializerMethodField()

    def get_image_url(self, team: FocusTeam) -> str | None:
        return f"/api/v1/files/{team.image_id}/view" if team.image_id else None

    class Meta:
        model = FocusTeam
        fields = (
            "id",
            "name",
            "invite_code",
            "image_url",
            "max_members",
            "joining_locked",
            "closed_at",
            "created_at",
        )
        read_only_fields = fields


class WorkspaceStateSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)
    current_page = serializers.IntegerField(min_value=1, max_value=10_000)
    page_count = serializers.IntegerField(
        min_value=1,
        max_value=10_000,
        allow_null=True,
        required=False,
        default=None,
    )
    zoom = serializers.DecimalField(
        max_digits=5,
        decimal_places=2,
        min_value=Decimal("0.50"),
        max_value=Decimal("4.00"),
    )
    sidebar = serializers.ChoiceField(choices=FocusWorkspaceSnapshot.Sidebar.choices)
    active_tool = serializers.ChoiceField(
        choices=[("", "None"), *((tool, tool) for tool in sorted(WORKSPACE_TOOLS))],
        allow_blank=True,
    )
    layout = serializers.JSONField(required=False, default=dict)
    open_tabs = serializers.ListField(
        child=serializers.UUIDField(),
        required=False,
        default=list,
        max_length=8,
    )


class AnnotationMutationSerializer(StrictSerializer):
    id = serializers.UUIDField()
    page_number = serializers.IntegerField(min_value=1, max_value=10_000)
    tool = serializers.ChoiceField(choices=sorted(FOCUS_TOOLS))
    layer_key = serializers.RegexField(
        regex=r"^[a-z0-9][a-z0-9._-]{0,63}$",
        required=False,
        default="personal",
    )
    bounds = serializers.JSONField()
    payload = serializers.JSONField()
    color = serializers.RegexField(regex=r"^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")
    thickness = serializers.DecimalField(
        max_digits=6,
        decimal_places=2,
        min_value=Decimal("0.01"),
        max_value=Decimal("64.00"),
    )
    opacity = serializers.DecimalField(
        max_digits=4,
        decimal_places=3,
        min_value=Decimal("0"),
        max_value=Decimal("1"),
    )


class AnnotationSyncSerializer(StrictSerializer):
    expected_collection_revision = serializers.IntegerField(min_value=0)
    idempotency_key = serializers.UUIDField()
    annotations = AnnotationMutationSerializer(many=True, required=False, default=list)
    deleted_ids = serializers.ListField(
        child=serializers.UUIDField(),
        required=False,
        default=list,
        max_length=100,
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        annotations = attrs.get("annotations", [])
        deleted_ids = attrs.get("deleted_ids", [])
        if len(annotations) + len(deleted_ids) > 100:
            raise serializers.ValidationError("A Focus sync can contain at most 100 mutations.")
        return attrs
