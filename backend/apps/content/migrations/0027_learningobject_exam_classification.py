from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("content", "0026_enable_learn_from_others")]
    operations = [migrations.AddField(model_name="learningobject", name="exam_classification", field=models.CharField(max_length=12, choices=[("unclassified", "Unclassified"), ("midterm", "Midterm"), ("final", "Final"), ("both", "Both")], default="unclassified"))]
