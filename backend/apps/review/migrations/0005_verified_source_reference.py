from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("review", "0004_answer_confidence_and_time")]

    operations = [
        migrations.AddField(
            model_name="reviewitem",
            name="source_reference",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="mistakeevent",
            name="source_reference_snapshot",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
