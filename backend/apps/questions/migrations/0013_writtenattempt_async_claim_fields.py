# Generated manually for strictly expand-only WrittenAttempt durable async claim fields.

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("questions", "0012_writtenattempt_written_attempt_user_time_idx_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="writtenattempt",
            name="claim_expires_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="writtenattempt",
            name="claim_token",
            field=models.UUIDField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="writtenattempt",
            name="next_attempt_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="writtenattempt",
            name="retry_count",
            field=models.PositiveSmallIntegerField(default=0),
        ),
        migrations.AddIndex(
            model_name="writtenattempt",
            index=models.Index(
                fields=["status", "claim_expires_at", "next_attempt_at"],
                name="written_attempt_claim_idx",
            ),
        ),
    ]
