"""FIDO2 / WebAuthn Passkeys service built on Duo's py_webauthn (BSD-3-Clause).

Zero extra infrastructure: challenges live in PostgreSQL (`WebAuthnChallenge`)
with `select_for_update()` single-use consumption, and public keys live in
`UserPasskey`. Authentication issues the exact same Django HttpOnly session
cookie via `establish_account_session`.
"""

import json
import secrets
from datetime import timedelta
from typing import Any
from urllib.parse import urlsplit

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone
from webauthn import (
    base64url_to_bytes,
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AttestationConveyancePreference,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .models import AccountSecurityEvent, User, UserPasskey, WebAuthnChallenge
from .oauth import count_usable_auth_methods
from .services import AccountStateError, establish_account_session


class PasskeyError(ValueError):
    def __init__(self, message: str, *, code: str = "passkey_invalid") -> None:
        super().__init__(message)
        self.code = code


def webauthn_rp_id(request: HttpRequest | None = None) -> str:
    configured = str(getattr(settings, "WEBAUTHN_RP_ID", "") or "").strip()
    if configured:
        return configured
    parsed = urlsplit(str(getattr(settings, "PUBLIC_APP_URL", "") or ""))
    if parsed.hostname:
        return parsed.hostname
    if request is not None:
        host = request.get_host().split(":", 1)[0].strip()
        if host:
            return host
    return "localhost"


def webauthn_allowed_origins(request: HttpRequest | None = None) -> list[str]:
    configured = list(getattr(settings, "WEBAUTHN_ALLOWED_ORIGINS", []) or [])
    origins: list[str] = [str(item).rstrip("/") for item in configured if str(item).strip()]
    app_url = str(getattr(settings, "PUBLIC_APP_URL", "") or "").strip()
    if app_url:
        parsed = urlsplit(app_url)
        if parsed.scheme and parsed.netloc:
            origin = f"{parsed.scheme}://{parsed.netloc}"
            if origin not in origins:
                origins.append(origin)
    if not origins and request is not None:
        scheme = "https" if request.is_secure() else "http"
        host = request.get_host().strip()
        if host:
            origins.append(f"{scheme}://{host}")
    return origins or ["http://localhost:5173"]


def _challenge_ttl() -> timedelta:
    return timedelta(seconds=int(getattr(settings, "WEBAUTHN_CHALLENGE_TTL_SECONDS", 300)))


def _user_handle_for(user: User) -> str:
    existing = (
        UserPasskey.objects.filter(user=user).values_list("webauthn_user_handle", flat=True).first()
    )
    if existing:
        return existing
    # Opaque, random, non-PII 32-byte handle per WebAuthn spec.
    return bytes_to_base64url(secrets.token_bytes(32))


def _default_device_label(request: HttpRequest) -> str:
    ua = request.META.get("HTTP_USER_AGENT", "")
    if "iPhone" in ua:
        return "iPhone Passkey"
    if "iPad" in ua:
        return "iPad Passkey"
    if "Android" in ua:
        return "Android Passkey"
    if "Mac OS X" in ua or "Macintosh" in ua:
        return "Mac Passkey"
    if "Windows" in ua:
        return "Windows Passkey"
    return "Device Passkey"


@transaction.atomic
def begin_passkey_registration(*, user: User, request: HttpRequest) -> dict[str, Any]:
    rp_id = webauthn_rp_id(request)
    rp_name = str(getattr(settings, "WEBAUTHN_RP_NAME", "Lock-in") or "Lock-in")
    user_handle = _user_handle_for(user)
    existing_ids = list(
        UserPasskey.objects.filter(user=user).values_list("credential_id", flat=True)
    )
    exclude = [
        PublicKeyCredentialDescriptor(id=base64url_to_bytes(cred_id)) for cred_id in existing_ids
    ]
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=base64url_to_bytes(user_handle),
        user_name=user.email,
        user_display_name=user.full_name or user.username or user.email,
        attestation=AttestationConveyancePreference.NONE,
        exclude_credentials=exclude,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.PREFERRED,
        ),
    )
    challenge_b64 = bytes_to_base64url(options.challenge)
    WebAuthnChallenge.objects.filter(
        user=user, purpose=WebAuthnChallenge.Purpose.REGISTER, used_at__isnull=True
    ).update(used_at=timezone.now())
    challenge_row = WebAuthnChallenge.objects.create(
        user=user,
        purpose=WebAuthnChallenge.Purpose.REGISTER,
        challenge=challenge_b64,
        expires_at=timezone.now() + _challenge_ttl(),
    )
    return {
        "challenge_id": str(challenge_row.id),
        "options": json.loads(options_to_json(options)),
    }


