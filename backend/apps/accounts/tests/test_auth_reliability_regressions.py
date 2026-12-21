import logging
from datetime import timedelta
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.email_delivery import dispatch_due_account_emails, enqueue_account_email
from apps.accounts.models import AccountEmailDelivery, OneTimeToken, SocialIdentity
from apps.accounts.oauth import (
    _JWK_CLIENTS,
    GOOGLE_JWKS_ENDPOINT,
    _jwk_client,
    oauth_browser_cookie_name,
)
from apps.accounts.services import _token_digest, issue_token
from apps.accounts.tests.helpers import create_user, csrf_client
from apps.operations_integrations.management.commands.run_operations_scheduler import JOBS

pytestmark = pytest.mark.django_db

GOOGLE_SETTINGS = {
    "GOOGLE_OAUTH_CLIENT_ID": "google-client-id.apps.googleusercontent.com",
    "GOOGLE_OAUTH_CLIENT_SECRET": "google-client-secret",
    "GOOGLE_OAUTH_REDIRECT_URI": "https://lock-in.ly/api/v1/auth/oauth/google/callback",
    "PUBLIC_APP_URL": "https://lock-in.ly",
}

APPLE_SETTINGS = {
    "APPLE_OAUTH_SERVICES_ID": "ly.lockin.web",
    "APPLE_OAUTH_TEAM_ID": "TEAM123456",
    "APPLE_OAUTH_KEY_ID": "KEY1234567",
    "APPLE_OAUTH_PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----",
    "APPLE_OAUTH_REDIRECT_URI": "https://lock-in.ly/api/v1/auth/oauth/apple/callback",
    "PUBLIC_APP_URL": "https://lock-in.ly",
}


def _secure_csrf_client() -> tuple[APIClient, str]:
    client = APIClient(enforce_csrf_checks=True)
    response = client.get("/api/v1/auth/csrf", secure=True)
    assert response.status_code == 200
    return client, response.json()["csrf_token"]


