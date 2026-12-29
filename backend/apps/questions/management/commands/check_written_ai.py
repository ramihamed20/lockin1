import time
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.test import override_settings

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
            "prompt": "The flat triangular bone at the back of the shoulder is the ___.",
            "reference": "Scapula",
            "responses": ["shoulder blade"],
            "criteria": [
                {
                    "criterion": 0,
                    "concept": "Scapula",
                    "terms": ["scapula"],
                    "eligible_slots": [0],
                }
            ],
        },
    ]


def synthetic_suite() -> list[tuple[list[dict[str, Any]], list[str]]]:
    """Sample exact names, equivalents, neighboring structures, and contradictions."""
    core = synthetic_cases()
    diaphragm = core[0]
    shoulder = core[2]
    patella = {
        "kind": "complete",
        "prompt": "أكمل: العظم السمسماني داخل وتر العضلة رباعية الرؤوس هو ___.",
        "reference": "Patella",
        "criteria": [
            {
                "criterion": 0,
                "concept": "Patella",
                "terms": ["patella"],
                "eligible_slots": [0],
            }
        ],
    }
    forearm = {
        "kind": "mention",
        "prompt": "Name the lateral forearm bone in anatomical position.",
        "reference": "Radius",
        "criteria": [
            {
                "criterion": 0,
                "concept": "Radius",
                "terms": ["radius"],
                "eligible_slots": [0],
            }
        ],
    }
    return [
        (core, ["supported", "incorrect", "supported"]),
        (
            [
                {**shoulder, "question": 0, "responses": ["لوح الكتف"]},
                {**shoulder, "question": 1, "responses": ["humerus"]},
                {**shoulder, "question": 2, "responses": ["scapula"]},
            ],
            ["supported", "incorrect", "supported"],
        ),
        (
            [
                {
                    **diaphragm,
                    "question": 0,
                    "responses": ["It expands and shrinks the chest cavity simultaneously."],
                },
                {
                    **diaphragm,
                    "question": 1,
                    "responses": ["انقباض الحجاب الحاجز يضيّق التجويف الصدري."],
                },
                {
                    **diaphragm,
                    "question": 2,
                    "responses": [
                        "As the diaphragm tightens, there is more space inside the chest."
                    ],
                },
            ],
            ["incorrect", "incorrect", "supported"],
        ),
        (
            [
                {**patella, "question": 0, "responses": ["kneecap"]},
                {**patella, "question": 1, "responses": ["tibia"]},
                {**forearm, "question": 2, "responses": ["الكعبرة"]},
            ],
            ["supported", "incorrect", "supported"],
        ),
        (
            [
                {
                    **diaphragm,
                    "question": 1,
                    "prompt": "اشرح أثر انقباض الحجاب الحاجز في حجم التجويف الصدري.",
                    "criteria": [
                        {
                            **diaphragm["criteria"][0],
                            "concept": "Volume increases during diaphragm contraction",
                            "local_signal": "none",
                        }
                    ],
                }
            ],
            ["supported"],
        ),
        (
            [
                {
                    **core[1],
                    "question": 3,
                    "prompt": "Discuss whether diaphragm contraction expands or shrinks the chest.",
                    "criteria": [
                        {
                            **diaphragm["criteria"][0],
                            "concept": "Volume increases during diaphragm contraction",
                            "local_signal": "none",
                        }
                    ],
                }
            ],
            ["incorrect"],
        ),
    ]


class Command(BaseCommand):
    help = "Check Written Exam Workers AI configuration and optionally run synthetic grading."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--live", action="store_true", help="Send one billable synthetic batch."
        )
        parser.add_argument(
            "--measure-only", action="store_true", help="Measure the request locally."
        )
        parser.add_argument(
            "--status",
            action="store_true",
            help="Print privacy-safe credential availability and queue diagnostics.",
        )
        parser.add_argument("--suite", action="store_true", help="Evaluate the synthetic suite.")
        parser.add_argument("--model", help="Override the model for this command only.")

    def handle(self, *args: object, **options: object) -> None:
        if options["measure_only"] and options["live"]:
            raise CommandError("Choose either --measure-only or --live.")
        if options["status"]:
            import json

            from apps.questions.written_ai_observability import (
                credential_diagnostics,
                pending_session_counts,
            )

            report = {
                "credentials": credential_diagnostics(),
                "pending": pending_session_counts(),
            }
            self.stdout.write(json.dumps(report, sort_keys=True))
            return
        batches = (
            synthetic_suite()
            if options["suite"]
            else [(synthetic_cases(), ["supported", "incorrect", "supported"])]
        )
        with override_settings(WRITTEN_AI_MODEL=options["model"] or settings.WRITTEN_AI_MODEL):
            self.check_batches(
                batches,
                live=bool(options["live"]),
                measure_only=bool(options["measure_only"]),
            )

    def check_batches(
        self,
        batches: list[tuple[list[dict[str, Any]], list[str]]],
        *,
        live: bool,
        measure_only: bool,
    ) -> None:
        if not measure_only and not credentials_ready():
            raise CommandError(
                "Set a valid account ID, a Workers AI token, and a Workers AI model name."
            )
        if not live and not measure_only:
            self.stdout.write("Credential shape is valid. Use --live for a connection test.")
            return
        matches = 0
        total = 0
        for index, (batch, expected) in enumerate(batches, start=1):
            payload = inference_payload(batch)
            self.stdout.write(
                f"Model: {settings.WRITTEN_AI_MODEL}; batch: {index}; questions: {len(batch)}; "
                f"request bytes: {len(payload)}"
            )
            if not live:
                continue
            started = time.monotonic()
            try:
                verdicts, usage = infer(batch, payload)
            except InferenceError as error:
                raise CommandError(
                    f"Workers AI validation failed: {error.code}"
                    + (f" ({error.detail})" if error.detail else "")
                ) from None
            states = [verdicts[str(question["question"])][0]["verdict"] for question in batch]
            self.stdout.write(
                f"Verdicts: {', '.join(states)}; expected: {', '.join(expected)}; "
                f"latency_ms: {round((time.monotonic() - started) * 1000)}"
            )
            self.stdout.write(
                f"Provider tokens (input/output): "
                f"{usage.get('input_tokens')}/{usage.get('output_tokens')}; "
                f"reserved_neurons: {usage.get('reserved_neurons')}; "
                f"provider_neurons: {usage.get('provider_neurons')}"
            )
            matches += sum(
                actual == target for actual, target in zip(states, expected, strict=True)
            )
            total += len(expected)
        if not live:
            return
        self.stdout.write(f"Reference verdicts matched: {matches}/{total}")
        if matches != total:
            raise CommandError(
                "Structured output passed, but the synthetic reference verdicts did not match."
            )
        self.stdout.write(
            self.style.SUCCESS(f"Structured REST response and {total} synthetic verdicts verified.")
        )
