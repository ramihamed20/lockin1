"""Regression and security tests for the 0.1.7 authentication & pre-login upgrade."""

from io import StringIO
from unittest.mock import patch

import pytest
from django.conf import settings
from django.core import mail
from django.core.management import call_command
from django.test import override_settings
from rest_framework.test import APIClient

from apps.accounts.email_delivery import (
    classify_delivery_failure,
    dispatch_due_account_emails,
    is_permanent_failure,
)
from apps.accounts.email_templates import password_reset_code_email, verification_code_email
from apps.accounts.middleware import SESSION_REMEMBER
from apps.accounts.models import OneTimeToken, User, UserPasskey
from apps.accounts.services import issue_verification_code, normalize_otp_digits
from apps.accounts.tests.helpers import create_user

pytestmark = pytest.mark.django_db


def test_email_delivery_interval_and_nat_rate_limits_defaults() -> None:
    assert settings.ACCOUNT_EMAIL_DELIVERY_INTERVAL_SECONDS == 10
    assert settings.ACCOUNT_LOGIN_ATTEMPT_LIMIT == 5
    assert settings.ACCOUNT_LOGIN_SOURCE_ATTEMPT_LIMIT >= 100
    assert settings.ACCOUNT_SENSITIVE_SOURCE_REQUEST_LIMIT >= 100


def test_localized_multipart_email_templates_place_otp_in_subject_and_body() -> None:
    ar_verify = verification_code_email(code="482913", language="ar")
    assert "482913" in ar_verify.subject
    assert "482913" in ar_verify.text_body.splitlines()[0]
    assert 'dir="rtl"' in ar_verify.html_body
    assert "482913" in ar_verify.html_body

    en_reset = password_reset_code_email(
        code="913482", link="https://lockin.ly/#/reset-password?token=abc", language="en"
    )
    assert "913482" in en_reset.subject
    assert "913482" in en_reset.text_body.splitlines()[0]
    assert "https://lockin.ly/#/reset-password?token=abc" in en_reset.html_body


def test_quota_5_4_5_is_retried_while_hard_bounce_is_permanent() -> None:
    import smtplib

    quota_err = smtplib.SMTPResponseException(550, b"5.4.5 Daily user sending limit exceeded")
    assert is_permanent_failure(quota_err) is False
    assert classify_delivery_failure(quota_err) == "quota_exceeded"

    bounce_err = smtplib.SMTPRecipientsRefused({"bad@example.com": (550, b"5.1.1 User unknown")})
    assert is_permanent_failure(bounce_err) is True
    assert classify_delivery_failure(bounce_err) == "hard_bounce"


def test_verify_email_accepts_arabic_digits_and_sets_persistent_session() -> None:
    user = create_user(
        email="arabic-otp@example.com",
        verified=False,
        preferred_language=User.Language.ARABIC,
    )
    issued = issue_verification_code(user=user)
    arabic_code = issued.raw_token.translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))

    client = APIClient()
    response = client.post(
        "/api/v1/auth/verify-email",
        {"email": user.email, "code": arabic_code},
        format="json",
    )
    assert response.status_code == 200
    assert response.json()["user"]["email"] == user.email
    assert client.session.get(SESSION_REMEMBER) is True


def test_in_app_password_reset_otp_accepts_arabic_digits_and_signs_in() -> None:
    user = create_user(
        email="reset-otp@example.com",
        preferred_language=User.Language.ARABIC,
    )
    client = APIClient()
    req = client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
    assert req.status_code == 200
    assert req.json()["mode"] == "code"

    assert dispatch_due_account_emails() == 1
    assert len(mail.outbox) == 1
    sent = mail.outbox[0]
    assert sent.alternatives  # HTML multipart present
    code = sent.subject.split()[0]
    assert len(code) == 6 and code.isdigit()

    arabic_code = code.translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
    confirm = client.post(
        "/api/v1/auth/password-reset/confirm",
        {
            "email": user.email,
            "code": arabic_code,
            "new_password": "NewStrongPassword!2026",
            "new_password_confirm": "NewStrongPassword!2026",
        },
        format="json",
    )
    assert confirm.status_code == 200
    assert confirm.json()["status"] == "password_reset"
    assert confirm.json()["user"]["email"] == user.email
    user.refresh_from_db()
    assert user.check_password("NewStrongPassword!2026")
    assert not OneTimeToken.objects.filter(user=user, used_at__isnull=True).exists()


