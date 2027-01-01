from __future__ import annotations

import json

import pytest
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AccountSession, MobileSessionToken, User
from apps.accounts.services import invalidate_sessions


def _create_verified_student(email: str = "android.student@example.com") -> User:
    user = User.objects.create_user(
        email=email,
        password="StrongPassword!123",
        full_name="Android Student",
        username="androidstudent",
        email_verified_at=timezone.now(),
    )
    return user


@pytest.mark.django_db
def test_mobile_login_refresh_session_list_and_logout_lifecycle() -> None:
    user = _create_verified_student()
    client = APIClient()

    # 1. Login without cookies or CSRF using dedicated mobile endpoint
    login_resp = client.post(
        "/api/v1/auth/mobile/login",
        {
            "email": user.email,
            "password": "StrongPassword!123",
            "remember_me": True,
            "platform": "android",
            "device_name": "Pixel 8",
            "app_version": "0.1.7",
        },
        format="json",
    )
    assert login_resp.status_code == 200, login_resp.content
    payload = login_resp.json()
    assert payload["token_type"] == "Bearer"
    assert payload["access_token"].startswith("lka_")
    assert payload["refresh_token"].startswith("lkr_")
    assert payload["user"]["email"] == user.email

    # Raw tokens must never be stored in DB
    token_row = MobileSessionToken.objects.get(user=user)
    assert token_row.access_token_hash != payload["access_token"]
    assert token_row.refresh_token_hash != payload["refresh_token"]
    assert token_row.account_session.device_label == "Lock-in Android · Pixel 8"

    # 2. Authenticate via Authorization: Bearer
    session_resp = client.get(
        "/api/v1/auth/session",
        HTTP_AUTHORIZATION=f"Bearer {payload['access_token']}",
    )
    assert session_resp.status_code == 200
    assert session_resp.json()["user"]["email"] == user.email

    # 3. Authenticate via X-Lockin-Mobile-Token fallback (Staging Basic Auth parity)
    staging_resp = client.get(
        "/api/v1/auth/session",
        HTTP_X_LOCKIN_MOBILE_TOKEN=payload["access_token"],
    )
    assert staging_resp.status_code == 200

    # 4. Device appears as current session in Settings -> Devices
    devices_resp = client.get(
        "/api/v1/account/sessions",
        HTTP_AUTHORIZATION=f"Bearer {payload['access_token']}",
    )
    assert devices_resp.status_code == 200
    sessions = devices_resp.json()["sessions"]
    assert len(sessions) == 1
    assert sessions[0]["is_current"] is True

    # 5. Atomic refresh rotates both tokens and invalidates the previous pair
    refresh_resp = client.post(
        "/api/v1/auth/mobile/refresh",
        {"refresh_token": payload["refresh_token"]},
        format="json",
    )
    assert refresh_resp.status_code == 200
    rotated = refresh_resp.json()
    assert rotated["access_token"] != payload["access_token"]
    assert rotated["refresh_token"] != payload["refresh_token"]

    old_access_resp = client.get(
        "/api/v1/auth/session",
        HTTP_AUTHORIZATION=f"Bearer {payload['access_token']}",
    )
    assert old_access_resp.status_code == 401

    old_refresh_resp = client.post(
        "/api/v1/auth/mobile/refresh",
        {"refresh_token": payload["refresh_token"]},
        format="json",
    )
    assert old_refresh_resp.status_code == 401

    # 6. Logout revokes MobileSessionToken and deletes AccountSession
    logout_resp = client.post(
        "/api/v1/auth/mobile/logout",
        HTTP_AUTHORIZATION=f"Bearer {rotated['access_token']}",
    )
    assert logout_resp.status_code == 204
    assert not MobileSessionToken.objects.filter(user=user).exists()
    assert not AccountSession.objects.filter(user=user).exists()


@pytest.mark.django_db
def test_invalidate_sessions_cascades_mobile_tokens() -> None:
    user = _create_verified_student("cascade@example.com")
    client = APIClient()
    login_resp = client.post(
        "/api/v1/auth/mobile/login",
        {"email": user.email, "password": "StrongPassword!123"},
        format="json",
    )
    assert login_resp.status_code == 200
    access_token = login_resp.json()["access_token"]

    invalidate_sessions(user=user)
    assert not MobileSessionToken.objects.filter(user=user).exists()
    resp = client.get("/api/v1/auth/session", HTTP_AUTHORIZATION=f"Bearer {access_token}")
    assert resp.status_code == 401


