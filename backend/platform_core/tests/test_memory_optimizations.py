"""Regression tests for backend memory optimization 1.0 invariants."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from apps.content.active_study import DIFFICULTIES
from apps.content.active_study_readiness import (
    _validate_content_cached,
    clear_readiness_validation_cache,
)
from apps.content.models import ActiveStudyQuestionContent
from apps.questions.written_exams import published_question_counts
from config import gunicorn as gunicorn_config


def test_gunicorn_non_negative_int_validation(monkeypatch):
    monkeypatch.setenv("TEST_NON_NEG", "0")
    assert gunicorn_config._non_negative_int("TEST_NON_NEG", 50) == 0
    monkeypatch.setenv("TEST_NON_NEG", "25")
    assert gunicorn_config._non_negative_int("TEST_NON_NEG", 50) == 25
    monkeypatch.setenv("TEST_NON_NEG", "-1")
    with pytest.raises(RuntimeError, match="zero or positive"):
        gunicorn_config._non_negative_int("TEST_NON_NEG", 50)


def test_gunicorn_post_request_trims_at_configured_interval(monkeypatch):
    trim_mock = MagicMock(return_value=1)
    monkeypatch.setattr(gunicorn_config, "_MALLOC_TRIM_INTERVAL", 3)
    monkeypatch.setattr(gunicorn_config, "_trim_counter", 0)
    monkeypatch.setattr(gunicorn_config, "_resolve_malloc_trim", lambda: trim_mock)

    for _ in range(5):
        gunicorn_config.post_request(None, None, {}, None)
    assert trim_mock.call_count == 1
    trim_mock.assert_called_with(0)

    gunicorn_config.post_request(None, None, {}, None)
    assert trim_mock.call_count == 2


def test_gunicorn_post_request_noop_when_interval_zero(monkeypatch):
    trim_mock = MagicMock(return_value=1)
    monkeypatch.setattr(gunicorn_config, "_MALLOC_TRIM_INTERVAL", 0)
    monkeypatch.setattr(gunicorn_config, "_resolve_malloc_trim", lambda: trim_mock)

    gunicorn_config.post_request(None, None, {}, None)
    trim_mock.assert_not_called()


def test_gunicorn_when_ready_freezes_gc_and_closes_db(monkeypatch):
    fake_server = MagicMock()
    monkeypatch.setattr(gunicorn_config, "preload_app", True)
    with (
        patch("gc.collect") as mock_collect,
        patch("gc.freeze") as mock_freeze,
        patch("django.db.connections.close_all") as mock_close_all,
        patch.object(gunicorn_config, "_resolve_malloc_trim", return_value=MagicMock()),
    ):
        gunicorn_config.when_ready(fake_server)
    mock_close_all.assert_called_once()
    mock_collect.assert_called_once()
    mock_freeze.assert_called_once()


@pytest.mark.django_db
def test_published_question_counts_short_circuits_empty_set(django_assert_num_queries):
    with django_assert_num_queries(0):
        assert published_question_counts(set()) == {}


@pytest.mark.django_db
def test_readiness_validation_does_not_pin_deferred_payload(monkeypatch):
    """Deferred ActiveStudyQuestionContent instances must not retain payload on __dict__."""
    from uuid import uuid4

    clear_readiness_validation_cache()
    fake_pk = uuid4()
    fake_content = ActiveStudyQuestionContent(
        id=fake_pk,
        difficulty="easy",
        revision=1,
    )
    fake_content.__dict__.pop("payload", None)
    monkeypatch.setattr(fake_content, "get_deferred_fields", lambda: {"payload"})
    with patch.object(
        ActiveStudyQuestionContent.objects,
        "filter",
    ) as mock_filter:
        mock_filter.return_value.values_list.return_value.first.return_value = {}
        status, _ = _validate_content_cached(
            content=fake_content,
            rule_key="easy",
            rule=DIFFICULTIES[0],
            questions_per_checkpoint=10,
            final_exam_questions=20,
            number_of_parts=1,
            page_ranges=[{"part": 1, "start_page": 1, "end_page": 4}],
            question_format="parts",
        )
    assert status == "not_configured"
    assert "payload" not in fake_content.__dict__
    mock_filter.assert_called_once_with(pk=fake_pk)


def test_biweekly_pdf_render_slot_raises_busy_error_on_lock_timeout(tmp_path, monkeypatch):
    """Fail fast with BiweeklyPdfBusyError if the WeasyPrint lock stays held past timeout."""
    import fcntl

    from apps.biweekly.pdf import BiweeklyPdfBusyError, _weasyprint_render_slot

    monkeypatch.setenv("TMPDIR", str(tmp_path))
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    lock_path = tmp_path / "lockin-biweekly-pdf.lock"
    with lock_path.open("a+b") as holder:
        fcntl.flock(holder.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            with pytest.raises(BiweeklyPdfBusyError), _weasyprint_render_slot(timeout_seconds=0.05):
                pass
        finally:
            fcntl.flock(holder.fileno(), fcntl.LOCK_UN)


def test_biweekly_pdf_subprocess_terminates_process_group_on_timeout(tmp_path, monkeypatch):
    """A hung WeasyPrint subprocess must be terminated via process group and release its slot."""
    import subprocess

    from apps.biweekly import pdf as biweekly_pdf

    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    monkeypatch.setattr(biweekly_pdf, "_render_timeout_seconds", lambda: 0.05)

    fake_proc = MagicMock()
    fake_proc.pid = 999999
    fake_proc.poll.return_value = None
    fake_proc.communicate.side_effect = subprocess.TimeoutExpired(cmd=["python"], timeout=0.05)

    with (
        patch("subprocess.Popen", return_value=fake_proc),
        patch.object(biweekly_pdf, "_terminate_process_group") as mock_terminate,
        pytest.raises(RuntimeError, match="timed out"),
    ):
        biweekly_pdf._render_html_in_subprocess(html="<html></html>", base_url=str(tmp_path))

    mock_terminate.assert_called_once_with(fake_proc)
    # Lock must be released so a subsequent acquisition succeeds immediately.
    with biweekly_pdf._weasyprint_render_slot(timeout_seconds=0.1):
        pass


@pytest.mark.django_db
def test_biweekly_pdf_view_returns_503_retry_after_when_busy():
    from datetime import UTC, datetime, timedelta

    from rest_framework.test import APIClient

    from apps.accounts.tests.helpers import create_user
    from apps.biweekly.models import BiweeklySnapshot
    from apps.biweekly.pdf import BiweeklyPdfBusyError

    user = create_user(email="biweekly-busy@example.com", with_trial=True)
    now = datetime(2026, 2, 1, tzinfo=UTC)
    report = BiweeklySnapshot.objects.create(
        user=user,
        report_type=BiweeklySnapshot.Type.ANALYSIS,
        period_start=now - timedelta(days=14),
        period_end=now,
        data={"metrics": {}},
    )
    client = APIClient()
    client.force_authenticate(user)
    with patch(
        "apps.biweekly.views.ensure_pdf",
        side_effect=BiweeklyPdfBusyError("PDF renderer is busy"),
    ):
        response = client.get(f"/api/v1/biweekly/analysis/{report.id}/pdf")
    assert response.status_code == 503
    assert response["Retry-After"] == "5"


@pytest.mark.django_db
def test_dashboard_and_subscription_endpoints_stay_within_query_budgets():
    from django.db import connection
    from django.test.utils import CaptureQueriesContext
    from rest_framework.test import APIClient

    from apps.accounts.tests.helpers import create_user

    user = create_user(email="sql-budget@example.com", with_trial=True)
    client = APIClient()
    client.force_authenticate(user)

    # Warm one-time process caches (e.g. system_configuration) before measuring steady state.
    assert client.get("/api/v1/learning/dashboard").status_code == 200

    with CaptureQueriesContext(connection) as dash_ctx:
        dash_resp = client.get("/api/v1/learning/dashboard")
    assert dash_resp.status_code == 200
    assert len(dash_ctx.captured_queries) <= 8

    with CaptureQueriesContext(connection) as sub_ctx:
        sub_resp = client.get("/api/v1/subscriptions/current")
    assert sub_resp.status_code == 200
    assert len(sub_ctx.captured_queries) <= 10

