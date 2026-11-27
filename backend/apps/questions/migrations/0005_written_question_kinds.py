from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("questions", "0004_written_questions")]

    operations = [
        migrations.AddField(
            model_name="writtenquestion",
            name="kind",
            field=models.CharField(
                choices=[("complete", "Complete"), ("enumerate", "Enumerate"), ("explain", "Explain or mention")],
                default="explain",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="writtenquestion",
            name="response_slots",
            field=models.PositiveSmallIntegerField(default=1),
        ),
        migrations.AddConstraint(
            model_name="writtenquestion",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(kind="complete", response_slots__in=[1, 2])
                    | models.Q(kind="enumerate", response_slots__gte=1, response_slots__lte=10)
                    | models.Q(kind="explain", response_slots=1)
                ),
                name="written_valid_slots",
            ),
        ),
    ]
