"""Transport and budget regressions for Google study-plan AI (no real network)."""

import json
from types import SimpleNamespace
from unittest.mock import patch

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
    settings.GEMINI_API_KEY = "free-key"
    settings.STUDY_PLAN_GOOGLE_API_KEY = "paid-key"
    settings.STUDY_PLAN_GOOGLE_MODEL = "gemini-test"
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
    return gateway.call_google_json(
        user=SimpleNamespace(),
        purpose="analysis",
        system_prompt="Return JSON",
        user_payload={"page": 1},
    )


def response(text="answer", *, finish="STOP", usage=None):
    return (
        200,
        json.dumps({
            "candidates": [{
                "finishReason": finish,
                "content": {"parts": [
                    {"text": "private reasoning", "thought": True},
                    {"text": text},
                ]},
            }],
            "usageMetadata": usage or {},
        }).encode(),
    )


@pytest.mark.django_db
def test_provider_success_records_budget_and_ignores_thoughts(provider):
    wire = response("  hello  ", usage={
        "promptTokenCount": 7,
        "candidatesTokenCount": 3,
        "thoughtsTokenCount": 2,
    })
    with patch.object(gateway, "_send_google_json", return_value=wire) as send:
        result = invoke()
    assert result.text == "hello"
    assert result.provider == "google_ai_paid"
    assert result.prompt_tokens == 7
    assert result.completion_tokens == 5
    assert send.call_args.kwargs["key"] == "paid-key"
    assert send.call_args.kwargs["model"] == "gemini-test"
    body = send.call_args.kwargs["body"]
    assert body["generationConfig"]["responseMimeType"] == "application/json"
    assert body["systemInstruction"]["parts"][0]["text"] == "Return JSON"
    budget = StudyPlanAIBudget.objects.get()
    assert budget.analysis_calls == 1
    assert budget.total_tokens == 12


def test_fixed_google_host_header_and_no_redirects():
    with patch.object(gateway, "HTTPSConnection") as connect:
        conn = connect.return_value
        conn.getresponse.return_value.status = 302
        conn.getresponse.return_value.read.return_value = b""
        status, _ = gateway._send_google_json(
            key="paid-key", model="gemini-test", body={}, timeout=12
        )
        assert status == 302
        connect.assert_called_once_with("generativelanguage.googleapis.com", timeout=12)
        assert conn.request.call_args.args == ("POST", "/v1beta/models/gemini-test:generateContent")
        assert conn.request.call_args.kwargs["headers"]["x-goog-api-key"] == "paid-key"
        conn.close.assert_called_once()


@pytest.mark.django_db
def test_retry_reserves_a_second_call(provider):
    with patch.object(
        gateway, "_send_google_json", side_effect=[TimeoutError(), response()]
    ) as send:
        assert invoke().text == "answer"
    assert send.call_count == 2
    assert StudyPlanAIBudget.objects.get().analysis_calls == 2


@pytest.mark.django_db
def test_retry_cannot_exceed_daily_budget(provider):
    provider["ai_site_daily_analysis_cap"] = 1
    with (
        patch.object(gateway, "_send_google_json", side_effect=TimeoutError()) as send,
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
        (b"[]", "invalid_provider_json"),
        (b'{"candidates":[]}', "empty_response"),
        (b'{"candidates":"unexpected"}', "invalid_provider_json"),
        (b'{"candidates":[{"content":{"parts":"unexpected"}}]}', "invalid_provider_json"),
        (b'{"usageMetadata":"bad"}', "invalid_provider_json"),
        (b"x" * (gateway.MAX_RESPONSE_BYTES + 1), "response_too_large"),
    ],
)
def test_rejects_invalid_provider_responses(provider, payload, code):
    with (
        patch.object(gateway, "_send_google_json", return_value=(200, payload)),
        pytest.raises(gateway.AIGatewayError, match=code),
    ):
        invoke()
    assert StudyPlanAIBudget.objects.get().total_tokens == 0


@pytest.mark.django_db
def test_truncated_response_counts_usage_and_is_not_delivered(provider):
    with (
        patch.object(
            gateway, "_send_google_json",
            return_value=response("", finish="MAX_TOKENS", usage={
                "promptTokenCount": 7,
                "candidatesTokenCount": 3,
                "thoughtsTokenCount": 20,
            }),
        ),
        pytest.raises(gateway.AIGatewayError, match="empty_or_incomplete_response"),
    ):
        invoke()
    assert StudyPlanAIBudget.objects.get().total_tokens == 30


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
    with (
        patch.object(gateway, "_send_google_json", return_value=(status, b"")) as send,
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
        patch.object(gateway, "_send_google_json") as send,
        pytest.raises(gateway.AIGatewayError, match="disabled"),
    ):
        invoke()
    send.assert_not_called()


@pytest.mark.parametrize("key", ["", "free-key"])
def test_free_or_missing_key_never_used_for_private_context(provider, settings, key):
    settings.STUDY_PLAN_GOOGLE_API_KEY = key
    settings.WRITTEN_AI_ACCOUNT_ID = "configured-cloudflare"
    settings.WRITTEN_AI_API_TOKEN = "cloudflare-key"
    with (
        patch.object(gateway, "_send_google_json") as send,
        pytest.raises(gateway.AIGatewayError, match="google_paid_provider_not_configured"),
    ):
        invoke()
    send.assert_not_called()
