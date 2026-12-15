from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0020_libyana_hybrid_autopay")]

    operations = [
        migrations.AddField(
            model_name="transfertopup",
            name="card_digest",
            field=models.CharField(max_length=64, null=True, blank=True, unique=True, editable=False),
        ),
        migrations.AddField(
            model_name="transfertopup",
            name="card_ciphertext",
            field=models.TextField(blank=True, default="", editable=False),
        ),
    ]
