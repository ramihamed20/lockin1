import uuid

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion
from django.db.models import Q, F


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0001_initial"), migrations.swappable_dependency(settings.AUTH_USER_MODEL)]
    operations = [
        migrations.CreateModel(
            name="VoucherFunding",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("reference", models.CharField(max_length=160, unique=True)),
                ("amount_millimes", models.PositiveBigIntegerField()),
                ("approved_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("requested_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="wallet2_funding_requested", to=settings.AUTH_USER_MODEL)),
                ("approved_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="wallet2_funding_approved", to=settings.AUTH_USER_MODEL)),
                ("voucher", models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="verified_funding", to="wallet2.prepaidcode")),
            ],
            options={"constraints": [
                models.CheckConstraint(condition=Q(amount_millimes__gt=0), name="wallet2_funding_positive"),
                models.CheckConstraint(condition=~Q(reference=""), name="wallet2_funding_ref_present"),
                models.CheckConstraint(condition=Q(approved_by__isnull=True, approved_at__isnull=True) | (Q(approved_by__isnull=False, approved_at__isnull=False) & ~Q(approved_by=F("requested_by"))), name="wallet2_funding_two_actors"),
                models.CheckConstraint(condition=Q(voucher__isnull=True) | Q(approved_at__isnull=False), name="wallet2_funding_approved_first"),
            ]},
        ),
    ]
