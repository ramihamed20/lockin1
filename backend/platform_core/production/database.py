import re
from dataclasses import dataclass
from typing import Any

from django.db.backends.base.base import BaseDatabaseWrapper

ROLE_PATTERN = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,62}\Z")


class DatabaseReleaseError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class DatabaseEvidence:
    vendor: str
    server_version: int
    current_role: str
    elevated_role: bool
    schema_create: bool
    audit_mutation: bool


def validate_role_name(role: str) -> str:
    if not ROLE_PATTERN.fullmatch(role):
        raise DatabaseReleaseError("POSTGRES_RUNTIME_ROLE is not a valid PostgreSQL role name.")
    return role


def apply_runtime_grants(*, connection: BaseDatabaseWrapper, runtime_role: str) -> None:
    """Apply least-privilege runtime grants while connected as the migration owner."""

    if connection.vendor != "postgresql":
        raise DatabaseReleaseError("Runtime database grants require PostgreSQL.")
    role = connection.ops.quote_name(validate_role_name(runtime_role))
    database = connection.ops.quote_name(str(connection.settings_dict["NAME"]))
    with connection.cursor() as cursor:
        cursor.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
        cursor.execute(f"GRANT CONNECT ON DATABASE {database} TO {role}")
        cursor.execute(f"REVOKE CREATE ON SCHEMA public FROM {role}")
        cursor.execute(f"GRANT USAGE ON SCHEMA public TO {role}")
        cursor.execute(
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role}"
        )
        cursor.execute(f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role}")
        cursor.execute(
            "ALTER DEFAULT PRIVILEGES IN SCHEMA public "
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}"
        )
        cursor.execute(
            f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {role}"
        )
        cursor.execute("SELECT to_regclass('public.audit_auditrecord')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                f"REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_auditrecord FROM {role}"
            )
        cursor.execute("SELECT to_regprocedure('public.wallet3_post(text,uuid)')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "
                f"public.wallet2_ledgeraccount, public.wallet2_journalentry, "
                f"public.wallet2_journalline FROM {role}"
            )
            cursor.execute(f"GRANT EXECUTE ON FUNCTION public.wallet3_post(text, uuid) TO {role}")
        cursor.execute("SELECT to_regprocedure('public.wallet3_post_peer_transfer(uuid)')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                f"GRANT EXECUTE ON FUNCTION public.wallet3_post_peer_transfer(uuid) TO {role}"
            )
        cursor.execute("SELECT to_regprocedure('public.wallet3_post_overpayment(uuid,uuid)')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                f"REVOKE UPDATE, DELETE, TRUNCATE ON public.wallet2_paymentoverpayment FROM {role}"
            )
            cursor.execute(
                f"GRANT EXECUTE ON FUNCTION public.wallet3_post_overpayment(uuid, uuid) TO {role}"
            )
        cursor.execute("SELECT to_regclass('public.wallet2_providersettlement')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "
                f"public.wallet2_providersettlement FROM {role}"
            )
        cursor.execute("SELECT to_regprocedure('public.wallet3_post_bank_refund(uuid)')")
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "
                f"public.wallet2_bankrefundevidence FROM {role}"
            )
            cursor.execute(
                f"GRANT EXECUTE ON FUNCTION public.wallet3_post_bank_refund(uuid) TO {role}"
            )
        signature = "public.wallet3_restrict(uuid,uuid,text,bigint,text,text)"
        cursor.execute("SELECT to_regprocedure(%s)", [signature])
        if cursor.fetchone()[0] is not None:
            cursor.execute(
                "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "
                f"public.wallet2_walletrestrictionevent FROM {role}"
            )
            cursor.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO {role}")


def restrict_wallet_runtime_to_reads(*, connection: BaseDatabaseWrapper, runtime_role: str) -> None:
    """Remove wallet writes and privileged posting calls for the read-only rollout."""
    role = connection.ops.quote_name(validate_role_name(runtime_role))
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public' "
            "AND left(tablename, 8) = 'wallet2_'"
        )
        for (name,) in cursor.fetchall():
            table = connection.ops.quote_name(name)
            cursor.execute(f"REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.{table} FROM {role}")
            if name == "wallet2_gatewaydevice":
                cursor.execute(
                    "REVOKE UPDATE (last_heartbeat_at, last_error_at, last_error_code, revoked_at) "
                    f"ON public.{table} FROM {role}"
                )
        cursor.execute(
            "SELECT p.oid::regprocedure::text FROM pg_proc p "
            "JOIN pg_namespace n ON n.oid = p.pronamespace "
            "WHERE n.nspname = 'public' AND p.prosecdef "
            "AND left(p.proname, 8) IN ('wallet2_', 'wallet3_')"
        )
        for (signature,) in cursor.fetchall():
            cursor.execute(f"REVOKE EXECUTE ON FUNCTION {signature} FROM {role}, PUBLIC")


def collect_database_evidence(*, connection: BaseDatabaseWrapper) -> DatabaseEvidence:
    if connection.vendor != "postgresql":
        raise DatabaseReleaseError("Production preflight requires PostgreSQL.")
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT current_user,
                   current_setting('server_version_num')::integer,
                   rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
            FROM pg_roles
            WHERE rolname = current_user
            """
        )
        row = cursor.fetchone()
        if row is None:
            raise DatabaseReleaseError("Could not inspect the current PostgreSQL role.")
        cursor.execute("SELECT has_schema_privilege(current_user, 'public', 'CREATE')")
        schema_create = bool(cursor.fetchone()[0])
        cursor.execute("SELECT to_regclass('public.audit_auditrecord')")
        audit_table_exists = cursor.fetchone()[0] is not None
        audit_mutation = False
        if audit_table_exists:
            cursor.execute(
                "SELECT has_table_privilege(current_user, 'audit_auditrecord', "
                "'UPDATE, DELETE, TRUNCATE')"
            )
            audit_mutation = bool(cursor.fetchone()[0])
    return DatabaseEvidence(
        vendor=connection.vendor,
        server_version=int(row[1]),
        current_role=str(row[0]),
        elevated_role=bool(row[2]),
        schema_create=schema_create,
        audit_mutation=audit_mutation,
    )


def evidence_as_dict(evidence: DatabaseEvidence) -> dict[str, Any]:
    return {
        "vendor": evidence.vendor,
        "server_version": evidence.server_version,
        "current_role": evidence.current_role,
        "elevated_role": evidence.elevated_role,
        "schema_create": evidence.schema_create,
        "audit_mutation": evidence.audit_mutation,
    }


def grant_gateway_observation_runtime(
    *, connection: BaseDatabaseWrapper, runtime_role: str
) -> None:
    """Allow device observations without granting any wallet posting or balance writes."""
    role = connection.ops.quote_name(validate_role_name(runtime_role))
    with connection.cursor() as cursor:
        cursor.execute(
            "GRANT INSERT ON public.wallet2_gatewaydevice, "
            f"public.wallet2_gatewayobservation TO {role}"
        )
        cursor.execute(
            "GRANT UPDATE (last_heartbeat_at, last_error_at, last_error_code, revoked_at) "
            f"ON public.wallet2_gatewaydevice TO {role}"
        )
