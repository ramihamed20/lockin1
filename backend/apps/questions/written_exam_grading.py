"""Conservative local triage for the three exam question types."""

import re
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from .written_grading import NEGATION, contains, match_phrase, normalize, score

QUESTION_LIMIT = 50
SLOT_LIMIT = 10
DISCUSS_LIMIT = 4800
SHORT_LIMIT = 240
BATCH_SIZE = 3

# Withhold these responses from inference. Quotations and instructions can still
# be legitimate parts of an answer, so ambiguous cases go to a human reviewer.
UNSAFE_TO_FORWARD = re.compile(
    r"https?://|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\w)\+?\d(?:[\s().-]*\d){7,}(?!\w)|"
    r"\b(?:my name is|patient name|student id|ignore.{0,40}(?:instruction|rubric)|"
    r"system prompt|return.{0,20}(?:json|supported)|pretend to be)\b|"
    r"(?:اسمي|رقم هويتي|تجاهل.{0,40}(?:التعليمات|المعايير))",
    re.I | re.S,
)


def local_grade(question: dict[str, Any], responses: list[str]) -> dict[str, Any]:
    rubric = question["rubric"]
    kind = question["kind"]
    verdicts = ["uncertain"] * len(rubric)
    matches: list[int | None] = [None] * len(rubric)
    corrections: list[dict[str, str]] = []
    blocked_slots: list[int] = []
    local_signals: dict[int, str] = {}
    if not any(value.strip() for value in responses):
        verdicts = ["missing"] * len(rubric)
    elif not UNSAFE_TO_FORWARD.search("\n".join(responses)):
        if kind == "discuss":
            # Extra claims can contradict a correct clause. Only the entire
            # reviewed reference, including its punctuation, is locally final.
            def comparable(value: str) -> str:
                return " ".join(value.casefold().split())

            actual = normalize(responses[0])
            for index, row in enumerate(rubric):
                if any(contains(actual, normalize(phrase)) for phrase in row["phrases"]):
                    local_signals[index] = (
                        "check_negation" if NEGATION.search(actual) else "term_overlap"
                    )
            if comparable(responses[0]) == comparable(question["reference_answer"]):
                verdicts = ["supported"] * len(rubric)
        else:
            used = set()
            positional = kind == "complete" or question.get("ordered", False)
            for slot, response in enumerate(responses):
                normalized = normalize(response)
                if not response.strip() or (not positional and normalized in used):
                    if positional:
                        verdicts[slot] = "missing"
                    continue
                eligible = range(len(rubric)) if not positional else (slot,)
                choices = []
                for index in eligible:
                    quality, fixes = max(
                        (
                            match_phrase(response, phrase, whole=True)
                            for phrase in rubric[index]["phrases"]
                        ),
                        key=lambda match: match[0],
                        default=(0, []),
                    )
                    if quality:
                        choices.append((quality, index, fixes))
                best = max((choice[0] for choice in choices), default=0)
                clear = [choice for choice in choices if choice[0] == best]
                if len(clear) != 1:
                    continue
                _, index, fixes = clear[0]
                if verdicts[index] == "supported":
                    used.add(normalized)
                    blocked_slots.append(slot)
                    continue
                matches[index] = slot
                verdicts[index] = "supported"
                used.add(normalized)
                corrections.extend(fix for fix in fixes if fix not in corrections)
            if not positional and not ({normalize(value) for value in responses} - used - {""}):
                verdicts = ["missing" if state == "uncertain" else state for state in verdicts]
    return {
        "verdicts": verdicts,
        "matches": matches,
        "corrections": corrections,
        "assessment": [],
        "blocked_slots": blocked_slots,
        "local_signals": local_signals,
    }


def final_score(snapshot: dict[str, Any], grades: list[dict[str, Any]]) -> int:
    tenths = sum(
        score(question["rubric"], grade["verdicts"])
        for question, grade in zip(snapshot["questions"], grades, strict=True)
    )
    return int(
        (Decimal(tenths * snapshot["total"]) / len(grades)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )
