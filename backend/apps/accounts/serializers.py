from typing import Any

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models.functions import Lower
from rest_framework import serializers

from apps.education.selectors import selectable_cohorts
from apps.education.serializers import StudentCohortSerializer
from platform_core.api.serializers import StrictSerializer

from .avatars import AvatarPayload, avatar_payload
from .models import AccountSession, User, UserPasskey
from .roles import MANAGED_ROLES, Role, get_user_roles
from .services import normalize_email, normalize_otp_digits


def validate_username(value: str, *, user: User | None = None) -> str:
    username = value.strip().lower()
    if not 3 <= len(username) <= 30:
        raise serializers.ValidationError("Use a username between 3 and 30 characters.")
    if not username[0].isalnum() or any(
        not (character.isascii() and (character.isalnum() or character == "_"))
        for character in username
    ):
        raise serializers.ValidationError(
            "Use lowercase English letters, numbers, or underscores, "
            "starting with a letter or number."
        )
    query = User.objects.annotate(username_lower=Lower("username")).filter(username_lower=username)
    if user is not None:
        query = query.exclude(id=user.id)
    if query.exists():
        raise serializers.ValidationError("That username is unavailable.", code="unavailable")
    return username


def _validate_new_password(
    password: str, *, user: User | None = None, field: str = "password"
) -> str:
    """Validate a new password, attributing every failure to its own field.

    Raised from ``validate()`` a bare list lands in ``non_field_errors``, where
    a form has nowhere to show it: the reader was told only that the request
    failed, with the box that needs changing unmarked. Naming the field keeps
    "too short", "too common" and "entirely numeric" beside the password.
    """
    try:
        validate_password(password, user=user)
    except DjangoValidationError as error:
        raise serializers.ValidationError({field: list(error.messages)}) from error
    return password


class RegistrationSerializer(StrictSerializer):
    username = serializers.CharField(
        min_length=3, max_length=30, trim_whitespace=True, required=False
    )
    full_name = serializers.CharField(min_length=2, max_length=150, trim_whitespace=True)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)
    password_confirm = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )
    preferred_language = serializers.ChoiceField(choices=User.Language.choices)
    cohort_id = serializers.PrimaryKeyRelatedField(
        queryset=selectable_cohorts(),
        source="cohort",
    )
    accept_policies = serializers.BooleanField(write_only=True)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)

    def validate_username(self, value: str) -> str:
        return validate_username(value)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError({"password_confirm": ["Passwords do not match."]})
        if attrs["accept_policies"] is not True:
            raise serializers.ValidationError(
                {"accept_policies": ["Policy acceptance is required."]}
            )
        candidate_user = User(
            email=str(attrs["email"]),
            full_name=str(attrs.get("full_name", "")),
            username=str(attrs["username"]) if attrs.get("username") else None,
        )
        attrs["password"] = _validate_new_password(str(attrs["password"]), user=candidate_user)
        return attrs


class EmailSerializer(StrictSerializer):
    email = serializers.EmailField(max_length=254)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)


class TokenSerializer(StrictSerializer):
    token = serializers.CharField(max_length=256, trim_whitespace=True)


class VerificationCodeSerializer(StrictSerializer):
    """The six digits a reader copies out of their inbox, and who they are.

    A code this short is only meaningful for one account, so the address is
    part of the request rather than something the code alone could identify.
    Arabic-Indic numerals are normalized to ASCII digits before validation.
    """

    email = serializers.EmailField(max_length=254)
    code = serializers.CharField(max_length=16, trim_whitespace=True)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)

    def validate_code(self, value: str) -> str:
        digits = normalize_otp_digits(value)
        if len(digits) != 6 or not digits.isascii() or not digits.isdigit():
            raise serializers.ValidationError("Enter a valid 6-digit verification code.")
        return digits


class PasswordResetVerifyCodeSerializer(StrictSerializer):
    email = serializers.EmailField(max_length=254)
    code = serializers.CharField(max_length=16, trim_whitespace=True)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)

    def validate_code(self, value: str) -> str:
        digits = normalize_otp_digits(value)
        if len(digits) != 6 or not digits.isascii() or not digits.isdigit():
            raise serializers.ValidationError("Enter a valid 6-digit verification code.")
        return digits