@override_settings(DEBUG=False, ALLOWED_HOSTS=["testserver", "lock-in.ly"], **GOOGLE_SETTINGS)
def test_google_oauth_start_uses_samesite_lax_and_no_store_in_production() -> None:
    client, token = _secure_csrf_client()
    response = client.post(
        "/api/v1/auth/oauth/google/start",
        {
            "intent": "login",
            "preferred_language": "ar",
            "remember_me": True,
            "accept_policies": True,
        },
        format="json",
        secure=True,
        HTTP_REFERER="https://testserver/",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    assert response["Pragma"] == "no-cache"
    cookie = response.cookies[oauth_browser_cookie_name()]
    assert cookie["samesite"] == "Lax"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True


@override_settings(DEBUG=False, ALLOWED_HOSTS=["testserver", "lock-in.ly"], **APPLE_SETTINGS)
def test_apple_oauth_start_preserves_samesite_none_for_form_post_in_production() -> None:
    client, token = _secure_csrf_client()
    response = client.post(
        "/api/v1/auth/oauth/apple/start",
        {
            "intent": "login",
            "preferred_language": "en",
            "remember_me": False,
            "accept_policies": True,
        },
        format="json",
        secure=True,
        HTTP_REFERER="https://testserver/",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    cookie = response.cookies[oauth_browser_cookie_name()]
    assert cookie["samesite"] == "None"
    assert cookie["secure"] is True


@override_settings(**GOOGLE_SETTINGS)
def test_google_oauth_callback_sets_no_store_clears_cookie_and_logs_without_secrets(
    caplog: pytest.LogCaptureFixture,
) -> None:
    client, token = csrf_client()
    start = client.post(
        "/api/v1/auth/oauth/google/start",
        {
            "intent": "login",
            "preferred_language": "ar",
            "remember_me": True,
            "accept_policies": True,
        },
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert start.status_code == 200
    state = parse_qs(urlsplit(start.data["authorization_url"]).query)["state"][0]

    # Simulate missing browser-binding cookie (e.g. cross-browser hand-off).
    client.cookies.pop(oauth_browser_cookie_name(), None)
    with caplog.at_level(logging.WARNING, logger="lockin.auth"):
        callback = client.get(
            "/api/v1/auth/oauth/google/callback",
            {"state": state, "code": "fake-auth-code"},
        )
    assert callback.status_code == 302
    assert "oauth_error=flow_invalid" in callback["Location"]
    assert "no-store" in callback["Cache-Control"]
    assert callback["Pragma"] == "no-cache"
    deleted_cookie = callback.cookies[oauth_browser_cookie_name()]
    assert deleted_cookie.value == ""
    assert deleted_cookie["max-age"] == 0

    records = [r for r in caplog.records if getattr(r, "event", "") == "oauth.callback.failed"]
    assert records
    assert getattr(records[-1], "error_code", "") == "flow_invalid"
    assert getattr(records[-1], "has_browser_cookie", True) is False
    # Never log OAuth state or authorization codes.
    assert state not in caplog.text
    assert "fake-auth-code" not in caplog.text


@override_settings(
    ACCOUNT_SENSITIVE_SOURCE_REQUEST_LIMIT=2,
    ACCOUNT_OAUTH_START_SOURCE_LIMIT=5,
    ACCOUNT_OAUTH_START_WINDOW_SECONDS=900,
    **GOOGLE_SETTINGS,
)
def test_oauth_callback_uses_oauth_source_limit_instead_of_lower_sensitive_limit() -> None:
    client = APIClient()
    # 3 callbacks exceed ACCOUNT_SENSITIVE_SOURCE_REQUEST_LIMIT=2,
    # but stay within ACCOUNT_OAUTH_START_SOURCE_LIMIT=5.
    for _ in range(3):
        response = client.get("/api/v1/auth/oauth/google/callback", {})
        assert response.status_code == 302
        assert "oauth_error=flow_invalid" in response["Location"]
        assert "oauth_error=rate_limited" not in response["Location"]

    # Exhaust remaining 2 slots, then the 6th hits rate_limited.
    for _ in range(2):
        client.get("/api/v1/auth/oauth/google/callback", {})
    limited = client.get("/api/v1/auth/oauth/google/callback", {})
    assert limited.status_code == 302
    assert "oauth_error=rate_limited" in limited["Location"]


def test_jwk_client_reuses_cached_instance_per_endpoint_and_timeout() -> None:
    _JWK_CLIENTS.clear()
    fake_cls = MagicMock(side_effect=lambda *args, **kwargs: MagicMock())
    with patch("apps.accounts.oauth.jwt.PyJWKClient", fake_cls):
        first = _jwk_client(GOOGLE_JWKS_ENDPOINT)
        second = _jwk_client(GOOGLE_JWKS_ENDPOINT)
    assert first is second
    assert fake_cls.call_count == 1


def test_dispatch_due_account_emails_reuses_connection_and_recovers_after_error() -> None:
    user1 = create_user(email="batch1@example.com")
    user2 = create_user(email="batch2@example.com")
    user3 = create_user(email="batch3@example.com")
    for user in (user1, user2, user3):
        issued = issue_token(
            user=user, kind=OneTimeToken.Kind.PASSWORD_RESET, lifetime=timedelta(hours=1)
        )
        enqueue_account_email(
            user=user,
            token=OneTimeToken.objects.get(token_digest=_token_digest(issued.raw_token)),
            subject="Reset password",
            body="Reset link",
        )

    connections_created: list[MagicMock] = []

    def make_connection(*args, **kwargs) -> MagicMock:
        conn = MagicMock()
        connections_created.append(conn)
        return conn

    seen_connections: list[object] = []

    def fake_send(*args, **kwargs) -> int:
        seen_connections.append(kwargs.get("connection"))
        if len(seen_connections) == 2:
            raise TimeoutError("SMTP timed out")
        return 1

    with (
        patch("apps.accounts.email_delivery.get_connection", side_effect=make_connection),
        patch("apps.accounts.email_delivery.send_mail", side_effect=fake_send),
    ):
        delivered = dispatch_due_account_emails(limit=10)

    assert delivered == 2
    # First two deliveries shared connection[0]; after TimeoutError on #2,
    # connection[0] was closed and connection[1] served #3.
    assert len(connections_created) == 2
    assert seen_connections[0] is connections_created[0]
    assert seen_connections[1] is connections_created[0]
    assert seen_connections[2] is connections_created[1]
    assert connections_created[0].close.called
    assert connections_created[1].close.called
    assert AccountEmailDelivery.objects.filter(status=AccountEmailDelivery.Status.SENT).count() == 2
    assert (
        AccountEmailDelivery.objects.filter(status=AccountEmailDelivery.Status.PENDING).count() == 1
    )


def test_operations_scheduler_dispatches_account_emails_promptly() -> None:
    email_job = next(job for job in JOBS if job.code == "account_email_delivery")
    assert email_job.default_interval_seconds <= 15
    assert email_job.min_interval_seconds <= 10


@override_settings(DEBUG=False, ALLOWED_HOSTS=["testserver", "lock-in.ly"], **GOOGLE_SETTINGS)
def test_account_deletion_google_start_uses_samesite_lax_and_no_store() -> None:
    user = create_user(email="delete-google@example.com")
    user.set_unusable_password()
    user.email_verified_at = timezone.now()
    user.save(update_fields=("password", "email_verified_at"))
    SocialIdentity.objects.create(
        user=user,
        provider=SocialIdentity.Provider.GOOGLE,
        subject="google-sub-del-1",
        provider_email=user.email,
        email_verified=True,
    )
    client, token = _secure_csrf_client()
    client.force_authenticate(user=user)
    response = client.post(
        "/api/v1/account/deletion/google/request",
        {},
        format="json",
        secure=True,
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200
    assert "no-store" in response["Cache-Control"]
    cookie = response.cookies[oauth_browser_cookie_name()]
    assert cookie["samesite"] == "Lax"
    assert cookie["secure"] is True


def test_dispatch_account_emails_command_runs_cleanly_with_empty_queue() -> None:
    call_command("dispatch_account_emails")
