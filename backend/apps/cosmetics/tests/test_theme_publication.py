import pytest
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.cosmetics.models import CosmeticOwnership, CosmeticProduct, ThemeRelease
from apps.cosmetics.publication import contrast_ratio, validate_palette

pytestmark = pytest.mark.django_db

PALETTE = {
    "background": "#110e24",
    "surface": "#282044",
    "text": "#f1ebff",
    "muted": "#c8bce7",
    "accent": "#b6a0ff",
    "onAccent": "#1b1335",
}


def test_palette_contract():
    assert contrast_ratio("#000000", "#ffffff") == 21
    assert validate_palette(PALETTE) == PALETTE
    for patch in [
        {"accent": "url(x)"},
        {"text": "#fff"},
        {"text": PALETTE["surface"]},
        {"other": "#ffffff"},
        {"onAccent": PALETTE["accent"]},
    ]:
        with pytest.raises(ValidationError):
            validate_palette({**PALETTE, **patch})


def test_publish_permissions_versions_and_owned_retired_visibility():
    users = get_user_model().objects
    admin = users.create_superuser(email="theme-admin@example.test", full_name="Admin")
    student = users.create_user(email="theme-reader@example.test", full_name="Reader")
    item = CosmeticProduct.objects.create(
        code="galaxy", kind="theme", title_en="Galaxy", title_ar="المجرة"
    )
    client = APIClient()
    client.force_authenticate(user=student)
    url = f"/api/v1/cosmetics/admin/themes/{item.pk}/publish"
    read = "/api/v1/cosmetics/themes"
    body = {"expected_version": 0, "palette": PALETTE}
    assert client.post(url, body, format="json").status_code == 403
    assert client.get(read).data["results"] == []
    client.force_authenticate(user=admin)
    assert client.post(url, {**body, "palette": {}}, format="json").status_code == 400
    assert client.post(url, body, format="json").status_code == 201
    assert client.post(url, body, format="json").status_code == 409
    changed = {**PALETTE, "text": "#ffffff"}
    assert (
        client.post(url, {"expected_version": 1, "palette": changed}, format="json").status_code
        == 201
    )
    assert ThemeRelease.objects.get(product=item, version=1).palette == PALETTE
    client.force_authenticate(user=student)
    result = client.get(read).data["results"][0]
    assert result["version"] == 2 and result["palette"] == changed
    assert result["ownership_id"] is None
    item.refresh_from_db()
    item.status = "retired"
    item.save(update_fields=["status"])
    assert client.get(read).data["results"] == []
    ownership = CosmeticOwnership.objects.create(
        user=student, product=item, source="grant", source_reference="theme-test"
    )
    assert client.get(read).data["results"][0]["ownership_id"] == str(ownership.pk)
