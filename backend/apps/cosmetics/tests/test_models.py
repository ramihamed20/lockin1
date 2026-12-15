import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError

from apps.cosmetics.models import CosmeticOwnership, CosmeticProduct

pytestmark = pytest.mark.django_db


@pytest.fixture
def product():
    return CosmeticProduct.objects.create(
        code="galaxy",
        kind=CosmeticProduct.Kind.THEME,
        title_en="Galaxy",
        title_ar="المجرة",
    )


@pytest.fixture
def student():
    return get_user_model().objects.create_user(
        email="cosmetic-student@example.test", full_name="Cosmetic Student"
    )


def own(student, product, reference="test-grant-1"):
    return CosmeticOwnership.objects.create(
        user=student,
        product=product,
        source=CosmeticOwnership.Source.GRANT,
        source_reference=reference,
    )


def test_new_product_is_draft_and_codes_are_unique(product):
    assert product.status == CosmeticProduct.Status.DRAFT
    assert str(product) == "galaxy"
    with pytest.raises(IntegrityError), transaction.atomic():
        CosmeticProduct.objects.create(
            code=product.code, kind=product.kind, title_en="Copy", title_ar="نسخة"
        )


@pytest.mark.parametrize("patch", [{"kind": "unknown"}, {"status": "invalid"}, {"title_ar": ""}])
def test_database_rejects_invalid_catalogue_values(patch):
    fields = {"code": "invalid-test", "kind": "theme", "title_en": "Test", "title_ar": "اختبار"}
    fields.update(patch)
    with pytest.raises(IntegrityError), transaction.atomic():
        CosmeticProduct.objects.create(**fields)


def test_duplicate_ownership_rejected_even_with_different_reference(student, product):
    own(student, product)
    with pytest.raises(IntegrityError), transaction.atomic():
        own(student, product, reference="test-grant-2")
    assert CosmeticOwnership.objects.filter(user=student, product=product).count() == 1


def test_grant_reference_cannot_be_reused_for_same_product_and_other_student(student, product):
    own(student, product)
    other = get_user_model().objects.create_user(
        email="other-cosmetic@example.test", full_name="Other Student"
    )
    with pytest.raises(IntegrityError), transaction.atomic():
        own(other, product)


@pytest.mark.parametrize("patch", [{"source": "unknown"}, {"source_reference": ""}])
def test_database_rejects_invalid_ownership_source(student, product, patch):
    fields = {
        "user": student,
        "product": product,
        "source": "grant",
        "source_reference": "test-grant-1",
    }
    fields.update(patch)
    with pytest.raises(IntegrityError), transaction.atomic():
        CosmeticOwnership.objects.create(**fields)


def test_retirement_preserves_existing_ownership_and_prevents_product_deletion(student, product):
    ownership = own(student, product)
    product.status = CosmeticProduct.Status.RETIRED
    product.save(update_fields=["status"])
    assert CosmeticOwnership.objects.filter(pk=ownership.pk).exists()
    assert str(ownership) == f"{student.pk}:{product.pk}"
    with pytest.raises(ProtectedError):
        product.delete()