def test_oauth_provider_status_exposes_google_client_id_and_passkeys_with_apple_disabled() -> None:
    client = APIClient()
    with override_settings(
        GOOGLE_OAUTH_CLIENT_ID="test-google-client.apps.googleusercontent.com",
        GOOGLE_OAUTH_CLIENT_SECRET="secret",
        GOOGLE_OAUTH_REDIRECT_URI="https://lockin.ly/api/v1/auth/oauth/google/callback",
        APPLE_OAUTH_SERVICES_ID="",
    ):
        response = client.get("/api/v1/auth/oauth/providers")
    assert response.status_code == 200
    payload = response.json()
    assert payload["providers"]["google"] is True
    assert payload["providers"]["apple"] is False
    assert payload["google_client_id"] == "test-google-client.apps.googleusercontent.com"
    assert payload["passkeys"] is True


def test_google_onetap_blocks_non_google_managed_email_with_distinct_code() -> None:
    client = APIClient()
    claims = {
        "sub": "google-sub-external-1",
        "email": "student@yahoo.com",
        "email_verified": True,
        "name": "External Student",
        "hd": "",
    }
    with (
        override_settings(
            GOOGLE_OAUTH_CLIENT_ID="test-google-client.apps.googleusercontent.com",
            GOOGLE_OAUTH_CLIENT_SECRET="secret",
            GOOGLE_OAUTH_REDIRECT_URI="https://lockin.ly/api/v1/auth/oauth/google/callback",
        ),
        patch("apps.accounts.oauth._jwk_client") as mock_jwk,
        patch("apps.accounts.oauth.jwt.decode", return_value=claims),
    ):
        mock_jwk.return_value.get_signing_key_from_jwt.return_value.key = "fake-key"
        response = client.post(
            "/api/v1/auth/oauth/google/onetap",
            {
                "credential": "fake.jwt.token",
                "preferred_language": "ar",
                "remember_me": True,
                "accept_policies": True,
            },
            format="json",
        )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "google_managed_email_required"


def test_passkey_options_and_list_endpoints_enforce_auth_and_return_challenges() -> None:
    user = create_user(email="passkey-student@example.com")
    anon = APIClient()
    # Anonymous cannot list or register passkeys
    assert anon.get("/api/v1/account/passkeys").status_code in {401, 403}
    assert anon.post(
        "/api/v1/account/passkeys/register/options", {}, format="json"
    ).status_code in {
        401,
        403,
    }
    # Anonymous CAN request authentication options (Conditional UI)
    login_opts = anon.post("/api/v1/auth/passkeys/login/options", {}, format="json")
    assert login_opts.status_code == 200
    assert "challenge_id" in login_opts.json()
    assert "challenge" in login_opts.json()["options"]

    authed = APIClient()
    authed.force_authenticate(user=user)
    reg_opts = authed.post("/api/v1/account/passkeys/register/options", {}, format="json")
    assert reg_opts.status_code == 200
    assert "challenge_id" in reg_opts.json()
    assert reg_opts.json()["options"]["rp"]["name"] == "Lock-in"

    listed = authed.get("/api/v1/account/passkeys")
    assert listed.status_code == 200
    assert listed.json()["passkeys"] == []
    assert UserPasskey.objects.count() == 0

    # Even when a passkey exists for an email, unauthenticated login options
    # must never populate allowCredentials (prevents account/passkey enumeration).
    UserPasskey.objects.create(
        user=user,
        webauthn_user_handle="dXNlcmhhbmRsZQ",
        credential_id="Y3JlZGVudGlhbGlk",
        public_key="cHVibGlja2V5",
        device_label="iPhone Passkey",
    )
    probe = anon.post(
        "/api/v1/auth/passkeys/login/options",
        {"email": user.email},
        format="json",
    )
    assert probe.status_code == 200
    assert not probe.json()["options"].get("allowCredentials")


def test_account_email_status_reports_dispatch_interval() -> None:
    output = StringIO()
    call_command("account_email_status", stdout=output)
    assert "dispatch interval (seconds)" in output.getvalue()
    assert normalize_otp_digits("١٢٣٤٥٦") == "123456"
