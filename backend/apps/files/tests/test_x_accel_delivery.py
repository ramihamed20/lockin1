"""Behavioral integration tests for feature-flagged Nginx X-Accel-Redirect delivery."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import pytest
from django.http import StreamingHttpResponse
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.content.tests.helpers import published_pdf
from apps.education.tests.helpers import create_admin, published_path
from apps.files.models import ManagedFile
from platform_core import object_cache

from .helpers import close_streamed
from .test_subscription_gate import expire_access

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def cache_enabled(tmp_path: Path, settings: Any) -> None:
    settings.MANAGED_OBJECT_CACHE_DIR = str(tmp_path / "object-cache")
    settings.MANAGED_OBJECT_CACHE_MAX_BYTES = 64 * 1024 * 1024


def _sheet() -> tuple[Any, ManagedFile]:
    admin = create_admin()
    _, _, lesson = published_path(admin=admin)
    learning_object = published_pdf(actor=admin, node=lesson)
    assert learning_object.published_version is not None
    asset = learning_object.published_version.assets.get(role="primary")
    return admin, asset.managed_file


def _populate_cache(managed_file: ManagedFile) -> str:
    blob = managed_file.blob
    with blob.storage.open(blob.name, "rb") as handle:
        original = handle.read()
    assert object_cache.fill(
        storage=blob.storage,
        name=blob.name,
        size=len(original),
        checksum=managed_file.checksum_sha256,
    )
    return hashlib.sha256(blob.name.encode("utf-8")).hexdigest()


def test_default_flag_off_keeps_streaming_fallback(settings: Any) -> None:
    settings.FILES_X_ACCEL_REDIRECT_ENABLED = False
    _, managed_file = _sheet()
    _populate_cache(managed_file)
    student = create_user(email="accel-off@example.com", with_trial=True)
    client = APIClient()
    client.force_authenticate(student)

    response = client.get(f"/api/v1/files/{managed_file.id}/view")
    try:
        assert response.status_code == 200
        assert isinstance(response, StreamingHttpResponse)
        assert "X-Accel-Redirect" not in response
        assert response["Cache-Control"] == "private, no-store"
    finally:
        close_streamed(response)


def test_x_accel_redirect_offloads_verified_cache_hit_with_private_headers(
    settings: Any,
) -> None:
    settings.FILES_X_ACCEL_REDIRECT_ENABLED = True
    _, managed_file = _sheet()
    expected_key = _populate_cache(managed_file)
    student = create_user(email="accel-hit@example.com", with_trial=True)
    client = APIClient()
    client.force_authenticate(student)

    response = client.get(f"/api/v1/files/{managed_file.id}/view")
    assert response.status_code == 200
    assert not isinstance(response, StreamingHttpResponse)
    assert response.content == b""
    assert response["X-Accel-Redirect"] == f"/_internal/object-cache/{expected_key}"
    assert response["Cache-Control"] == "private, no-store"
    assert response["X-Content-Type-Options"] == "nosniff"
    assert response["Accept-Ranges"] == "bytes"
    assert "ETag" in response
    assert response["Content-Type"] == managed_file.content_type


def test_x_accel_redirect_falls_back_to_streaming_on_cold_cache_miss(
    settings: Any,
) -> None:
    settings.FILES_X_ACCEL_REDIRECT_ENABLED = True
    _, managed_file = _sheet()
    student = create_user(email="accel-miss@example.com", with_trial=True)
    client = APIClient()
    client.force_authenticate(student)

    response = client.get(
        f"/api/v1/files/{managed_file.id}/view",
        HTTP_RANGE="bytes=0-15",
    )
    try:
        assert response.status_code == 206
        assert isinstance(response, StreamingHttpResponse)
        assert "X-Accel-Redirect" not in response
        assert response["Cache-Control"] == "private, no-store"
    finally:
        close_streamed(response)


def test_x_accel_redirect_never_bypasses_auth_expiry_or_quarantine(
    settings: Any,
) -> None:
    settings.FILES_X_ACCEL_REDIRECT_ENABLED = True
    _, managed_file = _sheet()
    _populate_cache(managed_file)

    anon = APIClient()
    anon_resp = anon.get(f"/api/v1/files/{managed_file.id}/view")
    assert anon_resp.status_code in {401, 403}
    assert "X-Accel-Redirect" not in anon_resp

    expired_user = create_user(email="accel-expired@example.com", with_trial=True)
    expire_access(expired_user)
    client = APIClient()
    client.force_authenticate(expired_user)
    exp_resp = client.get(f"/api/v1/files/{managed_file.id}/view")
    assert exp_resp.status_code == 403
    assert "X-Accel-Redirect" not in exp_resp

    active_user = create_user(email="accel-quarantine@example.com", with_trial=True)
    managed_file.scan_status = ManagedFile.ScanStatus.QUARANTINED
    managed_file.save(update_fields=["scan_status"])
    client.force_authenticate(active_user)
    quar_resp = client.get(f"/api/v1/files/{managed_file.id}/view")
    assert quar_resp.status_code == 404
    assert "X-Accel-Redirect" not in quar_resp
