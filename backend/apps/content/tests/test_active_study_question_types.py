"""Typed Active Study input keeps configured totals and legacy MCQ content."""

import pytest

from apps.content.active_study import ActiveStudyDifficulty
from apps.content.active_study_questions import (
    ActiveStudyQuestionValidationError,
    validate_active_study_questions,
)


def _mcq(index: int) -> dict[str, object]:
    return {
        "question": f"MCQ {index}?",
        "options": {"A": "First", "B": "Second", "C": "Third", "D": "Fourth"},
        "correct_answer": "B",
        "explanation": "Second is correct.",
    }


def _true_false(index: int, answer: bool) -> dict[str, object]:
    return {
        "type": "true_false",
        "question": f"Statement {index}.",
        "correct_answer": answer,
        "explanation": "The statement can be checked in the sheet.",
    }


def test_mixed_questions_follow_configured_totals_without_a_type_ratio() -> None:
    difficulty = ActiveStudyDifficulty(
        "medium", target_pages_per_part=5, questions_per_checkpoint=3, final_exam_questions=2
    )
    payload = {
        "parts": [{"part": 1, "questions": [_mcq(1), _true_false(2, True), _true_false(3, False)]}],
        "final_exam": {"questions": [_true_false(4, True), _mcq(5)]},
    }
    result = validate_active_study_questions(payload, difficulty=difficulty, number_of_parts=1)
    assert result.checkpoint_question_count == 3
    assert result.final_exam_question_count == 2
    assert result.payload["parts"][0]["questions"][0] == _mcq(1)
    assert result.payload["parts"][0]["questions"][1]["correct_answer"] is True


def test_true_false_requires_boolean_and_no_fake_options() -> None:
    difficulty = ActiveStudyDifficulty(
        "easy", target_pages_per_part=5, questions_per_checkpoint=1, final_exam_questions=1
    )
    invalid = _true_false(1, True)
    invalid["correct_answer"] = "True"
    invalid["options"] = {"A": "True", "B": "False"}
    payload = {
        "parts": [{"part": 1, "questions": [invalid]}],
        "final_exam": {"questions": [_mcq(2)]},
    }
    with pytest.raises(ActiveStudyQuestionValidationError) as raised:
        validate_active_study_questions(payload, difficulty=difficulty, number_of_parts=1)
    paths = {error["path"] for error in raised.value.errors}
    assert "parts[0].questions[0].correct_answer" in paths
    assert "parts[0].questions[0].options" in paths


def test_validation_cache_checks_changed_bank_and_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    from collections import OrderedDict
    from dataclasses import replace

    from apps.content import active_study_questions as module

    monkeypatch.setattr(module, "_validated_banks", OrderedDict())
    original = module.validate_active_study_questions
    calls = 0

    def counted(*args: object, **kwargs: object) -> object:
        nonlocal calls
        calls += 1
        return original(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(module, "validate_active_study_questions", counted)
    difficulty = ActiveStudyDifficulty(
        "easy", target_pages_per_part=5, questions_per_checkpoint=1, final_exam_questions=1
    )
    question = _mcq(1)
    payload = {
        "parts": [{"part": 1, "questions": [question]}],
        "final_exam": {"questions": [_mcq(2)]},
    }

    def check(rule: ActiveStudyDifficulty) -> None:
        module.ensure_valid_active_study_questions(
            payload,
            difficulty=rule,
            number_of_parts=1,
            page_ranges=[{"start_page": 1, "end_page": 5}],
            question_format="parts",
        )

    check(difficulty)
    check(difficulty)
    assert calls == 1
    with pytest.raises(ActiveStudyQuestionValidationError):
        check(replace(difficulty, final_exam_questions=2))
    question["correct_answer"] = "invalid"
    with pytest.raises(ActiveStudyQuestionValidationError):
        check(difficulty)
    with pytest.raises(ActiveStudyQuestionValidationError):
        check(difficulty)
    assert calls == 4
    question["correct_answer"] = "A"
    check(difficulty)
    assert calls == 5


@pytest.mark.parametrize("field", ["type", "correct_answer"])
@pytest.mark.parametrize("value", [[], {}, ["A"], {"value": "A"}])
def test_unhashable_question_fields_are_validation_errors(field, value) -> None:
    difficulty = ActiveStudyDifficulty(
        "easy", target_pages_per_part=5, questions_per_checkpoint=1, final_exam_questions=1
    )
    question = _mcq(1)
    question[field] = value
    payload = {
        "parts": [{"part": 1, "questions": [question]}],
        "final_exam": {"questions": [_mcq(2)]},
    }
    with pytest.raises(ActiveStudyQuestionValidationError) as raised:
        validate_active_study_questions(payload, difficulty=difficulty, number_of_parts=1)
    assert f"parts[0].questions[0].{field}" in {error["path"] for error in raised.value.errors}
