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
