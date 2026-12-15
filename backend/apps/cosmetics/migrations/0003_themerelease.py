import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("cosmetics", "0002_cosmeticgrant_cosmeticequipment"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="ThemeRelease",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("version", models.PositiveIntegerField()),
                ("palette", models.JSONField()),
                ("published_at", models.DateTimeField(auto_now_add=True)),
                ("product", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="theme_releases", to="cosmetics.cosmeticproduct")),
                ("published_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="theme_releases_published", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "ordering": ("-version",),
                "constraints": [
                    models.UniqueConstraint(fields=("product", "version"), name="cosmetic_theme_version_once"),
                    models.CheckConstraint(condition=models.Q(("version__gt", 0)), name="cosmetic_theme_version_gt0"),
                ],
            },
        ),
    ]
