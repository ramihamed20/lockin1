import base64
import hashlib
import json
import re
import secrets
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

import jwt
from django.conf import settings
from django.core import signing
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import salted_hmac

from apps.education.models import StudentCohort
from apps.system_configuration.services import get_configuration_value
from platform_core.events import publish_after_commit

from .events import UserEmailVerified, UserRegistered
from .middleware import SESSION_STARTED_AT
from .models import (
    AccountSecurityEvent,
    OAuthFlow,
    OAuthPendingSignup,
    OAuthUsedToken,
    OneTimeToken,
    SocialIdentity,
    User,
    UserPasskey,
)
from .services import (
    AccountStateError,
    IssuedToken,
    _new_verification_code,
    _token_lifetime,
    establish_account_session,
    issue_token,
    normalize_email,
)

GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"  # noqa: S105
GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS: tuple[str, ...] = ("https://accounts.google.com", "accounts.google.com")
APPLE_AUTHORIZATION_ENDPOINT = "https://appleid.apple.com/auth/authorize"
APPLE_TOKEN_ENDPOINT = "https://appleid.apple.com/auth/token"  # noqa: S105
APPLE_JWKS_ENDPOINT = "https://appleid.apple.com/auth/keys"
APPLE_ISSUER = "https://appleid.apple.com"
APPLE_PRIVATE_RELAY_DOMAINS = frozenset({"privaterelay.appleid.com", "private.icloud.com"})
TELEGRAM_DEFAULT_ISSUER = "https://oauth.telegram.org"
TELEGRAM_DEFAULT_AUTHORIZATION_ENDPOINT = "https://oauth.telegram.org/auth"
TELEGRAM_DEFAULT_TOKEN_ENDPOINT = "https://oauth.telegram.org/token"  # noqa: S105
TELEGRAM_DEFAULT_JWKS_ENDPOINT = "https://oauth.telegram.org/.well-known/jwks.json"
TELEGRAM_PHONE_SOURCE = "telegram_oidc"

# Future opt-in Telegram notification topics. None are enabled or sent in this PR;
# bot messaging requires a separate explicit user consent flow (telegram:bot_access).
TELEGRAM_NOTIFICATION_TOPICS: tuple[str, ...] = (
    "study_reminders",
    "active_recall",
    "exam_reminders",
    "intelligence_summaries",
    "new_content",
    "subscription_expiration",
    "security_alerts",
)

_STATE_SALT = "lockin.accounts.oauth-state"
_TELEGRAM_STATE_RE = re.compile(r"[A-Za-z0-9_-]{43}")
_PENDING_SIGNUP_SALT = "lockin.accounts.oauth-pending-signup"
_MAX_PROVIDER_RESPONSE_BYTES = 65_536
_E164_RE = re.compile(r"^\+[1-9]\d{6,14}$")
OAUTH_BROWSER_COOKIE_PATH = "/"
DELETION_OAUTH_PURPOSE = "account_deletion"


class OAuthConfigurationError(RuntimeError):
    pass


class OAuthFlowError(ValueError):
    pass


class OAuthProviderError(RuntimeError):
    pass


class OAuthAccountLinkError(ValueError):
    pass


class OAuthIdentityAlreadyLinked(OAuthAccountLinkError):
    pass


class OAuthEmailVerificationRequired(OAuthAccountLinkError):
    pass


class OAuthGoogleManagedEmailRequired(OAuthAccountLinkError):
    pass


class OAuthRegistrationUnavailable(ValueError):
    pass


class OAuthSignupRequired(ValueError):
    """The provider identity has no Lock-in account and the flow cannot create one."""


class RecentAuthenticationRequired(ValueError):
    """Sensitive account-linking changes require a recently authenticated session."""


class LastAuthMethodError(ValueError):
    """The user cannot remove their last remaining usable authentication method."""


@dataclass(frozen=True, slots=True)
class ProviderConfig:
    provider: str
    client_id: str
    client_secret: str
    redirect_uri: str
    authorization_endpoint: str = ""
    token_endpoint: str = ""
    jwks_endpoint: str = ""
    issuer: str | list[str] = ""
    require_pkce: bool = False
    require_nonce: bool = True


@dataclass(frozen=True, slots=True)
class ProviderProfile:
    provider: str
    subject: str
    email: str
    email_verified: bool
    full_name: str
    is_private_relay: bool
    hosted_domain: str = ""
    issuer: str = ""
    provider_user_id: str = ""
    provider_username: str = ""
    phone_number: str = ""
    phone_verified: bool = False


@dataclass(frozen=True, slots=True)
class OAuthCallbackResult:
    outcome: str
    user: User | None = None
    pending_signup: OAuthPendingSignup | None = None
    pending_cookie_value: str = ""


def _configured_value(name: str, default: str = "") -> str:
    value = getattr(settings, name, default)
    return value.strip() if isinstance(value, str) else default


def provider_config(provider: str) -> ProviderConfig:
    if provider == SocialIdentity.Provider.GOOGLE:
        config = ProviderConfig(
            provider=provider,
            client_id=_configured_value("GOOGLE_OAUTH_CLIENT_ID"),
            client_secret=_configured_value("GOOGLE_OAUTH_CLIENT_SECRET"),
            redirect_uri=_configured_value("GOOGLE_OAUTH_REDIRECT_URI"),
            authorization_endpoint=GOOGLE_AUTHORIZATION_ENDPOINT,
            token_endpoint=GOOGLE_TOKEN_ENDPOINT,
            jwks_endpoint=GOOGLE_JWKS_ENDPOINT,
            issuer=list(GOOGLE_ISSUERS),
            require_pkce=False,
            require_nonce=True,
        )
    elif provider == SocialIdentity.Provider.APPLE:
        config = ProviderConfig(
            provider=provider,
            client_id=_configured_value("APPLE_OAUTH_SERVICES_ID"),
            client_secret=_configured_value("APPLE_OAUTH_PRIVATE_KEY"),
            redirect_uri=_configured_value("APPLE_OAUTH_REDIRECT_URI"),
            authorization_endpoint=APPLE_AUTHORIZATION_ENDPOINT,
            token_endpoint=APPLE_TOKEN_ENDPOINT,
            jwks_endpoint=APPLE_JWKS_ENDPOINT,
            issuer=APPLE_ISSUER,
            require_pkce=False,
            require_nonce=True,
        )
        if not all(
            (
                config.client_id,
                config.client_secret,
                config.redirect_uri,
                _configured_value("APPLE_OAUTH_TEAM_ID"),
                _configured_value("APPLE_OAUTH_KEY_ID"),
            )
        ):
            raise OAuthConfigurationError("Apple sign-in is not configured.")
        return config
    elif provider == SocialIdentity.Provider.TELEGRAM:
        if not bool(getattr(settings, "TELEGRAM_LOGIN_ENABLED", False)):
            raise OAuthConfigurationError("Telegram sign-in is not enabled.")
        config = ProviderConfig(
            provider=provider,
            client_id=_configured_value("TELEGRAM_CLIENT_ID"),
            client_secret=_configured_value("TELEGRAM_CLIENT_SECRET"),
            redirect_uri=_configured_value("TELEGRAM_REDIRECT_URI"),
            authorization_endpoint=_configured_value(
                "TELEGRAM_OIDC_AUTHORIZATION_URL", TELEGRAM_DEFAULT_AUTHORIZATION_ENDPOINT
            ),
            token_endpoint=_configured_value(
                "TELEGRAM_OIDC_TOKEN_URL", TELEGRAM_DEFAULT_TOKEN_ENDPOINT
            ),
            jwks_endpoint=_configured_value(
                "TELEGRAM_OIDC_JWKS_URL", TELEGRAM_DEFAULT_JWKS_ENDPOINT
            ),
            issuer=_configured_value("TELEGRAM_OIDC_ISSUER", TELEGRAM_DEFAULT_ISSUER),
            require_pkce=True,
            require_nonce=False,
        )
    else:
        raise OAuthConfigurationError("This sign-in provider is not supported.")
    if not all((config.client_id, config.client_secret, config.redirect_uri)):
        raise OAuthConfigurationError(f"{provider.title()} sign-in is not configured.")
    return config


