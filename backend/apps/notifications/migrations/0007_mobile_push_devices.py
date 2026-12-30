# Generated for Lock-in Android/iOS native push notifications (FCM HTTP v1)

import uuid

import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0021_mobile_session_token"),
        ("notifications", "0006_study_briefing_preferences"),
    ]

    operations = [
        migrations.CreateModel(
            name="MobilePushDevice",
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
                ("token_hash", models.CharField(editable=False, max_length=64, unique=True)),
                ("device_token", models.TextField()),
                ("app_version", models.CharField(blank=True, max_length=32)),
                ("locale", models.CharField(default="ar", max_length=2)),
                ("active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "account_session",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="mobile_push_devices",
                        to="accounts.accountsession",
                    ),
                ),
            ],
            options={
                "indexes": [
                    models.Index(fields=("platform", "active"), name="mob_push_plat_active_idx")
                ],
            },
        ),
        migrations.CreateModel(
            name="MobilePushDelivery",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True, primary_key=True, serialize=False, verbose_name="ID"
                    ),
                ),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("pending", "Pending"),
                            ("sending", "Sending"),
                            ("accepted", "Accepted by push provider"),
                            ("failed", "Failed"),
                            ("cancelled", "Cancelled"),
                        ],
                        default="pending",
                        max_length=12,
                    ),
                ),
                ("attempts", models.PositiveSmallIntegerField(default=0)),
                ("next_attempt_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("locked_until", models.DateTimeField(blank=True, null=True)),
                ("lock_token", models.UUIDField(blank=True, null=True)),
                ("error_code", models.CharField(blank=True, max_length=40)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "device",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        to="notifications.mobilepushdevice",
                    ),
                ),
                (
                    "notification",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        to="notifications.notification",
                    ),
                ),
            ],
            options={
                "indexes": [
                    models.Index(
                        fields=("status", "next_attempt_at"), name="mob_push_delivery_due_idx"
                    )
                ],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("notification", "device"), name="mobile_push_delivery_unique"
                    )
                ],
            },
        ),
    ]
