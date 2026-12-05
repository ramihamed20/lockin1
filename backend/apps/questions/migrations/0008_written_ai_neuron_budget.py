from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("questions", "0007_written_exams")]

    operations = [
        migrations.AddField(
            model_name="writtenaibudget",
            name="reserved_neurons",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="writtenaibudget",
            name="provider_exhausted",
            field=models.BooleanField(default=False),
        ),
    ]
