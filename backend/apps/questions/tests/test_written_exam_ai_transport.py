import json
import socket
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core.management import CommandError, call_command
from django.db import connections
from django.utils import timezone

from apps.questions.management.commands.check_written_ai import synthetic_cases
from apps.questions.models import WrittenAIBudget
from apps.questions.written_ai_budget import reserve_neurons
from apps.questions.written_exam_ai import (
    GEMMA_MODEL,
    InferenceError,
    infer,
    inference_payload,
)


def test_payload_scales_output_budget_and_disables_gemma_thinking(settings):
    settings.WRITTEN_AI_MODEL = GEMMA_MODEL
    batch = synthetic_cases()
    payload = json.loads(inference_payload(batch))

    assert payload["chat_template_kwargs"] == {"enable_thinking": False}
    assert payload["response_format"] == {"type": "json_object"}
    assert payload["max_completion_tokens"] == 610
    assert json.loads(payload["messages"][1]["content"]) == batch
    assert batch[2]["responses"][0] not in batch[2]["prompt"].lower()
    assert batch[2]["responses"][0] not in batch[2]["criteria"][0]["terms"]

    settings.WRITTEN_AI_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast"
    payload = json.loads(inference_payload(batch[:1]))
    assert "chat_template_kwargs" not in payload
    assert payload["max_completion_tokens"] == 310


@pytest.mark.parametrize(
    ("problem", "code"),
    [
        (TimeoutError, "connection_unknown_timeout"),
        (socket.gaierror, "connection_unknown_dns"),
        (ssl.SSLError, "connection_unknown_tls"),
        (OSError, "connection_unknown"),
    ],
)
def test_transport_failures_emit_bounded_codes_without_provider_details(settings, problem, code):
    settings.WRITTEN_AI_MODEL = GEMMA_MODEL
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "test-credential"
    batch = synthetic_cases()

    with (
        patch(
            "apps.questions.written_ai_transport.reserve_neurons",
            return_value=timezone.now().date(),
        ),
        patch("apps.questions.written_ai_transport.HTTPSConnection") as connection,
    ):
        client = connection.return_value
        client.request.side_effect = problem("private diagnostic")
        with pytest.raises(InferenceError, match=f"^{code}$") as error:
            infer(batch, inference_payload(batch))
        client.connect.assert_called_once()
        client.sock.settimeout.assert_called_once_with(45)
        client.close.assert_called_once()
    assert not error.value.retryable
    assert len(error.value.code) <= 32


@pytest.mark.django_db
def test_daily_neuron_ceiling_resets_at_utc_and_cannot_be_raised_by_settings(settings):
    settings.WRITTEN_AI_DAILY_NEURON_LIMIT = 10_000
    day = timezone.now().date()
    WrittenAIBudget.objects.create(day=day, reserved_neurons=8_999)
    assert reserve_neurons(GEMMA_MODEL, 10, 1) is None
    assert WrittenAIBudget.objects.get(day=day).reserved_neurons == 8_999

    with patch(
        "apps.questions.written_ai_budget.timezone.now",
        return_value=timezone.now() + timedelta(days=1),
    ):
        assert reserve_neurons(GEMMA_MODEL, 10, 1) == day + timedelta(days=1)


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_neuron_reservations_share_one_daily_ceiling():
    day = timezone.now().date()
    WrittenAIBudget.objects.create(day=day, reserved_neurons=8_995)

    def reserve() -> bool:
        try:
            return reserve_neurons(GEMMA_MODEL, 10, 1) is not None
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=4) as pool:
        admitted = [pool.submit(reserve) for _ in range(4)]
        assert sum(job.result() for job in admitted) == 1
    assert WrittenAIBudget.objects.get(day=day).reserved_neurons == 9_000


@pytest.mark.django_db
def test_provider_exhaustion_blocks_more_requests_for_the_day(settings):
    settings.WRITTEN_AI_MODEL = GEMMA_MODEL
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "test-credential"
    batch = synthetic_cases()
    payload = inference_payload(batch)
    with patch("apps.questions.written_ai_transport.HTTPSConnection") as connection:
        response = connection.return_value.getresponse.return_value
        response.status = 429
        response.read.return_value = b'{"errors":[{"code":3036}]}'
        for _ in range(2):
            with pytest.raises(InferenceError, match="^daily_limit$") as error:
                infer(batch, payload)
            assert error.value.retryable
        connection.assert_called_once()
    assert WrittenAIBudget.objects.get().provider_exhausted


def test_live_check_still_fails_if_the_model_rejects_the_synonym(settings):
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "test-credential"
    verdicts = {
        str(index): [{"verdict": label}]
        for index, label in enumerate(("supported", "incorrect", "incorrect"))
    }
    with (
        patch(
            "apps.questions.management.commands.check_written_ai.infer",
            return_value=(verdicts, {"input_tokens": 430, "output_tokens": 280}),
        ),
        pytest.raises(CommandError, match="reference verdicts did not match"),
    ):
        call_command("check_written_ai", live=True)


