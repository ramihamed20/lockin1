import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("questions", "0003_questionanswer"),
        ("content", "0023_learningobject_block_file_export"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name="WrittenQuestion",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("prompt", models.TextField()),
                ("reference_answer", models.TextField()),
                ("rubric", models.JSONField(default=list)),
                ("is_published", models.BooleanField(default=False)),
                ("revision", models.PositiveIntegerField(default=1)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("created_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="+", to=settings.AUTH_USER_MODEL)),
                ("subject", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="written_questions", to="content.catalogsubject")),
            ],
            options={"ordering": ("created_at", "id")},
        ),
        migrations.CreateModel(
            name="WrittenAttempt",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("answer", models.TextField()),
                ("snapshot", models.JSONField(default=dict)),
                ("verdicts", models.JSONField(default=list)),
                ("score_tenths", models.PositiveSmallIntegerField(default=0)),
                ("status", models.CharField(default="review", max_length=24)),
                ("ai_reserved", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("question", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="attempts", to="questions.writtenquestion")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="written_attempts", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "ordering": ("-created_at", "id"),
                "constraints": [
                    models.UniqueConstraint(fields=("user", "question"), name="written_attempt_user_question_unique"),
                    models.CheckConstraint(condition=models.Q(("score_tenths__lte", 100)), name="written_score_max"),
                ],
            },
        ),
        migrations.CreateModel(
            name="WrittenAIBudget",
            fields=[
                ("day", models.DateField(primary_key=True, serialize=False)),
                ("reserved_calls", models.PositiveIntegerField(default=0)),
            ],
        ),
    ]