@pytest.mark.django_db
def test_mobile_cors_middleware_allowlist() -> None:
    client = APIClient()
    allowed_resp = client.options(
        "/api/v1/client/config",
        HTTP_ORIGIN="https://localhost",
    )
    assert allowed_resp.status_code == 204
    assert allowed_resp.headers["Access-Control-Allow-Origin"] == "https://localhost"
    assert "X-Lockin-Mobile-Token" in allowed_resp.headers["Access-Control-Allow-Headers"]

    blocked_resp = client.get(
        "/api/v1/client/config",
        HTTP_ORIGIN="https://evil.example.com",
    )
    assert blocked_resp.status_code == 200
    assert "Access-Control-Allow-Origin" not in blocked_resp.headers


@pytest.mark.django_db
@override_settings(
    ANDROID_APP_PACKAGE_NAME="ly.lockin.app",
    ANDROID_APP_SHA256_CERT_FINGERPRINTS=["AA:BB:CC:DD"],
)
def test_assetlinks_public_legal_and_client_config_endpoints() -> None:
    client = APIClient()

    assetlinks = client.get("/.well-known/assetlinks.json")
    assert assetlinks.status_code == 200
    body = json.loads(assetlinks.content)
    assert len(body) == 1
    assert body[0]["target"]["package_name"] == "ly.lockin.app"
    assert "delegate_permission/common.get_login_creds" in body[0]["relation"]

    privacy_ar = client.get("/privacy/")
    assert privacy_ar.status_code == 200
    assert "text/html" in privacy_ar.headers["Content-Type"]
    assert "/delete-account/" in privacy_ar.content.decode("utf-8")

    privacy_en = client.get("/en/privacy/")
    assert privacy_en.status_code == 200
    assert "Privacy Policy" in privacy_en.content.decode("utf-8")

    terms = client.get("/terms/")
    assert terms.status_code == 200

    deletion = client.get("/delete-account/")
    assert deletion.status_code == 200
    assert "csrfmiddlewaretoken" in deletion.content.decode("utf-8")

    cfg = client.get("/api/v1/client/config?platform=android")
    assert cfg.status_code == 200
    cfg_json = cfg.json()
    assert cfg_json["platform"] == "android"
    assert cfg_json["min_version_code"] >= 1
    assert cfg_json["privacy_url"] == "/privacy/"
    assert cfg_json["account_deletion_url"] == "/delete-account/"


@pytest.mark.django_db
def test_play_mobile_session_blocks_financial_routes_and_preserves_educational_session() -> None:
    user = _create_verified_student()
    client = APIClient()
    response = client.post(
        "/api/v1/auth/mobile/login",
        {
            "email": user.email,
            "password": "StrongPassword!123",
            "platform": "android",
            "app_version": "0.1.7-play",
        },
        format="json",
    )
    assert response.status_code == 200, response.content
    payload = response.json()
    headers = {"HTTP_AUTHORIZATION": f"Bearer {payload['access_token']}"}
    assert client.get("/api/v1/auth/session", **headers).status_code == 200
    for path in (
        "/payments/intents",
        "/payments/manual-libyana",
        "/refund-requests",
        "/payments/lockin-codes/redeem",
        "/subscriptions/current/cancel",
    ):
        result = client.post("/api/v1" + path, {}, format="json", **headers)
        assert result.status_code == 403, result.content
    for path in ("/wallet/summary", "/catalog/products"):
        assert client.get("/api/v1" + path, **headers).status_code == 403

    refreshed = client.post(
        "/api/v1/auth/mobile/refresh",
        {"refresh_token": payload["refresh_token"]},
        format="json",
        HTTP_X_LOCKIN_APP_VERSION="0.1.7",
    )
    assert refreshed.status_code == 200, refreshed.content
    assert MobileSessionToken.objects.get(user=user).app_version == "0.1.7-play"
    result = client.post(
        "/api/v1/payments/manual-libyana",
        {},
        format="json",
        HTTP_AUTHORIZATION=f"Bearer {refreshed.json()['access_token']}",
    )
    assert result.status_code == 403, result.content
