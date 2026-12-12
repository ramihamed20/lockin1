"""Regression coverage for admin-controlled Google AI flags and staging defaults."""

import pytest

from apps.intelligence import flags


@pytest.fixture
def staging_flags(settings, monkeypatch):
    settings.INTELLIGENCE_FLAG_OVERRIDES = {"intelligence_core": True}
    settings.INTELLIGENCE_FLAG_DEFAULTS = {
        "google_ai_gateway": False,
        "google_ai_starmo": False,
    }
    stored = {}
    monkeypatch.setattr(flags, "_load_cached_entries", lambda: dict(stored))
    return stored


def test_ai_flags_default_off_and_admin_can_enable(staging_flags):
    assert not flags.is_flag_enabled("google_ai_gateway")
    assert not flags.is_flag_enabled("google_ai_starmo")

    staging_flags["google_ai_starmo"] = True
    status = flags.google_ai_flags_status()["google_ai_starmo"]
    assert status["raw"] is True
    assert status["effective"] is False
    assert status["blocked_by"] == ["google_ai_gateway"]

    staging_flags["google_ai_gateway"] = True
    assert flags.is_flag_enabled("google_ai_starmo")
    assert flags.google_ai_flags_status()["google_ai_starmo"]["effective"] is True

    staging_flags["google_ai_gateway"] = False
    assert not flags.is_flag_enabled("google_ai_starmo")


def test_explicit_database_off_wins_over_staging_opt_in(settings, staging_flags):
    settings.INTELLIGENCE_FLAG_DEFAULTS = {
        "google_ai_gateway": True,
        "google_ai_starmo": True,
    }
    assert flags.is_flag_enabled("google_ai_starmo")
    assert not flags.is_flag_enabled("google_ai_generation")
    assert not flags.is_flag_enabled("google_ai_decisions")
    assert not flags.is_flag_enabled("google_ai_embeddings")

    # Same explicit false values written by the emergency kill switch.
    staging_flags.update(dict.fromkeys(flags.GOOGLE_AI_FLAG_KEYS, False))
    assert all(not item["raw"] for item in flags.google_ai_flags_status().values())
    assert all(not item["effective"] for item in flags.google_ai_flags_status().values())

    staging_flags["google_ai_gateway"] = True
    assert not flags.is_flag_enabled("google_ai_starmo")
    staging_flags["google_ai_starmo"] = True
    assert flags.is_flag_enabled("google_ai_starmo")


def test_hard_overrides_still_win_for_non_ai_staging_policy(settings, staging_flags):
    settings.INTELLIGENCE_FLAG_OVERRIDES = {"intelligence_core": False}
    staging_flags.update(intelligence_core=True, google_ai_gateway=True, google_ai_starmo=True)
    assert not flags.is_flag_enabled("intelligence_core")
    assert not flags.is_flag_enabled("google_ai_gateway")
    assert not flags.is_flag_enabled("google_ai_starmo")
    assert not flags.is_flag_enabled("unknown_flag")


def test_non_boolean_flags_fail_closed(staging_flags):
    staging_flags["google_ai_gateway"] = "false"
    assert not flags.is_flag_enabled("google_ai_gateway")
