import pytest
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APIClient

from apps.cosmetics.models import CosmeticGrant, CosmeticOwnership, CosmeticProduct

pytestmark = pytest.mark.django_db
DRAFTS = "/api/v1/cosmetics/admin/theme-drafts"
GRANTS = "/api/v1/cosmetics/admin/grants"
PALETTE = {
    "background": "#110e24",
    "surface": "#282044",
    "text": "#f1ebff",
    "muted": "#c8bce7",
    "accent": "#b6a0ff",
    "onAccent": "#1b1335",
}


def test_admin_draft_publish_grant_and_student_inventory():
    users = get_user_model().objects
    admin = users.create_superuser(email="store-admin@example.test", full_name="Admin")
    student = users.create_user(email="store-student@example.test", full_name="Student")
    client = APIClient()
    client.force_authenticate(student)
    body = {"code": "pilot-galaxy", "title_en": "Galaxy", "title_ar": "المجرة"}
    assert client.post(DRAFTS, body, format="json").status_code == 403
    client.force_authenticate(admin)
    assert client.post(DRAFTS, {**body, "status": "active"}, format="json").status_code == 400
    created = client.post(DRAFTS, body, format="json")
    assert created.status_code == 201
    product_id = created.data["id"]
    assert created.data["status"] == "draft"
    assert client.post(DRAFTS, body, format="json").status_code == 400
    assert client.get(DRAFTS).data["count"] == 1
    grant = {
        "user_id": str(student.pk),
        "product_id": product_id,
        "reference": "pilot-1",
        "reason": "Synthetic test",
    }
    assert client.post(GRANTS, grant, format="json").status_code == 400
    assert (
        client.post(
            f"/api/v1/cosmetics/admin/themes/{product_id}/publish",
            {"expected_version": 0, "palette": PALETTE},
            format="json",
        ).status_code
        == 201
    )
    first = client.post(GRANTS, grant, format="json")
    assert first.status_code == 200
    assert client.post(GRANTS, grant, format="json").data["id"] == first.data["id"]
    assert CosmeticGrant.objects.count() == 1
    assert CosmeticOwnership.objects.count() == 1
    client.force_authenticate(student)
    assert client.post(GRANTS, grant, format="json").status_code == 403
    assert client.get("/api/v1/cosmetics/inventory").data["results"][0]["id"] == first.data["id"]
    assert (
        client.patch(
            "/api/v1/cosmetics/equipped",
            {"slot": "theme", "ownership_id": first.data["id"]},
            format="json",
        ).status_code
        == 200
    )


def test_staging_guard_rejects_production_like_profile_without_isolation():
    admin = get_user_model().objects.create_superuser(
        email="store-guard@example.test", full_name="Admin"
    )
    client = APIClient()
    client.force_authenticate(admin)
    with override_settings(
        ENVIRONMENT="production",
        DEPLOYMENT_ENVIRONMENT="staging",
        STAGING_FEATURE_PARITY=True,
        COSMETICS_API_ENABLED=True,
    ):
        assert client.get(DRAFTS).status_code == 403
    assert not CosmeticProduct.objects.exists()