def oauth_provider_status() -> dict[str, bool]:
    status: dict[str, bool] = {}
    for provider in (
        SocialIdentity.Provider.GOOGLE,
        SocialIdentity.Provider.APPLE,
        SocialIdentity.Provider.TELEGRAM,
    ):
        try:
            provider_config(provider)
        except OAuthConfigurationError:
            status[str(provider)] = False
        else:
            status[str(provider)] = True
    return status


def _flow_digest(value: str) -> str:
    return salted_hmac(
        "lockin.accounts.oauth-flow",
        value,
        secret=settings.SECRET_KEY,
        algorithm="sha256",
    ).hexdigest()


def _telegram_state_nonce(state: str) -> str:
    # Derive a separate nonce without embedding it in the provider-facing state.
    digest = salted_hmac("lockin.accounts.telegram-state-nonce", state, algorithm="sha256").digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _token_replay_digest(provider: str, token_key: str) -> str:
    return salted_hmac(
        "lockin.accounts.oauth-token-replay",
        f"{provider}:{token_key}",
        secret=settings.SECRET_KEY,
        algorithm="sha256",
    ).hexdigest()


def generate_pkce_verifier() -> str:
    # 64 random bytes -> 86 base64url chars (RFC 7636 requires 43..128 chars).
    return secrets.token_urlsafe(64)


