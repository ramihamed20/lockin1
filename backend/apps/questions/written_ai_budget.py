"""Reserve Workers AI capacity across both written grading paths and live checks."""

import json
from datetime import UTC, date

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import WrittenAIBudget
from .written_ai_observability import record_neuron_reservation, record_quota_exhausted

# Cloudflare's published Neurons per million input/output tokens.
NEURON_RATES = {
    "@cf/google/gemma-4-26b-a4b-it": (9091, 27273),
    "@cf/openai/gpt-oss-20b": (18182, 27273),
    "@cf/zai-org/glm-4.7-flash": (5500, 36400),
    "@cf/meta/llama-4-scout-17b-16e-instruct": (24545, 77273),
    "@cf/meta/llama-3.1-8b-instruct-fp8-fast": (4119, 34868),
}
DAILY_LIMIT = 9000


def estimate_neurons(model: str, payload_bytes: int, output_limit: int) -> int:
    input_rate, output_rate = NEURON_RATES[model]
    # Count encoded request bytes as input tokens and allow extra chat framing.
    # Keep the full reservation even on timeout or an unmeasurable response.
    units = (payload_bytes + 512) * input_rate + output_limit * output_rate
    return (units + 999_999) // 1_000_000


@transaction.atomic
def reserve_neurons(model: str, payload_bytes: int, output_limit: int) -> date | None:
    neurons = estimate_neurons(model, payload_bytes, output_limit)
    day = timezone.now().astimezone(UTC).date()
    budget, _ = WrittenAIBudget.objects.select_for_update().get_or_create(day=day)
    limit = min(DAILY_LIMIT, settings.WRITTEN_AI_DAILY_NEURON_LIMIT)
    if budget.provider_exhausted or budget.reserved_neurons + neurons > limit:
        record_quota_exhausted(
            scope="provider" if budget.provider_exhausted else "neurons",
            model=model,
        )
        return None
    budget.reserved_neurons += neurons
    budget.save(update_fields=("reserved_neurons",))
    record_neuron_reservation(model=model, reserved_neurons=neurons, payload_bytes=payload_bytes)
    return day


def mark_provider_exhaustion(day: date, body: bytes) -> bool:
    try:
        data = json.loads(body)
    except (ValueError, UnicodeError):
        return False
    if not isinstance(data, dict):
        return False
    errors = data.get("errors", [])
    candidates = [data.get("error"), *(errors if isinstance(errors, list) else [])]
    if not any(
        isinstance(error, dict) and str(error.get("code")) == "3036" for error in candidates
    ):
        return False
    WrittenAIBudget.objects.filter(day=day).update(provider_exhausted=True)
    record_quota_exhausted(scope="provider")
    return True
