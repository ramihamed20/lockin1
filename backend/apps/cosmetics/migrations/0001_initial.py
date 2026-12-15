import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    dependencies = [migrations.swappable_dependency(settings.AUTH_USER_MODEL)]

    operations = [
        migrations.CreateModel(
            name="CosmeticProduct",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("code", models.SlugField(max_length=80, unique=True)),
                ("kind", models.CharField(choices=[("theme", "Theme"), ("frame", "Profile frame"), ("banner", "Profile banner"), ("avatar", "Avatar"), ("icon", "App icon"), ("effect", "Visual effect"), ("scene", "Focus scene"), ("timer", "Timer skin"), ("companion", "Companion skin")], max_length=16)),
                ("status", models.CharField(choices=[("draft", "Draft"), ("active", "Active"), ("retired", "Retired")], default="draft", max_length=12)),
                ("title_en", models.CharField(max_length=120)),
                ("title_ar", models.CharField(max_length=120)),
                ("description_en", models.CharField(blank=True, max_length=320)),
                ("description_ar", models.CharField(blank=True, max_length=320)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={
                "ordering": ("code",),
                "indexes": [models.Index(fields=["status", "kind", "code"], name="cosmetic_catalog_lookup_idx")],
                "constraints": [
                    models.CheckConstraint(condition=models.Q(("kind__in", ("theme", "frame", "banner", "avatar", "icon", "effect", "scene", "timer", "companion"))), name="cosmetic_product_kind_valid"),
                    models.CheckConstraint(condition=models.Q(("status__in", ("draft", "active", "retired"))), name="cosmetic_product_status_valid"),
                    models.CheckConstraint(condition=~models.Q(code="") & ~models.Q(title_en="") & ~models.Q(title_ar=""), name="cosmetic_product_identity_set"),
                ],
            },
        ),
        migrations.CreateModel(
            name="CosmeticOwnership",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("source", models.CharField(choices=[("grant", "Grant"), ("purchase", "Purchase")], max_length=12)),
                ("source_reference", models.CharField(max_length=160)),
                ("granted_at", models.DateTimeField(auto_now_add=True)),
                ("product", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="ownerships", to="cosmetics.cosmeticproduct")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="cosmetic_ownerships", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "ordering": ("-granted_at", "id"),
                "indexes": [models.Index(fields=["user", "-granted_at"], name="cosmetic_inventory_time_idx")],
                "constraints": [
                    models.UniqueConstraint(fields=("user", "product"), name="cosmetic_user_product_once"),
                    models.UniqueConstraint(fields=("source", "source_reference", "product"), name="cosmetic_grant_product_once"),
                    models.CheckConstraint(condition=models.Q(("source__in", ("grant", "purchase"))), name="cosmetic_ownership_source_valid"),
                    models.CheckConstraint(condition=~models.Q(source_reference=""), name="cosmetic_ownership_ref_set"),
                ],
            },
        ),
    ]
