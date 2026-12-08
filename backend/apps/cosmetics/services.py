"""Cosmetics domain services. No wallet integration yet."""

from uuid import UUID

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.db.models import F, QuerySet

from apps.accounts.models import User

from .models import CosmeticEquipment, CosmeticGrant, CosmeticOwnership, CosmeticProduct


def _active(user: User | None) -> bool:
    return bool(user and user.is_active and user.status == User.Status.ACTIVE)


@transaction.atomic
def grant_cosmetic(
    *,
    actor_id: UUID,
    user_id: UUID,
    product_id: UUID,
    reference: str,
    reason: str,
) -> CosmeticOwnership:
    """Grant a published item once; exact retries return the original record.

    Superuser-only while a dedicated admin capability has not been designed.
    A grant never creates a payment or changes XP. Lock users in stable order
    before locking the product; concurrent requests for one product serialize.
    """
    users = {
        user.pk: user
        for user in User.objects.select_for_update()
        .filter(pk__in={actor_id, user_id})
        .order_by("pk")
    }
    actor = users.get(actor_id)
    recipient = users.get(user_id)
    if actor is None or not _active(actor) or not actor.is_superuser:
        raise PermissionDenied("Cosmetic grants require an active superuser.")
    if recipient is None or not _active(recipient):
        raise ValidationError("Recipient is unavailable.")
    reference = reference.strip()
    reason = reason.strip()
    if not reference or len(reference) > 160 or not reason or len(reason) > 300:
        raise ValidationError("A valid grant reference and reason are required.")

    product = CosmeticProduct.objects.select_for_update().filter(pk=product_id).first()
    if product is None:
        raise ValidationError("Product is unavailable.")

    existing = CosmeticOwnership.objects.filter(
        source=CosmeticOwnership.Source.GRANT,
        source_reference=reference,
        product=product,
    ).first()
    if existing is not None:
        audit = CosmeticGrant.objects.filter(ownership=existing).first()
        if (
            existing.user_id == user_id
            and audit is not None
            and audit.actor_id == actor_id
            and audit.reason == reason
        ):
            return existing
        raise ValidationError("Grant reference conflicts with an existing operation.")

    if product.status != CosmeticProduct.Status.ACTIVE:
        raise ValidationError("Product is unavailable.")
    if CosmeticOwnership.objects.filter(user=recipient, product=product).exists():
        raise ValidationError("Product is already owned.")

    ownership = CosmeticOwnership.objects.create(
        user=recipient,
        product=product,
        source=CosmeticOwnership.Source.GRANT,
        source_reference=reference,
    )
    CosmeticGrant.objects.create(ownership=ownership, actor=actor, reason=reason)
    return ownership


@transaction.atomic
def equip_cosmetic(
    *, user_id: UUID, ownership_id: UUID, expected_slot: str | None = None
) -> CosmeticEquipment:
    """Select an owned cosmetic. Retired products remain usable by owners."""
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not _active(user):
        raise PermissionDenied("Account is unavailable.")

    ownership = (
        CosmeticOwnership.objects.select_for_update()
        .filter(pk=ownership_id, user=user)
        .first()
    )
    if ownership is None:
        raise PermissionDenied("Cosmetic is unavailable.")
    product = CosmeticProduct.objects.select_for_update().get(pk=ownership.product_id)
    if product.status not in (CosmeticProduct.Status.ACTIVE, CosmeticProduct.Status.RETIRED):
        raise PermissionDenied("Cosmetic is unavailable.")

    if expected_slot is not None and product.kind != expected_slot:
        raise ValidationError("Cosmetic does not match the requested slot.")

    equipment, _ = CosmeticEquipment.objects.update_or_create(
        user=user,
        slot=product.kind,
        defaults={"ownership": ownership},
    )
    return equipment


@transaction.atomic
def unequip_cosmetic(*, user_id: UUID, slot: str) -> None:
    """Reset a slot without changing permanent ownership."""
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if user is None or not _active(user):
        raise PermissionDenied("Account is unavailable.")
    if slot not in CosmeticProduct.Kind.values:
        raise ValidationError("Unknown cosmetic slot.")
    CosmeticEquipment.objects.filter(user=user, slot=slot).delete()


def equipped_cosmetics(*, user_id: UUID) -> QuerySet[CosmeticEquipment]:
    """Fail closed on inconsistent ownership, slot, product or account state."""
    return (
        CosmeticEquipment.objects.filter(
            user_id=user_id,
            user__status=User.Status.ACTIVE,
            user__is_active=True,
            ownership__user_id=F("user_id"),
            ownership__product__kind=F("slot"),
            ownership__product__status__in=(
                CosmeticProduct.Status.ACTIVE,
                CosmeticProduct.Status.RETIRED,
            ),
        )
        .select_related("ownership__product")
        .order_by("slot")
    )