class PasswordResetConfirmSerializer(StrictSerializer):
    """Supports legacy single-use link tokens, direct 6-digit OTP codes, and HttpOnly OTP grants."""

    token = serializers.CharField(max_length=256, trim_whitespace=True, required=False, default="")
    email = serializers.EmailField(max_length=254, required=False, default="")
    code = serializers.CharField(max_length=16, trim_whitespace=True, required=False, default="")
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)
    new_password_confirm = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )

    def validate_email(self, value: str) -> str:
        return normalize_email(value) if value else ""

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        token = str(attrs.get("token") or "").strip()
        email = str(attrs.get("email") or "").strip()
        raw_code = str(attrs.get("code") or "").strip()
        has_grant_cookie = bool(self.context.get("has_grant_cookie"))
        if not token and not (has_grant_cookie and not raw_code):
            digits = normalize_otp_digits(raw_code)
            if not email or len(digits) != 6 or not digits.isascii() or not digits.isdigit():
                raise serializers.ValidationError(
                    {"code": ["Enter a valid 6-digit verification code."]}
                )
            attrs["code"] = digits
        if attrs["new_password"] != attrs["new_password_confirm"]:
            raise serializers.ValidationError({"new_password_confirm": ["Passwords do not match."]})
        candidate_user = self.context.get("grant_user") or (User(email=email) if email else None)
        attrs["new_password"] = _validate_new_password(
            str(attrs["new_password"]), user=candidate_user, field="new_password"
        )
        return attrs


class LoginSerializer(StrictSerializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)
    remember_me = serializers.BooleanField(default=False)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)


class OAuthStartSerializer(StrictSerializer):
    intent = serializers.ChoiceField(choices=("login", "register"), default="login")
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default="en")
    remember_me = serializers.BooleanField(default=True)
    # Consent is stated at the provider button, so it is carried on every start
    # regardless of the screen it came from. It is required rather than
    # defaulted: a client that never states a position must not be read as
    # having consented, and must not be read as having declined in silence.
    accept_policies = serializers.BooleanField()
    request_phone = serializers.BooleanField(required=False, default=False)


class OAuthStartResponseSerializer(serializers.Serializer[dict[str, Any]]):
    authorization_url = serializers.URLField()


class OAuthProviderStatusResponseSerializer(serializers.Serializer[dict[str, Any]]):
    providers = serializers.DictField(child=serializers.BooleanField())
    google_client_id = serializers.CharField(allow_blank=True)
    passkeys = serializers.BooleanField()


class TelegramPendingSignupResponseSerializer(serializers.Serializer[dict[str, Any]]):
    pending = serializers.BooleanField()
    provider = serializers.CharField()
    display_name = serializers.CharField(allow_blank=True)
    username = serializers.CharField(allow_blank=True)
    has_verified_phone = serializers.BooleanField()
    phone_masked = serializers.CharField(allow_blank=True)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices)
    expires_at = serializers.DateTimeField()


class TelegramCompleteSignupSerializer(StrictSerializer):
    email = serializers.EmailField(max_length=254)
    full_name = serializers.CharField(min_length=2, max_length=150, trim_whitespace=True)
    username = serializers.CharField(min_length=3, max_length=30, trim_whitespace=True)
    cohort_id = serializers.PrimaryKeyRelatedField(
        queryset=selectable_cohorts(),
        source="cohort",
    )
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default="en")
    accept_policies = serializers.BooleanField(write_only=True)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)

    def validate_username(self, value: str) -> str:
        return validate_username(value)

    def validate_accept_policies(self, value: bool) -> bool:
        if value is not True:
            raise serializers.ValidationError("Policy acceptance is required.")
        return value


class TelegramCompleteSignupResponseSerializer(serializers.Serializer[dict[str, Any]]):
    status = serializers.CharField()
    email = serializers.EmailField()
    email_delivery = serializers.CharField(allow_blank=True)


class TelegramLinkStartSerializer(StrictSerializer):
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default="en")
    request_phone = serializers.BooleanField(required=False, default=False)
    current_password = serializers.CharField(
        write_only=True,
        required=False,
        default="",
        allow_blank=True,
        trim_whitespace=False,
        max_length=1024,
    )


class TelegramUnlinkSerializer(StrictSerializer):
    current_password = serializers.CharField(
        write_only=True,
        required=False,
        default="",
        allow_blank=True,
        trim_whitespace=False,
        max_length=1024,
    )


class ConnectedProviderDetailSerializer(serializers.Serializer[dict[str, Any]]):
    configured = serializers.BooleanField()
    linked = serializers.BooleanField()
    linked_at = serializers.DateTimeField(allow_null=True)
    last_used_at = serializers.DateTimeField(allow_null=True)
    display_name = serializers.CharField(allow_blank=True, required=False)
    username = serializers.CharField(allow_blank=True, required=False)
    email = serializers.CharField(allow_blank=True, required=False)
    phone_verified = serializers.BooleanField(required=False)
    phone_masked = serializers.CharField(allow_blank=True, required=False)
    phone_source = serializers.CharField(allow_blank=True, required=False)
    can_unlink = serializers.BooleanField(required=False)


