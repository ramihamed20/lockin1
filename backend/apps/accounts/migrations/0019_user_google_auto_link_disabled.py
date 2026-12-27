from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0018_telegram_oidc_auth")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="google_auto_link_disabled",
            field=models.BooleanField(default=False),
        ),
    ]