@transaction.atomic
def finish_passkey_registration(
    *,
    user: User,
    request: HttpRequest,
    challenge_id: str,
    credential: dict[str, Any],
    device_label: str = "",
) -> UserPasskey:
    try:
        challenge_row = WebAuthnChallenge.objects.select_for_update().get(
            id=challenge_id,
            user=user,
            purpose=WebAuthnChallenge.Purpose.REGISTER,
        )
    except (WebAuthnChallenge.DoesNotExist, ValueError) as error:
        raise PasskeyError(
            "Passkey registration expired. Try again.", code="challenge_invalid"
        ) from error
    if not challenge_row.is_usable:
        raise PasskeyError("Passkey registration expired. Try again.", code="challenge_expired")
    challenge_row.used_at = timezone.now()
    challenge_row.save(update_fields=("used_at",))

    try:
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=base64url_to_bytes(challenge_row.challenge),
            expected_origin=webauthn_allowed_origins(request),
            expected_rp_id=webauthn_rp_id(request),
            require_user_verification=False,
        )
    except (WebAuthnException, ValueError, TypeError) as error:
        raise PasskeyError(
            "Could not verify this passkey. Please try again.", code="passkey_verification_failed"
        ) from error

    credential_id = bytes_to_base64url(verified.credential_id)
    public_key = bytes_to_base64url(verified.credential_public_key)
    transports = []
    raw_response = credential.get("response")
    if isinstance(raw_response, dict) and isinstance(raw_response.get("transports"), list):
        transports = [str(t)[:32] for t in raw_response["transports"] if isinstance(t, str)][:8]
    label = (device_label or "").strip()[:120] or _default_device_label(request)
    try:
        passkey = UserPasskey.objects.create(
            user=user,
            webauthn_user_handle=_user_handle_for(user),
            credential_id=credential_id,
            public_key=public_key,
            sign_count=verified.sign_count,
            transports=transports,
            backup_eligible=bool(verified.credential_backed_up or verified.credential_device_type),
            backup_state=bool(verified.credential_backed_up),
            device_label=label,
        )
    except IntegrityError as error:
        raise PasskeyError(
            "This passkey is already registered.", code="passkey_duplicate"
        ) from error

    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PASSKEY_REGISTERED,
        metadata={"passkey_id": str(passkey.id), "device_label": label},
    )
    return passkey


@transaction.atomic
def begin_passkey_authentication(
    *,
    request: HttpRequest,
    email: str = "",
    remember_me: bool = True,
) -> dict[str, Any]:
    _ = email  # Intentionally ignored to prevent unauthenticated account/passkey enumeration.
    rp_id = webauthn_rp_id(request)
    # All Lock-in passkeys are registered as discoverable resident keys, so we
    # never populate allow_credentials for unauthenticated requests.
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=None,
        user_verification=UserVerificationRequirement.PREFERRED,
    )
    challenge_b64 = bytes_to_base64url(options.challenge)
    challenge_row = WebAuthnChallenge.objects.create(
        user=None,
        purpose=WebAuthnChallenge.Purpose.AUTHENTICATE,
        challenge=challenge_b64,
        remember_me=remember_me,
        expires_at=timezone.now() + _challenge_ttl(),
    )
    return {
        "challenge_id": str(challenge_row.id),
        "options": json.loads(options_to_json(options)),
    }


