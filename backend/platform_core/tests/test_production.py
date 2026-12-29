import json
from io import StringIO
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from django.core.exceptions import ImproperlyConfigured
from django.core.management import CommandError, call_command
from django.db import connection
from django.test import override_settings

from config.settings.env import require_secret_env, secret_env
from platform_core.management.commands.production_preflight import scanner_is_reachable
from platform_core.production.checks import production_security_checks
from platform_core.production.database import (
    DatabaseEvidence,
    DatabaseReleaseError,
    apply_runtime_grants,
    collect_database_evidence,
    evidence_as_dict,
    validate_role_name,
)


def secure_settings() -> dict[str, Any]:
    return {
        "ENVIRONMENT": "production",
        "DATABASES": {"default": {"ENGINE": "django.db.backends.postgresql"}},
        "EXPOSE_API_DOCS": False,
        "CONTENT_REQUIRE_CLEAN_SCAN": True,
        "SECURE_PROXY_SSL_HEADER": ("HTTP_X_FORWARDED_PROTO", "https"),
        "SESSION_COOKIE_NAME": "__Host-lockin_session",
        "CSRF_COOKIE_NAME": "__Host-lockin_csrf",
        "EMAIL_BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "EMAIL_HOST_PASSWORD": "configured",
    }


@pytest.mark.filterwarnings("ignore:Overriding setting DATABASES can lead to unexpected behavior")
def test_production_checks_accept_secure_contract() -> None:
    with override_settings(**secure_settings()):
        assert production_security_checks(None) == []


@pytest.mark.filterwarnings("ignore:Overriding setting DATABASES can lead to unexpected behavior")
def test_production_checks_report_fail_open_configuration() -> None:
    insecure = secure_settings() | {
        "DATABASES": {"default": {"ENGINE": "django.db.backends.sqlite3"}},
        "EXPOSE_API_DOCS": True,
        "CONTENT_REQUIRE_CLEAN_SCAN": False,
        "SECURE_PROXY_SSL_HEADER": None,
        "SESSION_COOKIE_NAME": "sessionid",
        "CSRF_COOKIE_NAME": "csrftoken",
        "EMAIL_HOST_PASSWORD": "",
    }
    with override_settings(**insecure):
        identifiers = {message.id for message in production_security_checks(None)}
    assert identifiers == {
        "lockin.E001",
        "lockin.E002",
        # Running without the scan gate is a stated deployment decision rather
        # than a fail-open defect, so it reports as a warning.
        "lockin.W003",
        "lockin.E004",
        "lockin.E005",
        "lockin.E006",
    }


@pytest.mark.filterwarnings("ignore:Overriding setting DATABASES can lead to unexpected behavior")
def test_disabled_clean_scan_enforcement_warns_without_blocking_boot() -> None:
    """The deploy gate runs at fail_level=ERROR, so a warning must not stop it."""

    with override_settings(**(secure_settings() | {"CONTENT_REQUIRE_CLEAN_SCAN": False})):
        messages = production_security_checks(None)

    assert [message.id for message in messages] == ["lockin.W003"]
    assert not any(message.is_serious() for message in messages)
    # The operator is told how to turn enforcement back on, not just that it is off.
    assert "CONTENT_REQUIRE_CLEAN_SCAN=true" in str(messages[0].hint)


def test_scanner_reachability_fails_closed_when_worker_endpoint_is_absent() -> None:
    with (
        override_settings(
            FILE_SCAN_HOST="clamav",
            FILE_SCAN_PORT=3310,
            FILE_SCAN_CONNECT_TIMEOUT_SECONDS=1,
        ),
        patch(
            "platform_core.management.commands.production_preflight.socket.create_connection",
            side_effect=OSError("unreachable"),
        ),
    ):
        assert scanner_is_reachable() is False


