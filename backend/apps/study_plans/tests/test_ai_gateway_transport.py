"""Local planning and free Google public-guidance boundary regressions."""

from types import SimpleNamespace
from unittest.mock import patch

import pytest

from apps.intelligence.ai_gateway import GatewayResult, invoke_study_plan_ai

from .. import ai_gateway as gateway
from ..v3_models import StudyPlanAIBudget


def invoke():
    return invoke_study_plan_ai(
        user=SimpleNamespace(pk="private-user-id"),
        message="How is my progress? My email is student@example.test",
        facts={
            "language": "en",
            "plans": [{"ref": "P1", "title": "Private plan"}],
            "today_tasks": 8,
            "today_completed": 3,
            "overdue_tasks": 2,
            "remaining_curriculum_tasks": 19,
            "academic_evidence": {
                "subject_estimates": [
                    {"subject": "Private subject", "mastery_score": 42, "sample_size": 7}
                ]
            },
        },
        previous_reply="Private previous reply",
        system_instruction="Private legacy instructions",
    )


@pytest.mark.django_db
def test_google_receives_only_public_guidance():
    with (
        patch.object(gateway, "is_ai_permitted", return_value=(True, "ok")),
        patch(
            "apps.study_plans.v3_services.active_planner_config",
            return_value=({}, None),
        ),
        patch(
            "apps.intelligence.ai_gateway.invoke_ai",
            return_value=GatewayResult(
                True,
                "google_ai",
                "google_ai",
                "verified-model",
                {"text": "Use active recall."},
                input_tokens=9,
                output_tokens=6,
            ),
        ) as send,
    ):
        result = invoke()
    assert result.ok
    assert "42%" in result.data["reply"]
    assert "3 of 8" in result.data["reply"]
    assert result.data["general_guidance"] == "Use active recall."
    assert send.call_args.kwargs["prompt"] == (
        "Provide one general study tip on evaluating academic progress using "
        "active recall and practice. Respond in English."
    )
    for private in (
        "Private plan",
        "Private subject",
        "42",
        "student@example.test",
        "Private previous reply",
        "Private legacy instructions",
        "private-user-id",
    ):
        assert private not in send.call_args.kwargs["prompt"]
        assert private not in send.call_args.kwargs["system_instruction"]
    assert StudyPlanAIBudget.objects.get().total_tokens == 15


def test_disabled_google_does_not_disable_local_answers():
    with (
        patch.object(gateway, "is_ai_permitted", return_value=(False, "disabled")),
        patch("apps.intelligence.ai_gateway.invoke_ai") as send,
    ):
        result = invoke()
    assert result.source == "local_plan"
    assert "42%" in result.data["reply"]
    assert "general_guidance" not in result.data
    send.assert_not_called()


@pytest.mark.django_db
def test_google_failure_keeps_local_answer():
    with (
        patch.object(gateway, "is_ai_permitted", return_value=(True, "ok")),
        patch("apps.study_plans.v3_services.active_planner_config", return_value=({}, None)),
        patch(
            "apps.intelligence.ai_gateway.invoke_ai",
            return_value=GatewayResult(False, "fallback", "google_ai", "", {}),
        ),
    ):
        result = invoke()
    assert result.source == "local_plan"
    assert "42%" in result.data["reply"]
    assert "general_guidance" not in result.data


@pytest.mark.django_db
def test_site_token_cap_and_independent_call_limits():
    config = {
        "ai_site_daily_analysis_cap": 1,
        "ai_site_daily_assistant_cap": 2,
        "ai_site_daily_token_cap": 10,
    }
    assert gateway.reserve_site_ai_budget(purpose="analysis", config=config)
    assert not gateway.reserve_site_ai_budget(purpose="analysis", config=config)
    assert gateway.reserve_site_ai_budget(purpose="assistant", config=config, attempts=2)
    assert not gateway.reserve_site_ai_budget(purpose="assistant", config=config)
    gateway.record_site_ai_tokens(prompt_tokens=10, completion_tokens=-1)
    assert not gateway.reserve_site_ai_budget(purpose="analysis", config=config)
