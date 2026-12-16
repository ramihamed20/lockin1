from unittest.mock import patch
from uuid import uuid4

import pytest

from apps.accounts.tests.helpers import create_user
from apps.audit.models import AuditRecord
from apps.content.tests.test_practice_sets import admin as admin  # noqa: F401
from apps.content.tests.test_practice_sets import client_for
from apps.content.tests.test_practice_sets import subjects as subjects  # noqa: F401
from apps.questions.models import WrittenAIBudget, WrittenAttempt, WrittenQuestion
from apps.questions.written_grading import (
    ProviderUnavailable,
    grade_responses,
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


def test_a_term_mentioned_in_prose_does_not_earn_local_credit():
    rubric = [{"concept": "Enamel formation", "weight": 100, "phrases": ["ameloblasts"]}]
    prose = "The question mentions ameloblasts."
    assert local_verdicts(prose, rubric) == ["uncertain"]
    assert local_verdicts("ameloblasts", rubric) == ["uncertain"]
    assert grade_responses([prose], rubric, "enumerate")[0] == ["uncertain"]
    assert grade_responses(["ameloblasts"], rubric, "enumerate")[0] == ["supported"]
    assert grade_responses(["ameloblasts"], rubric, "complete")[0] == ["supported"]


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


def create_bank_question(admin, subject):
    response = admin.post(
        f"/api/v1/operations/admin/written/subjects/{subject.id}",
        {
            "prompt": "Explain the location and function.",
            "reference_answer": "The oral cavity protects tissue.",
            "rubric": [
                {"concept": "Location", "points": "4", "phrases": ["oral cavity"]},
                {"concept": "Function", "points": "6", "phrases": ["protects tissue"]},
            ],
        },
        format="json",
    )
    assert response.status_code == 201, response.content
    return response.json()


def publish(admin, question):
    response = admin.patch(
        f"/api/v1/operations/admin/written/questions/{question['id']}",
        {"is_published": True, "expected_revision": question["revision"]},
        format="json",
    )
    assert response.status_code == 200, response.content


@pytest.mark.django_db
def test_written_scope_publication_grading_and_staff_review(subjects, admin):
    own, foreign = subjects
    question = create_bank_question(admin, own)
    other = create_bank_question(admin, foreign)
    publish(admin, other)
    student = client_for(
        create_user(email="written-student@example.com", cohort=own.cohort, with_trial=True)
    )
    directory = "/api/v1/written-questions"
    subject_url = f"{directory}/subjects/{own.id}"
    assert student.get(directory).json()["results"] == []
    publish(admin, question)
    rows = student.get(subject_url).json()["results"]
    assert len(rows) == 1
    assert set(rows[0]) == {
        "id",
        "prompt",
        "result",
        "kind",
        "response_slots",
        "is_free",
        "is_locked",
    }
    assert rows[0]["result"] is None
    assert student.get(f"{directory}/subjects/{foreign.id}").status_code == 404
    url = f"{directory}/{question['id']}/answer"
    foreign_url = f"{directory}/{other['id']}/answer"
    assert student.post(foreign_url, {"answer": "oral cavity"}, format="json").status_code == 404
    assert student.get(f"/api/v1/operations/admin/written/subjects/{own.id}").status_code == 403
    response = student.post(url, {"answer": "oral cavity"}, format="json")
    assert response.status_code == 201, response.content
    result = response.json()
    assert result["score"] == 4 and result["final"] is False
    assert result["reference_answer"] is None
    duplicate = student.post(url, {"answer": "protects tissue"}, format="json")
    assert duplicate.json() == result
    assert WrittenAttempt.objects.count() == 1
    review_url = f"/api/v1/operations/admin/written/attempts/{result['id']}/grade"
    payload = {"supported_indices": [0], "reason": "Only location is correct"}
    assert student.post(review_url, payload, format="json").status_code == 403
    reviewed = admin.post(review_url, payload, format="json")
    assert reviewed.status_code == 200, reviewed.content
    assert reviewed.json()["score"] == 4
    assert student.get(subject_url).json()["results"][0]["result"]["final"] is True


@pytest.mark.django_db
def test_review_queue_paginates_and_audits_final_grade_corrections(subjects, admin, monkeypatch):
    monkeypatch.setattr("apps.questions.written_views.REVIEW_PAGE_SIZE", 1)
    own, _ = subjects
    student = client_for(
        create_user(email="written-regrade@example.com", cohort=own.cohort, with_trial=True)
    )
    attempts = []
    for _ in range(2):
        question = create_bank_question(admin, own)
        publish(admin, question)
        url = f"/api/v1/written-questions/{question['id']}/answer"
        response = student.post(url, {"answer": "oral cavity"}, format="json")
        assert response.status_code == 201, response.content
        attempts.append(response.json()["id"])
    base = f"/api/v1/operations/admin/written/subjects/{own.id}/review"
    assert student.get(base).status_code == 403
    first = admin.get(base).json()
    assert (first["count"], first["page"], first["pages"]) == (2, 1, 2)
    assert [row["id"] for row in first["results"]] == attempts[:1]
    assert [row["id"] for row in admin.get(base + "?page=2").json()["results"]] == attempts[1:]
    assert admin.get(base + "?state=unknown").status_code == 400

    attempt_id = attempts[0]
    grade_url = f"/api/v1/operations/admin/written/attempts/{attempt_id}/grade"
    initial = {"supported_indices": [0], "reason": "Location recognized"}
    assert admin.post(grade_url, initial, format="json").status_code == 200
    final = admin.get(base + "?state=final").json()
    assert final["count"] == 1 and final["results"][0]["id"] == attempt_id
    assert admin.get(base + "?page=2").json()["page"] == 1
    correction = {"supported_indices": [0, 1], "reason": "Function accepted on second review"}
    assert admin.post(grade_url, correction, format="json").status_code == 400
    correction["expected_verdicts"] = ["supported", "missing"]
    assert student.post(grade_url, correction, format="json").status_code == 403
    response = admin.post(grade_url, correction, format="json")
    assert response.status_code == 200, response.content
    assert response.json()["score"] == 10
    assert admin.post(grade_url, correction, format="json").status_code == 400
    audit = AuditRecord.objects.get(action="questions.written_corrected", target_id=attempt_id)
    assert audit.reason == correction["reason"]
    assert audit.previous_state["score_tenths"] == 40
    assert audit.new_state["score_tenths"] == 100
    subject = student.get(f"/api/v1/written-questions/subjects/{own.id}").json()
    assert subject["results"][0]["result"]["score"] == 10


@pytest.mark.django_db
def test_written_selective_ai_quota_and_replay(subjects, admin, settings):
    own, _ = subjects
    settings.WRITTEN_AI_ENABLED = True
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "test"
    settings.WRITTEN_AI_USER_DAILY_LIMIT = 1
    student = client_for(
        create_user(email="written-ai@example.com", cohort=own.cohort, with_trial=True)
    )
    first = create_bank_question(admin, own)
    second = create_bank_question(admin, own)
    publish(admin, first)
    publish(admin, second)
    payload = {"answer": "oral cavity provides a barrier", "allow_ai": True}
    with patch(
        "apps.questions.written_views.classify", return_value=["supported", "supported"]
    ) as provider:
        url = f"/api/v1/written-questions/{first['id']}/answer"
        result = student.post(url, payload, format="json")
        assert result.status_code == 201, result.content
        assert result.json()["score"] == 10
        assert student.post(url, payload, format="json").json() == result.json()
        other_url = f"/api/v1/written-questions/{second['id']}/answer"
        other = student.post(other_url, payload, format="json")
        assert other.json()["status"] == "review"
        assert provider.call_count == 1
    assert WrittenAIBudget.objects.get().reserved_calls == 1


def test_complete_blanks_are_position_sensitive_and_spelling_is_corrected():
    verdicts, fixes, _ = grade_responses(["oral cavtiy", "protects tissue"], RUBRIC, "complete")
    assert verdicts == ["supported", "supported"]
    assert fixes == [{"typed": "cavtiy", "correct": "cavity"}]
    assert grade_responses(["protects tissue", "oral cavity"], RUBRIC, "complete")[0] == [
        "uncertain",
        "uncertain",
    ]


def test_enumeration_is_order_independent_and_does_not_double_count():
    assert grade_responses(["protects tissue", "oral cavity"], RUBRIC, "enumerate")[0] == [
        "supported",
        "supported",
    ]
    assert grade_responses(["oral cavity", "oral cavity"], RUBRIC, "enumerate")[0] == [
        "supported",
        "missing",
    ]
    assert (
        grade_responses(["oral cavity protects tissue"], RUBRIC, "enumerate")[0].count("supported")
        == 1
    )


def test_ai_cannot_reuse_list_entry_or_credit_wrong_blank():
    snapshot = {
        "kind": "enumerate",
        "responses": ["oral cavity", "another answer"],
        "matches": [0, None],
    }
    raw = {
        "items": [
            {
                "index": 1,
                "verdict": "supported",
                "response_index": 0,
                "evidence": "oral cavity",
            }
        ]
    }
    assert validate_ai(raw, "oral cavity", ["supported", "uncertain"], snapshot) == [
        "supported",
        "uncertain",
    ]
    snapshot["kind"] = "complete"
    assert validate_ai(raw, "oral cavity", ["supported", "uncertain"], snapshot) == [
        "supported",
        "uncertain",
    ]


@pytest.mark.parametrize(
    "kind,slots,prompt,valid",
    [
        ("complete", 1, "The answer is ___", True),
        ("complete", 2, "The answer is ___", False),
        ("enumerate", 1, "List one point", True),
        ("enumerate", 2, "List two points", False),
        ("explain", 2, "Explain", False),
    ],
)
def test_written_kind_structure(kind, slots, prompt, valid):
    serializer = QuestionSerializer(
        data={
            "kind": kind,
            "response_slots": slots,
            "prompt": prompt,
            "reference_answer": "Oral cavity",
            "rubric": [{"concept": "Location", "points": "10", "phrases": ["oral cavity"]}],
        }
    )
    assert serializer.is_valid() is valid


def test_partial_blank_and_free_writing_typo():
    states, fixes, _ = grade_responses(["oral cavtiy", ""], RUBRIC, "complete")
    assert states == ["supported", "missing"]
    assert score(RUBRIC, states) == 40
    assert fixes == [{"typed": "cavtiy", "correct": "cavity"}]
    states, fixes, _ = grade_responses(["The oral cavtiy protects tissue."], RUBRIC, "explain")
    assert states == ["supported", "supported"]
    assert fixes == [{"typed": "cavtiy", "correct": "cavity"}]


@pytest.mark.django_db
@pytest.mark.parametrize(
    "kind,prompt,responses",
    [
        ("complete", "The ___ has a role: ___.", ["oral cavtiy", "protects tissue"]),
        ("enumerate", "List two points.", ["protects tissue", "oral cavtiy"]),
    ],
)
def test_structured_submission_round_trip(subjects, admin, kind, prompt, responses):
    own, _ = subjects
    created = admin.post(
        f"/api/v1/operations/admin/written/subjects/{own.id}",
        {
            "kind": kind,
            "response_slots": 2,
            "prompt": prompt,
            "reference_answer": "Oral cavity protects tissue.",
            "rubric": [
                {"concept": "Location", "points": "4", "phrases": ["oral cavity"]},
                {"concept": "Function", "points": "6", "phrases": ["protects tissue"]},
            ],
        },
        format="json",
    )
    assert created.status_code == 201, created.content
    question = created.json()
    publish(admin, question)
    student = client_for(
        create_user(email="written-form@example.com", cohort=own.cohort, with_trial=True)
    )
    url = f"/api/v1/written-questions/{question['id']}/answer"
    assert student.post(url, {"answer": "oral cavity"}, format="json").status_code == 400
    assert student.post(url, {"responses": ["oral cavity"]}, format="json").status_code == 400
    result = student.post(url, {"responses": responses}, format="json")
    assert result.status_code == 201, result.content
    assert result.json()["score"] == 10
    assert result.json()["corrections"] == [{"typed": "cavtiy", "correct": "cavity"}]
    assert result.json()["responses"] == responses
    assert result.json()["final"] is True


@pytest.mark.django_db
def test_written_bulk_import_validates_and_never_publishes(subjects, admin):
    own, foreign = subjects
    payload = {
        "schema_version": "lockin.written.v1",
        "questions": [
            {
                "kind": "complete",
                "response_slots": 1,
                "prompt": "The answer is ___.",
                "reference_answer": "Oral cavity",
                "rubric": [{"concept": "Location", "points": "10", "phrases": ["oral cavity"]}],
            }
        ],
    }
    base = f"/api/v1/operations/admin/written/subjects/{own.id}"
    student = client_for(create_user(email="written-import@example.com", cohort=own.cohort))
    assert student.post(base + "/import", payload, format="json").status_code == 403
    validation = admin.post(base + "/validate", payload, format="json")
    assert validation.status_code == 200, validation.content
    assert admin.get(base).json()["results"] == []
    created = admin.post(base + "/import", payload, format="json")
    assert created.status_code == 201, created.content
    assert created.json()["results"][0]["is_published"] is False
    assert admin.post(base + "/import", payload, format="json").status_code == 400
    assert student.get("/api/v1/written-questions").json()["results"] == []
    foreign_url = f"/api/v1/operations/admin/written/subjects/{foreign.id}"
    assert admin.get(foreign_url).json()["results"] == []
    payload["questions"].append(payload["questions"][0])
    assert admin.post(base + "/validate", payload, format="json").status_code == 400
    assert len(admin.get(base).json()["results"]) == 1


@pytest.mark.django_db
def test_written_bank_import_and_visibility_beyond_legacy_limit(subjects, admin):
    own, _ = subjects
    base = f"/api/v1/operations/admin/written/subjects/{own.id}"

    def payload(start, count):
        return {
            "schema_version": "lockin.written.v1",
            "questions": [
                {
                    "kind": "complete",
                    "response_slots": 1,
                    "prompt": f"Question {i}: the answer is ___.",
                    "reference_answer": "Oral cavity",
                    "rubric": [{"concept": "Location", "points": "10", "phrases": ["oral cavity"]}],
                }
                for i in range(start, start + count)
            ],
        }

    for start in range(0, 500, 50):
        batch = payload(start, 50)
        assert admin.post(base + "/validate", batch, format="json").status_code == 200
        response = admin.post(base + "/import", batch, format="json")
        assert response.status_code == 201, response.content
    assert len(admin.get(base).json()["results"]) == 500
    assert WrittenQuestion.objects.filter(subject=own, is_published=True).count() == 0
    assert admin.post(base + "/validate", payload(500, 1), format="json").status_code == 400
    assert admin.post(base + "/import", payload(500, 1), format="json").status_code == 400
    assert admin.post(base, payload(500, 1)["questions"][0], format="json").status_code == 400

    WrittenQuestion.objects.filter(subject=own).update(is_published=True)
    student = client_for(
        create_user(email="written-capacity@example.com", cohort=own.cohort, with_trial=True)
    )
    response = student.get(f"/api/v1/written-questions/subjects/{own.id}")
    assert response.status_code == 200, response.content
    assert len(response.json()["results"]) == 500


@pytest.mark.django_db
def test_practice_round_repeats_without_overwriting_or_double_submitting(subjects, admin):
    own, _ = subjects
    question = create_bank_question(admin, own)
    publish(admin, question)
    user = create_user(email="written-repeat@example.com", cohort=own.cohort, with_trial=True)
    student = client_for(user)
    path = f"/api/v1/written-questions/subjects/{own.id}"
    url = f"/api/v1/written-questions/{question['id']}/answer"
    first = student.post(url, {"answer": "oral cavity"}, format="json")
    assert first.status_code == 201, first.content
    round_id = str(uuid4())
    round_path = f"{path}?practice_round={round_id}"
    assert student.get(round_path).json()["results"][0]["result"] is None
    payload = {"answer": "The oral cavity protects tissue.", "practice_round": round_id}
    second = student.post(url, payload, format="json")
    assert second.status_code == 201, second.content
    assert second.json()["id"] != first.json()["id"]
    assert second.json()["score"] == 10
    assert student.post(url, payload, format="json").json() == second.json()
    assert student.get(round_path).json()["results"][0]["result"] == second.json()
    assert student.get(path).json()["results"][0]["result"] == second.json()
    assert WrittenAttempt.objects.filter(user=user, question_id=question["id"]).count() == 2
    assert WrittenAttempt.objects.get(pk=first.json()["id"]).answer == "oral cavity"
    assert student.get(f"{path}?practice_round={uuid4()}").json()["results"][0]["result"] is None
    assert student.get(f"{path}?practice_round=invalid").status_code == 404
