"""Versioned publication with the same preview palette contract as React."""

import re
from uuid import UUID

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction

from apps.accounts.models import User

from .models import CosmeticProduct, ThemeRelease

ROLES = ("background", "surface", "text", "muted", "accent", "onAccent")
PAIRS = (
    ("text", "background"),
    ("text", "surface"),
    ("muted", "background"),
    ("muted", "surface"),
    ("accent", "background"),
    ("accent", "surface"),
    ("onAccent", "accent"),
)
HEX = re.compile(r"#[0-9a-fA-F]{6}")


def luminance(color: str) -> float:
    channels = [int(color[index : index + 2], 16) / 255 for index in (1, 3, 5)]
    red, green, blue = (
        value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4
        for value in channels
    )
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast_ratio(first: str, second: str) -> float:
    a, b = luminance(first), luminance(second)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)


def validate_palette(value: object) -> dict[str, str]:
    if not isinstance(value, dict) or set(value) != set(ROLES):
        raise ValidationError("Exactly six supported palette roles are required.")
    result: dict[str, str] = {}
    for role in ROLES:
        color = value[role]
        if not isinstance(color, str) or HEX.fullmatch(color) is None:
            raise ValidationError(f"{role}: expected six-digit hex color.")
        result[role] = color.lower()
    for first, second in PAIRS:
        if contrast_ratio(result[first], result[second]) < 4.5:
            raise ValidationError(f"{first}/{second}: contrast must be at least 4.5:1.")
    return result


class StaleThemeVersion(Exception):
    """The expected release is no longer current."""


@transaction.atomic
def publish_theme(
    *, actor_id: UUID, product_id: UUID, expected_version: int, palette: object
) -> ThemeRelease:
    actor = User.objects.select_for_update().filter(pk=actor_id).first()
    if (
        actor is None
        or not actor.is_superuser
        or not actor.is_active
        or actor.status != User.Status.ACTIVE
    ):
        raise PermissionDenied("Theme publication requires an active superuser.")
    product = CosmeticProduct.objects.select_for_update().filter(pk=product_id).first()
    if (
        product is None
        or product.kind != CosmeticProduct.Kind.THEME
        or product.status == CosmeticProduct.Status.RETIRED
    ):
        raise ValidationError("Theme product is unavailable.")
    normalized = validate_palette(palette)
    current = ThemeRelease.objects.filter(product=product).first()
    version = current.version if current else 0
    if type(expected_version) is not int or not 0 <= expected_version < 2147483647:
        raise ValidationError("Invalid expected version.")
    if expected_version != version:
        raise StaleThemeVersion()
    release = ThemeRelease.objects.create(
        product=product, version=version + 1, palette=normalized, published_by=actor
    )
    if product.status == CosmeticProduct.Status.DRAFT:
        product.status = CosmeticProduct.Status.ACTIVE
        product.save(update_fields=["status", "updated_at"])
    return release
