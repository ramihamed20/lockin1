"""Comprehensive tests for secure cross-device QR login."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from urllib.parse import urlsplit

import pytest
from django.contrib.sessions.backends.db import SessionStore
from django.db import connections
from django.test import RequestFactory, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AccountSecurityEvent, AccountSession, QrLoginChallenge, User
from apps.accounts.qr_login import (
    QrLoginError,
    approve_qr_challenge,
    cancel_qr_challenge,
    complete_qr_challenge,
    deny_qr_challenge,
    purge_expired_qr_challenges,
    qr_requester_cookie_name,
)
from apps.accounts.services import SESSION_REMEMBER

pytestmark = pytest.mark.django_db


TEST_PASSWORD = "StrongPass123!"  # noqa: S105


def _create_verified_user(
    *,
    email: str = "qr.student@lockin.ly",
    password: str = TEST_PASSWORD,
    status: str = User.Status.ACTIVE,
    verified: bool = True,
) -> User:
    user = User.objects.create_user(
        email=email,
        password=password,
        full_name="QR Student",
        status=status,
    )
    if verified:
        user.email_verified_at = timezone.now()
        user.save(update_fields=["email_verified_at"])
    return user


def _extract_qr_token(qr_url: str) -> str:
    parsed = urlsplit(qr_url)
    assert parsed.path == "/qr-login"
    assert parsed.query == ""
    assert parsed.fragment.startswith("t=")
    return parsed.fragment.split("t=", 1)[1]


def _login_client(email: str, password: str = TEST_PASSWORD) -> APIClient:
    client = APIClient()
    response = client.post(
        "/api/v1/auth/login",
        {"email": email, "password": password, "remember_me": True},
        format="json",
    )
    assert response.status_code == 200
    return client


def test_qr_challenge_creation_hashes_secrets_sets_httponly_cookie_and_security_headers() -> None:
    requester = APIClient()
    response = requester.post(
        "/api/v1/auth/qr/start",
        {"remember_me": True},
        format="json",
        HTTP_USER_AGENT="Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari/604.1",
    )
    assert response.status_code == 201
    assert response["Cache-Control"] == "no-store, private"
    assert response["Referrer-Policy"] == "no-referrer"

    data = response.json()
    challenge_id = data["challenge_id"]
    token = _extract_qr_token(data["qr_url"])
    assert len(token) >= 32
    assert data["status"] == "pending"
    assert data["expires_in"] == 120
    assert data["poll_interval_ms"] >= 1500

    cookie_name = qr_requester_cookie_name()
    assert cookie_name in response.cookies
    cookie = response.cookies[cookie_name]
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "Lax"
    raw_secret = cookie.value
    assert raw_secret
    assert raw_secret not in data["qr_url"]
    assert raw_secret not in str(data)

    challenge = QrLoginChallenge.objects.get(id=challenge_id)
    assert challenge.token_hash != token
    assert challenge.requester_secret_hash != raw_secret
    assert challenge.requester_metadata["device_type"] == "Tablet"
    assert challenge.requester_metadata["os"] == "iPadOS"
    assert challenge.requester_metadata["browser"] == "Safari"


def test_qr_full_cross_device_flow_creates_independent_sessions_and_audits_events() -> None:
    user = _create_verified_user()
    phone = _login_client(user.email)
    phone_session_key = phone.session.session_key
    assert phone_session_key

    ipad = APIClient()
    start_resp = ipad.post(
        "/api/v1/auth/qr/start",
        {"remember_me": True},
        format="json",
        HTTP_USER_AGENT="Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) Version/17.4 Safari/604.1",
    )
    assert start_resp.status_code == 201
    challenge_id = start_resp.json()["challenge_id"]
    token = _extract_qr_token(start_resp.json()["qr_url"])

    # Initial poll is pending
    poll1 = ipad.post("/api/v1/auth/qr/status", {"challenge_id": challenge_id}, format="json")
    assert poll1.status_code == 200
    assert poll1.json()["status"] == "pending"

    # Phone scans -> inspect transitions pending -> scanned (does not authenticate iPad)
    inspect_resp = phone.post("/api/v1/auth/qr/inspect", {"token": token}, format="json")
    assert inspect_resp.status_code == 200
    inspect_data = inspect_resp.json()
    assert inspect_data["status"] == "scanned"
    assert inspect_data["device"]["device_type"] == "Tablet"
    assert inspect_data["device"]["os"] == "iPadOS"

    # Scanning alone must not allow completion
    premature = ipad.post("/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json")
    assert premature.status_code == 400
    assert premature.json()["error"]["code"] == "qr_not_approved"

    # Poll reflects scanned
    poll2 = ipad.post("/api/v1/auth/qr/status", {"challenge_id": challenge_id}, format="json")
    assert poll2.status_code == 200
    assert poll2.json()["status"] == "scanned"

    # Phone explicitly approves
    approve_resp = phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json")
    assert approve_resp.status_code == 200
    assert approve_resp.json()["status"] == "approved"

    # Poll reflects approved
    poll3 = ipad.post("/api/v1/auth/qr/status", {"challenge_id": challenge_id}, format="json")
    assert poll3.status_code == 200
    assert poll3.json()["status"] == "approved"

    # iPad completes sign-in
    complete_resp = ipad.post(
        "/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json"
    )
    assert complete_resp.status_code == 200
    assert complete_resp["Cache-Control"] == "no-store, private"
    assert complete_resp.json()["user"]["email"] == user.email

    # Both devices now have distinct, independent sessions
    ipad_session_key = ipad.session.session_key
    assert ipad_session_key
    assert ipad_session_key != phone_session_key
    assert AccountSession.objects.filter(user=user).count() == 2

    # Both devices can fetch their own session
    assert phone.get("/api/v1/auth/session").status_code == 200
    assert ipad.get("/api/v1/auth/session").status_code == 200

    # Revoking the iPad session from the phone leaves the phone signed in
    ipad_session_row = AccountSession.objects.get(user=user, session_key=ipad_session_key)
    revoke_resp = phone.delete(f"/api/v1/account/sessions/{ipad_session_row.id}")
    assert revoke_resp.status_code == 204
    assert phone.get("/api/v1/auth/session").status_code == 200
    assert ipad.get("/api/v1/auth/session").status_code in {401, 403}

    # Security events recorded
    event_types = set(
        AccountSecurityEvent.objects.filter(user=user).values_list("event_type", flat=True)
    )
    assert AccountSecurityEvent.EventType.QR_LOGIN_APPROVED in event_types
    assert AccountSecurityEvent.EventType.QR_LOGIN_SUCCEEDED in event_types


def test_qr_remember_me_false_vs_true_propagates_to_new_device_session() -> None:
    user = _create_verified_user(email="qr.remember@lockin.ly")
    phone = _login_client(user.email)

    for remember_me in (False, True):
        device = APIClient()
        start = device.post("/api/v1/auth/qr/start", {"remember_me": remember_me}, format="json")
        assert start.status_code == 201
        challenge_id = start.json()["challenge_id"]
        token = _extract_qr_token(start.json()["qr_url"])

        assert (
            phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json").status_code
            == 200
        )
        done = device.post(
            "/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json"
        )
        assert done.status_code == 200
        assert device.session[SESSION_REMEMBER] is remember_me


def test_qr_unauthenticated_cannot_inspect_approve_or_deny() -> None:
    requester = APIClient()
    start = requester.post("/api/v1/auth/qr/start", {}, format="json")
    token = _extract_qr_token(start.json()["qr_url"])

    anon = APIClient()
    for path in ("/api/v1/auth/qr/inspect", "/api/v1/auth/qr/approve", "/api/v1/auth/qr/deny"):
        resp = anon.post(path, {"token": token}, format="json")
        assert resp.status_code in {401, 403}


def test_qr_wrong_device_cannot_poll_cancel_or_complete_approved_challenge() -> None:
    user = _create_verified_user(email="qr.wrongdevice@lockin.ly")
    phone = _login_client(user.email)

    legit_device = APIClient()
    start = legit_device.post("/api/v1/auth/qr/start", {}, format="json")
    challenge_id = start.json()["challenge_id"]
    token = _extract_qr_token(start.json()["qr_url"])

    assert phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json").status_code == 200

    # Attacker without the requester secret cookie (or with a different device's cookie)
    attacker = APIClient()
    attacker.post("/api/v1/auth/qr/start", {}, format="json")  # attacker has its own secret cookie

    for path in ("/api/v1/auth/qr/status", "/api/v1/auth/qr/cancel", "/api/v1/auth/qr/complete"):
        resp = attacker.post(path, {"challenge_id": challenge_id}, format="json")
        assert resp.status_code == 400
        assert resp.json()["error"]["code"] == "qr_invalid"

    # Legit device can still complete
    ok = legit_device.post(
        "/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json"
    )
    assert ok.status_code == 200


def test_qr_replay_and_single_use_enforcement() -> None:
    user = _create_verified_user(email="qr.replay@lockin.ly")
    phone = _login_client(user.email)
    device = APIClient()

    start = device.post("/api/v1/auth/qr/start", {}, format="json")
    challenge_id = start.json()["challenge_id"]
    token = _extract_qr_token(start.json()["qr_url"])
    secret = start.cookies[qr_requester_cookie_name()].value

    assert phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json").status_code == 200
    first = device.post("/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json")
    assert first.status_code == 200

    # Replay attempt even if the attacker re-sends the old requester cookie
    device.cookies[qr_requester_cookie_name()] = secret
    replay = device.post("/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json")
    assert replay.status_code == 400
    assert replay.json()["error"]["code"] == "qr_consumed"

    # Re-approving a consumed challenge is rejected
    reapprove = phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json")
    assert reapprove.status_code == 400
    assert reapprove.json()["error"]["code"] == "qr_not_pending"


def test_qr_expiration_blocks_inspect_approve_and_complete() -> None:
    user = _create_verified_user(email="qr.expired@lockin.ly")
    phone = _login_client(user.email)
    device = APIClient()

    start = device.post("/api/v1/auth/qr/start", {}, format="json")
    challenge_id = start.json()["challenge_id"]
    token = _extract_qr_token(start.json()["qr_url"])

    QrLoginChallenge.objects.filter(id=challenge_id).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )

    poll = device.post("/api/v1/auth/qr/status", {"challenge_id": challenge_id}, format="json")
    assert poll.status_code == 200
    assert poll.json()["status"] == "expired"

    for path in ("/api/v1/auth/qr/inspect", "/api/v1/auth/qr/approve"):
        resp = phone.post(path, {"token": token}, format="json")
        assert resp.status_code == 400
        assert resp.json()["error"]["code"] == "qr_expired"

    comp = device.post("/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json")
    assert comp.status_code == 400
    assert comp.json()["error"]["code"] == "qr_expired"


def test_qr_deny_and_cancel_flows() -> None:
    user = _create_verified_user(email="qr.denycancel@lockin.ly")
    phone = _login_client(user.email)

    # Deny flow
    device1 = APIClient()
    start1 = device1.post("/api/v1/auth/qr/start", {}, format="json")
    cid1 = start1.json()["challenge_id"]
    tok1 = _extract_qr_token(start1.json()["qr_url"])

    deny_resp = phone.post("/api/v1/auth/qr/deny", {"token": tok1}, format="json")
    assert deny_resp.status_code == 200
    assert deny_resp.json()["status"] == "denied"

    poll1 = device1.post("/api/v1/auth/qr/status", {"challenge_id": cid1}, format="json")
    assert poll1.json()["status"] == "denied"
    assert AccountSecurityEvent.objects.filter(
        user=user, event_type=AccountSecurityEvent.EventType.QR_LOGIN_DENIED
    ).exists()

    # Cancel flow
    device2 = APIClient()
    start2 = device2.post("/api/v1/auth/qr/start", {}, format="json")
    cid2 = start2.json()["challenge_id"]
    tok2 = _extract_qr_token(start2.json()["qr_url"])

    cancel_resp = device2.post("/api/v1/auth/qr/cancel", {"challenge_id": cid2}, format="json")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["status"] == "cancelled"

    approve_cancelled = phone.post("/api/v1/auth/qr/approve", {"token": tok2}, format="json")
    assert approve_cancelled.status_code == 400
    assert approve_cancelled.json()["error"]["code"] == "qr_not_pending"


def test_qr_suspended_account_rejected_even_after_approval() -> None:
    user = _create_verified_user(email="qr.suspended@lockin.ly")
    phone = _login_client(user.email)
    device = APIClient()

    start = device.post("/api/v1/auth/qr/start", {}, format="json")
    challenge_id = start.json()["challenge_id"]
    token = _extract_qr_token(start.json()["qr_url"])

    assert phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json").status_code == 200

    # Account gets suspended before the requesting device completes
    user.status = User.Status.SUSPENDED
    user.save()

    comp = device.post("/api/v1/auth/qr/complete", {"challenge_id": challenge_id}, format="json")
    assert comp.status_code == 400
    assert comp.json()["error"]["code"] == "account_restricted"


def test_qr_get_requests_are_rejected_and_invalid_tokens_fail_closed() -> None:
    user = _create_verified_user(email="qr.methods@lockin.ly")
    phone = _login_client(user.email)

    for path in (
        "/api/v1/auth/qr/start",
        "/api/v1/auth/qr/status",
        "/api/v1/auth/qr/inspect",
        "/api/v1/auth/qr/approve",
        "/api/v1/auth/qr/deny",
        "/api/v1/auth/qr/complete",
        "/api/v1/auth/qr/cancel",
    ):
        assert phone.get(path).status_code == 405

    bad = phone.post(
        "/api/v1/auth/qr/inspect",
        {"token": "definitely-not-a-valid-qr-challenge-token"},
        format="json",
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "qr_invalid"


@override_settings(ACCOUNT_QR_START_SOURCE_LIMIT=2, ACCOUNT_QR_START_WINDOW_SECONDS=300)
def test_qr_rate_limiting_blocks_excessive_challenge_creation() -> None:
    client = APIClient()
    assert client.post("/api/v1/auth/qr/start", {}, format="json").status_code == 201
    assert client.post("/api/v1/auth/qr/start", {}, format="json").status_code == 201
    third = client.post("/api/v1/auth/qr/start", {}, format="json")
    assert third.status_code == 429


def test_qr_purge_expired_challenges_cleans_old_records() -> None:
    device = APIClient()
    start = device.post("/api/v1/auth/qr/start", {}, format="json")
    challenge_id = start.json()["challenge_id"]
    QrLoginChallenge.objects.filter(id=challenge_id).update(
        expires_at=timezone.now() - timedelta(hours=30)
    )
    deleted = purge_expired_qr_challenges(retention_hours=24)
    assert deleted >= 1
    assert not QrLoginChallenge.objects.filter(id=challenge_id).exists()


def _make_session_request(path: str = "/api/v1/auth/qr/complete"):
    req = RequestFactory().post(path)
    session = SessionStore()
    session.create()
    req.session = session
    return req


@pytest.mark.django_db(transaction=True)
def test_qr_concurrent_completion_with_separate_db_connections_succeeds_once() -> None:
    """Real multi-threaded concurrency test using independent DB connections."""
    user = _create_verified_user(email="qr.concurrent.pg@lockin.ly")
    phone = _login_client(user.email)
    device = APIClient()

    start = device.post("/api/v1/auth/qr/start", {}, format="json")
    assert start.status_code == 201
    challenge_id = QrLoginChallenge.objects.get(id=start.json()["challenge_id"]).id
    token = _extract_qr_token(start.json()["qr_url"])
    secret = start.cookies[qr_requester_cookie_name()].value
    assert phone.post("/api/v1/auth/qr/approve", {"token": token}, format="json").status_code == 200

    sessions_before = AccountSession.objects.filter(user=user).count()
    workers = 4
    barrier = threading.Barrier(workers)

    def _worker() -> tuple[bool, str]:
        connections.close_all()
        try:
            req = _make_session_request()
            barrier.wait(timeout=10)
            complete_qr_challenge(
                request=req,
                challenge_id=challenge_id,
                requester_secret=secret,
            )
            return True, "ok"
        except QrLoginError as exc:
            return False, exc.code
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=workers) as pool:
        outcomes = list(pool.map(lambda _: _worker(), range(workers)))

    successes = [o for o in outcomes if o[0]]
    failures = [o for o in outcomes if not o[0]]
    assert len(successes) == 1
    assert len(failures) == workers - 1
    assert all(code == "qr_consumed" for _, code in failures)

    challenge = QrLoginChallenge.objects.get(id=challenge_id)
    assert challenge.status == QrLoginChallenge.Status.CONSUMED
    assert challenge.consumed_at is not None
    assert AccountSession.objects.filter(user=user).count() == sessions_before + 1
    assert (
        AccountSecurityEvent.objects.filter(
            user=user, event_type=AccountSecurityEvent.EventType.QR_LOGIN_SUCCEEDED
        ).count()
        == 1
    )


@pytest.mark.django_db(transaction=True)
def test_qr_concurrent_approve_deny_cancel_and_complete_have_no_deadlock() -> None:
    """Verify consistent QrLoginChallenge -> User lock order prevents AB-BA deadlocks."""
    user = _create_verified_user(email="qr.lockorder@lockin.ly")
    device_a = APIClient()
    device_b = APIClient()
    device_c = APIClient()

    # Challenge A: race approve vs deny
    start_a = device_a.post("/api/v1/auth/qr/start", {}, format="json")
    cid_a = QrLoginChallenge.objects.get(id=start_a.json()["challenge_id"]).id
    tok_a = _extract_qr_token(start_a.json()["qr_url"])

    # Challenge B: race approve vs cancel
    start_b = device_b.post("/api/v1/auth/qr/start", {}, format="json")
    cid_b = QrLoginChallenge.objects.get(id=start_b.json()["challenge_id"]).id
    tok_b = _extract_qr_token(start_b.json()["qr_url"])
    secret_b = start_b.cookies[qr_requester_cookie_name()].value

    # Challenge C: already approved, race complete(C) against approve(A)/deny(A) on same user
    start_c = device_c.post("/api/v1/auth/qr/start", {}, format="json")
    cid_c = QrLoginChallenge.objects.get(id=start_c.json()["challenge_id"]).id
    tok_c = _extract_qr_token(start_c.json()["qr_url"])
    secret_c = start_c.cookies[qr_requester_cookie_name()].value
    approve_qr_challenge(token=tok_c, user=user)

    barrier = threading.Barrier(5)

    def _run_op(fn):
        connections.close_all()
        try:
            barrier.wait(timeout=10)
            return True, fn()
        except QrLoginError as exc:
            return False, exc.code
        finally:
            connections.close_all()

    ops = [
        lambda: approve_qr_challenge(token=tok_a, user=user)["status"],
        lambda: deny_qr_challenge(token=tok_a, user=user)["status"],
        lambda: approve_qr_challenge(token=tok_b, user=user)["status"],
        lambda: cancel_qr_challenge(challenge_id=cid_b, requester_secret=secret_b)["status"],
        lambda: (
            complete_qr_challenge(
                request=_make_session_request(),
                challenge_id=cid_c,
                requester_secret=secret_c,
            ).id
        ),
    ]
    with ThreadPoolExecutor(max_workers=len(ops)) as pool:
        results = list(pool.map(_run_op, ops))

    # Challenge A: exactly one of approve/deny succeeded
    assert sum(1 for ok, _ in results[0:2] if ok) == 1
    assert QrLoginChallenge.objects.get(id=cid_a).status in {
        QrLoginChallenge.Status.APPROVED,
        QrLoginChallenge.Status.DENIED,
    }

    # Challenge B: terminal cancelled or approved
    assert QrLoginChallenge.objects.get(id=cid_b).status in {
        QrLoginChallenge.Status.APPROVED,
        QrLoginChallenge.Status.CANCELLED,
    }

    # Challenge C: completed cleanly with zero deadlock
    assert results[4][0] is True
    assert QrLoginChallenge.objects.get(id=cid_c).status == QrLoginChallenge.Status.CONSUMED


def test_qr_csrf_enforced_and_cache_cookie_isolation() -> None:
    """Verify CSRF enforcement on authenticated QR actions, Vary: Cookie, and Secure cookie flag."""
    user = _create_verified_user(email="qr.csrf.headers@lockin.ly")
    device = APIClient()

    with override_settings(SESSION_COOKIE_SECURE=True):
        start = device.post("/api/v1/auth/qr/start", {}, format="json")
    assert start.status_code == 201
    assert "no-store" in start["Cache-Control"]
    assert "Cookie" in start["Vary"]
    assert start["Referrer-Policy"] == "no-referrer"
    cookie = start.cookies[qr_requester_cookie_name()]
    assert cookie["httponly"] is True
    assert cookie["secure"] is True

    token = _extract_qr_token(start.json()["qr_url"])
    csrf_phone = APIClient(enforce_csrf_checks=True)
    csrf_phone.force_login(user)
    for path in ("/api/v1/auth/qr/inspect", "/api/v1/auth/qr/approve", "/api/v1/auth/qr/deny"):
        resp = csrf_phone.post(path, {"token": token}, format="json")
        assert resp.status_code == 403, f"Expected CSRF 403 on {path}, got {resp.status_code}"