def test_parse_provider_response_handles_valid_json_fences_and_cloudflare_envelopes():
    from decimal import Decimal

    from apps.questions.written_ai_transport import parse_provider_response

    expected = {"items": [{"index": 0, "verdict": "supported", "evidence": "Enamel"}]}

    # 1. Standard OpenAI-compatible envelope with Cloudflare neurons usage
    standard = json.dumps(
        {
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": json.dumps(expected)},
                }
            ],
            "usage": {"prompt_tokens": 120, "completion_tokens": 35, "neurons": 0.97272723},
        }
    ).encode()
    content, usage = parse_provider_response(standard, duration_ms=250, reserved_neurons=14)
    assert content == expected
    assert usage["input_tokens"] == 120
    assert usage["output_tokens"] == 35
    assert usage["reserved_neurons"] == 14
    assert usage["provider_neurons"] == Decimal("0.972727")
    assert usage["diagnostic"] == ""

    # 2. Complete JSON wrapped in Markdown code fences
    fenced = json.dumps(
        {
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {
                        "role": "assistant",
                        "content": f"```json\n{json.dumps(expected)}\n```",
                    },
                }
            ]
        }
    ).encode()
    content, usage = parse_provider_response(fenced)
    assert content == expected
    assert usage["diagnostic"] == "fence_unwrapped"

    # 3. Cloudflare v4 {"success": true, "result": {"choices": [...]}} wrapper
    wrapped = json.dumps(
        {
            "success": True,
            "result": {
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": json.dumps(expected)},
                    }
                ],
                "usage": {"prompt_tokens": 80, "completion_tokens": 20},
            },
        }
    ).encode()
    content, usage = parse_provider_response(wrapped)
    assert content == expected
    assert usage["input_tokens"] == 80
    assert "envelope_result" in usage["diagnostic"]

    # 4. Structured content blocks (thinking + text)
    blocks = json.dumps(
        {
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {
                        "role": "assistant",
                        "content": [
                            {"type": "thinking", "thinking": "internal"},
                            {"type": "text", "text": json.dumps(expected)},
                        ],
                    },
                }
            ]
        }
    ).encode()
    content, usage = parse_provider_response(blocks)
    assert content == expected
    assert usage["diagnostic"] == "content_blocks"

    # 5. Native Cloudflare Workers AI JSON Mode {"result": {"response": {...}}}
    native = json.dumps({"success": True, "result": {"response": expected}}).encode()
    content, usage = parse_provider_response(native)
    assert content == expected
    assert "native_dict_response" in usage["diagnostic"]


@pytest.mark.parametrize(
    ("wire", "expected_code", "expected_auto_retry"),
    [
        # Invalid provider envelopes
        (b"not-json-at-all", "invalid_envelope", True),
        (b"[1, 2, 3]", "invalid_envelope", True),
        (b'{"success": false, "result": {}}', "invalid_envelope", True),
        (b'{"choices": []}', "invalid_envelope", True),
        (b'{"choices": [{}]}', "invalid_envelope", True),
        (b'{"choices": [{"finish_reason": "stop"}]}', "invalid_envelope", True),
        # Truncated / incomplete finish_reason
        (
            b'{"choices": [{"finish_reason": "length", '
            b'"message": {"content": "{\\"items\\":[]}"}}]}',
            "incomplete_output",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "tool_calls", "message": {"content": ""}}]}',
            "incomplete_output",
            True,
        ),
        # Missing content
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": null}}]}',
            "missing_content",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": "   "}}]}',
            "missing_content",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", '
            b'"message": {"content": [{"type": "thinking", "thinking": "x"}]}}]}',
            "missing_content",
            True,
        ),
        # Invalid generated JSON (prose, truncated, multiple fences, NaN)
        (
            b'{"choices": [{"finish_reason": "stop", '
            b'"message": {"content": "Sure! Here is the answer: {}"}}]}',
            "invalid_json",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": "{\\"items\\":["}}]}',
            "invalid_json",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": '
            b'"```json\\n{\\"a\\":1}\\n```\\n```json\\n{\\"b\\":2}\\n```"}}]}',
            "invalid_json",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", '
            b'"message": {"content": "{\\"confidence\\": NaN}"}}]}',
            "invalid_json",
            True,
        ),
        # Unsupported response structures
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": "[1,2,3]"}}]}',
            "unsupported_response",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", "message": {"content": 12345}}]}',
            "unsupported_response",
            True,
        ),
        (
            b'{"choices": [{"finish_reason": "stop", '
            b'"message": {"content": [{"type": "image_url"}]}}]}',
            "unsupported_response",
            True,
        ),
    ],
)
def test_parse_provider_response_classifies_all_failure_modes(
    wire, expected_code, expected_auto_retry
):
    from apps.questions.written_ai_transport import parse_provider_response

    with pytest.raises(InferenceError, match=f"^{expected_code}$") as error:
        parse_provider_response(wire)
    assert error.value.auto_retry is expected_auto_retry
    assert error.value.retryable is expected_auto_retry
    assert error.value.provider_rejected is False


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("status_code", "expected_retryable", "expected_provider_rejected"),
    [
        (429, True, True),
        (400, False, True),
        (401, False, True),
        (500, False, False),
        (503, False, False),
    ],
)
def test_provider_http_error_classification_distinguishes_rejection_from_billed_5xx(
    settings, status_code, expected_retryable, expected_provider_rejected
):
    settings.WRITTEN_AI_MODEL = GEMMA_MODEL
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "test-credential"
    batch = synthetic_cases()
    payload = inference_payload(batch)
    with patch("apps.questions.written_ai_transport.HTTPSConnection") as connection:
        response = connection.return_value.getresponse.return_value
        response.status = status_code
        response.read.return_value = b'{"errors":[{"code":9999}]}'
        with pytest.raises(InferenceError, match=f"^provider_{status_code}$") as error:
            infer(batch, payload)
    assert error.value.retryable is expected_retryable
    assert error.value.provider_rejected is expected_provider_rejected
    assert error.value.auto_retry is False
