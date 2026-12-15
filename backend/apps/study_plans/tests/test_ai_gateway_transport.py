"""Transport and budget regressions for the study-plan AI gateway (no real network)."""

import io
import json
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError

import pytest

from .. import ai_gateway as gateway
from ..v3_models import StudyPlanAIBudget


@pytest.fixture(autouse=True)
def reset_breaker():
    gateway.reset_circuit_breaker()
    yield
    gateway.reset_circuit_breaker()


@pytest.fixture
def provider(settings):
    settings.STUDY_PLAN_AI_ACCOUNT_ID = "test-account"
    settings.STUDY_PLAN_AI_API_TOKEN = "test-token"
    settings.STUDY_PLAN_AI_MODEL = "test-model"
    config = {
        "ai_site_daily_analysis_cap": 5,
        "ai_site_daily_assistant_cap": 3,
        "ai_site_daily_token_cap": 100,
    }
    with (
        patch.object(gateway, "is_ai_permitted", return_value=(True, "ok")),
        patch.object(gateway, "active_planner_config", return_value=(config, None)),
        patch.object(gateway.time, "sleep"),
    ):
        yield config


def invoke():
    return gateway.call_cloudflare_json(
        user=SimpleNamespace(),
        purpose="analysis",
        system_prompt="Return JSON",
        user_payload={"page": 1},
    )


def response(result):
    return io.BytesIO(json.dumps({"success": True, "result": result}).encode())


@pytest.mark.django_db
def test_provider_success_records_budget_and_disables_stream_and_storage(provider):
    wire = response(
        {
            "response": "  hello  ",
            "usage": {"prompt_tokens": 7, "completion_tokens": 3},
        }
    )
    with patch.object(gateway.urllib.request, "urlopen", return_value=wire) as send:
        result = invoke()
    assert result.text == "hello"
    assert result.prompt_tokens == 7
    assert result.completion_tokens == 3
    request = send.call_args.args[0]
    assert request.full_url.endswith("/ai/run/test-model")
    assert request.get_header("Authorization") == "Bearer test-token"
    payload = json.loads(request.data)
    assert payload["stream"] is False
    assert payload["store"] is False
    budget = StudyPlanAIBudget.objects.get()
    assert budget.analysis_calls == 1
    assert budget.total_tokens == 10


@pytest.mark.django_db
def test_retry_reserves_a_second_call_and_supports_choices(provider):
    wire = response({"choices": [{"message": {"content": "answer"}}]})
    with patch.object(
        gateway.urllib.request, "urlopen", side_effect=[TimeoutError(), wire]
    ) as send:
        assert invoke().text == "answer"
    assert send.call_count == 2
    assert StudyPlanAIBudget.objects.get().analysis_calls == 2


@pytest.mark.django_db
def test_retry_cannot_exceed_daily_budget(provider):
    provider["ai_site_daily_analysis_cap"] = 1
    with (
        patch.object(gateway.urllib.request, "urlopen", side_effect=TimeoutError()) as send,
        pytest.raises(gateway.AIGatewayError, match="site_daily_budget_exhausted"),
    ):
        invoke()
    assert send.call_count == 1
    assert StudyPlanAIBudget.objects.get().analysis_calls == 1


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("payload", "code"),
    [
        (b"not-json", "invalid_provider_json"),
        (b'{"success":false}', "provider_unsuccessful"),
        (b'{"success":true,"result":[]}', "empty_response"),
        (b'{"success":true,"result":"unexpected"}', "invalid_provider_json"),
        (b'{"success":true,"result":{"response":"x","usage":"bad"}}', "invalid_provider_json"),
        (b'{"success":true,"result":{"response":" "}}', "empty_response"),
        (b"x" * (gateway.MAX_RESPONSE_BYTES + 1), "response_too_large"),
    ],
)
def test_rejects_invalid_provider_responses(provider, payload, code):
    with (
        patch.object(gateway.urllib.request, "urlopen", return_value=io.BytesIO(payload)),
        pytest.raises(gateway.AIGatewayError, match=code),
    ):
        invoke()
    assert StudyPlanAIBudget.objects.get().total_tokens == 0


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("status", "code", "attempts"),
    [
        (400, "provider_http_400", 1),
        (429, "provider_rate_limited", 1),
        (503, "provider_http_503", 2),
    ],
)
def test_http_errors_are_bounded(provider, status, code, attempts):
    error = HTTPError("https://example.test", status, "test", {}, None)
    with (
        patch.object(gateway.urllib.request, "urlopen", side_effect=error) as send,
        pytest.raises(gateway.AIGatewayError, match=code),
    ):
        invoke()
    assert send.call_count == attempts
    assert StudyPlanAIBudget.objects.get().analysis_calls == attempts


def test_circuit_opens_and_recovers():
    with patch.object(gateway.time, "monotonic", return_value=10.0):
        for _ in range(gateway.CIRCUIT_FAILURE_THRESHOLD):
            gateway._record_circuit_failure()
        assert gateway._circuit_is_open()
    with patch.object(gateway.time, "monotonic", return_value=200.0):
        assert not gateway._circuit_is_open()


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


def test_disabled_provider_is_not_contacted():
    with (
        patch.object(gateway, "is_ai_permitted", return_value=(False, "disabled")),
        patch.object(gateway.urllib.request, "urlopen") as send,
        pytest.raises(gateway.AIGatewayError, match="disabled"),
    ):
        invoke()
    send.assert_not_called()
