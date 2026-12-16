from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("questions", "0010_writtenexamsession_discarded")]

    operations = [
        migrations.AddField(
            model_name="writtenattempt",
            name="practice_round",
            field=models.UUIDField(blank=True, null=True),
        ),
        migrations.RemoveConstraint(
            model_name="writtenattempt",
            name="written_attempt_user_question_unique",
        ),
        migrations.AddConstraint(
            model_name="writtenattempt",
            constraint=models.UniqueConstraint(
                fields=("user", "question"),
                condition=models.Q(practice_round__isnull=True),
                name="written_attempt_user_question_unique",
            ),
        ),
        migrations.AddConstraint(
            model_name="writtenattempt",
            constraint=models.UniqueConstraint(
                fields=("user", "question", "practice_round"),
                condition=models.Q(practice_round__isnull=False),
                name="written_attempt_round_unique",
            ),
        ),
    ]
