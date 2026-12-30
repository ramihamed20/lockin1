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


def test_account_email_status_check_dns_reports_spf_dkim_dmarc_and_missing_records() -> None:
    from types import SimpleNamespace

    def fake_run_ok(cmd: list[str], **_kwargs: object) -> SimpleNamespace:
        record_type, host = cmd[-2], cmd[-1]
        if record_type == "TXT" and host == "lockin.ly":
            return SimpleNamespace(stdout='"v=spf1 include:_spf.mx.cloudflare.net ~all"\n')
        if record_type == "TXT" and host == "send.lockin.ly":
            return SimpleNamespace(stdout='"v=spf1 include:amazonses.com ~all"\n')
        if record_type == "TXT" and host == "_dmarc.lockin.ly":
            return SimpleNamespace(stdout='"v=DMARC1; p=none"\n')
        if record_type == "TXT" and host == "resend._domainkey.lockin.ly":
            return SimpleNamespace(stdout='"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC"\n')
        if record_type == "MX" and host == "lockin.ly":
            return SimpleNamespace(stdout="10 mx.lockin.ly.\n")
        return SimpleNamespace(stdout="")

    with (
        override_settings(
            DEFAULT_FROM_EMAIL="Lock-in <no-reply@lockin.ly>",
            ACCOUNT_EMAIL_DELIVERY_INTERVAL_SECONDS=45,
        ),
        patch("shutil.which", return_value="/usr/bin/dig"),
        patch("subprocess.run", side_effect=fake_run_ok),
    ):
        out = StringIO()
        call_command("account_email_status", "--check-dns", stdout=out)
        text = out.getvalue()
        assert "Return-Path SPF (send.*)" in text
        assert "resend" in text
        assert "v=DMARC1" in text
        assert "delays 10-minute OTP emails" in text

    with (
        override_settings(DEFAULT_FROM_EMAIL="no-reply@lockin.ly"),
        patch("shutil.which", return_value="/usr/bin/dig"),
        patch("subprocess.run", return_value=SimpleNamespace(stdout="")),
    ):
        out = StringIO()
        call_command("account_email_status", "--check-dns", stdout=out)
        text = out.getvalue()
        assert "Missing v=spf1" in text
        assert "Missing v=DMARC1" in text
        assert "No standard DKIM selector detected" in text

    with (
        override_settings(DEFAULT_FROM_EMAIL="no-reply@lockin.ly"),
        patch("shutil.which", return_value=None),
    ):
        out = StringIO()
        call_command("account_email_status", "--check-dns", stdout=out)
        assert "`dig` is not installed" in out.getvalue()

    with override_settings(DEFAULT_FROM_EMAIL="no-reply@example.com"):
        out = StringIO()
        call_command("account_email_status", "--check-dns", stdout=out)
        assert "not a public domain" in out.getvalue()


def test_all_email_templates_render_arabic_and_english_multipart() -> None:
    from apps.accounts.email_templates import (
        email_change_email,
        existing_account_notice_email,
    )

    for lang in ("ar", "en"):
        v = verification_code_email(code="123456", language=lang)
        assert "123456" in v.subject and "123456" in v.html_body
        r = password_reset_code_email(
            code="654321", link="https://lockin.ly/#/reset-password?token=t", language=lang
        )
        assert "654321" in r.subject and "reset-password" in r.html_body
        e = existing_account_notice_email(
            link="https://lockin.ly/#/reset-password?token=t", language=lang
        )
        assert "reset-password" in e.text_body and "reset-password" in e.html_body
        c = email_change_email(link="https://lockin.ly/#/confirm-email?token=t", language=lang)
        assert "confirm-email" in c.text_body and "confirm-email" in c.html_body


