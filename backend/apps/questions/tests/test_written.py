import pytest

from apps.questions.written_grading import (
    ProviderUnavailable,
    local_verdicts,
    normalize,
    score,
    validate_ai,
)
from apps.questions.written_views import QuestionSerializer

RUBRIC = [
    {"concept": "Location", "weight": 40, "phrases": ["oral cavity", "تجويف الفم"]},
    {"concept": "Function", "weight": 60, "phrases": ["protects tissue"]},
]


def test_weighted_local_score_and_boundaries():
    verdicts = local_verdicts("The oral cavity protects tissue.", RUBRIC)
    assert verdicts == ["supported", "supported"]
    assert score(RUBRIC, verdicts) == 100
    assert local_verdicts("oral cavity", RUBRIC) == ["supported", "uncertain"]
    assert local_verdicts("oral cavityx", RUBRIC) == ["uncertain", "uncertain"]
    assert local_verdicts("It does not protect tissue.", RUBRIC) == ["uncertain", "uncertain"]
    assert normalize("تَجْوِيفُ الْفَم") == "تجويف الفم"


def test_ai_cannot_change_local_verdict_or_invent_evidence():
    with pytest.raises(ProviderUnavailable):
        validate_ai(
            {"items": [{"index": 0, "verdict": "missing"}]}, "answer", ["supported", "uncertain"]
        )
    result = validate_ai(
        {"items": [{"index": 1, "verdict": "supported", "evidence": "invented"}]},
        "answer",
        ["supported", "uncertain"],
    )
    assert result == ["supported", "uncertain"]


@pytest.mark.parametrize("points,valid", [("10.0", True), ("9.9", False), ("0", False)])
def test_rubric_requires_exact_total(points, valid):
    serializer = QuestionSerializer(
        data={
            "prompt": "Explain the location",
            "reference_answer": "Oral cavity",
            "rubric": [{"concept": "Location", "points": points, "phrases": ["oral cavity"]}],
        }
    )
    assert serializer.is_valid() is valid