def pkce_s256_challenge(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def normalize_e164_phone(raw: str) -> str:
    """Normalize an international phone number to E.164 (supports Libya +218 and global)."""
    if not raw or not isinstance(raw, str):
        return ""
    cleaned = re.sub(r"[\s\-().]+", "", raw.strip())
    if not cleaned:
        return ""
    if cleaned.startswith("00"):
        cleaned = f"+{cleaned[2:]}"
    elif not cleaned.startswith("+") and cleaned.isdigit():
        cleaned = f"+{cleaned}"
    if not _E164_RE.fullmatch(cleaned):
        return ""
    return cleaned


def mask_phone_number(phone: str) -> str:
    if not phone or len(phone) < 7:
        return ""
    return f"{phone[:4]}••••{phone[-3:]}"


def new_oauth_browser_binding() -> str:
    return secrets.token_urlsafe(32)


def oauth_browser_cookie_name() -> str:
    return "__Host-lockin_oauth_browser" if not settings.DEBUG else "lockin_oauth_browser"


def oauth_pending_signup_cookie_name() -> str:
    return "__Host-lockin_oauth_pending" if not settings.DEBUG else "lockin_oauth_pending"


def is_recently_authenticated(request: HttpRequest) -> bool:
    if not request.user.is_authenticated:
        return False
    max_age = int(getattr(settings, "ACCOUNT_RECENT_AUTH_MAX_AGE_SECONDS", 900))
    started_at = request.session.get(SESSION_STARTED_AT)
    if not isinstance(started_at, (int, float)):
        return False
    return (time.time() - float(started_at)) <= max_age


def require_recent_authentication(
    *,
    request: HttpRequest,
    user: User,
    current_password: str = "",
) -> None:
    if is_recently_authenticated(request):
        return
    if current_password and user.has_usable_password() and user.check_password(current_password):
        request.session[SESSION_STARTED_AT] = time.time()
        request.session.save()
        return
    raise RecentAuthenticationRequired(
        "Re-authenticate recently before changing connected accounts."
    )


def count_usable_auth_methods(
    user: User, *, excluding_provider: str = "", excluding_passkey_id: str = ""
) -> int:
    password_count = 1 if user.has_usable_password() else 0
    passkeys = UserPasskey.objects.filter(user=user)
    if excluding_passkey_id:
        passkeys = passkeys.exclude(id=excluding_passkey_id)
    configured_providers = [
        provider
        for provider, configured in oauth_provider_status().items()
        if configured and provider != excluding_provider
    ]
    social_count = SocialIdentity.objects.filter(
        user=user, provider__in=configured_providers
    ).count()
    return password_count + passkeys.count() + social_count


@transaction.atomic
def begin_oauth_flow(
    *,
    provider: str,
    intent: str,
    preferred_language: str,
    remember_me: bool,
    policy_accepted: bool,
    browser_binding: str,
    purpose: str = "",
    user: User | None = None,
    request_phone: bool = False,
) -> str:
    config = provider_config(provider)
    state_secret = secrets.token_urlsafe(32)
    if provider == SocialIdentity.Provider.TELEGRAM and purpose:
        raise OAuthConfigurationError("This Telegram sign-in purpose is not supported.")
    nonce = (
        _telegram_state_nonce(state_secret)
        if provider == SocialIdentity.Provider.TELEGRAM
        else secrets.token_urlsafe(32)
    )
    code_verifier = generate_pkce_verifier() if config.require_pkce else ""
    lifetime = int(getattr(settings, "OAUTH_FLOW_TTL_SECONDS", 600))
    flow = OAuthFlow.objects.create(
        provider=provider,
        intent=intent,
        user=user,
        state_digest=_flow_digest(state_secret),
        nonce_digest=_flow_digest(nonce),
        browser_binding_digest=_flow_digest(browser_binding),
        code_verifier=code_verifier,
        request_phone=bool(request_phone)
        if provider == SocialIdentity.Provider.TELEGRAM
        else False,
        preferred_language=preferred_language,
        remember_me=remember_me,
        policy_accepted=policy_accepted,
        policy_version=settings.ACCOUNT_POLICY_VERSION if policy_accepted else "",
        expires_at=timezone.now() + timedelta(seconds=lifetime),
    )
    state = (
        state_secret
        if provider == SocialIdentity.Provider.TELEGRAM
        else signing.dumps(
            {
                "flow_id": str(flow.id),
                "state_secret": state_secret,
                "nonce": nonce,
                "purpose": purpose,
                "intent": intent,
            },
            salt=_STATE_SALT,
            compress=True,
        )
    )
    if provider == SocialIdentity.Provider.GOOGLE:
        query = urlencode(
            {
                "client_id": config.client_id,
                "redirect_uri": config.redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "state": state,
                "nonce": nonce,
                "prompt": "select_account",
            }
        )
        return f"{config.authorization_endpoint}?{query}"
    if provider == SocialIdentity.Provider.TELEGRAM:
        scopes = ["openid", "profile"]
        if flow.request_phone:
            scopes.append("phone")
        query = urlencode(
            {
                "client_id": config.client_id,
                "redirect_uri": config.redirect_uri,
                "response_type": "code",
                "scope": " ".join(scopes),
                "state": state,
                "nonce": nonce,
                "code_challenge": pkce_s256_challenge(code_verifier),
                "code_challenge_method": "S256",
            }
        )
        return f"{config.authorization_endpoint}?{query}"
    query = urlencode(
        {
            "client_id": config.client_id,
            "redirect_uri": config.redirect_uri,
            "response_type": "code",
            "response_mode": "form_post",
            "scope": "name email",
            "state": state,
            "nonce": nonce,
        }
    )
    return f"{config.authorization_endpoint}?{query}"


def is_deletion_oauth_state(state: str) -> bool:
    try:
        payload = signing.loads(state, salt=_STATE_SALT)
    except signing.BadSignature:
        return False
    return isinstance(payload, dict) and payload.get("purpose") == DELETION_OAUTH_PURPOSE


def is_link_oauth_state(state: str) -> bool:
    if _TELEGRAM_STATE_RE.fullmatch(state):
        return OAuthFlow.objects.filter(
            provider=SocialIdentity.Provider.TELEGRAM,
            state_digest=_flow_digest(state),
            intent=OAuthFlow.Intent.LINK,
            expires_at__gt=timezone.now(),
        ).exists()
    try:
        payload = signing.loads(state, salt=_STATE_SALT)
    except signing.BadSignature:
        return False
    return isinstance(payload, dict) and payload.get("intent") == OAuthFlow.Intent.LINK


@transaction.atomic
def consume_oauth_flow(
    *, provider: str, state: str, browser_binding: str, purpose: str = ""
) -> tuple[OAuthFlow, str]:
    if provider == SocialIdentity.Provider.TELEGRAM and _TELEGRAM_STATE_RE.fullmatch(state):
        if purpose:
            raise OAuthFlowError("The sign-in request is invalid or expired.")
        state_secret = state
        nonce = _telegram_state_nonce(state)
        try:
            flow = OAuthFlow.objects.select_for_update().get(
                provider=provider,
                state_digest=_flow_digest(state),
                expires_at__gt=timezone.now(),
                used_at__isnull=True,
            )
        except OAuthFlow.DoesNotExist as error:
            raise OAuthFlowError("The sign-in request is invalid or expired.") from error
    else:
        try:
            payload = signing.loads(
                state,
                salt=_STATE_SALT,
                max_age=int(getattr(settings, "OAUTH_FLOW_TTL_SECONDS", 600)),
            )
            if payload.get("purpose", "") != purpose:
                raise OAuthFlowError("The sign-in request is invalid or expired.")
            flow_id = payload["flow_id"]
            state_secret = payload["state_secret"]
            nonce = payload["nonce"]
            if not all(
                isinstance(value, str) and value for value in (flow_id, state_secret, nonce)
            ):
                raise OAuthFlowError("The sign-in request is invalid or expired.")
            flow = OAuthFlow.objects.select_for_update().get(id=flow_id, provider=provider)
        except (KeyError, TypeError, signing.BadSignature, OAuthFlow.DoesNotExist) as error:
            raise OAuthFlowError("The sign-in request is invalid or expired.") from error
    if not flow.is_usable:
        raise OAuthFlowError("The sign-in request is invalid or expired.")
    if not secrets.compare_digest(flow.state_digest, _flow_digest(state_secret)):
        raise OAuthFlowError("The sign-in request is invalid or expired.")
    if not secrets.compare_digest(flow.nonce_digest, _flow_digest(nonce)):
        raise OAuthFlowError("The sign-in request is invalid or expired.")
    if not browser_binding or not secrets.compare_digest(
        flow.browser_binding_digest,
        _flow_digest(browser_binding),
    ):
        raise OAuthFlowError("The sign-in request is invalid or expired.")
    if provider == SocialIdentity.Provider.TELEGRAM and not flow.code_verifier:
        raise OAuthFlowError("The sign-in request is missing PKCE verification state.")
    flow.used_at = timezone.now()
    flow.save(update_fields=("used_at",))
    return flow, nonce


def _allowed_token_endpoints() -> set[str]:
    return {
        GOOGLE_TOKEN_ENDPOINT,
        APPLE_TOKEN_ENDPOINT,
        TELEGRAM_DEFAULT_TOKEN_ENDPOINT,
        _configured_value("TELEGRAM_OIDC_TOKEN_URL", TELEGRAM_DEFAULT_TOKEN_ENDPOINT),
    }


def _post_form_json(
    url: str,
    body: dict[str, str],
    *,
    extra_headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    if url not in _allowed_token_endpoints():
        raise OAuthProviderError("The identity-provider endpoint is not permitted.")
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
    }
    if extra_headers:
        headers.update(extra_headers)
    request = Request(  # noqa: S310 - URL is restricted to the allowlist above.
        url,
        data=urlencode(body).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urlopen(  # noqa: S310 - Request URL was restricted to the allowlist above.
            request,
            timeout=int(getattr(settings, "OAUTH_HTTP_TIMEOUT_SECONDS", 10)),
        ) as response:
            raw = response.read(_MAX_PROVIDER_RESPONSE_BYTES + 1)
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        raise OAuthProviderError("The identity provider could not complete sign-in.") from error
    if len(raw) > _MAX_PROVIDER_RESPONSE_BYTES:
        raise OAuthProviderError("The identity provider returned an invalid response.")
    try:
        payload = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise OAuthProviderError("The identity provider returned an invalid response.") from error
    if not isinstance(payload, dict):
        raise OAuthProviderError("The identity provider returned an invalid response.")
    return payload


def _apple_client_secret(config: ProviderConfig) -> str:
    private_key = config.client_secret
    if "\\n" in private_key and "\n" not in private_key:
        private_key = private_key.replace("\\n", "\n")
    now = timezone.now()
    try:
        return jwt.encode(
            {
                "iss": _configured_value("APPLE_OAUTH_TEAM_ID"),
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=5)).timestamp()),
                "aud": APPLE_ISSUER,
                "sub": config.client_id,
            },
            private_key,
            algorithm="ES256",
            headers={"kid": _configured_value("APPLE_OAUTH_KEY_ID")},
        )
    except (ValueError, TypeError, jwt.PyJWTError) as error:
        raise OAuthConfigurationError("Apple sign-in credentials are invalid.") from error


