import time
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from apps.questions.written_exam_ai import (
    InferenceError,
    credentials_ready,
    infer,
    inference_payload,
)


def synthetic_cases() -> list[dict[str, Any]]:
    """A deterministic connectivity sample containing only synthetic anatomy text."""
    prompt = "Explain how contraction of the diaphragm affects thoracic volume."
    reference = "Diaphragm contraction increases thoracic volume."
    criterion = {
        "criterion": 0,
        "concept": "Contraction increases thoracic volume",
        "terms": ["increases thoracic volume", "يزيد حجم التجويف الصدري"],
        "eligible_slots": [0],
    }
    return [
        {
            "question": 0,
            "kind": "discuss",
            "prompt": prompt,
            "reference": reference,
            "responses": ["لما عضلة الحجاب الحاجز تنقبض يتّسع التجويف الصدري."],
            "criteria": [criterion],
        },
        {
            "question": 1,
            "kind": "discuss",
            "prompt": prompt,
            "reference": reference,
            "responses": ["Contraction makes the thoracic cavity smaller."],
            "criteria": [criterion],
        },
        {
            "question": 2,
            "kind": "complete",
            "prompt": "The shoulder blade is the ___.",
            "reference": "Scapula",
            "responses": ["shoulder blade"],
            "criteria": [
                {"criterion": 0, "concept": "Scapula", "terms": ["scapula"], "eligible_slots": [0]}
            ],
        },
    ]


class Command(BaseCommand):
    help = (
        "Check Written Exam Workers AI configuration and optionally run a synthetic grading batch."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--live", action="store_true", help="Send one billable synthetic batch."
        )
        parser.add_argument(
            "--measure-only", action="store_true", help="Measure the request locally."
        )

    def handle(self, *args: object, **options: object) -> None:
        batch = synthetic_cases()
        payload = inference_payload(batch)
        self.stdout.write(
            f"Model: {settings.WRITTEN_AI_MODEL}; questions: {len(batch)}; "
            f"request bytes: {len(payload)}"
        )
        if options["measure_only"]:
            if options["live"]:
                raise CommandError("Choose either --measure-only or --live.")
            return
        if not credentials_ready():
            raise CommandError(
                "Set a valid account ID, a Workers AI token, and a Workers AI model name."
            )
        if not options["live"]:
            self.stdout.write("Credential shape is valid. Use --live for a connection test.")
            return
        started = time.monotonic()
        try:
            verdicts, usage = infer(batch, payload)
        except InferenceError as error:
            raise CommandError(f"Workers AI validation failed: {error.code}") from None
        states = [verdicts[str(i)][0]["verdict"] for i in range(len(batch))]
        self.stdout.write(
            f"Verdicts: {', '.join(states)}; "
            f"latency_ms: {round((time.monotonic() - started) * 1000)}"
        )
        self.stdout.write(
            f"Provider tokens (input/output): {usage['input_tokens']}/{usage['output_tokens']}"
        )
        if states != ["supported", "incorrect", "supported"]:
            raise CommandError(
                "Structured output passed, but the synthetic reference verdicts did not match."
            )
        self.stdout.write(
            self.style.SUCCESS("Structured REST response and 3 synthetic verdicts verified.")
        )
