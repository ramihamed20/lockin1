import base64
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from django.db import close_old_connections
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.middleware import SESSION_STARTED_AT
from apps.accounts.models import (
    AccountSecurityEvent,
    AccountSession,
    OAuthFlow,
    OAuthPendingSignup,
    OneTimeToken,
    SocialIdentity,
    User,
)
from apps.accounts.oauth import (
    _JWK_CLIENTS,
    TELEGRAM_DEFAULT_ISSUER,
    TELEGRAM_PHONE_SOURCE,
    OAuthFlowError,
    OAuthIdentityAlreadyLinked,
    OAuthProviderError,
    ProviderProfile,
    consume_oauth_flow,
    exchange_oauth_code,
    link_social_identity,
    normalize_e164_phone,
    oauth_browser_cookie_name,
    oauth_frontend_redirect,
    oauth_pending_signup_cookie_name,
    pkce_s256_challenge,
)
from apps.education.models import StudentCohort

from .helpers import PASSWORD, create_user, csrf_client

pytestmark = pytest.mark.django_db


def _rsa_keypair() -> tuple[Any, Any]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return private_key, private_key.public_key()


def _sign_telegram_id_token(
    private_key: Any,
    *,
    sub: str = "tg-opaque-sub-1001",
    aud: str = "123456789",
    iss: str = TELEGRAM_DEFAULT_ISSUER,
    nonce: str | None = None,
    exp_offset: int = 300,
    iat_offset: int = 0,
    extra: dict[str, Any] | None = None,
    kid: str = "tg-key-1",
) -> str:
    now = int(time.time())
    payload: dict[str, Any] = {
        "iss": iss,
        "aud": aud,
        "sub": sub,
        "iat": now + iat_offset,
        "exp": now + exp_offset,
        "id": 987654321,
        "name": "Rami Student",
        "preferred_username": "rami_tg",
    }
    if nonce is not None:
        payload["nonce"] = nonce
    if extra:
        payload.update(extra)
    return jwt.encode(payload, private_key, algorithm="RS256", headers={"kid": kid})


def configure_telegram(settings: Any, *, enabled: bool = True) -> None:
    settings.TELEGRAM_LOGIN_ENABLED = enabled
    settings.TELEGRAM_CLIENT_ID = "123456789"
    settings.TELEGRAM_CLIENT_SECRET = "test-telegram-oidc-secret"
    settings.TELEGRAM_REDIRECT_URI = "http://testserver/api/v1/auth/telegram/callback"
    settings.PUBLIC_APP_URL = "http://testserver/"


def _mock_jwk_client(public_key: Any) -> MagicMock:
    client = MagicMock()
    client.get_signing_key_from_jwt.return_value = SimpleNamespace(key=public_key)
    return client