def _basic_auth_header(client_id: str, client_secret: str) -> str:
    raw = f"{client_id}:{client_secret}".encode()
    encoded = base64.b64encode(raw).decode("ascii")
    return f"Basic {encoded}"


def _token_payload(*, provider: str, code: str, code_verifier: str = "") -> dict[str, Any]:
    config = provider_config(provider)
    body = {
        "client_id": config.client_id,
        "code": code,
        "grant_type": "authorization_code",
        "redirect_uri": config.redirect_uri,
    }
    extra_headers: dict[str, str] | None = None
    if provider == SocialIdentity.Provider.GOOGLE:
        body["client_secret"] = config.client_secret
    elif provider == SocialIdentity.Provider.TELEGRAM:
        if not code_verifier:
            raise OAuthFlowError("The sign-in request is missing PKCE verification state.")
        body["code_verifier"] = code_verifier
        extra_headers = {
            "Authorization": _basic_auth_header(config.client_id, config.client_secret)
        }
    else:
        body["client_secret"] = _apple_client_secret(config)
    payload = _post_form_json(config.token_endpoint, body, extra_headers=extra_headers)
    if (
        payload.get("error")
        or not isinstance(payload.get("id_token"), str)
        or not payload["id_token"]
    ):
        raise OAuthProviderError("The identity provider could not complete sign-in.")
    return payload


_JWK_CLIENTS: dict[tuple[str, int, object], jwt.PyJWKClient] = {}


def _jwk_client(jwks_url: str, *, force_refresh: bool = False) -> jwt.PyJWKClient:
    timeout = int(getattr(settings, "OAUTH_HTTP_TIMEOUT_SECONDS", 10))
    client_cls = jwt.PyJWKClient
    key = (jwks_url, timeout, client_cls)
    if force_refresh:
        _JWK_CLIENTS.pop(key, None)
    client = _JWK_CLIENTS.get(key)
    if client is None:
        client = client_cls(
            jwks_url,
            cache_jwk_set=True,
            lifespan=3600,
            cache_keys=True,
            timeout=timeout,
        )
        # Keep the cache bounded if tests monkeypatch jwt.PyJWKClient repeatedly.
        if len(_JWK_CLIENTS) > 16:
            _JWK_CLIENTS.clear()
        _JWK_CLIENTS[key] = client
    return client


def _get_signing_key_with_rotation(jwks_url: str, id_token: str) -> Any:
    try:
        return _jwk_client(jwks_url).get_signing_key_from_jwt(id_token)
    except jwt.PyJWKClientError:
        # Handle signing key rotation by refreshing the cached JWKS once.
        return _jwk_client(jwks_url, force_refresh=True).get_signing_key_from_jwt(id_token)


def _record_used_id_token(*, provider: str, id_token: str, claims: dict[str, Any]) -> None:
    token_key = str(claims.get("jti") or "").strip() or id_token
    exp_claim = claims.get("exp")
    if isinstance(exp_claim, (int, float)):
        expires_at = datetime.fromtimestamp(float(exp_claim), tz=UTC) + timedelta(minutes=5)
    else:
        expires_at = timezone.now() + timedelta(minutes=15)
    digest = _token_replay_digest(provider, token_key)
    try:
        with transaction.atomic():
            OAuthUsedToken.objects.create(
                provider=provider,
                token_digest=digest,
                expires_at=expires_at,
            )
    except IntegrityError as error:
        raise OAuthProviderError("This identity token has already been used.") from error


def _verified_claims(*, provider: str, id_token: str, nonce: str) -> dict[str, Any]:
    config = provider_config(provider)
    required_claims = ["exp", "iat", "iss", "aud", "sub"]
    if config.require_nonce:
        required_claims.append("nonce")
    try:
        signing_key = _get_signing_key_with_rotation(config.jwks_endpoint, id_token)
        claims = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256"],
            audience=config.client_id,
            issuer=config.issuer,
            leeway=30,
            options={"require": required_claims, "verify_iat": True},
        )
    except (jwt.PyJWTError, ValueError, TypeError) as error:
        raise OAuthProviderError(
            "The identity provider returned an invalid identity token."
        ) from error
    if (config.require_nonce or "nonce" in claims) and not secrets.compare_digest(
        str(claims.get("nonce", "")), nonce
    ):
        raise OAuthProviderError("The identity provider returned an invalid identity token.")
    if provider == SocialIdentity.Provider.TELEGRAM:
        _record_used_id_token(provider=provider, id_token=id_token, claims=claims)
    return claims


def _truthy_claim(value: object) -> bool:
    return value is True or (isinstance(value, str) and value.lower() == "true")


def _apple_name(user_payload: str) -> str:
    if not user_payload or len(user_payload) > 10_000:
        return ""
    try:
        payload = json.loads(user_payload)
    except json.JSONDecodeError:
        return ""
    if not isinstance(payload, dict) or not isinstance(payload.get("name"), dict):
        return ""
    name = payload["name"]
    parts = [name.get("firstName"), name.get("lastName")]
    return " ".join(part.strip() for part in parts if isinstance(part, str) and part.strip())[:150]