class ConnectedAccountsResponseSerializer(serializers.Serializer[dict[str, Any]]):
    email = serializers.DictField()
    passkeys = serializers.DictField()
    providers = serializers.DictField(child=ConnectedProviderDetailSerializer())
    recent_auth = serializers.DictField()
    usable_auth_method_count = serializers.IntegerField()


class GoogleOneTapSerializer(StrictSerializer):
    credential = serializers.CharField(max_length=4096, trim_whitespace=True)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default="ar")
    remember_me = serializers.BooleanField(default=True)
    accept_policies = serializers.BooleanField()


class UserPasskeySerializer(serializers.ModelSerializer[UserPasskey]):
    class Meta:
        model = UserPasskey
        fields = ("id", "device_label", "backup_state", "created_at", "last_used_at")
        read_only_fields = fields


class PasskeyRegisterVerifySerializer(StrictSerializer):
    challenge_id = serializers.UUIDField()
    credential = serializers.DictField()
    device_label = serializers.CharField(
        max_length=120, required=False, default="", allow_blank=True
    )


class PasskeyLoginOptionsSerializer(StrictSerializer):
    email = serializers.CharField(
        max_length=254, required=False, default="", allow_blank=True, trim_whitespace=True
    )
    remember_me = serializers.BooleanField(default=True)

    def validate_email(self, value: str) -> str:
        return value.strip().lower() if value else ""


class PasskeyLoginVerifySerializer(StrictSerializer):
    challenge_id = serializers.UUIDField()
    credential = serializers.DictField()


class UserSerializer(serializers.ModelSerializer[User]):
    roles = serializers.SerializerMethodField()
    is_email_verified = serializers.BooleanField(read_only=True)
    cohort = StudentCohortSerializer(read_only=True)
    onboarding_required = serializers.SerializerMethodField()
    required_profile_fields = serializers.SerializerMethodField()
    username_required = serializers.SerializerMethodField()
    welcome_required = serializers.SerializerMethodField()
    avatar = serializers.SerializerMethodField()
    theme_settings = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "email",
            "username",
            "full_name",
            "preferred_language",
            "cohort",
            "status",
            "is_demo",
            "is_email_verified",
            "onboarding_required",
            "required_profile_fields",
            "username_required",
            "welcome_required",
            "welcome_completed_at",
            "avatar",
            "theme_settings",
            "roles",
            "date_joined",
            "policy_version",
            "policy_accepted_at",
        )
        read_only_fields = fields

    def get_roles(self, user: User) -> tuple[str, ...]:
        return get_user_roles(user)

    def get_required_profile_fields(self, user: User) -> tuple[str, ...]:
        if not user.profile_completion_required:
            return ()
        fields: list[str] = []
        if not user.full_name.strip():
            fields.append("full_name")
        if user.cohort_id is None:
            fields.append("cohort")
        return tuple(fields)

    def get_username_required(self, user: User) -> bool:
        return not bool(user.username)

    def get_welcome_required(self, user: User) -> bool:
        return user.welcome_completed_at is None

    def get_onboarding_required(self, user: User) -> bool:
        return self.get_username_required(user) or bool(self.get_required_profile_fields(user))

    def get_avatar(self, user: User) -> AvatarPayload:
        return avatar_payload(user)

    def get_theme_settings(self, user: User) -> dict[str, str | bool]:
        return {
            "character": user.mascot_preference,
            "theme": user.theme_preference,
            "auto_theme": user.dynamic_theme,
        }


