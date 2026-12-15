from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("payments", "0008_installment_agreements")]
    operations = [
        migrations.AlterField(
            model_name="payment",
            name="method",
            field=models.CharField(
                choices=[("provider", "Online provider"), ("libyana", "Libyana recharge card"), ("wallet", "Lock-in prepaid wallet")],
                default="provider", max_length=16,
            ),
        ),
    ]