def test_passkey_full_registration_authentication_and_removal_lifecycle() -> None:
    from datetime import timedelta
    from types import SimpleNamespace

    from django.test import RequestFactory
    from django.utils import timezone
    from webauthn.helpers import bytes_to_base64url
    from webauthn.helpers.exceptions import WebAuthnException

    from apps.accounts.models import WebAuthnChallenge
    from apps.accounts.passkeys import (
        _default_device_label,
        webauthn_allowed_origins,
        webauthn_rp_id,
    )

    rf = RequestFactory()
    for ua, expected in (
        ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", "iPhone Passkey"),
        ("Mozilla/5.0 (iPad; CPU OS 18_0)", "iPad Passkey"),
        ("Mozilla/5.0 (Linux; Android 15)", "Android Passkey"),
        ("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "Mac Passkey"),
        ("Mozilla/5.0 (Windows NT 10.0)", "Windows Passkey"),
        ("CustomAgent/1.0", "Device Passkey"),
    ):
        req = rf.get("/", HTTP_USER_AGENT=ua)
        assert _default_device_label(req) == expected

    with override_settings(
        WEBAUTHN_RP_ID="lockin.ly", WEBAUTHN_ALLOWED_ORIGINS=["https://lockin.ly"]
    ):
        assert webauthn_rp_id() == "lockin.ly"
        assert "https://lockin.ly" in webauthn_allowed_origins()
    with override_settings(WEBAUTHN_RP_ID="", PUBLIC_APP_URL="", WEBAUTHN_ALLOWED_ORIGINS=[]):
        req = rf.get("/", HTTP_HOST="localhost")
        assert webauthn_rp_id(req) == "localhost"
        assert webauthn_allowed_origins(req) == ["http://localhost"]
        assert webauthn_rp_id() == "localhost"

    user = create_user(email="pk-lifecycle@example.com")
    authed = APIClient()
    authed.force_authenticate(user=user)

    reg_opts = authed.post("/api/v1/account/passkeys/register/options", {}, format="json")
    assert reg_opts.status_code == 200
    challenge_id = reg_opts.json()["challenge_id"]

    cred_id_bytes = b"cred-id-1234567890"
    cred_id_b64 = bytes_to_base64url(cred_id_bytes)
    fake_reg = SimpleNamespace(
        credential_id=cred_id_bytes,
        credential_public_key=b"pub-key-bytes",
        sign_count=1,
        credential_backed_up=True,
        credential_device_type="multiDevice",
    )
    with patch("apps.accounts.passkeys.verify_registration_response", return_value=fake_reg):
        reg_done = authed.post(
            "/api/v1/account/passkeys/register/verify",
            {
                "challenge_id": challenge_id,
                "device_label": "My iPhone",
                "credential": {"id": cred_id_b64, "response": {"transports": ["internal"]}},
            },
            format="json",
        )
    assert reg_done.status_code == 201
    passkey_id = reg_done.json()["passkey"]["id"]
    assert reg_done.json()["passkey"]["device_label"] == "My iPhone"

    # Reusing a spent challenge fails with 400
    replay = authed.post(
        "/api/v1/account/passkeys/register/verify",
        {"challenge_id": challenge_id, "credential": {"id": cred_id_b64}},
        format="json",
    )
    assert replay.status_code == 400

    # Duplicate credential fails cleanly
    reg_opts2 = authed.post("/api/v1/account/passkeys/register/options", {}, format="json")
    with patch("apps.accounts.passkeys.verify_registration_response", return_value=fake_reg):
        dup = authed.post(
            "/api/v1/account/passkeys/register/verify",
            {
                "challenge_id": reg_opts2.json()["challenge_id"],
                "credential": {"id": cred_id_b64},
            },
            format="json",
        )
    assert dup.status_code == 400

    # Verification failure returns 400
    reg_opts3 = authed.post("/api/v1/account/passkeys/register/options", {}, format="json")
    with patch(
        "apps.accounts.passkeys.verify_registration_response",
        side_effect=WebAuthnException("bad attestation"),
    ):
        bad_reg = authed.post(
            "/api/v1/account/passkeys/register/verify",
            {
                "challenge_id": reg_opts3.json()["challenge_id"],
                "credential": {"id": cred_id_b64},
            },
            format="json",
        )
    assert bad_reg.status_code == 400

    # Passkey authentication happy path
    anon = APIClient()
    login_opts = anon.post(
        "/api/v1/auth/passkeys/login/options", {"remember_me": True}, format="json"
    )
    assert login_opts.status_code == 200
    fake_auth = SimpleNamespace(new_sign_count=2, credential_backed_up=True)
    with patch("apps.accounts.passkeys.verify_authentication_response", return_value=fake_auth):
        login_done = anon.post(
            "/api/v1/auth/passkeys/login/verify",
            {
                "challenge_id": login_opts.json()["challenge_id"],
                "credential": {"id": cred_id_b64},
            },
            format="json",
        )
    assert login_done.status_code == 200
    assert login_done.json()["user"]["email"] == user.email

    # Native passkeys use the same verified challenge and issue mobile tokens
    # without creating a browser cookie session.
    mobile = APIClient()
    mobile_opts = mobile.post(
        "/api/v1/auth/mobile/passkey/options", {"remember_me": False}, format="json"
    )
    assert mobile_opts.status_code == 200
    with patch(
        "apps.accounts.passkeys.verify_authentication_response",
        return_value=SimpleNamespace(new_sign_count=3, credential_backed_up=True),
    ):
        mobile_done = mobile.post(
            "/api/v1/auth/mobile/passkey/verify",
            {
                "challenge_id": mobile_opts.json()["challenge_id"],
                "credential": {"id": cred_id_b64},
                "platform": "android",
            },
            format="json",
        )
    assert mobile_done.status_code == 200, mobile_done.content
    assert mobile_done.json()["user"]["email"] == user.email
    assert mobile_done.json()["token_type"] == "Bearer"
    assert settings.SESSION_COOKIE_NAME not in mobile_done.cookies

    # Unknown credential & WebAuthnException are authentication failures (403)
    login_opts2 = anon.post("/api/v1/auth/passkeys/login/options", {}, format="json")
    unknown = anon.post(
        "/api/v1/auth/passkeys/login/verify",
        {"challenge_id": login_opts2.json()["challenge_id"], "credential": {"id": "unknown-id"}},
        format="json",
    )
    assert unknown.status_code == 403  # AuthenticationFailed, same contract as bad password

    login_opts3 = anon.post("/api/v1/auth/passkeys/login/options", {}, format="json")
    with patch(
        "apps.accounts.passkeys.verify_authentication_response",
        side_effect=WebAuthnException("bad sig"),
    ):
        bad_auth = anon.post(
            "/api/v1/auth/passkeys/login/verify",
            {"challenge_id": login_opts3.json()["challenge_id"], "credential": {"id": cred_id_b64}},
            format="json",
        )
    assert bad_auth.status_code == 403

    # Expired challenge is an authentication failure (403)
    expired_row = WebAuthnChallenge.objects.create(
        user=None,
        purpose=WebAuthnChallenge.Purpose.AUTHENTICATE,
        challenge="expired",
        expires_at=timezone.now() - timedelta(seconds=10),
    )
    expired_resp = anon.post(
        "/api/v1/auth/passkeys/login/verify",
        {"challenge_id": str(expired_row.id), "credential": {"id": cred_id_b64}},
        format="json",
    )
    assert expired_resp.status_code == 403

    # Last sign-in method guard blocks deletion when user has no usable password
    user.set_unusable_password()
    user.save(update_fields=("password",))
    blocked_del = authed.delete(f"/api/v1/account/passkeys/{passkey_id}")
    assert blocked_del.status_code == 400

    # Restoring usable password allows deletion; second delete returns 404/400
    user.set_password("StrongPassword!2026")
    user.save(update_fields=("password",))
    ok_del = authed.delete(f"/api/v1/account/passkeys/{passkey_id}")
    assert ok_del.status_code == 204
    missing_del = authed.delete(f"/api/v1/account/passkeys/{passkey_id}")
    assert missing_del.status_code in {400, 404}


def test_google_onetap_happy_path_and_invalid_token_rejection() -> None:
    client = APIClient()
    google_settings = {
        "GOOGLE_OAUTH_CLIENT_ID": "google-client.apps.googleusercontent.com",
        "GOOGLE_OAUTH_CLIENT_SECRET": "secret",
        "GOOGLE_OAUTH_REDIRECT_URI": "http://testserver/api/v1/auth/oauth/google/callback",
    }
    with (
        override_settings(**google_settings),
        patch("apps.accounts.oauth._jwk_client") as mock_jwks,
        patch(
            "apps.accounts.oauth.jwt.decode",
            return_value={
                "sub": "google-onetap-sub-999",
                "email": "student.onetap@gmail.com",
                "email_verified": True,
                "name": "Student OneTap",
            },
        ),
    ):
        mock_jwks.return_value.get_signing_key_from_jwt.return_value.key = "fake-key"
        ok = client.post(
            "/api/v1/auth/oauth/google/onetap",
            {
                "credential": "valid.jwt.token",
                "preferred_language": "ar",
                "remember_me": True,
                "accept_policies": True,
            },
            format="json",
        )
    assert ok.status_code == 200
    assert ok.json()["user"]["email"] == "student.onetap@gmail.com"
    assert client.session.get(SESSION_REMEMBER) is True

    with (
        override_settings(**google_settings),
        patch("apps.accounts.oauth._jwk_client") as mock_jwks,
        patch("apps.accounts.oauth.jwt.decode", side_effect=ValueError("invalid jwt")),
    ):
        mock_jwks.return_value.get_signing_key_from_jwt.return_value.key = "fake-key"
        bad = client.post(
            "/api/v1/auth/oauth/google/onetap",
            {"credential": "broken.jwt", "accept_policies": True},
            format="json",
        )
    assert bad.status_code == 400


def test_password_reset_otp_burns_after_five_wrong_attempts() -> None:
    user = create_user(email="burn-otp@example.com")
    client = APIClient()
    with override_settings(ACCOUNT_SENSITIVE_REQUEST_LIMIT=20):
        req = client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
        assert req.status_code == 200
        assert dispatch_due_account_emails() == 1
        real_code = mail.outbox[-1].subject.split()[0]
        wrong_code = "000000" if real_code != "000000" else "111111"

        for _ in range(5):
            resp = client.post(
                "/api/v1/auth/password-reset/confirm",
                {
                    "email": user.email,
                    "code": wrong_code,
                    "new_password": "NewStrongPassword!2026",
                    "new_password_confirm": "NewStrongPassword!2026",
                },
                format="json",
            )
            assert resp.status_code == 400

        burned = client.post(
            "/api/v1/auth/password-reset/confirm",
            {
                "email": user.email,
                "code": real_code,
                "new_password": "NewStrongPassword!2026",
                "new_password_confirm": "NewStrongPassword!2026",
            },
            format="json",
        )
        assert burned.status_code == 400


def test_password_reset_three_step_grant_lifecycle_and_replay_protection() -> None:
    user = create_user(email="three-step@example.com")
    client = APIClient()
    with override_settings(ACCOUNT_SENSITIVE_REQUEST_LIMIT=30):
        # 1. Request reset code
        req = client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
        assert req.status_code == 200
        assert dispatch_due_account_emails() == 1
        code = mail.outbox[-1].subject.split()[0]

        # Wrong code fails and does not set grant cookie
        wrong = "000000" if code != "000000" else "111111"
        bad_verify = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": wrong},
            format="json",
        )
        assert bad_verify.status_code == 400
        assert "lockin_pw_reset_grant" not in bad_verify.cookies

        # 2. Verify code with Arabic-Indic digits issues HttpOnly single-use grant cookie
        arabic_code = code.translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
        ok_verify = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": arabic_code},
            format="json",
        )
        assert ok_verify.status_code == 200
        assert ok_verify.json()["status"] == "verified"
        cookie = ok_verify.cookies["lockin_pw_reset_grant"]
        assert cookie["httponly"]
        assert cookie["path"] == "/api/v1/auth/password-reset"
        saved_grant = cookie.value

        # Reusing the same 6-digit OTP code fails (single-use)
        reuse_otp = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": code},
            format="json",
        )
        assert reuse_otp.status_code == 400

        # Grant survives page refresh via GET /grant
        grant_check = client.get("/api/v1/auth/password-reset/grant")
        assert grant_check.status_code == 200
        assert grant_check.json() == {"active": True, "email": user.email}

        # 3. Confirm password reset using ONLY the HttpOnly grant cookie + new password
        confirm = client.post(
            "/api/v1/auth/password-reset/confirm",
            {
                "new_password": "UpdatedPassword!2026",
                "new_password_confirm": "UpdatedPassword!2026",
            },
            format="json",
        )
        assert confirm.status_code == 200
        assert confirm.json()["status"] == "password_reset"
        assert confirm.json()["user"]["email"] == user.email
        user.refresh_from_db()
        assert user.check_password("UpdatedPassword!2026")

        # Grant is now inactive and cannot be replayed even if cookie is re-sent
        after_check = client.get("/api/v1/auth/password-reset/grant")
        assert after_check.status_code == 200
        assert after_check.json()["active"] is False

        client.cookies["lockin_pw_reset_grant"] = saved_grant
        replay = client.post(
            "/api/v1/auth/password-reset/confirm",
            {
                "new_password": "AnotherPassword!2026",
                "new_password_confirm": "AnotherPassword!2026",
            },
            format="json",
        )
        assert replay.status_code == 400


