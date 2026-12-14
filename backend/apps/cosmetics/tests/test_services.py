import pytest
from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied, ValidationError

from apps.cosmetics.models import (
    CosmeticEquipment,
    CosmeticGrant,
    CosmeticOwnership,
    CosmeticProduct,
)
from apps.cosmetics.services import (
    equip_cosmetic,
    equipped_cosmetics,
    grant_cosmetic,
    unequip_cosmetic,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def admin():
    return get_user_model().objects.create_superuser(
        email="cosmetics-admin@example.test", full_name="Cosmetics Admin", password="test-password"
    )


@pytest.fixture
def student():
    return get_user_model().objects.create_user(
        email="cosmetics-owner@example.test", full_name="Cosmetics Owner"
    )


@pytest.fixture
def other():
    return get_user_model().objects.create_user(
        email="cosmetics-other@example.test", full_name="Other Student"
    )


def make_product(code, kind="theme", status="active"):
    return CosmeticProduct.objects.create(
        code=code, kind=kind, status=status, title_en=code, title_ar="منتج"
    )


def grant(admin, student, product, reference="gift-1", reason="Test grant"):
    return grant_cosmetic(
        actor_id=admin.pk,
        user_id=student.pk,
        product_id=product.pk,
        reference=reference,
        reason=reason,
    )


def test_manual_grant_requires_admin_and_active_product(admin, student):
    product = make_product("galaxy")
    with pytest.raises(PermissionDenied):
        grant(student, student, product)
    with pytest.raises(ValidationError):
        grant(admin, student, make_product("draft", status="draft"))
    assert not CosmeticOwnership.objects.exists()


def test_grant_exact_retry_preserves_ownership_and_audit(admin, student):
    product = make_product("galaxy")
    original = grant(admin, student, product)
    product.status = "retired"
    product.save(update_fields=["status"])
    assert grant(admin, student, product).pk == original.pk
    assert CosmeticOwnership.objects.count() == 1
    assert CosmeticGrant.objects.get().actor_id == admin.pk


def test_grant_reference_conflict_and_duplicate_product(admin, student, other):
    product = make_product("galaxy")
    grant(admin, student, product)
    with pytest.raises(ValidationError):
        grant(admin, other, product)
    with pytest.raises(ValidationError):
        grant(admin, student, product, reason="Changed")
    with pytest.raises(ValidationError):
        grant(admin, student, product, reference="gift-2")
    assert CosmeticOwnership.objects.count() == 1
    assert CosmeticGrant.objects.count() == 1


def test_equip_rejects_another_users_ownership(admin, student, other):
    owned = grant(admin, student, make_product("galaxy"))
    with pytest.raises(PermissionDenied):
        equip_cosmetic(user_id=other.pk, ownership_id=owned.pk)
    assert not CosmeticEquipment.objects.exists()


def test_equipment_switch_and_reset_preserve_ownership(admin, student):
    first = grant(admin, student, make_product("galaxy"))
    second = grant(admin, student, make_product("forest"), reference="gift-2")
    frame = grant(admin, student, make_product("gold", "frame"), reference="gift-3")
    initial = equip_cosmetic(user_id=student.pk, ownership_id=first.pk)
    assert equip_cosmetic(user_id=student.pk, ownership_id=first.pk).pk == initial.pk
    assert equip_cosmetic(user_id=student.pk, ownership_id=second.pk).pk == initial.pk
    equip_cosmetic(user_id=student.pk, ownership_id=frame.pk)
    assert list(equipped_cosmetics(user_id=student.pk).values_list("slot", flat=True)) == [
        "frame",
        "theme",
    ]
    unequip_cosmetic(user_id=student.pk, slot="theme")
    unequip_cosmetic(user_id=student.pk, slot="theme")
    assert CosmeticOwnership.objects.filter(user=student).count() == 3
    assert list(equipped_cosmetics(user_id=student.pk).values_list("slot", flat=True)) == ["frame"]


def test_retired_owned_product_remains_usable_but_draft_does_not(admin, student):
    product = make_product("galaxy")
    owned = grant(admin, student, product)
    product.status = "retired"
    product.save(update_fields=["status"])
    equip_cosmetic(user_id=student.pk, ownership_id=owned.pk)
    assert equipped_cosmetics(user_id=student.pk).count() == 1
    product.status = "draft"
    product.save(update_fields=["status"])
    assert not equipped_cosmetics(user_id=student.pk).exists()
    with pytest.raises(PermissionDenied):
        equip_cosmetic(user_id=student.pk, ownership_id=owned.pk)


def test_selector_rejects_inconsistent_raw_equipment(admin, student, other):
    owned = grant(admin, student, make_product("galaxy"))
    row = CosmeticEquipment.objects.create(user=other, slot="theme", ownership=owned)
    assert not equipped_cosmetics(user_id=other.pk).exists()
    row.user = student
    row.slot = "frame"
    row.save(update_fields=["user", "slot"])
    assert not equipped_cosmetics(user_id=student.pk).exists()


def test_inactive_account_cannot_equip_or_receive_grant(admin, student):
    owned = grant(admin, student, make_product("galaxy"))
    equip_cosmetic(user_id=student.pk, ownership_id=owned.pk)
    student.status = "suspended"
    student.save(update_fields=["status", "is_active"])
    assert not equipped_cosmetics(user_id=student.pk).exists()
    with pytest.raises(PermissionDenied):
        equip_cosmetic(user_id=student.pk, ownership_id=owned.pk)
    with pytest.raises(ValidationError):
        grant(admin, student, make_product("forest"), reference="gift-2")
