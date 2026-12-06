from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("questions", "0009_merge_written_ai_budget")]

    operations = [
        migrations.AlterField(
            model_name="writtenexamsession",
            name="status",
            field=models.CharField(
                max_length=20,
                default="in_progress",
                choices=[
                    ("in_progress", "In progress"),
                    ("discarded", "Discarded"),
                    ("submitted", "Submitted"),
                    ("queued", "Queued"),
                    ("analyzing", "Analyzing"),
                    ("grading", "Grading"),
                    ("completed", "Completed"),
                    ("pending_review", "Pending review"),
                    ("failed", "Retry available"),
                ],
            ),
        ),
    ]