def exchange_oauth_code(
    *,
    provider: str,
    code: str,
    nonce: str,
    code_verifier: str = "",
    apple_user_payload: str = "",
) -> ProviderProfile:
    token_payload = _token_payload(provider=provider, code=code, code_verifier=code_verifier)
    claims = _verified_claims(
        provider=provider,
        id_token=str(token_payload["id_token"]),
        nonce=nonce,
    )
    subject = str(claims.get("sub", "")).strip()
    issuer = str(claims.get("iss", "")).strip()
    if not subject:
        raise OAuthProviderError("The identity provider returned an invalid identity token.")
    if provider == SocialIdentity.Provider.TELEGRAM:
        raw_phone = str(claims.get("phone_number", "")).strip()
        normalized_phone = normalize_e164_phone(raw_phone) if raw_phone else ""
        raw_user_id = claims.get("id", "")
        provider_user_id = str(raw_user_id).strip() if raw_user_id not in (None, "") else ""
        return ProviderProfile(
            provider=provider,
            subject=subject,
            issuer=issuer,
            email="",
            email_verified=False,
            full_name=str(claims.get("name", "")).strip()[:150],
            is_private_relay=False,
            provider_user_id=provider_user_id[:128],
            provider_username=str(claims.get("preferred_username", "")).strip().lstrip("@")[:150],
            phone_number=normalized_phone,
            phone_verified=bool(normalized_phone),
        )
    email = str(claims.get("email", "")).strip()
    email_verified = _truthy_claim(claims.get("email_verified"))
    full_name = (
        str(claims.get("name", "")).strip()[:150]
        if provider == SocialIdentity.Provider.GOOGLE
        else _apple_name(apple_user_payload)
    )
    if email:
        try:
            validate_email(email)
        except ValidationError as error:
            raise OAuthProviderError("The identity provider returned an invalid email.") from error
        email = normalize_email(email)
    domain = email.rsplit("@", 1)[-1].lower() if "@" in email else ""
    return ProviderProfile(
        provider=provider,
        subject=subject,
        issuer=issuer,
        email=email,
        email_verified=email_verified,
        full_name=full_name,
        is_private_relay=(
            _truthy_claim(claims.get("is_private_email")) or domain in APPLE_PRIVATE_RELAY_DOMAINS
        ),
        hosted_domain=str(claims.get("hd", "")).strip().lower(),
    )


def _registration_enabled() -> bool:
    return bool(get_configuration_value("registration.enabled"))


def _apply_verified_telegram_phone(*, user: User, profile: ProviderProfile) -> None:
    if not profile.phone_number or not profile.phone_verified:
        return
    if user.phone_number == profile.phone_number and user.phone_source == TELEGRAM_PHONE_SOURCE:
        return
    user.phone_number = profile.phone_number
    user.phone_verified_at = timezone.now()
    user.phone_source = TELEGRAM_PHONE_SOURCE
    user.save(update_fields=("phone_number", "phone_verified_at", "phone_source", "updated_at"))
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.PHONE_NUMBER_UPDATED,
        metadata={"source": TELEGRAM_PHONE_SOURCE, "verified": True},
    )


@transaction.atomic
def _create_pending_signup(
    *, profile: ProviderProfile, flow: OAuthFlow
) -> tuple[OAuthPendingSignup, str]:
    pending_secret = secrets.token_urlsafe(32)
    lifetime = int(getattr(settings, "OAUTH_FLOW_TTL_SECONDS", 600))
    pending = OAuthPendingSignup.objects.create(
        provider=profile.provider,
        issuer=profile.issuer,
        subject=profile.subject,
        provider_user_id=profile.provider_user_id,
        provider_username=profile.provider_username,
        provider_display_name=profile.full_name,
        phone_number=profile.phone_number if flow.request_phone else "",
        phone_verified=bool(profile.phone_verified and flow.request_phone),
        browser_binding_digest=_flow_digest(pending_secret),
        preferred_language=flow.preferred_language,
        remember_me=flow.remember_me,
        policy_accepted=flow.policy_accepted,
        policy_version=flow.policy_version,
        expires_at=timezone.now() + timedelta(seconds=lifetime),
    )
    cookie_value = signing.dumps(
        {"pending_id": str(pending.id), "secret": pending_secret},
        salt=_PENDING_SIGNUP_SALT,
        compress=True,
    )
    return pending, cookie_value


def load_pending_signup(*, provider: str, cookie_value: str) -> OAuthPendingSignup:
    if not cookie_value:
        raise OAuthFlowError("The signup session is invalid or expired.")
    try:
        payload = signing.loads(
            cookie_value,
            salt=_PENDING_SIGNUP_SALT,
            max_age=int(getattr(settings, "OAUTH_FLOW_TTL_SECONDS", 600)),
        )
        pending_id = payload["pending_id"]
        secret = payload["secret"]
        if not all(isinstance(v, str) and v for v in (pending_id, secret)):
            raise OAuthFlowError("The signup session is invalid or expired.")
        pending = OAuthPendingSignup.objects.get(id=pending_id, provider=provider)
    except (KeyError, TypeError, signing.BadSignature, OAuthPendingSignup.DoesNotExist) as error:
        raise OAuthFlowError("The signup session is invalid or expired.") from error
    if not pending.is_usable:
        raise OAuthFlowError("The signup session is invalid or expired.")
    if not secrets.compare_digest(pending.browser_binding_digest, _flow_digest(secret)):
        raise OAuthFlowError("The signup session is invalid or expired.")
    return pending


