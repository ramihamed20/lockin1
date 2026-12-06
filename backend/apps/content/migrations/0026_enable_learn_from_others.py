from django.db import migrations


def enable_campaign(apps, schema_editor):
    campaign = apps.get_model("content", "LearnFromOthersCampaign")
    campaign.objects.using(schema_editor.connection.alias).update_or_create(
        pk=1, defaults={"enabled": True}
    )


class Migration(migrations.Migration):
    dependencies = [("content", "0025_p0_integrity_and_safeguards")]

    operations = [migrations.RunPython(enable_campaign, migrations.RunPython.noop)]