def _start_telegram(
    *,
    client: APIClient,
    csrf: str,
    intent: str = "login",
    remember_me: bool = True,
    request_phone: bool = False,
) -> tuple[str, dict[str, list[str]]]:
    response = client.post(
        "/api/v1/auth/oauth/telegram/start",
        {
            "intent": intent,
            "preferred_language": "ar",
            "remember_me": remember_me,
            "accept_policies": True,
            "request_phone": request_phone,
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    url = response.json()["authorization_url"]
    parsed = urlparse(url)
    assert f"{parsed.scheme}://{parsed.netloc}{parsed.path}" == "https://oauth.telegram.org/auth"
    query = parse_qs(parsed.query)
    return query["state"][0], query


def test_telegram_disabled_or_misconfigured_fails_safely(settings: Any) -> None:
    settings.TELEGRAM_LOGIN_ENABLED = False
    settings.TELEGRAM_CLIENT_ID = ""
    settings.TELEGRAM_CLIENT_SECRET = ""
    settings.TELEGRAM_REDIRECT_URI = ""

    status_resp = APIClient().get("/api/v1/auth/oauth/providers")
    assert status_resp.status_code == 200
    assert status_resp.json()["providers"]["telegram"] is False

    client, csrf = csrf_client()
    start_resp = client.post(
        "/api/v1/auth/oauth/telegram/start",
        {"intent": "login", "accept_policies": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert start_resp.status_code == 503

    # Enabled without complete credentials still fails safely.
    settings.TELEGRAM_LOGIN_ENABLED = True
    settings.TELEGRAM_CLIENT_ID = "12345"
    status_partial = APIClient().get("/api/v1/auth/oauth/providers")
    assert status_partial.json()["providers"]["telegram"] is False


def test_telegram_start_enforces_pkce_s256_and_minimal_scopes(settings: Any) -> None:
    configure_telegram(settings)
    client, csrf = csrf_client()

    state, query = _start_telegram(client=client, csrf=csrf, request_phone=False)
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", state)
    assert state != query["nonce"][0]
    assert query["response_type"] == ["code"]
    assert query["code_challenge_method"] == ["S256"]
    assert query["scope"] == ["openid profile"]
    assert "telegram:bot_access" not in query["scope"][0]
    assert "phone" not in query["scope"][0]

    flow = OAuthFlow.objects.get(provider=SocialIdentity.Provider.TELEGRAM)
    assert flow.code_verifier
    assert query["code_challenge"] == [pkce_s256_challenge(flow.code_verifier)]

    # Optional phone scope only when explicitly requested.
    phone_state, phone_query = _start_telegram(client=client, csrf=csrf, request_phone=True)
    assert phone_state != state
    assert len(phone_state) == 43
    assert phone_query["scope"] == ["openid profile phone"]
    assert "telegram:bot_access" not in phone_query["scope"][0]


def test_compact_telegram_state_is_bound_to_browser_provider_and_expiry(settings: Any) -> None:
    configure_telegram(settings)
    client, csrf = csrf_client()
    state, query = _start_telegram(client=client, csrf=csrf)
    binding = client.cookies[oauth_browser_cookie_name()].value
    flow = OAuthFlow.objects.get(provider=SocialIdentity.Provider.TELEGRAM)

    for provider, candidate, browser in (
        ("telegram", state, "different-browser"),
        ("google", state, binding),
        ("telegram", state[:-1] + ("A" if state[-1] != "A" else "B"), binding),
    ):
        with pytest.raises(OAuthFlowError):
            consume_oauth_flow(provider=provider, state=candidate, browser_binding=browser)
    flow.refresh_from_db()
    assert flow.used_at is None

    flow.expires_at = timezone.now() - timedelta(seconds=1)
    flow.save(update_fields=("expires_at",))
    with pytest.raises(OAuthFlowError):
        consume_oauth_flow(provider="telegram", state=state, browser_binding=binding)
    flow.refresh_from_db()
    assert flow.used_at is None

    state, query = _start_telegram(client=client, csrf=csrf)
    binding = client.cookies[oauth_browser_cookie_name()].value
    consumed, nonce = consume_oauth_flow(provider="telegram", state=state, browser_binding=binding)
    assert nonce == query["nonce"][0]
    assert consumed.used_at is not None
    with pytest.raises(OAuthFlowError):
        consume_oauth_flow(provider="telegram", state=state, browser_binding=binding)


def test_telegram_token_exchange_and_jwt_security_validation(settings: Any) -> None:
    configure_telegram(settings)
    private_key, public_key = _rsa_keypair()
    other_private, _ = _rsa_keypair()
    _JWK_CLIENTS.clear()

    valid_token = _sign_telegram_id_token(private_key, nonce="nonce-123")
    captured_headers: dict[str, str] = {}
    captured_body: dict[str, str] = {}

    def fake_post(
        url: str, body: dict[str, str], *, extra_headers: dict[str, str] | None = None
    ) -> dict[str, Any]:
        captured_body.update(body)
        if extra_headers:
            captured_headers.update(extra_headers)
        return {"id_token": valid_token, "access_token": "discarded-token"}

    with (
        patch("apps.accounts.oauth._post_form_json", side_effect=fake_post),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        profile = exchange_oauth_code(
            provider=SocialIdentity.Provider.TELEGRAM,
            code="auth-code-1",
            nonce="nonce-123",
            code_verifier="verifier-value-abcdefghijklmnopqrstuvwxyz0123456789",
        )
    assert profile.subject == "tg-opaque-sub-1001"
    assert profile.issuer == TELEGRAM_DEFAULT_ISSUER
    assert profile.provider_user_id == "987654321"
    assert profile.provider_username == "rami_tg"
    assert captured_body["code_verifier"].startswith("verifier-value-")
    expected_basic = base64.b64encode(b"123456789:test-telegram-oidc-secret").decode("ascii")
    assert captured_headers["Authorization"] == f"Basic {expected_basic}"

    # Replaying the exact same ID token is rejected.
    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": valid_token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
        pytest.raises(OAuthProviderError),
    ):
        exchange_oauth_code(
            provider=SocialIdentity.Provider.TELEGRAM,
            code="auth-code-2",
            nonce="nonce-123",
            code_verifier="verifier-value-abcdefghijklmnopqrstuvwxyz0123456789",
        )

    # Missing PKCE verifier is rejected.
    with pytest.raises(OAuthFlowError):
        exchange_oauth_code(
            provider=SocialIdentity.Provider.TELEGRAM,
            code="auth-code-3",
            nonce="nonce-123",
            code_verifier="",
        )

    # Invalid signature, wrong issuer, wrong audience, expired token, wrong nonce all fail.
    bad_tokens = [
        _sign_telegram_id_token(other_private, nonce="nonce-123"),
        _sign_telegram_id_token(private_key, iss="https://evil.example", nonce="nonce-123"),
        _sign_telegram_id_token(private_key, aud="wrong-client-id", nonce="nonce-123"),
        _sign_telegram_id_token(private_key, exp_offset=-120, nonce="nonce-123"),
        _sign_telegram_id_token(private_key, nonce="wrong-nonce"),
    ]
    for bad_token in bad_tokens:
        with (
            patch("apps.accounts.oauth._post_form_json", return_value={"id_token": bad_token}),
            patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
            pytest.raises(OAuthProviderError),
        ):
            exchange_oauth_code(
                provider=SocialIdentity.Provider.TELEGRAM,
                code="auth-code-bad",
                nonce="nonce-123",
                code_verifier="verifier-value-abcdefghijklmnopqrstuvwxyz0123456789",
            )


def test_telegram_jwks_key_rotation_refreshes_once(settings: Any) -> None:
    configure_telegram(settings)
    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(private_key, sub="tg-rotated-sub", kid="tg-key-rotated")

    stale_client = MagicMock()
    stale_client.get_signing_key_from_jwt.side_effect = jwt.PyJWKClientError("Unknown kid")
    fresh_client = _mock_jwk_client(public_key)

    def fake_jwk_client(jwks_url: str, *, force_refresh: bool = False) -> Any:
        return fresh_client if force_refresh else stale_client

    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", side_effect=fake_jwk_client),
    ):
        profile = exchange_oauth_code(
            provider=SocialIdentity.Provider.TELEGRAM,
            code="auth-code-rot",
            nonce="any-nonce",
            code_verifier="verifier-value-abcdefghijklmnopqrstuvwxyz0123456789",
        )
    assert profile.subject == "tg-rotated-sub"
    assert stale_client.get_signing_key_from_jwt.call_count == 1
    assert fresh_client.get_signing_key_from_jwt.call_count == 1


def test_existing_linked_telegram_user_logs_in_with_session_rotation_and_remember_me(
    settings: Any,
) -> None:
    configure_telegram(settings)
    user = create_user(email="linked-tg@example.com", verified=True)
    SocialIdentity.objects.create(
        user=user,
        provider=SocialIdentity.Provider.TELEGRAM,
        issuer=TELEGRAM_DEFAULT_ISSUER,
        subject="tg-existing-sub-1",
        provider_user_id="555001",
    )

    client, csrf = csrf_client()
    state, query = _start_telegram(client=client, csrf=csrf, remember_me=False)
    nonce = query["nonce"][0]
    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(private_key, sub="tg-existing-sub-1", nonce=nonce)

    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        resp = client.get(f"/api/v1/auth/telegram/callback?code=ok-code&state={state}")
    assert resp.status_code == 302
    assert "oauth=success" in resp["Location"]
    assert "provider=telegram" in resp["Location"]
    assert "no-store" in resp["Cache-Control"]

    # Non-remembered session uses browser-length cookie (expiry age == 0).
    assert client.session.get_expire_at_browser_close() is True
    first_session_key = client.session.session_key
    assert AccountSession.objects.filter(user=user, session_key=first_session_key).exists()
    assert AccountSecurityEvent.objects.filter(
        user=user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_LOGIN_SUCCEEDED,
        metadata__provider="telegram",
    ).exists()

    # Reusing the same authorization code/state is rejected (flow already consumed).
    replay_resp = client.get(f"/api/v1/auth/telegram/callback?code=ok-code&state={state}")
    assert replay_resp.status_code == 302
    assert "oauth_error=flow_invalid" in replay_resp["Location"]

    # Second device creates an independent remembered session.
    second_client, second_csrf = csrf_client()
    state2, query2 = _start_telegram(client=second_client, csrf=second_csrf, remember_me=True)
    token2 = _sign_telegram_id_token(
        private_key, sub="tg-existing-sub-1", nonce=query2["nonce"][0], extra={"jti": "tok-2"}
    )
    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token2}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        resp2 = second_client.get(f"/api/v1/auth/telegram/callback?code=ok-code-2&state={state2}")
    assert resp2.status_code == 302
    assert "oauth=success" in resp2["Location"]
    assert second_client.session.get_expire_at_browser_close() is False
    assert second_client.session.session_key != first_session_key
    assert AccountSession.objects.filter(user=user).count() == 2


def test_suspended_telegram_user_is_rejected(settings: Any) -> None:
    configure_telegram(settings)
    user = create_user(email="suspended-tg@example.com", verified=True)
    user.status = User.Status.SUSPENDED
    user.save()
    SocialIdentity.objects.create(
        user=user,
        provider=SocialIdentity.Provider.TELEGRAM,
        issuer=TELEGRAM_DEFAULT_ISSUER,
        subject="tg-suspended-sub",
    )

    client, csrf = csrf_client()
    state, query = _start_telegram(client=client, csrf=csrf)
    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(private_key, sub="tg-suspended-sub", nonce=query["nonce"][0])

    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        resp = client.get(f"/api/v1/auth/telegram/callback?code=susp-code&state={state}")
    assert resp.status_code == 302
    assert "oauth=error" in resp["Location"]
    assert "oauth_error=account_link_required" in resp["Location"]
    assert "_auth_user_id" not in client.session


def test_new_telegram_user_onboarding_requires_real_email_and_verification(settings: Any) -> None:
    configure_telegram(settings)
    cohort = StudentCohort.objects.first()
    assert cohort is not None

    # Existing user with same phone number must NEVER be auto-merged.
    existing = create_user(email="existing-phone@example.com", verified=True)
    existing.phone_number = "+218911234567"
    existing.save(update_fields=("phone_number",))

    client, csrf = csrf_client()
    state, query = _start_telegram(client=client, csrf=csrf, intent="register", request_phone=True)
    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(
        private_key,
        sub="tg-brand-new-sub",
        nonce=query["nonce"][0],
        extra={"phone_number": "00218 91-123-4567"},
    )

    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        cb_resp = client.get(f"/api/v1/auth/telegram/callback?code=new-code&state={state}")
    assert cb_resp.status_code == 302
    assert "oauth=signup_pending" in cb_resp["Location"]
    assert oauth_pending_signup_cookie_name() in cb_resp.cookies
    assert not User.objects.filter(social_identities__subject="tg-brand-new-sub").exists()

    pending_resp = client.get("/api/v1/auth/oauth/telegram/pending")
    assert pending_resp.status_code == 200
    pending_data = pending_resp.json()
    assert pending_data["pending"] is True
    assert pending_data["username"] == "rami_tg"
    assert pending_data["has_verified_phone"] is True
    assert pending_data["phone_masked"].startswith("+218")

    # Attempting to use existing user's email is rejected cleanly without auto-merge.
    conflict_resp = client.post(
        "/api/v1/auth/oauth/telegram/complete-signup",
        {
            "email": "existing-phone@example.com",
            "full_name": "Rami New",
            "username": "rami_new_user",
            "cohort_id": str(cohort.id),
            "preferred_language": "ar",
            "accept_policies": True,
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert conflict_resp.status_code == 400
    assert not SocialIdentity.objects.filter(user=existing).exists()

    # Completing with a real new email creates an UNVERIFIED user + linked SocialIdentity + OTP.
    complete_resp = client.post(
        "/api/v1/auth/oauth/telegram/complete-signup",
        {
            "email": "rami.new@example.com",
            "full_name": "Rami New",
            "username": "rami_new_user",
            "cohort_id": str(cohort.id),
            "preferred_language": "ar",
            "accept_policies": True,
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert complete_resp.status_code == 201
    assert complete_resp.json()["status"] == "verification_required"

    created_user = User.objects.get(email="rami.new@example.com")
    assert created_user.is_email_verified is False
    assert created_user.phone_number == "+218911234567"
    assert created_user.phone_source == TELEGRAM_PHONE_SOURCE
    assert created_user.phone_verified_at is not None
    identity = SocialIdentity.objects.get(user=created_user, provider="telegram")
    assert identity.subject == "tg-brand-new-sub"
    assert identity.bot_messaging_enabled is False
    assert OneTimeToken.objects.filter(
        user=created_user, kind=OneTimeToken.Kind.EMAIL_VERIFICATION
    ).exists()

    # Pending signup cannot be reused.
    assert OAuthPendingSignup.objects.filter(
        subject="tg-brand-new-sub", used_at__isnull=False
    ).exists()
    reuse_resp = client.get("/api/v1/auth/oauth/telegram/pending")
    assert reuse_resp.status_code == 400


def test_connected_accounts_link_unlink_recent_auth_and_last_method_guard(settings: Any) -> None:
    configure_telegram(settings)
    user = create_user(email="settings-tg@example.com", verified=True)
    client, csrf = csrf_client()
    login_resp = client.post(
        "/api/v1/auth/login",
        {"email": user.email, "password": PASSWORD, "remember_me": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert login_resp.status_code == 200
    csrf = client.get("/api/v1/auth/csrf").cookies["csrftoken"].value

    # Make session stale (>15 min) -> linking is rejected until re-authenticated.
    session = client.session
    session[SESSION_STARTED_AT] = time.time() - 3600
    session.save()
    stale_resp = client.post(
        "/api/v1/account/connected-accounts/telegram/link/start",
        {"preferred_language": "en"},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert stale_resp.status_code == 403

    # Providing current_password satisfies recent authentication and starts link flow.
    link_start = client.post(
        "/api/v1/account/connected-accounts/telegram/link/start",
        {"preferred_language": "en", "current_password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert link_start.status_code == 200
    query = parse_qs(urlparse(link_start.json()["authorization_url"]).query)
    state = query["state"][0]
    nonce = query["nonce"][0]

    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(private_key, sub="tg-linked-settings-1", nonce=nonce)
    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        cb = client.get(f"/api/v1/auth/telegram/callback?code=link-code&state={state}")
    assert cb.status_code == 302
    assert "/settings?" in cb["Location"]
    assert "telegram_link=linked" in cb["Location"]

    # Connected accounts lists Telegram as linked and unlinkable (user also has password).
    connected = client.get("/api/v1/account/connected-accounts")
    assert connected.status_code == 200
    tg_info = connected.json()["providers"]["telegram"]
    assert tg_info["linked"] is True
    assert tg_info["username"] == "rami_tg"
    assert tg_info["can_unlink"] is True

    # If user has NO password and NO passkeys, unlinking Telegram is blocked (last auth method).
    user.set_unusable_password()
    user.save(update_fields=("password",))
    session = client.session
    session["_auth_user_hash"] = user.get_session_auth_hash()
    session.save()
    blocked_unlink = client.delete(
        "/api/v1/account/connected-accounts/telegram",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert blocked_unlink.status_code == 400
    assert blocked_unlink.json()["error"]["code"] == "last_auth_method"

    # Restore password -> unlink succeeds and records audit event.
    user.set_password(PASSWORD)
    user.save(update_fields=("password",))
    session = client.session
    session["_auth_user_hash"] = user.get_session_auth_hash()
    session.save()
    ok_unlink = client.delete(
        "/api/v1/account/connected-accounts/telegram",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert ok_unlink.status_code == 204
    assert not SocialIdentity.objects.filter(user=user, provider="telegram").exists()
    assert AccountSecurityEvent.objects.filter(
        user=user,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_UNLINKED,
        metadata__provider="telegram",
    ).exists()


def test_cross_account_linking_and_duplicate_identity_are_rejected(settings: Any) -> None:
    configure_telegram(settings)
    user_a = create_user(email="user-a-tg@example.com", verified=True)
    user_b = create_user(email="user-b-tg@example.com", verified=True)

    # User A starts link flow.
    client_a, csrf_a = csrf_client()
    client_a.post(
        "/api/v1/auth/login",
        {"email": user_a.email, "password": PASSWORD, "remember_me": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf_a,
    )
    csrf_a = client_a.get("/api/v1/auth/csrf").cookies["csrftoken"].value
    link_start = client_a.post(
        "/api/v1/account/connected-accounts/telegram/link/start",
        {"preferred_language": "en"},
        format="json",
        HTTP_X_CSRFTOKEN=csrf_a,
    )
    query = parse_qs(urlparse(link_start.json()["authorization_url"]).query)
    state = query["state"][0]
    nonce = query["nonce"][0]

    # Log out A and log in B in the SAME browser before callback -> must reject cross-account link!
    client_a.post("/api/v1/auth/logout", HTTP_X_CSRFTOKEN=csrf_a)
    csrf_b = client_a.get("/api/v1/auth/csrf").cookies["csrftoken"].value
    client_a.post(
        "/api/v1/auth/login",
        {"email": user_b.email, "password": PASSWORD, "remember_me": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf_b,
    )

    private_key, public_key = _rsa_keypair()
    token = _sign_telegram_id_token(private_key, sub="tg-cross-sub", nonce=nonce)
    with (
        patch("apps.accounts.oauth._post_form_json", return_value={"id_token": token}),
        patch("apps.accounts.oauth._jwk_client", return_value=_mock_jwk_client(public_key)),
    ):
        cb = client_a.get(f"/api/v1/auth/telegram/callback?code=cross-code&state={state}")
    assert cb.status_code == 302
    assert "telegram_link=error" in cb["Location"]
    assert not SocialIdentity.objects.filter(subject="tg-cross-sub").exists()
    assert AccountSecurityEvent.objects.filter(
        user=user_a,
        event_type=AccountSecurityEvent.EventType.SOCIAL_IDENTITY_LINK_REJECTED,
    ).exists()


def test_e164_phone_normalization_and_open_redirect_prevention(settings: Any) -> None:
    assert normalize_e164_phone("+218 91-123 4567") == "+218911234567"
    assert normalize_e164_phone("00218911234567") == "+218911234567"
    assert normalize_e164_phone("218921112233") == "+218921112233"
    assert normalize_e164_phone("+44 (7700) 900123") == "+447700900123"
    assert normalize_e164_phone("not-a-phone") == ""
    assert normalize_e164_phone("+0123456") == ""

    settings.PUBLIC_APP_URL = "https://staging.lockin.ly/"
    safe_url = oauth_frontend_redirect(
        provider="telegram",
        outcome="error",
        error="https://evil.example",
        path_override="//evil.example",
    )
    parsed = urlparse(safe_url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "staging.lockin.ly"
    assert parsed.path == "/"


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_concurrent_telegram_linking_allows_only_one_owner_on_postgres() -> None:
    user_1 = create_user(email="pg-tg-1@example.com", verified=True)
    user_2 = create_user(email="pg-tg-2@example.com", verified=True)
    shared_profile = ProviderProfile(
        provider=SocialIdentity.Provider.TELEGRAM,
        issuer=TELEGRAM_DEFAULT_ISSUER,
        subject="tg-concurrent-shared-sub",
        email="",
        email_verified=False,
        full_name="Concurrent User",
        is_private_relay=False,
        provider_user_id="777888",
        provider_username="concurrent_tg",
    )

    def attempt(target_user: User) -> str:
        close_old_connections()
        try:
            link_social_identity(user=target_user, profile=shared_profile)
            return "linked"
        except OAuthIdentityAlreadyLinked:
            return "rejected"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(executor.map(attempt, [user_1, user_2]))

    assert sorted(outcomes) == ["linked", "rejected"]
    assert (
        SocialIdentity.objects.filter(
            provider=SocialIdentity.Provider.TELEGRAM,
            subject="tg-concurrent-shared-sub",
        ).count()
        == 1
    )
