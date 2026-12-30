# Generated for Lock-in Android/Mobile Bearer authentication

import uuid

import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0020_perf_0_1_7_indexes"),
    ]

    operations = [
        migrations.CreateModel(
            name="MobileSessionToken",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4, editable=False, primary_key=True, serialize=False
                    ),
                ),
                (
                    "platform",
                    models.CharField(
                        choices=[("android", "Android"), ("ios", "iOS")],
                        default="android",
                        max_length=16,
                    ),
                ),
                ("device_name", models.CharField(blank=True, max_length=120)),
                ("app_version", models.CharField(blank=True, max_length=32)),
                ("access_token_hash", models.CharField(editable=False, max_length=64, unique=True)),
                (
                    "refresh_token_hash",
                    models.CharField(editable=False, max_length=64, unique=True),
                ),
                ("remember_me", models.BooleanField(default=True)),
                ("access_expires_at", models.DateTimeField(db_index=True)),
                ("refresh_expires_at", models.DateTimeField(db_index=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("rotated_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("last_used_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("revoked_at", models.DateTimeField(blank=True, db_index=True, null=True)),
                (
                    "account_session",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="mobile_token",
                        to="accounts.accountsession",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="mobile_session_tokens",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "ordering": ("-last_used_at",),
                "indexes": [
                    models.Index(
                        fields=("user", "revoked_at", "refresh_expires_at"),
                        name="accounts_mob_tok_active_idx",
                    )
                ],
            },
        ),
    ]