def test_password_reset_grant_invalidation_on_resend_delete_and_expiry() -> None:
    from datetime import timedelta

    from django.utils import timezone

    user = create_user(email="grant-edge@example.com")
    client = APIClient()
    with override_settings(ACCOUNT_SENSITIVE_REQUEST_LIMIT=30):
        client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
        dispatch_due_account_emails()
        code1 = mail.outbox[-1].subject.split()[0]

        v1 = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": code1},
            format="json",
        )
        assert v1.status_code == 200
        grant1 = v1.cookies["lockin_pw_reset_grant"].value

        # Resending invalidates prior grant
        client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
        dispatch_due_account_emails()
        code2 = mail.outbox[-1].subject.split()[0]
        client.cookies["lockin_pw_reset_grant"] = grant1
        assert client.get("/api/v1/auth/password-reset/grant").json()["active"] is False

        # Verify code2 then cancel via DELETE /grant
        v2 = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": code2},
            format="json",
        )
        assert v2.status_code == 200
        del_resp = client.delete("/api/v1/auth/password-reset/grant")
        assert del_resp.status_code == 204
        assert client.get("/api/v1/auth/password-reset/grant").json()["active"] is False

        # Expired code is rejected cleanly
        client.post("/api/v1/auth/password-reset", {"email": user.email}, format="json")
        dispatch_due_account_emails()
        code3 = mail.outbox[-1].subject.split()[0]
        OneTimeToken.objects.filter(user=user, kind=OneTimeToken.Kind.PASSWORD_RESET_CODE).update(
            expires_at=timezone.now() - timedelta(seconds=10)
        )
        exp = client.post(
            "/api/v1/auth/password-reset/verify-code",
            {"email": user.email, "code": code3},
            format="json",
        )
        assert exp.status_code == 400
