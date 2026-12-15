import uuid

import django.db.models.deletion
from django.db import migrations, models
from django.db.models import Q


class Migration(migrations.Migration):
    initial = True
    dependencies = [("subscriptions", "0001_initial")]
    operations = [
        migrations.CreateModel(
            name="Wallet",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("balance_millimes", models.PositiveBigIntegerField(default=0)),
                ("frozen", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("account", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, related_name="prepaid_wallet", to="subscriptions.subscriptionaccount")),
            ],
            options={"constraints": [models.CheckConstraint(condition=Q(balance_millimes__gte=0), name="wallet2_balance_nonnegative")]},
        ),
        migrations.CreateModel(
            name="WalletEntry",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("direction", models.CharField(choices=[("credit", "Credit"), ("debit", "Debit")], max_length=6)),
                ("source", models.CharField(choices=[("prepaid_code", "Prepaid code"), ("transfer", "Verified transfer"), ("purchase", "Purchase"), ("reversal", "Reversal")], max_length=16)),
                ("source_reference", models.CharField(max_length=160)),
                ("amount_millimes", models.PositiveBigIntegerField()),
                ("balance_after_millimes", models.PositiveBigIntegerField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("wallet", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="entries", to="wallet2.wallet")),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(fields=("source", "source_reference"), name="wallet2_source_once"),
                    models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_entry_positive"),
                    models.CheckConstraint(condition=Q(balance_after_millimes__gte=0), name="wallet2_entry_nonnegative"),
                    models.CheckConstraint(condition=Q(source__in=("prepaid_code", "transfer"), direction="credit") | Q(source="purchase", direction="debit") | Q(source="reversal", direction__in=("credit", "debit")), name="wallet2_entry_valid_kind"),
                ],
                "indexes": [models.Index(fields=["wallet", "-created_at"], name="wallet2_entry_history_idx")],
            },
        ),
        migrations.CreateModel(
            name="PrepaidCode",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("digest", models.CharField(editable=False, max_length=64, unique=True)),
                ("amount_millimes", models.PositiveBigIntegerField()),
                ("funding_reference", models.CharField(max_length=160, unique=True)),
                ("expires_at", models.DateTimeField(blank=True, null=True)),
                ("revoked_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("redeemed_entry", models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="redeemed_code", to="wallet2.walletentry")),
            ],
            options={
                "constraints": [
                    models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_code_positive"),
                    models.CheckConstraint(condition=~Q(funding_reference=""), name="wallet2_code_funded_ref"),
                ],
            },
        ),
    ]
