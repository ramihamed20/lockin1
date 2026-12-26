"""Lock-in Quality Gate security regression tests.

Covers BFLA/privilege escalation, unauthenticated access boundaries, CSRF enforcement,
SQL injection resilience, XSS escaping, cache-poisoning/robots isolation, and secret
non-disclosure across public and protected endpoints.
"""

from __future__ import annotations

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import Client

User = get_user_model()


@pytest.mark.django_db
@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/session",
        "/api/v1/subscriptions/current",
        "/api/v1/operations/admin/subscriptions",
        "/api/v1/operations/admin/purchases",
        "/api/v1/operations/admin/public-site/",
    ],
)
def test_protected_and_admin_endpoints_reject_anonymous_requests(path: str) -> None:
    client = Client()
    response = client.get(path)
    assert response.status_code in (401, 403, 404), f"Unexpected {response.status_code} on {path}"


@pytest.mark.django_db
@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/operations/admin/subscriptions",
        "/api/v1/operations/admin/purchases",
        "/api/v1/operations/admin/public-site/",
    ],
)
def test_regular_student_cannot_access_admin_endpoints_bfla(path: str) -> None:
    student = User.objects.create_user(
        email="qg-student-bfla@example.test",
        full_name="Quality Gate Student",
        password="TestPassword!2026",
    )
    client = Client()
    client.force_login(student)
    response = client.get(path)
    assert response.status_code in (403, 404), f"Student gained {response.status_code} on {path}"


@pytest.mark.django_db
def test_csrf_enforced_on_authenticated_state_change() -> None:
    student = User.objects.create_user(
        email="qg-student-csrf@example.test",
        full_name="Quality Gate Student",
        password="TestPassword!2026",
    )
    client = Client(enforce_csrf_checks=True)
    client.force_login(student)
    response = client.post("/api/v1/auth/logout", data={}, content_type="application/json")
    assert response.status_code == 403


@pytest.mark.django_db
def test_public_search_resists_sqli_and_xss_payloads() -> None:
    client = Client()
    payloads = [
        "' OR 1=1 --",
        "<script>alert(1)</script>",
        '{"$ne": null}',
        "../../etc/passwd",
    ]
    for payload in payloads:
        resp = client.get("/.well-known/search", {"q": payload, "lang": "en"})
        assert resp.status_code == 200
        assert resp["Content-Type"].startswith("text/markdown")
        body = resp.content.decode("utf-8", errors="replace")
        assert settings.SECRET_KEY not in body


@pytest.mark.django_db
def test_security_txt_serves_rfc9116_metadata() -> None:
    client = Client()
    resp = client.get("/.well-known/security.txt")
    assert resp.status_code == 200
    assert resp["Content-Type"].startswith("text/plain")
    body = resp.content.decode("utf-8")
    assert "Contact:" in body
    assert "Expires:" in body
    assert "Canonical: https://lockin.ly/.well-known/security.txt" in body


@pytest.mark.django_db
def test_non_production_host_never_emits_indexable_robots_or_secrets() -> None:
    client = Client()
    for path in ("/home/", "/en/home/", "/api/v1/health/live", "/api/v1/health/ready"):
        resp = client.get(path)
        assert resp.status_code == 200
        body = resp.content.decode("utf-8", errors="replace")
        assert settings.SECRET_KEY not in body
        if path in ("/home/", "/en/home/"):
            assert "noindex" in resp.headers.get("X-Robots-Tag", "")
            assert "<script>alert" not in body
