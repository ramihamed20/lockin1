from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("study_plans", "0025_automatic_study_plan")]
    operations = [migrations.AddField(model_name="studyplan", name="include_lockin_summary", field=models.BooleanField(default=False))]
