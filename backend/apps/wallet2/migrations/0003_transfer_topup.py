import uuid

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion
from django.db.models import F, Q


def reserve_existing(apps, schema_editor):
    Funding = apps.get_model("wallet2", "VoucherFunding")
    Reference = apps.get_model("wallet2", "FundingReference")
    alias = schema_editor.connection.alias
    for funding in Funding.objects.using(alias).iterator():
        Reference.objects.using(alias).create(reference=funding.reference, purpose="voucher")


class Migration(migrations.Migration):
    dependencies = [
        ("wallet2", "0002_voucherfunding"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name="FundingReference",
            fields=[
                ("reference", models.CharField(max_length=160, primary_key=True, serialize=False)),
                ("purpose", models.CharField(choices=[("voucher", "Voucher"), ("topup", "Top-up")], max_length=7)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"constraints": [
                models.CheckConstraint(condition=Q(purpose__in=("voucher", "topup")), name="wallet2_ref_purpose_valid"),
                models.CheckConstraint(condition=~Q(reference=""), name="wallet2_ref_not_empty"),
            ]},
        ),
        migrations.RunPython(reserve_existing, migrations.RunPython.noop),
        migrations.CreateModel(
            name="TransferTopup",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("channel", models.CharField(choices=[("libyana", "Libyana"), ("bank", "Bank transfer")], max_length=12)),
                ("amount_millimes", models.PositiveBigIntegerField()),
                ("idempotency_key", models.CharField(max_length=100)),
                ("status", models.CharField(choices=[("pending", "Pending"), ("review", "Review"), ("credited", "Credited"), ("cancelled", "Cancelled")], default="pending", max_length=12)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("account", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="wallet_topups", to="subscriptions.subscriptionaccount")),
                ("settlement", models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="transfer_topup", to="wallet2.fundingreference")),
                ("reviewed_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="wallet2_topup_reviewed", to=settings.AUTH_USER_MODEL)),
                ("approved_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="wallet2_topup_approved", to=settings.AUTH_USER_MODEL)),
                ("entry", models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="transfer_topup", to="wallet2.walletentry")),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(fields=("account", "idempotency_key"), name="wallet2_topup_request_once"),
                    models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_topup_amount_positive"),
                    models.CheckConstraint(condition=Q(channel__in=("libyana", "bank")), name="wallet2_topup_channel_valid"),
                    models.CheckConstraint(condition=(
                        Q(status__in=("pending", "cancelled"), settlement__isnull=True, reviewed_by__isnull=True, approved_by__isnull=True, entry__isnull=True)
                        | Q(status="review", settlement__isnull=False, reviewed_by__isnull=False, approved_by__isnull=True, entry__isnull=True)
                        | (Q(status="credited", settlement__isnull=False, reviewed_by__isnull=False, approved_by__isnull=False, entry__isnull=False)
                           & ~Q(reviewed_by=F("approved_by")))
                    ), name="wallet2_topup_state_valid"),
                ],
                "indexes": [models.Index(fields=["status", "created_at"], name="wallet2_topup_review_idx")],
            },
        ),
    ]