def _verify_passkey_authentication(
    *,
    request: HttpRequest,
    challenge_id: str,
    credential: dict[str, Any],
) -> tuple[User, bool, str]:
    try:
        challenge_row = WebAuthnChallenge.objects.select_for_update().get(
            id=challenge_id,
            purpose=WebAuthnChallenge.Purpose.AUTHENTICATE,
        )
    except (WebAuthnChallenge.DoesNotExist, ValueError) as error:
        raise PasskeyError(
            "Passkey sign-in expired. Try again.", code="challenge_invalid"
        ) from error
    if not challenge_row.is_usable:
        raise PasskeyError("Passkey sign-in expired. Try again.", code="challenge_expired")
    challenge_row.used_at = timezone.now()
    challenge_row.save(update_fields=("used_at",))

    raw_id = credential.get("id") or credential.get("rawId")
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise PasskeyError("Passkey credential is missing.", code="passkey_invalid")
    passkey = (
        UserPasskey.objects.select_for_update()
        .select_related("user")
        .filter(credential_id=raw_id.strip())
        .first()
    )
    if passkey is None:
        raise PasskeyError("This passkey is not recognized.", code="passkey_not_found")
    user = passkey.user
    if user.status != User.Status.ACTIVE or not user.is_active or not user.is_email_verified:
        raise PasskeyError("This account cannot sign in.", code="account_inactive")

    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=base64url_to_bytes(challenge_row.challenge),
            expected_rp_id=webauthn_rp_id(request),
            expected_origin=webauthn_allowed_origins(request),
            credential_public_key=base64url_to_bytes(passkey.public_key),
            credential_current_sign_count=passkey.sign_count,
            require_user_verification=False,
        )
    except (WebAuthnException, ValueError, TypeError) as error:
        raise PasskeyError(
            "Passkey verification failed. Try again or sign in with your password.",
            code="passkey_verification_failed",
        ) from error

    passkey.sign_count = verified.new_sign_count
    passkey.backup_state = bool(verified.credential_backed_up)
    passkey.last_used_at = timezone.now()
    passkey.save(update_fields=("sign_count", "backup_state", "last_used_at"))

    return user, challenge_row.remember_me, str(passkey.id)


@transaction.atomic
def finish_passkey_authentication(
    *,
    request: HttpRequest,
    challenge_id: str,
    credential: dict[str, Any],
) -> User:
    user, remember_me, passkey_id = _verify_passkey_authentication(
        request=request, challenge_id=challenge_id, credential=credential
    )
    try:
        establish_account_session(
            request=request,
            user=user,
            remember_me=remember_me,
            event_type=AccountSecurityEvent.EventType.PASSKEY_LOGIN_SUCCEEDED,
            metadata={"passkey_id": passkey_id},
        )
    except AccountStateError as error:
        raise PasskeyError("This account cannot sign in.", code="account_inactive") from error
    return user


@transaction.atomic
def finish_mobile_passkey_authentication(
    *,
    request: HttpRequest,
    challenge_id: str,
    credential: dict[str, Any],
) -> tuple[User, bool]:
    """Verify the same one-use challenge without creating a browser cookie session."""
    user, remember_me, _ = _verify_passkey_authentication(
        request=request, challenge_id=challenge_id, credential=credential
    )
    return user, remember_me


@transaction.atomic
def remove_passkey(*, user: User, passkey_id: str) -> None:
    user = User.objects.select_for_update().get(id=user.id)
    try:
        passkey = UserPasskey.objects.select_for_update().get(id=passkey_id, user=user)
    except (UserPasskey.DoesNotExist, ValueError) as error:
        raise PasskeyError("Passkey not found.", code="passkey_not_found") from error
    if count_usable_auth_methods(user, excluding_passkey_id=str(passkey.id)) == 0:
        raise PasskeyError(
            "Add a password or another sign-in method before removing your last passkey.",
            code="passkey_last_method",
        )
    label = passkey.device_label
    passkey.delete()
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PASSKEY_REMOVED,
        metadata={"passkey_id": str(passkey_id), "device_label": label},
    )
