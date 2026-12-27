from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from time import time
from typing import Any
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import pytest
from django.db import close_old_connections
from rest_framework.test import APIClient

from apps.accounts.middleware import SESSION_STARTED_AT
from apps.accounts.models import OAuthFlow, SocialIdentity, User, UserPasskey
from apps.accounts.oauth import (
    LastAuthMethodError,
    OAuthAccountLinkError,
    OAuthIdentityAlreadyLinked,
    ProviderProfile,
    link_social_identity,
    resolve_social_user,
    unlink_social_identity,
)
from apps.accounts.passkeys import PasskeyError, remove_passkey
from apps.accounts.tests.helpers import PASSWORD, create_user, csrf_client
from apps.accounts.tests.test_oauth import configure_google

pytestmark = pytest.mark.django_db


def login(user: User) -> tuple[APIClient, str]:
    client, csrf = csrf_client()
    response = client.post(
        "/api/v1/auth/login",
        {"email": user.email, "password": PASSWORD, "remember_me": True},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert response.status_code == 200
    return client, client.get("/api/v1/auth/csrf").cookies["csrftoken"].value


def google_profile(email: str, subject: str = "google-connected-subject") -> ProviderProfile:
    return ProviderProfile(
        provider="google",
        subject=subject,
        email=email,
        email_verified=True,
        full_name="Connected Student",
        is_private_relay=False,
    )


def unlink(client: APIClient, csrf: str):
    return client.delete(
        "/api/v1/account/connected-accounts/google",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )


def make_passwordless(client: APIClient, user: User) -> None:
    user.set_unusable_password()
    user.save(update_fields=("password",))
    session = client.session
    session["_auth_user_hash"] = user.get_session_auth_hash()
    session.save()


def test_google_link_and_unlink_never_silently_relinks(settings: Any) -> None:
    configure_google(settings)
    user = create_user(email="googleconnected@gmail.com")
    client, csrf = login(user)
    start = client.post(
        "/api/v1/account/connected-accounts/google/link/start",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert start.status_code == 200
    state = parse_qs(urlparse(start.json()["authorization_url"]).query)["state"][0]
    with patch("apps.accounts.oauth.exchange_oauth_code", return_value=google_profile(user.email)):
        response = client.get(
            "/api/v1/auth/oauth/google/callback", {"state": state, "code": "code"}
        )
    assert response.status_code == 302
    assert "/#/settings?section=security&google_link=linked" in response["Location"]
    assert client.get("/api/v1/auth/session").json()["user"]["id"] == str(user.id)
    details = client.get("/api/v1/account/connected-accounts").json()["providers"]["google"]
    assert details["linked"] and details["can_unlink"]
    assert unlink(client, csrf).status_code == 204
    user.refresh_from_db()
    assert user.google_auto_link_disabled
    with pytest.raises(OAuthAccountLinkError):
        resolve_social_user(
            profile=google_profile(user.email),
            flow=OAuthFlow(provider="google", intent=OAuthFlow.Intent.LOGIN),
        )
    assert not SocialIdentity.objects.filter(user=user, provider="google").exists()
    # Explicitly linking again remains possible.
    link_social_identity(user=user, profile=google_profile(user.email))
    assert SocialIdentity.objects.filter(user=user, provider="google").exists()


def test_google_link_cannot_claim_another_account() -> None:
    user = create_user(email="owner@gmail.com")
    other = create_user(email="other@gmail.com")
    with pytest.raises(OAuthIdentityAlreadyLinked):
        link_social_identity(user=user, profile=google_profile(other.email))
    link_social_identity(user=other, profile=google_profile(other.email))
    with pytest.raises(OAuthIdentityAlreadyLinked):
        link_social_identity(user=user, profile=google_profile(user.email))
    assert not SocialIdentity.objects.filter(user=user, provider="google").exists()


def test_google_unlink_denies_last_method_and_stale_session(settings: Any) -> None:
    configure_google(settings)
    user = create_user(email="last-google@gmail.com")
    link_social_identity(user=user, profile=google_profile(user.email))
    client, csrf = login(user)
    session = client.session
    session[SESSION_STARTED_AT] = time() - 3600
    session.save()
    assert unlink(client, csrf).status_code == 403
    assert APIClient().delete("/api/v1/account/connected-accounts/google").status_code in (401, 403)
    session = client.session
    session[SESSION_STARTED_AT] = time()
    session.save()
    make_passwordless(client, user)
    response = unlink(client, csrf)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "last_auth_method"
    assert SocialIdentity.objects.filter(user=user, provider="google").exists()


def test_recent_social_only_account_can_set_first_password() -> None:
    user = create_user()
    client, csrf = login(user)
    make_passwordless(client, user)
    new_password = "New-unique-lockin-Password-2038!"
    response = client.post(
        "/api/v1/account/password",
        {"new_password": new_password, "new_password_confirm": new_password},
        format="json",
        HTTP_X_CSRFTOKEN=csrf,
    )
    assert response.status_code == 200
    user.refresh_from_db()
    assert user.check_password(new_password)
    # Once the password exists, recent session is not a substitute for it.
    response = client.post(
        "/api/v1/account/password",
        {"new_password": PASSWORD, "new_password_confirm": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=client.get("/api/v1/auth/csrf").cookies["csrftoken"].value,
    )
    assert response.status_code == 400


def test_passwordless_email_requires_recent_auth_and_confirms_new_mailbox() -> None:
    user = create_user()
    client, csrf = login(user)
    make_passwordless(client, user)
    session = client.session
    session[SESSION_STARTED_AT] = time() - 3600
    session.save()
    endpoint = "/api/v1/account/email"
    body = {"new_email": "new@example.test"}
    stale = client.post(endpoint, body, format="json", HTTP_X_CSRFTOKEN=csrf)
    assert stale.status_code == 403
    session = client.session
    session[SESSION_STARTED_AT] = time()
    session.save()
    accepted = client.post(endpoint, body, format="json", HTTP_X_CSRFTOKEN=csrf)
    assert accepted.status_code == 200
    assert accepted.json()["status"] == "confirmation_required"
    user.refresh_from_db()
    assert user.email != body["new_email"]


def test_disabled_provider_does_not_count_as_another_sign_in_method(settings: Any) -> None:
    configure_google(settings)
    settings.TELEGRAM_LOGIN_ENABLED = False
    user = create_user(email="disabled-provider@gmail.com")
    link_social_identity(user=user, profile=google_profile(user.email))
    SocialIdentity.objects.create(user=user, provider="telegram", subject="disabled-telegram")
    client, csrf = login(user)
    make_passwordless(client, user)
    details = client.get("/api/v1/account/connected-accounts").json()
    assert details["usable_auth_method_count"] == 1
    assert not details["providers"]["google"]["can_unlink"]
    assert details["providers"]["telegram"]["can_unlink"]
    response = unlink(client, csrf)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "last_auth_method"
    assert SocialIdentity.objects.filter(user=user, provider="google").exists()


def test_disabled_provider_cannot_replace_last_passkey(settings: Any) -> None:
    settings.TELEGRAM_LOGIN_ENABLED = False
    user = create_user(email="passkey-disabled-provider@example.test")
    SocialIdentity.objects.create(user=user, provider="telegram", subject="disabled-tg-passkey")
    passkey = UserPasskey.objects.create(
        user=user,
        webauthn_user_handle="dXNlcmhhbmRsZQ",
        credential_id="Y3JlZGVudGlhbGlk",
        public_key="cHVibGlja2V5",
        device_label="Test passkey",
    )
    client, csrf = login(user)
    make_passwordless(client, user)
    response = client.delete(f"/api/v1/account/passkeys/{passkey.id}", HTTP_X_CSRFTOKEN=csrf)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "passkey_last_method"
    assert UserPasskey.objects.filter(id=passkey.id).exists()


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_concurrent_google_unlink_and_passkey_removal_keep_one_method(settings: Any) -> None:
    configure_google(settings)
    user = create_user(email="concurrent-remove@gmail.com")
    link_social_identity(user=user, profile=google_profile(user.email))
    passkey = UserPasskey.objects.create(
        user=user,
        webauthn_user_handle="dXNlcmhhbmRsZQ",
        credential_id="Y3JlZGVudGlhbGlk",
        public_key="cHVibGlja2V5",
    )
    user.set_unusable_password()
    user.save(update_fields=("password",))
    barrier = Barrier(2)

    def attempt(method: str) -> str:
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            if method == "google":
                unlink_social_identity(user=user, provider="google")
            else:
                remove_passkey(user=user, passkey_id=str(passkey.id))
            return "removed"
        except (LastAuthMethodError, PasskeyError):
            return "blocked"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(attempt, ["google", "passkey"]))
    assert sorted(results) == ["blocked", "removed"]
    assert (
        SocialIdentity.objects.filter(user=user, provider="google").count()
        + UserPasskey.objects.filter(user=user).count()
    ) == 1
