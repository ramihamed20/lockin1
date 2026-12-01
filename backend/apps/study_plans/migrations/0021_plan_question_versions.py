from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("study_plans", "0020_plan_assessment_source")]

    operations = [
        migrations.AddField(
            model_name="taskpoolitem",
            name="question_version_ids",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
