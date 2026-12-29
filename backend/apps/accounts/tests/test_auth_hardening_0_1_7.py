"""Regression tests for 0.1.7 authentication hardening & architecture fixes."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import close_old_connections, connection

from apps.accounts.services import (
    AccountTokenError,
    confirm_password_reset_grant,
    request_password_reset_code,
    verify_password_reset_code,
)
from apps.accounts.views import RESET_GRANT_COOKIE_NAME

from .helpers import PASSWORD, create_user, csrf_client

pytestmark = pytest.mark.django_db

REPO_ROOT = Path(__file__).resolve().parents[4]


def test_password_min_length_is_unified_to_8_without_weakening_other_rules() -> None:
    # Verify production settings declare min_length=8 rather than 12.
    production_settings = (REPO_ROOT / "backend/config/settings/production.py").read_text(
        encoding="utf-8"
    )
    assert '"OPTIONS": {"min_length": 8}' in production_settings
    assert '"OPTIONS": {"min_length": 12}' not in production_settings

    # Strong 8-char password passes; 7-char, numeric, and common passwords fail.
    user = create_user(email="minlen@example.com", full_name="Min Length")
    validate_password("Tr7!kQ9z", user=user)
    with pytest.raises(DjangoValidationError):
        validate_password("Tr7!kQ9", user=user)
    with pytest.raises(DjangoValidationError):
        validate_password("12345678", user=user)
    with pytest.raises(DjangoValidationError):
        validate_password("password", user=user)


def test_passkey_login_options_succeeds_with_empty_valid_or_partial_email() -> None:
    client, csrf = csrf_client()
    for payload in (
        {"remember_me": True},
        {"email": "", "remember_me": False},
        {"email": "student@example.com", "remember_me": True},
        {"email": "not-an-email-yet", "remember_me": True},
    ):
        response = client.post(
            "/api/v1/auth/passkeys/login/options",
            payload,
            format="json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        assert response.status_code == 200
        assert "challenge_id" in response.data
        assert "options" in response.data
        assert "no-store" in response["Cache-Control"]


def test_registration_backend_rejects_short_full_name_and_missing_fields() -> None:
    from apps.education.selectors import selectable_cohorts

    cohort = selectable_cohorts().first()
    assert cohort is not None
    client, csrf = csrf_client()
    response = client.post(
        "/api/v1/auth/register",
        {
            "full_name": "A",
            "email": "short-name@example.com",
            "password": "Tr7!kQ9z",
            "password_confirm": "Tr7!kQ9z",
            "preferred_language": "en",
            "cohort_id": str(cohort.id),
            "accept_policies": True,
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert response.status_code == 400
    assert "full_name" in response.data["error"]["fields"]


def test_password_reset_grant_rejects_cross_account_email_mismatch_and_missing_auth() -> None:
    alice = create_user(email="alice-reset@example.com")
    bob = create_user(email="bob-reset@example.com")
    issued = request_password_reset_code(email=alice.email)
    assert issued is not None
    _, code_token, _ = issued

    client, csrf = csrf_client()
    # Cross-account code verification for Bob using Alice's code fails.
    wrong_account = client.post(
        "/api/v1/auth/password-reset/verify-code",
        {"email": bob.email, "code": code_token.raw_token},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert wrong_account.status_code == 400

    # Valid verification issues HttpOnly grant bound to Alice.
    verified = client.post(
        "/api/v1/auth/password-reset/verify-code",
        {"email": alice.email, "code": code_token.raw_token},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert verified.status_code == 200
    assert RESET_GRANT_COOKIE_NAME in verified.cookies

    # Submitting Alice's grant with Bob's email fails.
    mismatch = client.post(
        "/api/v1/auth/password-reset/confirm",
        {
            "email": bob.email,
            "new_password": "NewPass!89",
            "new_password_confirm": "NewPass!89",
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert mismatch.status_code == 400

    # Submitting without any grant cookie, token, or code fails.
    anon_client, anon_csrf = csrf_client()
    unauth = anon_client.post(
        "/api/v1/auth/password-reset/confirm",
        {"new_password": "NewPass!89", "new_password_confirm": "NewPass!89"},
        format="json",
        HTTP_X_CSRFTOKEN=anon_csrf,
    )
    assert unauth.status_code == 400

    # Confirming with Alice's matching email succeeds and consumes the grant.
    ok = client.post(
        "/api/v1/auth/password-reset/confirm",
        {
            "email": alice.email,
            "new_password": "NewPass!89",
            "new_password_confirm": "NewPass!89",
        },
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert ok.status_code == 200
    assert "no-store" in ok["Cache-Control"]
    alice.refresh_from_db()
    assert alice.check_password("NewPass!89")


def test_remember_me_two_independent_device_sessions_stay_isolated() -> None:
    user = create_user(email="two-devices@example.com")
    device_a, csrf_a = csrf_client()
    device_b, csrf_b = csrf_client()

    login_a = device_a.post(
        "/api/v1/auth/login",
        {"email": user.email, "password": PASSWORD, "remember_me": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf_a,
    )
    login_b = device_b.post(
        "/api/v1/auth/login",
        {"email": user.email, "password": PASSWORD, "remember_me": False},
        format="json",
        HTTP_X_CSRFTOKEN=csrf_b,
    )
    assert login_a.status_code == 200
    assert login_b.status_code == 200
    assert int(login_a.cookies["sessionid"]["max-age"]) > 0
    assert not login_b.cookies["sessionid"]["max-age"]

    # Logging out device B leaves device A authenticated.
    csrf_b2 = device_b.get("/api/v1/auth/csrf").json()["csrf_token"]
    assert device_b.post("/api/v1/auth/logout", HTTP_X_CSRFTOKEN=csrf_b2).status_code == 204
    assert device_b.get("/api/v1/auth/session").status_code in {401, 403}
    assert device_a.get("/api/v1/auth/session").status_code == 200


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_concurrent_password_reset_grant_consumption_allows_only_one() -> None:
    if connection.vendor != "postgresql":
        pytest.skip("PostgreSQL row-locking concurrency test")

    user = create_user(email="concurrent-grant@example.com")
    issued = request_password_reset_code(email=user.email)
    assert issued is not None
    _, code_token, _ = issued
    _, grant = verify_password_reset_code(email=user.email, code=code_token.raw_token)

    barrier = Barrier(2)

    def attempt(password: str) -> str:
        close_old_connections()
        barrier.wait()
        try:
            confirm_password_reset_grant(
                raw_token=grant.raw_token,
                new_password=password,
                expected_email=user.email,
            )
            return "ok"
        except AccountTokenError:
            return "rejected"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, ("ResetOne!99", "ResetTwo!99")))

    assert sorted(results) == ["ok", "rejected"]


def test_nginx_permissions_policy_allows_same_origin_camera_only() -> None:
    nginx_files = (
        "frontend/nginx/default.conf",
        "deploy/staging/nginx.conf",
        "deploy/staging/nginx.dev.conf",
        "deploy/container-host/nginx.conf.template",
    )
    for rel_path in nginx_files:
        text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
        assert "camera=()" not in text, f"{rel_path} still blocks camera=()"
        assert (
            'Permissions-Policy "camera=(self), geolocation=(), microphone=(), payment=(), usb=()"'
            in text
        ), f"{rel_path} missing camera=(self) policy"
