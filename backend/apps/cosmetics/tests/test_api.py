import pytest
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APIClient

from apps.cosmetics.models import CosmeticEquipment, CosmeticOwnership, CosmeticProduct

pytestmark = pytest.mark.django_db

CATALOG = "/api/v1/cosmetics/catalog"
INVENTORY = "/api/v1/cosmetics/inventory"
EQUIPPED = "/api/v1/cosmetics/equipped"


@pytest.fixture
def student():
    return get_user_model().objects.create_user(
        email="cosmetic-api-student@example.test", full_name="Cosmetics Student"
    )


@pytest.fixture
def other():
    return get_user_model().objects.create_user(
        email="cosmetic-api-other@example.test", full_name="Other Student"
    )


@pytest.fixture
def client(student):
    client = APIClient()
    client.force_authenticate(user=student)
    return client


def product(code, kind="theme", status="active"):
    return CosmeticProduct.objects.create(
        code=code, kind=kind, status=status, title_en=code, title_ar="منتج"
    )


def own(user, item, reference="api-grant"):
    return CosmeticOwnership.objects.create(
        user=user, product=item, source="grant", source_reference=reference
    )


def test_anonymous_and_disabled_domain_denied(client):
    assert APIClient().get(CATALOG).status_code in (401, 403)
    with override_settings(COSMETICS_API_ENABLED=False):
        assert client.get(CATALOG).status_code == 403
    with override_settings(ENVIRONMENT="production"):
        assert client.get(CATALOG).status_code == 403


def test_explicit_production_store_gate(client):
    with override_settings(
        SETTINGS_MODULE="config.settings.production",
        ENVIRONMENT="production",
        COSMETICS_API_ENABLED=True,
        STORE_V1_ENABLED=True,
    ):
        assert client.get("/api/v1/store/summary").status_code == 200
        response = client.get("/api/v1/store/themes")
        assert response.status_code == 200
        assert len(response.json()["themes"]) == 15
        assert APIClient().get("/api/v1/store/summary").status_code in (401, 403)
    with override_settings(
        SETTINGS_MODULE="config.settings.production",
        ENVIRONMENT="production",
        COSMETICS_API_ENABLED=False,
    ):
        assert client.get("/api/v1/store/summary").status_code == 403


def test_catalog_is_paginated_and_does_not_show_unpublished_products(client, student, other):
    galaxy = product("galaxy")
    own(student, galaxy)
    forest = product("forest")
    own(other, forest, "other-grant")
    product("draft", status="draft")
    product("retired", status="retired")
    product("gold-frame", kind="frame")

    response = client.get(CATALOG, {"kind": "theme", "page_size": 1})
    assert response.status_code == 200
    assert response.data["count"] == 2
    assert response.data["results"][0]["code"] == "forest"
    assert response.data["results"][0]["owned"] is False
    assert response.data["next"]
    second = client.get(CATALOG, {"kind": "theme", "page_size": 1, "page": 2})
    assert second.data["results"][0]["owned"] is True
    assert client.get(CATALOG, {"kind": "unknown"}).status_code == 400
    assert "no-store" in response.headers["Cache-Control"]


def test_product_detail_only_exposes_active_product(client):
    active = product("galaxy")
    draft = product("draft", status="draft")
    assert client.get(f"/api/v1/cosmetics/products/{active.pk}").status_code == 200
    assert client.get(f"/api/v1/cosmetics/products/{draft.pk}").status_code == 404


def test_inventory_only_shows_current_users_owned_active_or_retired_items(client, student, other):
    active = own(student, product("galaxy"))
    retired = own(student, product("retired", status="retired"), "retired-grant")
    own(other, product("forest"), "other-grant")
    own(student, product("draft", status="draft"), "draft-grant")
    response = client.get(INVENTORY)
    assert response.status_code == 200
    assert {row["id"] for row in response.data["results"]} == {str(active.pk), str(retired.pk)}
    assert all(
        "source_reference" not in row and "user" not in row for row in response.data["results"]
    )


def test_patch_equip_and_reset_owned_cosmetic_without_subscription(client, student):
    owned = own(student, product("galaxy"))
    body = {"slot": "theme", "ownership_id": str(owned.pk)}
    response = client.patch(EQUIPPED, body, format="json")
    assert response.status_code == 200
    assert response.data["results"][0]["ownership"]["id"] == str(owned.pk)
    assert client.patch(EQUIPPED, body, format="json").status_code == 200
    assert CosmeticEquipment.objects.count() == 1
    assert client.get(EQUIPPED).data["results"][0]["slot"] == "theme"
    reset = client.patch(EQUIPPED, {"slot": "theme", "ownership_id": None}, format="json")
    assert reset.status_code == 200
    assert reset.data["results"] == []
    assert CosmeticOwnership.objects.filter(pk=owned.pk).exists()


def test_patch_rejects_foreign_ownership_wrong_slot_and_unexpected_fields(client, student, other):
    owned = own(student, product("galaxy"))
    foreign = own(other, product("forest"), "other-grant")
    response = client.patch(
        EQUIPPED, {"slot": "theme", "ownership_id": str(foreign.pk)}, format="json"
    )
    assert response.status_code == 403
    response = client.patch(
        EQUIPPED, {"slot": "frame", "ownership_id": str(owned.pk)}, format="json"
    )
    assert response.status_code == 400
    for payload in [
        {"slot": "theme"},
        {"slot": "theme", "ownership_id": "bad-id"},
        {"slot": "theme", "ownership_id": str(owned.pk), "user_id": str(other.pk)},
    ]:
        assert client.patch(EQUIPPED, payload, format="json").status_code == 400
    assert not CosmeticEquipment.objects.exists()


def test_suspended_account_denied(client, student):
    student.status = "suspended"
    student.save(update_fields=["status", "is_active"])
    assert client.get(INVENTORY).status_code == 403


def test_session_mutation_without_csrf_is_denied(student):
    browser = APIClient(enforce_csrf_checks=True)
    browser.force_login(student)
    response = browser.patch(EQUIPPED, {"slot": "theme", "ownership_id": None}, format="json")
    assert response.status_code == 403
