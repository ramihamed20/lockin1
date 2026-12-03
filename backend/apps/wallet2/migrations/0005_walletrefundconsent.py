from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("wallet2", "0004_ledger_guards"),
        ("refunds", "0004_refundclaim_transfer_details"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name="WalletRefundConsent",
            fields=[
                ("claim", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT,
                    primary_key=True, related_name="wallet_consent", serialize=False, to="refunds.refundclaim")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
                ("amount_minor", models.PositiveBigIntegerField()),
                ("accepted_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"constraints": [models.CheckConstraint(
                condition=models.Q(amount_minor__gt=0), name="wallet2_consent_amount_positive")]},
        ),
    ]
