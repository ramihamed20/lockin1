import json
import socket
from pathlib import Path
from typing import Any

from django.apps import apps
from django.conf import settings
from django.core.management import BaseCommand, CommandError, call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.urls import resolve

from apps.content.catalog_subjects import cohorts_without_branches
from apps.files.models import ManagedFile
from apps.payments.models import TelegramPaymentOperator
from platform_core.production.database import (
    DatabaseReleaseError,
    collect_database_evidence,
    evidence_as_dict,
)
from platform_core.wallet_environment import (
    production_gateway_environment,
    production_libyana_funding_environment,
    production_libyana_sms_environment,
    staging_wallet_environment,
    wallet_production_environment,
)


def scanner_is_reachable() -> bool:
    host = str(settings.FILE_SCAN_HOST).strip()
    port = int(settings.FILE_SCAN_PORT)
    timeout = max(0.1, min(float(settings.FILE_SCAN_CONNECT_TIMEOUT_SECONDS), 5.0))
    if not host:
        return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


STAGING_PREVIEW_DISABLED_FLAGS = (
    "WALLET2_ISSUANCE_ENABLED",
    "WALLET2_TRANSFERS_ENABLED",
    "WALLET2_CHECKOUT_ENABLED",
    "WALLET2_RENEWALS_ENABLED",
    "WALLET2_UPGRADES_ENABLED",
    "WALLET2_INSTALLMENTS_ENABLED",
    "WALLET2_TRIAL_CONVERSION_ENABLED",
    "WALLET2_REFUNDS_ENABLED",
    "WALLET2_LIBYANA_DEMO_CARDS_ENABLED",
    "WALLET2_PEER_TRANSFERS_ENABLED",
    "LIBYANA_STAGING_GATEWAY_PROBES_ENABLED",
    "LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED",
    "LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED",
    "LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED",
    "LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED",
    "LOCK_COIN_REWARDS_ENABLED",
    "PAID_THEMES_ENABLED",
)


def validate_staging_wallet_feature_flags() -> None:
    if not all(
        getattr(settings, flag, False) is True
        for flag in (
            "WALLET2_ENABLED",
            "WALLET2_STUDENT_API_ENABLED",
            "WALLET2_ADMIN_API_ENABLED",
            "WALLET3_LEDGER_ENABLED",
        )
    ):
        raise CommandError("Staging wallet feature flags are incomplete.")
    if getattr(settings, "STAGING_FINANCIAL_PREVIEW_ONLY", False) is True:
        middleware = "platform_core.staging_finance.StagingFinancePreviewMiddleware"
        if middleware not in settings.MIDDLEWARE:
            raise CommandError("Staging financial preview middleware is missing.")
        if any(
            getattr(settings, flag, None) is not False for flag in STAGING_PREVIEW_DISABLED_FLAGS
        ):
            raise CommandError("Staging financial preview requires all financial writes disabled.")
    elif getattr(settings, "WALLET2_CHECKOUT_ENABLED", False) is not True:
        raise CommandError("Staging wallet feature flags are incomplete.")


