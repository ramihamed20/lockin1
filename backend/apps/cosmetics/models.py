"""Dormant catalogue and ownership foundation; not a checkout implementation."""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class CosmeticProduct(models.Model):
    class Kind(models.TextChoices):
        THEME = "theme", "Theme"
        FRAME = "frame", "Profile frame"
        BANNER = "banner", "Profile banner"
        AVATAR = "avatar", "Avatar"
        ICON = "icon", "App icon"
        EFFECT = "effect", "Visual effect"
        SCENE = "scene", "Focus scene"
        TIMER = "timer", "Timer skin"
        COMPANION = "companion", "Companion skin"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ACTIVE = "active", "Active"
        RETIRED = "retired", "Retired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.SlugField(max_length=80, unique=True)
    kind = models.CharField(max_length=16, choices=Kind.choices)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    title_en = models.CharField(max_length=120)
    title_ar = models.CharField(max_length=120)
    description_en = models.CharField(max_length=320, blank=True)
    description_ar = models.CharField(max_length=320, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("code",)
        indexes = [
            models.Index(fields=("status", "kind", "code"), name="cosmetic_catalog_lookup_idx")
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    kind__in=(
                        "theme", "frame", "banner", "avatar", "icon",
                        "effect", "scene", "timer", "companion",
                    )
                ),
                name="cosmetic_product_kind_valid",
            ),
            models.CheckConstraint(
                condition=Q(status__in=("draft", "active", "retired")),
                name="cosmetic_product_status_valid",
            ),
            models.CheckConstraint(
                condition=~Q(code="") & ~Q(title_en="") & ~Q(title_ar=""),
                name="cosmetic_product_identity_set",
            ),
        ]

    def __str__(self) -> str:
        return self.code


class CosmeticOwnership(models.Model):
    """One permanent ownership record per student and product.

    No subscription expiry is stored. Retiring a product must not delete
    ownership. Future audited grant/purchase services own writes; this
    foundation exposes no student API, automatic grant, or payment operation.
    """

    class Source(models.TextChoices):
        GRANT = "grant", "Grant"
        PURCHASE = "purchase", "Purchase"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="cosmetic_ownerships"
    )
    product = models.ForeignKey(
        CosmeticProduct, on_delete=models.PROTECT, related_name="ownerships"
    )
    source = models.CharField(max_length=12, choices=Source.choices)
    source_reference = models.CharField(max_length=160)
    granted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-granted_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("user", "product"), name="cosmetic_user_product_once"
            ),
            models.UniqueConstraint(
                fields=("source", "source_reference", "product"),
                name="cosmetic_grant_product_once",
            ),
            models.CheckConstraint(
                condition=Q(source__in=("grant", "purchase")),
                name="cosmetic_ownership_source_valid",
            ),
            models.CheckConstraint(
                condition=~Q(source_reference=""), name="cosmetic_ownership_ref_set"
            ),
        ]
        indexes = [
            models.Index(fields=("user", "-granted_at"), name="cosmetic_inventory_time_idx")
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.product_id}"


class CosmeticGrant(models.Model):
    """Audit provenance for an explicit, non-financial administrative grant."""

    ownership = models.OneToOneField(
        CosmeticOwnership, on_delete=models.PROTECT, related_name="manual_grant"
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="cosmetic_grants_issued"
    )
    reason = models.CharField(max_length=300)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=~Q(reason=""), name="cosmetic_grant_reason_set")
        ]

    def __str__(self) -> str:
        return str(self.ownership_id)


class CosmeticEquipment(models.Model):
    """A selected cosmetic per user and slot.

    Cross-table ownership and slot checks are enforced by services and read
    selectors. Never expose this model through an unrestricted CRUD endpoint.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="cosmetic_equipment"
    )
    slot = models.CharField(max_length=16, choices=CosmeticProduct.Kind.choices)
    ownership = models.OneToOneField(
        CosmeticOwnership, on_delete=models.CASCADE, related_name="equipment"
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("user", "slot"), name="cosmetic_slot_once"),
            models.CheckConstraint(
                condition=Q(
                    slot__in=(
                        "theme", "frame", "banner", "avatar", "icon",
                        "effect", "scene", "timer", "companion",
                    )
                ),
                name="cosmetic_slot_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}:{self.slot}"


class ThemeRelease(models.Model):
    """Published theme preview palette. Publication service owns all writes."""

    product = models.ForeignKey(
        CosmeticProduct, on_delete=models.PROTECT, related_name="theme_releases"
    )
    version = models.PositiveIntegerField()
    palette = models.JSONField()
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="theme_releases_published"
    )
    published_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version",)
        constraints = [
            models.UniqueConstraint(
                fields=("product", "version"), name="cosmetic_theme_version_once"
            ),
            models.CheckConstraint(condition=Q(version__gt=0), name="cosmetic_theme_version_gt0"),
        ]

    def __str__(self) -> str:
        return f"{self.product_id}:v{self.version}"
