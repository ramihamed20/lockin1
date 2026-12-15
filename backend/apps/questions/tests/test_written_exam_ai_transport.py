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