@transaction.atomic
def complete_telegram_pending_signup(
    *,
    cookie_value: str,
    email: str,
    full_name: str,
    username: str,
    cohort: StudentCohort,
    preferred_language: str,
    policy_accepted: bool,
) -> tuple[User, IssuedToken]:
    if not _registration_enabled():
        raise OAuthRegistrationUnavailable("New registrations are temporarily unavailable.")
    if not policy_accepted:
        raise OAuthSignupRequired("Accept the Terms of Service and Privacy Policy to continue.")
    if not cookie_value:
        raise OAuthFlowError("The signup session is invalid or expired.")
    try:
        payload = signing.loads(
            cookie_value,
            salt=_PENDING_SIGNUP_SALT,
            max_age=int(getattr(settings, "OAUTH_FLOW_TTL_SECONDS", 600)),
        )
        pending_id = payload["pending_id"]
        secret = payload["secret"]
        if not all(isinstance(v, str) and v for v in (pending_id, secret)):
            raise OAuthFlowError("The signup session is invalid or expired.")
        pending = OAuthPendingSignup.objects.select_for_update().get(
            id=pending_id, provider=SocialIdentity.Provider.TELEGRAM
        )
    except (KeyError, TypeError, signing.BadSignature, OAuthPendingSignup.DoesNotExist) as error:
        raise OAuthFlowError("The signup session is invalid or expired.") from error
    if not pending.is_usable:
        raise OAuthFlowError("The signup session is invalid or expired.")
    if not secrets.compare_digest(pending.browser_binding_digest, _flow_digest(secret)):
        raise OAuthFlowError("The signup session is invalid or expired.")

    normalized_email = normalize_email(email)
    # Never auto-merge with an existing account by email, name, username, or phone.
    if User.objects.filter(email=normalized_email).exists():
        raise OAuthAccountLinkError(
            "An account with this email already exists. "
            "Sign in and link Telegram from Security & Devices."
        )
    if SocialIdentity.objects.filter(
        provider=SocialIdentity.Provider.TELEGRAM, subject=pending.subject
    ).exists():
        raise OAuthIdentityAlreadyLinked(
            "This Telegram account is already linked to a Lock-in account."
        )

    now = timezone.now()
    try:
        with transaction.atomic():
            user = User.objects.create_user(
                email=normalized_email,
                username=username,
                full_name=full_name.strip(),
                password=None,
                preferred_language=preferred_language or pending.preferred_language,
                cohort=cohort,
                # Do NOT treat Telegram authentication as email verification.
                email_verified_at=None,
                phone_number=pending.phone_number if pending.phone_verified else "",
                phone_verified_at=now if pending.phone_number and pending.phone_verified else None,
                phone_source=(
                    TELEGRAM_PHONE_SOURCE if pending.phone_number and pending.phone_verified else ""
                ),
                policy_accepted_at=now,
                policy_version=settings.ACCOUNT_POLICY_VERSION,
                profile_completion_required=False,
            )
            SocialIdentity.objects.create(
                user=user,
                provider=SocialIdentity.Provider.TELEGRAM,
                issuer=pending.issuer,
                subject=pending.subject,
                provider_user_id=pending.provider_user_id,
                provider_username=pending.provider_username,
                provider_display_name=pending.provider_display_name,
                email_verified=False,
                is_private_relay=False,
                bot_messaging_enabled=False,
                notification_preferences={},
            )
    except IntegrityError as error:
        raise OAuthAccountLinkError(
            "This account could not be created safely; try again."
        ) from error

    pending.used_at = now
    pending.save(update_fields=("used_at",))

    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.REGISTERED,
        metadata={
            "policy_version": settings.ACCOUNT_POLICY_VERSION,
            "provider": SocialIdentity.Provider.TELEGRAM,
        },
    )
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINKED,
        metadata={"provider": SocialIdentity.Provider.TELEGRAM},
    )
    if pending.phone_number and pending.phone_verified:
        AccountSecurityEvent.objects.create(
            user=user,
            actor=user,
            event_type=AccountSecurityEvent.EventType.PHONE_NUMBER_UPDATED,
            metadata={"source": TELEGRAM_PHONE_SOURCE, "verified": True},
        )
    token = issue_token(
        user=user,
        kind=OneTimeToken.Kind.EMAIL_VERIFICATION,
        lifetime=_token_lifetime("ACCOUNT_EMAIL_VERIFICATION_TTL_SECONDS", 600),
        value=_new_verification_code(),
        scope=str(user.id),
    )
    publish_after_commit(UserRegistered(user_id=user.id, actor_id=user.id))
    return user, token


@transaction.atomic
def link_social_identity(
    *,
    user: User,
    profile: ProviderProfile,
    request_phone: bool = False,
) -> SocialIdentity:
    locked_user = User.objects.select_for_update().get(id=user.id)
    if locked_user.status != User.Status.ACTIVE or not locked_user.is_active:
        AccountSecurityEvent.objects.create(
            user=locked_user,
            actor=locked_user,
            event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
            metadata={"provider": profile.provider, "reason": "account_inactive"},
        )
        raise OAuthAccountLinkError("This account cannot link external providers.")

    if profile.provider == SocialIdentity.Provider.GOOGLE:
        if not profile.email_verified or not profile.email:
            raise OAuthAccountLinkError("A verified Google email is required.")
        if not locked_user.is_email_verified:
            raise OAuthAccountLinkError("Verify your Lock-in email before linking Google.")
        if User.objects.filter(email__iexact=profile.email).exclude(id=locked_user.id).exists():
            raise OAuthIdentityAlreadyLinked(
                "This Google account belongs to a different Lock-in account."
            )

    existing_subject = (
        SocialIdentity.objects.select_for_update()
        .filter(provider=profile.provider, subject=profile.subject)
        .first()
    )
    if existing_subject is not None:
        if existing_subject.user_id != locked_user.id:
            AccountSecurityEvent.objects.create(
                user=locked_user,
                actor=locked_user,
                event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
                metadata={"provider": profile.provider, "reason": "identity_already_linked"},
            )
            raise OAuthIdentityAlreadyLinked(
                "This external account is already linked to another Lock-in account."
            )
        existing_subject.issuer = profile.issuer or existing_subject.issuer
        existing_subject.provider_user_id = (
            profile.provider_user_id or existing_subject.provider_user_id
        )
        existing_subject.provider_username = profile.provider_username
        existing_subject.provider_display_name = profile.full_name
        existing_subject.last_used_at = timezone.now()
        existing_subject.save(
            update_fields=(
                "issuer",
                "provider_user_id",
                "provider_username",
                "provider_display_name",
                "last_used_at",
            )
        )
        if request_phone:
            _apply_verified_telegram_phone(user=locked_user, profile=profile)
        return existing_subject

    if SocialIdentity.objects.filter(user=locked_user, provider=profile.provider).exists():
        AccountSecurityEvent.objects.create(
            user=locked_user,
            actor=locked_user,
            event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
            metadata={"provider": profile.provider, "reason": "provider_already_linked"},
        )
        raise OAuthAccountLinkError("A different account from this provider is already linked.")

    try:
        with transaction.atomic():
            identity = SocialIdentity.objects.create(
                user=locked_user,
                provider=profile.provider,
                issuer=profile.issuer,
                subject=profile.subject,
                provider_user_id=profile.provider_user_id,
                provider_email=profile.email,
                provider_username=profile.provider_username,
                provider_display_name=profile.full_name,
                email_verified=profile.email_verified,
                is_private_relay=profile.is_private_relay,
                bot_messaging_enabled=False,
                notification_preferences={},
            )
    except IntegrityError as error:
        AccountSecurityEvent.objects.create(
            user=locked_user,
            actor=locked_user,
            event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
            metadata={"provider": profile.provider, "reason": "concurrent_conflict"},
        )
        raise OAuthIdentityAlreadyLinked(
            "This external account could not be linked due to a concurrent update."
        ) from error

    if request_phone:
        _apply_verified_telegram_phone(user=locked_user, profile=profile)

    AccountSecurityEvent.objects.create(
        user=locked_user,
        actor=locked_user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINKED,
        metadata={"provider": profile.provider},
    )
    return identity


@transaction.atomic
def unlink_social_identity(*, user: User, provider: str) -> None:
    locked_user = User.objects.select_for_update().get(id=user.id)
    identity = (
        SocialIdentity.objects.select_for_update()
        .filter(user=locked_user, provider=provider)
        .first()
    )
    if identity is None:
        raise OAuthAccountLinkError("This provider is not linked to your account.")
    if count_usable_auth_methods(locked_user, excluding_provider=provider) == 0:
        raise LastAuthMethodError(
            "Add a password, passkey, or another sign-in method before unlinking this account."
        )
    if provider == SocialIdentity.Provider.GOOGLE:
        locked_user.google_auto_link_disabled = True
        locked_user.save(update_fields=("google_auto_link_disabled",))
    identity.delete()
    AccountSecurityEvent.objects.create(
        user=locked_user,
        actor=locked_user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_UNLINKED,
        metadata={"provider": provider},
    )


@transaction.atomic
def resolve_social_user(*, profile: ProviderProfile, flow: OAuthFlow) -> User:
    identity = (
        SocialIdentity.objects.select_for_update()
        .select_related("user")
        .filter(provider=profile.provider, subject=profile.subject)
        .first()
    )
    if identity is not None:
        if (
            identity.issuer
            and profile.issuer
            and identity.issuer != profile.issuer
            and not (
                profile.provider == SocialIdentity.Provider.GOOGLE
                and identity.issuer in GOOGLE_ISSUERS
                and profile.issuer in GOOGLE_ISSUERS
            )
        ):
            raise OAuthProviderError(
                "The identity provider issuer did not match the linked account."
            )
        user = identity.user
        if user.status != User.Status.ACTIVE or not user.is_active:
            raise OAuthAccountLinkError("This account cannot sign in.")
        identity.issuer = profile.issuer or identity.issuer
        identity.provider_user_id = profile.provider_user_id or identity.provider_user_id
        identity.provider_email = profile.email or identity.provider_email
        identity.provider_username = profile.provider_username or identity.provider_username
        identity.provider_display_name = profile.full_name or identity.provider_display_name
        identity.email_verified = profile.email_verified
        identity.is_private_relay = profile.is_private_relay
        identity.last_used_at = timezone.now()
        identity.save(
            update_fields=(
                "issuer",
                "provider_user_id",
                "provider_email",
                "provider_username",
                "provider_display_name",
                "email_verified",
                "is_private_relay",
                "last_used_at",
            )
        )
        if profile.provider == SocialIdentity.Provider.TELEGRAM and flow.request_phone:
            _apply_verified_telegram_phone(user=user, profile=profile)
        return user

    if not profile.email or not profile.email_verified:
        raise OAuthAccountLinkError(
            "A verified email is required before this social account can be linked."
        )
    if profile.provider == SocialIdentity.Provider.GOOGLE:
        domain = profile.email.rsplit("@", 1)[-1].lower()
        # Google's verified flag for third-party email can outlive mailbox
        # ownership. Only Gmail or an attested Workspace domain can establish
        # a new email-based identity; existing subject links remain valid.
        if domain != "gmail.com" and not (
            profile.hosted_domain and profile.hosted_domain == domain
        ):
            raise OAuthGoogleManagedEmailRequired(
                "Sign in with your password or use a Google-managed email account."
            )
    matched_user = User.objects.select_for_update().filter(email=profile.email).first()
    created = False
    if matched_user is not None:
        user = matched_user
        if profile.provider == SocialIdentity.Provider.GOOGLE and user.google_auto_link_disabled:
            raise OAuthAccountLinkError(
                "This Google account was disconnected. Link it again in Settings."
            )
        if not user.is_email_verified:
            raise OAuthAccountLinkError(
                "Verify the existing Lock-in account before using social sign-in."
            )
        if user.status != User.Status.ACTIVE or not user.is_active:
            raise OAuthAccountLinkError("This account cannot sign in.")
        if SocialIdentity.objects.filter(user=user, provider=profile.provider).exists():
            raise OAuthAccountLinkError("A different account from this provider is already linked.")
    else:
        if not _registration_enabled():
            raise OAuthRegistrationUnavailable("New registrations are temporarily unavailable.")
        if not flow.policy_accepted or not flow.policy_version:
            raise OAuthSignupRequired(
                "Create a Lock-in account with this provider before signing in."
            )
        try:
            with transaction.atomic():
                user = User.objects.create_user(
                    email=profile.email,
                    full_name="",
                    password=None,
                    preferred_language=flow.preferred_language,
                    email_verified_at=timezone.now(),
                    policy_accepted_at=timezone.now(),
                    policy_version=flow.policy_version,
                    profile_completion_required=True,
                )
        except IntegrityError as error:
            raise OAuthAccountLinkError(
                "This email was registered while social sign-in was completing; try again."
            ) from error
        created = True
        AccountSecurityEvent.objects.create(
            user=user,
            actor=user,
            event_type=AccountSecurityEvent.EventType.REGISTERED,
            metadata={
                "policy_version": flow.policy_version,
                "provider": profile.provider,
            },
        )
    try:
        SocialIdentity.objects.create(
            user=user,
            provider=profile.provider,
            issuer=profile.issuer,
            subject=profile.subject,
            provider_email=profile.email,
            provider_display_name=profile.full_name,
            email_verified=profile.email_verified,
            is_private_relay=profile.is_private_relay,
        )
    except IntegrityError as error:
        raise OAuthAccountLinkError("This social account could not be linked safely.") from error
    AccountSecurityEvent.objects.create(
        user=user,
        actor=user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINKED,
        metadata={"provider": profile.provider},
    )
    if created:
        publish_after_commit(UserRegistered(user_id=user.id, actor_id=user.id))
        publish_after_commit(UserEmailVerified(user_id=user.id, actor_id=user.id))
    return user


