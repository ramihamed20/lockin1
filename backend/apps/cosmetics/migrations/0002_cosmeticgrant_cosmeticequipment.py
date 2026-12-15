import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("cosmetics", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="CosmeticGrant",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("reason", models.CharField(max_length=300)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("actor", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="cosmetic_grants_issued", to=settings.AUTH_USER_MODEL)),
                ("ownership", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, related_name="manual_grant", to="cosmetics.cosmeticownership")),
            ],
            options={
                "constraints": [
                    models.CheckConstraint(condition=~models.Q(reason=""), name="cosmetic_grant_reason_set"),
                ],
            },
        ),
        migrations.CreateModel(
            name="CosmeticEquipment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("slot", models.CharField(choices=[("theme", "Theme"), ("frame", "Profile frame"), ("banner", "Profile banner"), ("avatar", "Avatar"), ("icon", "App icon"), ("effect", "Visual effect"), ("scene", "Focus scene"), ("timer", "Timer skin"), ("companion", "Companion skin")], max_length=16)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("ownership", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="equipment", to="cosmetics.cosmeticownership")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="cosmetic_equipment", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(fields=("user", "slot"), name="cosmetic_slot_once"),
                    models.CheckConstraint(condition=models.Q(("slot__in", ("theme", "frame", "banner", "avatar", "icon", "effect", "scene", "timer", "companion"))), name="cosmetic_slot_valid"),
                ],
            },
        ),
    ]