def test_secret_environment_supports_file_or_direct_value(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    secret_file = tmp_path / "secret"
    secret_file.write_text("file-secret\n", encoding="utf-8")
    monkeypatch.delenv("LOCKIN_TEST_SECRET", raising=False)
    monkeypatch.setenv("LOCKIN_TEST_SECRET_FILE", str(secret_file))
    assert secret_env("LOCKIN_TEST_SECRET") == "file-secret"
    assert require_secret_env("LOCKIN_TEST_SECRET") == "file-secret"

    monkeypatch.setenv("LOCKIN_TEST_SECRET", "direct-secret")
    with pytest.raises(ImproperlyConfigured, match="only one"):
        secret_env("LOCKIN_TEST_SECRET")


def test_secret_environment_rejects_missing_and_invalid_files(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.delenv("LOCKIN_TEST_SECRET", raising=False)
    monkeypatch.delenv("LOCKIN_TEST_SECRET_FILE", raising=False)
    with pytest.raises(ImproperlyConfigured, match="Required secret"):
        require_secret_env("LOCKIN_TEST_SECRET")
    monkeypatch.setenv("LOCKIN_TEST_SECRET_FILE", str(tmp_path / "missing"))
    with pytest.raises(ImproperlyConfigured, match="Could not read"):
        secret_env("LOCKIN_TEST_SECRET")


def test_database_release_boundaries_reject_invalid_role_and_non_postgresql() -> None:
    assert validate_role_name("lockin_app") == "lockin_app"
    with pytest.raises(DatabaseReleaseError, match="valid PostgreSQL role"):
        validate_role_name("lockin-app; DROP ROLE owner")
    if connection.vendor != "postgresql":
        with pytest.raises(DatabaseReleaseError, match="requires PostgreSQL"):
            collect_database_evidence(connection=connection)


def test_production_commands_refuse_non_production_settings() -> None:
    with pytest.raises(CommandError, match="production settings"):
        call_command("release")
    with pytest.raises(CommandError, match="production settings"):
        call_command("production_preflight")


def test_production_preflight_emits_machine_readable_success_evidence(tmp_path: Path) -> None:
    (tmp_path / "app.css").write_text("/* collected */", encoding="utf-8")
    output = StringIO()
    evidence = DatabaseEvidence(
        vendor="postgresql",
        server_version=160_010,
        current_role="lockin_runtime",
        elevated_role=False,
        schema_create=False,
        audit_mutation=False,
    )
    managed_file = MagicMock()
    managed_file.objects.exclude.return_value.filter.return_value.distinct.return_value.count.return_value = (  # noqa: E501
        0
    )
    executor = MagicMock()
    executor.return_value.loader.graph.leaf_nodes.return_value = []
    executor.return_value.migration_plan.return_value = []
    telegram_operators = MagicMock()
    telegram_operators.objects.filter.return_value.count.return_value = 1

    with (
        override_settings(
            ENVIRONMENT="production",
            CONTENT_REQUIRE_CLEAN_SCAN=True,
            STATIC_ROOT=tmp_path,
            # The operator count is only collected where callbacks are enabled.
            TELEGRAM_WEBHOOK_SECRET_TOKEN="preflight-webhook-secret-token-0001",
        ),
        patch("platform_core.management.commands.production_preflight.call_command") as check,
        patch(
            "platform_core.management.commands.production_preflight.collect_database_evidence",
            return_value=evidence,
        ),
        patch(
            "platform_core.management.commands.production_preflight.MigrationExecutor",
            executor,
        ),
        patch(
            "platform_core.management.commands.production_preflight.ManagedFile",
            managed_file,
        ),
        patch(
            "platform_core.management.commands.production_preflight.TelegramPaymentOperator",
            telegram_operators,
        ),
        patch(
            "platform_core.management.commands.production_preflight.cohorts_without_branches",
            return_value=[],
        ),
        patch(
            "platform_core.management.commands.production_preflight.scanner_is_reachable",
            return_value=True,
        ),
    ):
        call_command("production_preflight", stdout=output)

    check.assert_called_once_with("check", deploy=True, fail_level="ERROR")
    report = json.loads(output.getvalue())
    assert report["status"] == "ready"
    assert report["clean_scan_enforced"] is True
    assert report["scanner_reachable"] is True
    assert report["unsafe_published_files"] == 0
    # Two configuration gaps a green release used to hide: a Telegram webhook
    # nobody is linked to, and a cohort whose students would see no subjects.
    assert report["telegram_payment_operators"] == 1
    assert report["cohorts_without_catalog_subjects"] == []


def test_production_preflight_records_intentionally_disabled_scanning(tmp_path: Path) -> None:
    """Preflight must pass, and say so in its evidence, when scanning is off."""

    (tmp_path / "app.css").write_text("/* collected */", encoding="utf-8")
    output = StringIO()
    evidence = DatabaseEvidence(
        vendor="postgresql",
        server_version=180_004,
        current_role="lockin_runtime",
        elevated_role=False,
        schema_create=False,
        audit_mutation=False,
    )
    managed_file = MagicMock()
    executor = MagicMock()
    executor.return_value.loader.graph.leaf_nodes.return_value = []
    executor.return_value.migration_plan.return_value = []
    telegram_operators = MagicMock()
    telegram_operators.objects.filter.return_value.count.return_value = 1

    with (
        override_settings(
            ENVIRONMENT="production",
            CONTENT_REQUIRE_CLEAN_SCAN=False,
            STATIC_ROOT=tmp_path,
        ),
        patch("platform_core.management.commands.production_preflight.call_command"),
        patch(
            "platform_core.management.commands.production_preflight.collect_database_evidence",
            return_value=evidence,
        ),
        patch(
            "platform_core.management.commands.production_preflight.MigrationExecutor",
            executor,
        ),
        patch(
            "platform_core.management.commands.production_preflight.ManagedFile",
            managed_file,
        ),
        patch(
            "platform_core.management.commands.production_preflight.TelegramPaymentOperator",
            telegram_operators,
        ),
        patch(
            "platform_core.management.commands.production_preflight.cohorts_without_branches",
            return_value=[],
        ),
    ):
        call_command("production_preflight", stdout=output)

    report = json.loads(output.getvalue())
    assert report["status"] == "ready"
    assert report["clean_scan_enforced"] is False
    assert report["scanner_reachable"] is False
    # Scan evidence is not collected where it is not enforced.
    managed_file.objects.exclude.assert_not_called()


def test_runtime_grants_are_complete_and_keep_missing_audit_table_safe() -> None:
    database = MagicMock()
    database.vendor = "postgresql"
    database.ops.quote_name.side_effect = lambda value: f'"{value}"'
    database.settings_dict = {"NAME": "lockin"}
    cursor = database.cursor.return_value.__enter__.return_value
    cursor.fetchone.return_value = (None,)

    apply_runtime_grants(connection=database, runtime_role="lockin_runtime")

    statements = [call.args[0] for call in cursor.execute.call_args_list]
    assert "REVOKE CREATE ON SCHEMA public FROM PUBLIC" in statements
    assert 'GRANT CONNECT ON DATABASE "lockin" TO "lockin_runtime"' in statements
    assert not any("audit_auditrecord FROM" in statement for statement in statements)


@pytest.mark.filterwarnings("ignore:Overriding setting DATABASES can lead to unexpected behavior")
@pytest.mark.django_db
def test_release_runs_ordered_production_steps_with_distinct_roles() -> None:
    output = StringIO()
    production = {
        "ENVIRONMENT": "production",
        "DATABASES": {"default": {"USER": "lockin_owner"}},
        "DATABASE_RUNTIME_ROLE": "lockin_runtime",
    }
    with (
        override_settings(**production),
        patch("platform_core.management.commands.release.call_command") as nested_command,
        patch("platform_core.management.commands.release.apply_runtime_grants") as grants,
    ):
        call_command("release", stdout=output)

    assert [call.args[0] for call in nested_command.call_args_list] == [
        "check",
        "migrate",
        "collectstatic",
    ]
    grants.assert_called_once()
    assert "Production release step completed" in output.getvalue()


def test_database_evidence_has_stable_serializable_contract() -> None:
    evidence = DatabaseEvidence(
        vendor="postgresql",
        server_version=180_004,
        current_role="lockin_runtime",
        elevated_role=False,
        schema_create=False,
        audit_mutation=False,
    )

    assert evidence_as_dict(evidence) == {
        "vendor": "postgresql",
        "server_version": 180_004,
        "current_role": "lockin_runtime",
        "elevated_role": False,
        "schema_create": False,
        "audit_mutation": False,
    }


def test_production_preflight_checks_written_ai_credentials_without_leaking_secrets(
    tmp_path: Path,
) -> None:
    (tmp_path / "app.css").write_text("/* collected */", encoding="utf-8")
    evidence = DatabaseEvidence(
        vendor="postgresql",
        server_version=180_004,
        current_role="lockin_runtime",
        elevated_role=False,
        schema_create=False,
        audit_mutation=False,
    )
    executor = MagicMock()
    executor.return_value.loader.graph.leaf_nodes.return_value = []
    executor.return_value.migration_plan.return_value = []

    def run_preflight(**extra: Any) -> str:
        output = StringIO()
        with (
            override_settings(
                ENVIRONMENT="production",
                CONTENT_REQUIRE_CLEAN_SCAN=False,
                STATIC_ROOT=tmp_path,
                **extra,
            ),
            patch("platform_core.management.commands.production_preflight.call_command"),
            patch(
                "platform_core.management.commands.production_preflight.collect_database_evidence",
                return_value=evidence,
            ),
            patch(
                "platform_core.management.commands.production_preflight.MigrationExecutor",
                executor,
            ),
            patch(
                "platform_core.management.commands.production_preflight.cohorts_without_branches",
                return_value=[],
            ),
            patch("apps.questions.written_exams.switches") as switches_mock,
        ):
            switches_mock.return_value.enabled = True
            switches_mock.return_value.ai_enabled = True
            call_command("production_preflight", stdout=output)
        return output.getvalue()

    # 1. Disabled AI passes cleanly even with missing optional credentials
    disabled_out = run_preflight(
        WRITTEN_AI_ENABLED=False,
        WRITTEN_AI_ACCOUNT_ID="",
        WRITTEN_AI_API_TOKEN="",
    )
    disabled_report = json.loads(disabled_out)
    assert disabled_report["written_ai"]["enabled"] is False
    assert disabled_report["written_ai"]["credentials_ready"] is False

    # 2. Enabled AI with missing credentials fails closed
    with pytest.raises(CommandError, match="Cloudflare Workers AI credentials are incomplete"):
        run_preflight(
            WRITTEN_AI_ENABLED=True,
            WRITTEN_AI_ACCOUNT_ID="",
            WRITTEN_AI_API_TOKEN="",
        )

    # 3. Enabled AI with valid credentials passes and never exposes token/account ID
    secret_token = "cf-super-secret-written-ai-token-12345"
    account_id = "0123456789abcdef0123456789abcdef"
    enabled_out = run_preflight(
        WRITTEN_AI_ENABLED=True,
        WRITTEN_AI_ACCOUNT_ID=account_id,
        WRITTEN_AI_API_TOKEN=secret_token,
    )
    assert secret_token not in enabled_out
    assert account_id not in enabled_out
    enabled_report = json.loads(enabled_out)
    assert enabled_report["written_ai"]["enabled"] is True
    assert enabled_report["written_ai"]["credentials_ready"] is True
    assert enabled_report["written_ai"]["ai_available"] is True


def test_secret_env_handles_readonly_0400_and_rejects_empty_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    token_file = tmp_path / "written_ai_api_token"
    token_file.write_text("synthetic-written-ai-token\n", encoding="utf-8")
    token_file.chmod(0o400)
    monkeypatch.delenv("WRITTEN_AI_API_TOKEN", raising=False)
    monkeypatch.setenv("WRITTEN_AI_API_TOKEN_FILE", str(token_file))
    assert secret_env("WRITTEN_AI_API_TOKEN") == "synthetic-written-ai-token"

    empty_file = tmp_path / "empty_token"
    empty_file.write_text("\n", encoding="utf-8")
    monkeypatch.setenv("WRITTEN_AI_API_TOKEN_FILE", str(empty_file))
    with pytest.raises(ImproperlyConfigured, match="invalid"):
        secret_env("WRITTEN_AI_API_TOKEN")


def test_compose_production_mounts_written_ai_secret_with_least_privilege() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    compose_text = (repo_root / "compose.production.yaml").read_text(encoding="utf-8")
    assert (
        "WRITTEN_AI_API_TOKEN_FILE: ${WRITTEN_AI_API_TOKEN_FILE:+/run/secrets/written_ai_api_token}"
        in compose_text
    )
    assert "written_ai_api_token:" in compose_text
    assert "${WRITTEN_AI_API_TOKEN_FILE:-${WRITTEN_AI_SECRET_PATH:-/dev/null}}" in compose_text
    assert "WRITTEN_AI_DAILY_NEURON_LIMIT: ${WRITTEN_AI_DAILY_NEURON_LIMIT:-9000}" in compose_text
    # Least-privilege: must NOT appear in shared &backend-common secrets anchor
    common_block = compose_text.split("services:", 1)[0]
    assert "written_ai_api_token" not in common_block
    assert "WRITTEN_AI_API_TOKEN_FILE" not in common_block
