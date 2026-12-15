import csv
import hashlib
import io
from datetime import timedelta
from uuid import uuid4
from zipfile import ZipFile

import pytest
from django.utils import timezone

from apps.accounts.models import User
from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
from apps.assessments.models import Attempt
from apps.audit.models import AuditRecord
from apps.payments.models import Payment
from apps.reporting.catalog import REPORTS
from apps.reporting.models import ReportExport
from apps.reporting.services import (
    ReportingError,
    execute_report,
    preview_report,
    report_catalog_for,
)
from apps.subscriptions.models import Subscription


@pytest.fixture
def report_operator(db):
    user = User.objects.create_user(
        email="report-operator@example.test",
        password=None,
        full_name="Report Operator",
    )
    for code in {definition.capability for definition in REPORTS.values()}:
        capability, _ = OperationalCapability.objects.get_or_create(
            code=code, defaults={"name": code, "description": code}
        )
        OperationalCapabilityAssignment.objects.create(
            user=user, capability=capability, granted_by=user, reason="Report contract test"
        )
    return user


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("code", "filters"),
    [
        ("analytics_daily", {"from": "2026-01-01", "to": "2026-01-31"}),
        ("user_directory", {"status": User.Status.ACTIVE}),
        ("moderation_queue", {}),
        (
            "purchase_records",
            {
                "status": Payment.Status.values[0],
                "from": "2026-01-01",
                "to": "2026-01-31",
            },
        ),
        (
            "subscription_records",
            {
                "status": Subscription.Status.values[0],
                "from": "2026-01-01",
                "to": "2026-01-31",
            },
        ),
        ("focus_activity", {"from": "2026-01-01", "to": "2026-01-31"}),
        (
            "assessment_attempts",
            {
                "status": Attempt.Status.values[0],
                "from": "2026-01-01",
                "to": "2026-01-31",
            },
        ),
        ("audit_log", {"domain": "reporting", "from": "2026-01-01", "to": "2026-01-31"}),
    ],
)
def test_report_filters_and_csv_contract(report_operator, code, filters):
    export, token = preview_report(user=report_operator, report_code=code, filters=filters)
    assert export.status == ReportExport.Status.PREVIEWED
    completed, payload, mime, extension = execute_report(
        export_id=str(export.pk), confirmation_token=token, user=report_operator, source="test"
    )
    rows = list(csv.reader(io.StringIO(payload.decode("utf-8-sig"))))
    assert rows[0] == list(REPORTS[code].columns)
    assert completed.row_count == len(rows) - 1
    assert completed.status == ReportExport.Status.COMPLETED
    assert completed.content_digest == hashlib.sha256(payload).hexdigest()
    assert mime == "text/csv; charset=utf-8"
    assert extension == "csv"
    assert AuditRecord.objects.filter(
        action="reporting.export.completed", target_id=str(completed.pk)
    ).exists()


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("code", "filters"),
    [
        ("analytics_daily", {"from": "not-a-date"}),
        ("analytics_daily", {"from": "2026-02-01", "to": "2026-01-01"}),
        ("analytics_daily", {"from": "2020-01-01", "to": "2026-01-01"}),
        ("user_directory", {"status": "invalid"}),
        ("purchase_records", {"status": "invalid"}),
        ("subscription_records", {"status": "invalid"}),
        ("assessment_attempts", {"status": "invalid"}),
        ("user_directory", {"unexpected": "value"}),
        ("user_directory", {"status": 5}),
        ("user_directory", []),
    ],
)
def test_invalid_filters_do_not_create_export(report_operator, code, filters):
    with pytest.raises(ReportingError):
        preview_report(user=report_operator, report_code=code, filters=filters)
    assert not ReportExport.objects.filter(requested_by=report_operator).exists()


@pytest.mark.django_db
def test_xlsx_export_is_formula_safe_and_confirmation_is_single_use(report_operator):
    student = User.objects.create_user(
        email="formula-student@example.test", password=None, full_name="=1+1"
    )
    export, token = preview_report(
        user=report_operator,
        report_code="user_directory",
        filters={"status": User.Status.ACTIVE},
        output_format=ReportExport.OutputFormat.XLSX,
    )
    completed, payload, mime, extension = execute_report(
        export_id=str(export.pk), confirmation_token=token, user=report_operator, source="test"
    )
    assert mime == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert extension == "xlsx"
    assert completed.row_count >= 2
    with ZipFile(io.BytesIO(payload)) as archive:
        worksheet = archive.read("xl/worksheets/sheet1.xml").decode()
        assert str(student.email) in worksheet
        assert "'=1+1" in worksheet
        assert "<f>" not in worksheet
    with pytest.raises(ReportingError, match="already been used"):
        execute_report(
            export_id=str(export.pk), confirmation_token=token, user=report_operator, source="test"
        )


@pytest.mark.django_db
def test_preview_permissions_and_confirmation_fail_closed(report_operator):
    stranger = User.objects.create_user(
        email="report-stranger@example.test",
        password=None,
        full_name="Report Stranger",
    )
    assert not report_catalog_for(user=stranger)
    assert {item["code"] for item in report_catalog_for(user=report_operator)} == set(REPORTS)
    with pytest.raises(ReportingError, match="not available"):
        preview_report(user=stranger, report_code="user_directory", filters={})
    with pytest.raises(ReportingError, match="not available"):
        preview_report(user=report_operator, report_code="unknown", filters={})
    with pytest.raises(ReportingError, match="format is invalid"):
        preview_report(
            user=report_operator, report_code="user_directory", filters={}, output_format="exe"
        )
    export, token = preview_report(user=report_operator, report_code="user_directory", filters={})
    for export_id, actor, confirmation in (
        (str(uuid4()), report_operator, token),
        (str(export.pk), stranger, token),
        (str(export.pk), report_operator, "wrong-token"),
    ):
        with pytest.raises(ReportingError):
            execute_report(
                export_id=export_id, confirmation_token=confirmation, user=actor, source="test"
            )
    export.refresh_from_db()
    assert export.status == ReportExport.Status.PREVIEWED
    ReportExport.objects.filter(pk=export.pk).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )
    with pytest.raises(ReportingError, match="expired"):
        execute_report(
            export_id=str(export.pk), confirmation_token=token, user=report_operator, source="test"
        )