class ProfileUpdateSerializer(StrictSerializer):
    username = serializers.CharField(
        min_length=3, max_length=30, trim_whitespace=True, required=False
    )
    full_name = serializers.CharField(max_length=150, trim_whitespace=True, required=False)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, required=False)
    avatar_default = serializers.ChoiceField(choices=User.AvatarDefault.choices, required=False)
    mascot_preference = serializers.ChoiceField(
        choices=User.MascotPreference.choices, required=False
    )
    theme_preference = serializers.ChoiceField(choices=User.ThemePreference.choices, required=False)
    dynamic_theme = serializers.BooleanField(required=False)
    cohort_id = serializers.PrimaryKeyRelatedField(
        queryset=selectable_cohorts(),
        source="cohort",
        required=False,
    )
    confirm_cohort_change = serializers.BooleanField(write_only=True, required=False)

    def validate_username(self, value: str) -> str:
        user = self.context.get("user")
        return validate_username(value, user=user if isinstance(user, User) else None)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        user = self.context.get("user")
        next_cohort = attrs.get("cohort")
        if (
            isinstance(user, User)
            and next_cohort is not None
            and user.cohort_id is not None
            and next_cohort.id != user.cohort_id
            and attrs.pop("confirm_cohort_change", False) is not True
        ):
            raise serializers.ValidationError(
                {
                    "confirm_cohort_change": [
                        "Confirm the study-path change to clear current-path progress."
                    ]
                }
            )
        attrs.pop("confirm_cohort_change", None)
        return attrs


class WelcomePreferencesSerializer(StrictSerializer):
    mascot_preference = serializers.ChoiceField(
        choices=User.MascotPreference.choices, required=False
    )
    theme_preference = serializers.ChoiceField(choices=User.ThemePreference.choices, required=False)
    dynamic_theme = serializers.BooleanField(required=False)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, required=False)


class ProfileAvatarUploadSerializer(StrictSerializer):
    file = serializers.FileField(write_only=True)


class PasswordChangeSerializer(StrictSerializer):
    current_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=1024,
        required=False,
        allow_blank=True,
        default="",
    )
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)
    new_password_confirm = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        user = self.context.get("user")
        if not isinstance(user, User) or not (
            user.check_password(str(attrs["current_password"]))
            or (
                not user.has_usable_password()
                and self.context.get("allow_passwordless") is True
                and not attrs["current_password"]
            )
        ):
            raise serializers.ValidationError(
                {"current_password": ["The current password is incorrect."]}
            )
        if attrs["new_password"] != attrs["new_password_confirm"]:
            raise serializers.ValidationError({"new_password_confirm": ["Passwords do not match."]})
        # Proven by the current password above, so this says nothing new.
        if user.check_password(str(attrs["new_password"])):
            raise serializers.ValidationError(
                {"new_password": ["Choose a new password that is different from your current one."]}
            )
        attrs["new_password"] = _validate_new_password(
            str(attrs["new_password"]), user=user, field="new_password"
        )
        return attrs


class EmailChangeRequestSerializer(StrictSerializer):
    new_email = serializers.EmailField(max_length=254)
    current_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=1024,
        required=False,
        allow_blank=True,
        default="",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        user = self.context.get("user")
        if not isinstance(user, User) or not (
            user.check_password(str(attrs["current_password"]))
            or (
                not user.has_usable_password()
                and self.context.get("allow_passwordless") is True
                and not attrs["current_password"]
            )
        ):
            raise serializers.ValidationError(
                {"current_password": ["The current password is incorrect."]}
            )
        attrs["new_email"] = normalize_email(str(attrs["new_email"]))
        if attrs["new_email"] == user.email:
            raise serializers.ValidationError(
                {"new_email": ["Enter an email address different from the current one."]}
            )
        return attrs


class AccountDeletionPasswordSerializer(StrictSerializer):
    current_password = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )

    def validate_current_password(self, value: str) -> str:
        user = self.context.get("user")
        if not isinstance(user, User) or not user.check_password(value):
            raise serializers.ValidationError("The current password is incorrect.")
        return value


class AccountSessionSerializer(serializers.ModelSerializer[AccountSession]):
    is_current = serializers.SerializerMethodField()

    class Meta:
        model = AccountSession
        fields = ("id", "device_label", "created_at", "last_seen_at", "expires_at", "is_current")
        read_only_fields = fields

    def get_is_current(self, session: AccountSession) -> bool:
        return session.session_key == self.context.get("current_session_key")


class RoleUpdateSerializer(StrictSerializer):
    roles = serializers.ListField(
        child=serializers.ChoiceField(choices=[role.value for role in MANAGED_ROLES]),
        allow_empty=True,
    )

    def validate_roles(self, value: list[str]) -> set[Role]:
        if len(value) != len(set(value)):
            raise serializers.ValidationError("Roles cannot be duplicated.")
        return {Role(role) for role in value}


class QrLoginStartSerializer(StrictSerializer):
    remember_me = serializers.BooleanField(required=False, default=True)


class QrLoginChallengeIdSerializer(StrictSerializer):
    challenge_id = serializers.UUIDField()


class QrLoginTokenSerializer(StrictSerializer):
    token = serializers.CharField(min_length=16, max_length=256, trim_whitespace=True)