class Command(BaseCommand):
    help = "Fail closed unless the running production image/database pass launch preflight."

    def handle(self, *args: Any, **options: Any) -> None:
        del args, options
        if getattr(settings, "ENVIRONMENT", "") != "production":
            raise CommandError("Production preflight requires production settings.")
        call_command("check", deploy=True, fail_level="ERROR")
        try:
            database = collect_database_evidence(connection=connection)
        except DatabaseReleaseError as error:
            raise CommandError(str(error)) from error
        if database.server_version < 160_000:
            raise CommandError("PostgreSQL 16 or newer is required.")
        if database.elevated_role or database.schema_create:
            raise CommandError("The runtime database role has elevated schema/database privileges.")
        if database.audit_mutation:
            raise CommandError("The runtime database role can mutate append-only audit records.")

        executor = MigrationExecutor(connection)
        unapplied = executor.migration_plan(executor.loader.graph.leaf_nodes())
        if unapplied:
            raise CommandError(f"There are {len(unapplied)} unapplied migration operations.")
        if getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging":
            if not staging_wallet_environment() or not apps.is_installed("apps.wallet2"):
                raise CommandError("Staging wallet profile is not active.")
            validate_staging_wallet_feature_flags()
            for route in ("/api/v1/wallet-pilot", "/api/v1/wallet-admin-pilot/trial-balance"):
                resolve(route)
            with connection.cursor() as cursor:
                for signature in (
                    "public.wallet3_post(text,uuid)",
                    "public.wallet3_post_peer_transfer(uuid)",
                ):
                    cursor.execute(
                        "SELECT has_function_privilege(current_user, %s, 'EXECUTE')", [signature]
                    )
                    if not cursor.fetchone()[0]:
                        raise CommandError("Staging runtime lacks a wallet posting grant.")
                for table in (
                    "wallet2_ledgeraccount",
                    "wallet2_journalentry",
                    "wallet2_journalline",
                ):
                    cursor.execute(
                        "SELECT has_table_privilege("
                        "current_user, %s, 'INSERT, UPDATE, DELETE, TRUNCATE')",
                        [table],
                    )
                    if cursor.fetchone()[0]:
                        raise CommandError("Staging runtime can modify protected wallet journals.")
        if (
            settings.SETTINGS_MODULE == "config.settings.production"
            and getattr(settings, "WALLET_PRODUCTION_SCHEMA_ENABLED", False) is True
            and getattr(settings, "WALLET_PRODUCTION_WRITES_ENABLED", False) is not True
        ):
            if not apps.is_installed("apps.wallet2"):
                raise CommandError("Production wallet schema is not installed.")
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' "
                    "AND left(tablename, 8) = 'wallet2_'"
                )
                tables = [row[0] for row in cursor.fetchall()]
                if not tables:
                    raise CommandError("Production wallet tables are missing.")
                gateway = production_gateway_environment()
                for table in tables:
                    observation_table = gateway and table in (
                        "wallet2_gatewaydevice",
                        "wallet2_gatewayobservation",
                    )
                    cursor.execute(
                        "SELECT has_table_privilege(current_user, %s, 'INSERT'), "
                        "has_table_privilege(current_user, %s, 'UPDATE, DELETE, TRUNCATE')",
                        [table, table],
                    )
                    can_insert, can_mutate = cursor.fetchone()
                    if can_mutate or can_insert != observation_table:
                        raise CommandError("Production wallet runtime has unexpected write grants.")
                cursor.execute(
                    "SELECT attname, has_column_privilege(current_user, "
                    "'public.wallet2_gatewaydevice', attname, 'UPDATE') "
                    "FROM pg_attribute "
                    "WHERE attrelid = 'public.wallet2_gatewaydevice'::regclass "
                    "AND attnum > 0 AND NOT attisdropped"
                )
                granted_columns = {name for name, allowed in cursor.fetchall() if allowed}
                expected_columns = (
                    {"last_heartbeat_at", "last_error_at", "last_error_code", "revoked_at"}
                    if gateway
                    else set()
                )
                if granted_columns != expected_columns:
                    raise CommandError("Production gateway has unexpected device update grants.")
                if gateway:
                    resolve("/api/v1/wallet-gateway-live/events")
                cursor.execute(
                    "SELECT EXISTS (SELECT 1 FROM pg_proc p "
                    "JOIN pg_namespace n ON n.oid = p.pronamespace "
                    "WHERE n.nspname = 'public' AND p.prosecdef "
                    "AND left(p.proname, 8) IN ('wallet2_', 'wallet3_') "
                    "AND has_function_privilege(current_user, p.oid, 'EXECUTE'))"
                )
                if cursor.fetchone()[0]:
                    raise CommandError("Production wallet posting must remain disabled.")
            resolve("/api/v1/wallet/summary")
        if getattr(settings, "WALLET_PRODUCTION_WRITES_ENABLED", False) is True:
            if not wallet_production_environment():
                raise CommandError("Production wallet financial profile is invalid.")
            from apps.wallet2.accounting import accounting_snapshot
            from apps.wallet2.ledger import LedgerMismatch

            for route in (
                "/api/v1/wallet/live",
                "/api/v1/wallet/live/admin/trial-balance",
            ):
                resolve(route)
            if production_libyana_funding_environment():
                resolve("/api/v1/wallet-gateway-live/events")
                resolve("/api/v1/wallet/live/admin/gateway")
            if production_libyana_sms_environment():
                from apps.system_configuration.models import ConfigurationEntry
                from apps.wallet2.gateway import hash_recipient_phone
                from apps.wallet2.libyana_sms import normalize_libyana_phone
                from apps.wallet2.models import GatewayDevice

                config = ConfigurationEntry.objects.filter(
                    key="wallet.libyana_receiving_phone"
                ).first()
                phone = normalize_libyana_phone(config.value) if config else None
                if (
                    not phone
                    or not GatewayDevice.objects.filter(
                        pk=getattr(settings, "WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID", ""),
                        recipient_digest=hash_recipient_phone(phone),
                        revoked_at=None,
                    ).exists()
                ):
                    raise CommandError("SMS AutoPay requires the enrolled receiving device.")
            with connection.cursor() as cursor:
                for table in (
                    "wallet2_ledgeraccount",
                    "wallet2_journalentry",
                    "wallet2_journalline",
                    "wallet2_providersettlement",
                    "wallet2_bankrefundevidence",
                    "wallet2_walletrestrictionevent",
                ):
                    cursor.execute(
                        "SELECT has_table_privilege("
                        "current_user, %s, 'INSERT, UPDATE, DELETE, TRUNCATE')",
                        [table],
                    )
                    if cursor.fetchone()[0]:
                        raise CommandError("Runtime can modify protected financial evidence.")
                for signature in (
                    "public.wallet3_post(text,uuid)",
                    "public.wallet3_restrict(uuid,uuid,text,bigint,text,text)",
                ):
                    cursor.execute(
                        "SELECT has_function_privilege(current_user, %s, 'EXECUTE')", [signature]
                    )
                    if not cursor.fetchone()[0]:
                        raise CommandError("Runtime lacks the required financial posting grant.")
            try:
                reconciled = accounting_snapshot().reconciled
            except LedgerMismatch as error:
                raise CommandError(str(error)) from error
            if not reconciled:
                raise CommandError("Production wallet ledger requires reconciliation.")
        # Scan evidence is only meaningful where the deployment enforces it.
        # When enforcement is off the count is not collected, and the evidence
        # below records that the deployment stated the decision.
        clean_scan_enforced = bool(settings.CONTENT_REQUIRE_CLEAN_SCAN)
        unsafe_files = 0
        if clean_scan_enforced:
            if not scanner_is_reachable():
                raise CommandError(
                    "CONTENT_REQUIRE_CLEAN_SCAN is enabled but the scanner is unreachable. "
                    "Start the file-scanning profile or explicitly disable clean-scan enforcement."
                )
            unsafe_files = (
                ManagedFile.objects.exclude(scan_status=ManagedFile.ScanStatus.CLEAN)
                # The exact published-version relation is authoritative even while
                # a newer current version is in draft/review.
                .filter(learning_object_assets__version__published_for__archived_at__isnull=True)
                .distinct()
                .count()
            )
            if unsafe_files:
                raise CommandError(
                    f"There are {unsafe_files} published files without clean scan evidence."
                )
        static_root = Path(settings.STATIC_ROOT)
        if not static_root.is_dir() or not any(static_root.iterdir()):
            raise CommandError("Collected static assets are missing.")

        # Two configuration gaps that a green deploy used to hide. Neither can
        # fail a release -- a deployment may legitimately run without Telegram,
        # and a cohort may be configured after launch -- but both produce a
        # feature that looks healthy and serves nobody, so the release states
        # them rather than leaving them to be discovered in production.
        telegram_operators = 0
        if str(getattr(settings, "TELEGRAM_WEBHOOK_SECRET_TOKEN", "")).strip():
            telegram_operators = TelegramPaymentOperator.objects.filter(is_active=True).count()
            if not telegram_operators:
                self.stderr.write(
                    "WARNING: the Telegram payment webhook is configured but no operator is "
                    "linked. Every Approve/Reject button will be refused. Link one with "
                    "`manage.py telegram_operator --link <id> --user <email>`."
                )
        empty_cohorts = [
            f"{cohort.program.code}/{cohort.code}" for cohort in cohorts_without_branches()
        ]
        if empty_cohorts:
            self.stderr.write(
                "WARNING: these active cohorts expose no Catalog subjects, so their students "
                f"see an empty Materials page: {', '.join(empty_cohorts)}. Attach a content "
                "root and run `manage.py sync_catalog_subjects`."
            )

        evidence = {
            "status": "ready",
            "environment": getattr(settings, "DEPLOYMENT_ENVIRONMENT", settings.ENVIRONMENT),
            "database": evidence_as_dict(database),
            "unapplied_migrations": 0,
            "clean_scan_enforced": clean_scan_enforced,
            "scanner_reachable": clean_scan_enforced,
            "unsafe_published_files": unsafe_files,
            "static_assets": "present",
            "telegram_payment_operators": telegram_operators,
            "cohorts_without_catalog_subjects": empty_cohorts,
        }
        self.stdout.write(json.dumps(evidence, sort_keys=True))
