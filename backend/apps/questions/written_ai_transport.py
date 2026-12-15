"""Bounded, quota-reserved Cloudflare REST transport for written grading."""

import json
import re
import socket
import ssl
import time
from http.client import HTTPException, HTTPSConnection
from typing import Any

from django.conf import settings

from .written_ai_budget import NEURON_RATES, mark_provider_exhaustion, reserve_neurons

GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it"
CONNECT_TIMEOUT_SECONDS = 12
RESPONSE_TIMEOUT_SECONDS = 45


class InferenceError(Exception):
    def __init__(self, code: str, *, retryable: bool = False) -> None:
        super().__init__(code)
        self.code = code
        self.retryable = retryable


def credentials_ready() -> bool:
    return bool(
        re.fullmatch(r"[a-fA-F0-9]{32}", settings.WRITTEN_AI_ACCOUNT_ID)
        and settings.WRITTEN_AI_API_TOKEN
        and re.fullmatch(r"@(?:cf|hf)/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+", settings.WRITTEN_AI_MODEL)
        and len(settings.WRITTEN_AI_MODEL) <= 100
    )


def request_completion(payload: bytes) -> tuple[Any, dict[str, int | None]]:
    if not credentials_ready():
        raise InferenceError("credentials_missing")
    model = settings.WRITTEN_AI_MODEL
    if model not in NEURON_RATES:
        raise InferenceError("neuron_model_unpriced")
    request = json.loads(payload)
    output_limit = request.get("max_completion_tokens")
    if request.get("model") != model or type(output_limit) is not int or output_limit <= 0:
        raise InferenceError("invalid_request")
    request_day = reserve_neurons(model, len(payload), output_limit)
    if request_day is None:
        raise InferenceError("daily_limit", retryable=True)
    path = f"/client/v4/accounts/{settings.WRITTEN_AI_ACCOUNT_ID}/ai/v1/chat/completions"
    connection = HTTPSConnection("api.cloudflare.com", timeout=CONNECT_TIMEOUT_SECONDS)
    started = time.monotonic()
    try:
        try:
            connection.connect()
        except TimeoutError:
            raise InferenceError("connect_timeout") from None
        if connection.sock is not None:
            connection.sock.settimeout(RESPONSE_TIMEOUT_SECONDS)
        connection.request(
            "POST",
            path,
            body=payload,
            headers={
                "Authorization": f"Bearer {settings.WRITTEN_AI_API_TOKEN}",
                "Content-Type": "application/json",
            },
        )
        response = connection.getresponse()
        if response.status != 200:
            if response.status == 429 and mark_provider_exhaustion(
                request_day, response.read(4096)
            ):
                raise InferenceError("daily_limit", retryable=True)
            # 429 rejects admission. Timeouts and 5xx may already be billed.
            raise InferenceError(f"provider_{response.status}", retryable=response.status == 429)
        wire = response.read(65537)
        if len(wire) > 65536:
            raise InferenceError("response_too_large")
        result = json.loads(wire)
        choice = result["choices"][0]
        if choice["finish_reason"] != "stop":
            raise InferenceError("incomplete_output")
        content = json.loads(choice["message"]["content"])
        usage = result.get("usage") or {}

        def tokens(key: str) -> int | None:
            count = usage.get(key)
            return count if type(count) is int and 0 <= count <= 1_000_000 else None

        return content, {
            "input_tokens": tokens("prompt_tokens"),
            "output_tokens": tokens("completion_tokens"),
            "duration_ms": round((time.monotonic() - started) * 1000),
        }
    except TimeoutError:
        raise InferenceError("connection_unknown_timeout") from None
    except socket.gaierror:
        raise InferenceError("connection_unknown_dns") from None
    except ssl.SSLError:
        raise InferenceError("connection_unknown_tls") from None
    except (OSError, HTTPException):
        raise InferenceError("connection_unknown") from None
    except (ValueError, KeyError, TypeError, IndexError, AttributeError):
        raise InferenceError("invalid_json") from None
    finally:
        connection.close()
