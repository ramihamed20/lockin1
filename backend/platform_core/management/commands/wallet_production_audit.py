"""Read-only inventory before introducing real-money wallet funding."""

import json
from typing import Any

from django.apps import apps
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction
from django.db.models import Count, Sum
from django.urls import Resolver404, resolve

from apps.payments.models import LockinCodeRedemption, ManualRechargeSubmission, Payment
from apps.refunds.models import RefundClaim
from platform_core.wallet_environment import wallet_pilot_environment


def route_exists(path: str) -> bool:
    try:
        resolve(path)
    except Resolver404:
        return False
    return True


def collect_inventory() -> dict[str, Any]:
    return {
        "wallet_app_installed": apps.is_installed("apps.wallet2"),
        "wallet_tables": sorted(
            name for name in connection.introspection.table_names() if name.startswith("wallet2_")
        ),
        "pilot_environment": wallet_pilot_environment(),
        "student_pilot_route": route_exists("/api/v1/wallet-pilot"),
        "admin_pilot_route": route_exists("/api/v1/wallet-admin-pilot"),
        "wallet_flags": {
            flag: getattr(settings, flag, False) is True
            for flag in (
                "WALLET2_ENABLED",
                "WALLET2_STUDENT_API_ENABLED",
                "WALLET2_ADMIN_API_ENABLED",
                "WALLET2_TRANSFERS_ENABLED",
                "WALLET2_CHECKOUT_ENABLED",
                "WALLET2_LIBYANA_DEMO_CARDS_ENABLED",
                "WALLET3_LEDGER_ENABLED",
                "LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED",
            )
        },
        "legacy_new_purchases_paused": settings.LEGACY_RECHARGE_NEW_PURCHASES_PAUSED,
        "payments_by_currency_method_status": list(
            Payment.objects.order_by()
            .values("currency", "currency_exponent", "method", "status")
            .annotate(
                count=Count("pk"),
                total_minor=Sum("amount_minor"),
                refunded_minor=Sum("refunded_amount_minor"),
            )
            .order_by("currency", "currency_exponent", "method", "status")
        ),
        "manual_recharges_by_status": list(
            ManualRechargeSubmission.objects.order_by()
            .values("status")
            .annotate(count=Count("pk"))
            .order_by("status")
        ),
        "refund_claims_by_status": list(
            RefundClaim.objects.order_by()
            .values("status")
            .annotate(count=Count("pk"))
            .order_by("status")
        ),
        "legacy_code_redemptions": LockinCodeRedemption.objects.count(),
        "historical_wallet_payments": Payment.objects.filter(method=Payment.Method.WALLET).count(),
        "activation_approved": False,
    }


class Command(BaseCommand):
    help = "Inventory production financial records without changing balances or permissions."
    requires_system_checks: list[str] = []

    def handle(self, *args: Any, **options: Any) -> None:
        del args, options
        if (
            settings.SETTINGS_MODULE != "config.settings.production"
            or getattr(settings, "ENVIRONMENT", "") != "production"
            or getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging"
            or wallet_pilot_environment()
            or connection.vendor != "postgresql"
        ):
            raise CommandError(
                "Run this inventory only with actual production PostgreSQL settings."
            )
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            report = collect_inventory()
        self.stdout.write(json.dumps(report, sort_keys=True, default=str))
