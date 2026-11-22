"""Optional Explain AI feedback; no existing attempt or score is changed."""
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("knowledge", "0005_explainattempt_confidence_and_more")]

    operations = [
        migrations.AddField(
            model_name="studytoolsettings",
            name="ai_evaluation_enabled",
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name="ExplainAIDailyBudget",
            fields=[
                ("day", models.DateField(primary_key=True, serialize=False)),
                ("reserved_calls", models.PositiveIntegerField(default=0)),
            ],
        ),
        migrations.CreateModel(
            name="ExplainAIEvaluation",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("status", models.CharField(default="processing", max_length=20)),
                ("provider", models.CharField(default="cloudflare", max_length=30)),
                ("model", models.CharField(max_length=120)),
                ("question_revision", models.PositiveBigIntegerField()),
                ("source_version_id", models.UUIDField()),
                ("source_file_id", models.UUIDField()),
                ("result", models.JSONField(default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "attempt",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="ai_review",
                        to="knowledge.explainattempt",
                    ),
                ),
            ],
        ),
    ]