def complete_oauth_callback(
    *,
    request: HttpRequest,
    provider: str,
    state: str,
    code: str,
    apple_user_payload: str = "",
) -> OAuthCallbackResult:
    flow, nonce = consume_oauth_flow(
        provider=provider,
        state=state,
        browser_binding=request.COOKIES.get(oauth_browser_cookie_name(), ""),
    )
    profile = exchange_oauth_code(
        provider=provider,
        code=code,
        nonce=nonce,
        code_verifier=flow.code_verifier,
        apple_user_payload=apple_user_payload,
    )
    # Flow B: Authenticated user linking an external provider from Security & Devices.
    if flow.intent == OAuthFlow.Intent.LINK:
        if (
            not request.user.is_authenticated
            or flow.user_id is None
            or not isinstance(request.user, User)
            or request.user.id != flow.user_id
        ):
            if flow.user_id is not None:
                AccountSecurityEvent.objects.create(
                    user_id=flow.user_id,
                    actor=request.user if isinstance(request.user, User) else None,
                    event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
                    metadata={"provider": provider, "reason": "session_mismatch"},
                )
            raise OAuthAccountLinkError("Sign in to the same Lock-in account to complete linking.")
        link_social_identity(
            user=request.user,
            profile=profile,
            request_phone=flow.request_phone,
        )
        return OAuthCallbackResult(outcome="linked", user=request.user)

    # Flow A / C for Telegram OIDC (no email returned by provider).
    if provider == SocialIdentity.Provider.TELEGRAM:
        identity = (
            SocialIdentity.objects.select_related("user")
            .filter(provider=SocialIdentity.Provider.TELEGRAM, subject=profile.subject)
            .first()
        )
        if identity is None:
            if not _registration_enabled():
                raise OAuthRegistrationUnavailable("New registrations are temporarily unavailable.")
            pending, cookie_value = _create_pending_signup(profile=profile, flow=flow)
            return OAuthCallbackResult(
                outcome="signup_pending",
                pending_signup=pending,
                pending_cookie_value=cookie_value,
            )
        user = resolve_social_user(profile=profile, flow=flow)
        if not user.is_email_verified:
            raise OAuthEmailVerificationRequired(
                "Verify your email address before signing in with Telegram."
            )
        try:
            establish_account_session(
                request=request,
                user=user,
                remember_me=flow.remember_me,
                event_type=AccountSecurityEvent.EventType.SOCIAL_LOGIN_SUCCEEDED,
                metadata={"provider": provider},
            )
        except AccountStateError as error:
            raise OAuthAccountLinkError("This account cannot sign in.") from error
        return OAuthCallbackResult(outcome="success", user=user)

    user = resolve_social_user(profile=profile, flow=flow)
    try:
        establish_account_session(
            request=request,
            user=user,
            remember_me=flow.remember_me,
            event_type=AccountSecurityEvent.EventType.SOCIAL_LOGIN_SUCCEEDED,
            metadata={"provider": provider},
        )
    except AccountStateError as error:
        raise OAuthAccountLinkError("This account cannot sign in.") from error
    return OAuthCallbackResult(outcome="success", user=user)


def verify_google_onetap_credential(
    *,
    request: HttpRequest,
    credential: str,
    preferred_language: str,
    remember_me: bool,
    policy_accepted: bool,
    open_web_session: bool = True,
) -> User:
    """Verify a Google Identity Services / FedCM or Android Credential Manager ID token."""
    config = provider_config(SocialIdentity.Provider.GOOGLE)
    try:
        signing_key = _get_signing_key_with_rotation(GOOGLE_JWKS_ENDPOINT, credential)
        claims = jwt.decode(
            credential,
            signing_key.key,
            algorithms=["RS256"],
            audience=config.client_id,
            issuer=list(GOOGLE_ISSUERS),
            leeway=30,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except (jwt.PyJWTError, ValueError, TypeError) as error:
        raise OAuthProviderError(
            "The identity provider returned an invalid identity token."
        ) from error

    subject = str(claims.get("sub", "")).strip()
    email = str(claims.get("email", "")).strip()
    email_verified = _truthy_claim(claims.get("email_verified"))
    full_name = str(claims.get("name", "")).strip()[:150]
    if not subject:
        raise OAuthProviderError("The identity provider returned an invalid identity token.")
    if email:
        try:
            validate_email(email)
        except ValidationError as error:
            raise OAuthProviderError("The identity provider returned an invalid email.") from error
        email = normalize_email(email)

    profile = ProviderProfile(
        provider=SocialIdentity.Provider.GOOGLE,
        subject=subject,
        issuer=str(claims.get("iss", "")).strip(),
        email=email,
        email_verified=email_verified,
        full_name=full_name,
        is_private_relay=False,
        hosted_domain=str(claims.get("hd", "")).strip().lower(),
    )
    synthetic_flow = OAuthFlow(
        provider=SocialIdentity.Provider.GOOGLE,
        intent=OAuthFlow.Intent.LOGIN,
        preferred_language=preferred_language,
        remember_me=remember_me,
        policy_accepted=policy_accepted,
        policy_version=settings.ACCOUNT_POLICY_VERSION if policy_accepted else "",
    )
    user = resolve_social_user(profile=profile, flow=synthetic_flow)
    if open_web_session:
        try:
            establish_account_session(
                request=request,
                user=user,
                remember_me=remember_me,
                event_type=AccountSecurityEvent.EventType.SOCIAL_LOGIN_SUCCEEDED,
                metadata={"provider": SocialIdentity.Provider.GOOGLE, "method": "one_tap"},
            )
        except AccountStateError as error:
            raise OAuthAccountLinkError("This account cannot sign in.") from error
    return user


def oauth_frontend_redirect(
    *, provider: str, outcome: str, error: str = "", path_override: str = ""
) -> str:
    allowed_outcomes = {"success", "cancelled", "error", "signup_pending", "linked"}
    allowed_errors = {
        "",
        "account_link_required",
        "configuration",
        "email_verification_required",
        "flow_invalid",
        "google_managed_email_required",
        "identity_already_linked",
        "provider_error",
        "rate_limited",
        "registration_unavailable",
        "signup_required",
    }
    safe_outcome = outcome if outcome in allowed_outcomes else "error"
    safe_error = error if error in allowed_errors else "provider_error"
    base = urlsplit(str(settings.PUBLIC_APP_URL))
    if path_override == "/settings":
        query = urlencode(
            {
                "section": "security",
                f"{provider}_link": safe_outcome,
                **({f"{provider}_link_error": safe_error} if safe_error else {}),
            }
        )
        return urlunsplit((base.scheme, base.netloc, base.path or "/", "", f"/settings?{query}"))
    query = urlencode(
        {
            "oauth": safe_outcome,
            "provider": provider,
            **({"oauth_error": safe_error} if safe_error else {}),
        }
    )
    return urlunsplit((base.scheme, base.netloc, base.path or "/", query, ""))
