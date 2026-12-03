"""No test calls a real AI provider or sends private student writing externally."""

from unittest.mock import Mock  # noqa: I001
from uuid import uuid4

import pytest
from django.test import override_settings

from apps.accounts.tests.helpers import create_user
from apps.content.tests.test_catalog_workspace import catalog_fixture, client_for, grant_focus
from apps.knowledge.ai_evaluation import AIProviderUnavailable, _validate_feedback
from apps.knowledge.models import (
    Concept,
    ConceptSource,
    ExplainAIDailyBudget,
    ExplainAIEvaluation,
    ExplainQuestion,
    StudyToolSettings,
)
from apps.knowledge.tests.test_api import base


pytestmark = pytest.mark.django_db


@pytest.fixture
def writing_setup():
    document, own, other = catalog_fixture()
    user = create_user(email="ai-writing-user@example.com", cohort=own)
    grant_focus(user)
    second = create_user(email="ai-writing-second@example.com", cohort=own)
    grant_focus(second)
    outsider = create_user(email="ai-writing-outsider@example.com", cohort=other)
    grant_focus(outsider)
    concept = Concept.objects.create(
        sheet=document.version.learning_object,
        title="Avascular epithelium",
        published=True,
    )
    source = ConceptSource.objects.create(
        concept=concept,
        document=document,
        source_version=document.version,
        source_file=document.managed_file,
        page_start=1,
        page_end=1,
    )
    StudyToolSettings.objects.create(
        sheet=document.version.learning_object, ai_evaluation_enabled=True
    )
    question = ExplainQuestion.objects.create(
        source=source,
        difficulty="easy",
        prompt="Explain the sheet concept.",
        reference_answer="Prepared source answer.",
        essential_points=["First point", "Second point"],
        published=True,
    )
    return document, user, second, outsider, concept, question


CONFIG = {
    "KNOWLEDGE_ENABLED": True,
    "KNOWLEDGE_AI_ENABLED": True,
    "KNOWLEDGE_AI_ACCOUNT_ID": "a" * 32,
    "KNOWLEDGE_AI_API_TOKEN": "test-only-not-a-real-key",
    "KNOWLEDGE_AI_MODEL": "@cf/google/gemma-4-26b-a4b-it",
    "KNOWLEDGE_AI_USER_DAILY_LIMIT": 50,
    "KNOWLEDGE_AI_USER_WEEKLY_LIMIT": 200,
    "KNOWLEDGE_AI_SITE_DAILY_LIMIT": 300,
}


def save_answer(document, user, question, answer="This explains the first point."):
    response = client_for(user).put(
        f"{base(document)}/attempts/{uuid4()}",
        {
            "account_id": str(user.pk),
            "question_id": str(question.pk),
            "question_revision": question.revision,
            "answer": answer,
            "self_rating": "",
        },
        format="json",
    )
    assert response.status_code == 200, response.content
    return response.json()["id"]


@override_settings(KNOWLEDGE_ENABLED=True)
def test_ai_disabled_even_when_explain_is_available(writing_setup):
    document, user, *_ = writing_setup
    assert client_for(user).get(base(document)).json()["tools"]["ai_evaluation"] is False
    assert (
        client_for(user).post(f"{base(document)}/attempts/{uuid4()}/ai-evaluation").status_code
        == 403
    )
    assert ExplainAIEvaluation.objects.count() == 0


@override_settings(**CONFIG)
def test_writing_feedback_is_optional_private_and_idempotent(writing_setup, monkeypatch):
    document, user, other, _, _, question = writing_setup
    attempt_id = save_answer(document, user, question)
    provider = Mock(
        return_value={
            "supported": [0],
            "missing": [1],
            "contradicted": [],
            "uncertain": [],
            "feedback": "Good explanation. Add the second point.",
            "suggestion": "Describe the second concept.",
        }
    )
    monkeypatch.setattr("apps.knowledge.ai_evaluation._cloudflare_feedback", provider)
    path = f"{base(document)}/attempts/{attempt_id}/ai-evaluation"

    assert client_for(other).post(path).status_code == 404
    first = client_for(user).post(path)
    assert first.status_code == 200, first.content
    assert first.json()["status"] == "completed"
    assert first.json()["result"]["supported"] == ["First point"]
    assert first.json()["result"]["missing"] == ["Second point"]
    assert client_for(user).post(path).json() == first.json()
    assert provider.call_count == 1
    assert ExplainAIEvaluation.objects.count() == 1
    assert ExplainAIDailyBudget.objects.get().reserved_calls == 1

    current = client_for(user).get(base(document)).json()
    item = next(row for row in current["attempts"] if row["id"] == attempt_id)
    assert item["ai_evaluation"]["result"]["supported"] == ["First point"]
    assert item["evaluation_status"] == "self_review"
    assert item["self_rating"] == ""
    assert client_for(other).get(base(document)).json()["attempts"] == []
    # AI does not mutate question-bank answers, XP, or official mastery.


@override_settings(**{**CONFIG, "KNOWLEDGE_AI_SITE_DAILY_LIMIT": 1})
def test_site_quota_is_shared_across_students(writing_setup, monkeypatch):
    document, user, other, _, _, question = writing_setup
    first = save_answer(document, user, question)
    second = save_answer(document, other, question)
    provider = Mock(
        return_value={
            "supported": [],
            "missing": [],
            "contradicted": [],
            "uncertain": [],
            "feedback": "Needs more detail.",
        }
    )
    monkeypatch.setattr("apps.knowledge.ai_evaluation._cloudflare_feedback", provider)
    assert (
        client_for(user).post(f"{base(document)}/attempts/{first}/ai-evaluation").status_code == 200
    )
    resp = client_for(other).post(f"{base(document)}/attempts/{second}/ai-evaluation")
    assert resp.status_code == 429
    assert provider.call_count == 1


@override_settings(**{**CONFIG, "KNOWLEDGE_AI_USER_DAILY_LIMIT": 1})
def test_student_daily_quota_prevents_second_request(writing_setup, monkeypatch):
    document, user, _, _, _, question = writing_setup
    first = save_answer(document, user, question)
    second = save_answer(document, user, question, "Another written explanation")
    monkeypatch.setattr(
        "apps.knowledge.ai_evaluation._cloudflare_feedback",
        lambda data: {
            "supported": [0],
            "missing": [],
            "contradicted": [],
            "uncertain": [],
            "feedback": "Partly understood.",
        },
    )
    assert (
        client_for(user).post(f"{base(document)}/attempts/{first}/ai-evaluation").status_code == 200
    )
    assert (
        client_for(user).post(f"{base(document)}/attempts/{second}/ai-evaluation").status_code
        == 429
    )
    assert ExplainAIDailyBudget.objects.get().reserved_calls == 1


@override_settings(**CONFIG)
def test_failed_provider_call_is_not_retried_or_double_billed(writing_setup, monkeypatch):
    document, user, _, _, _, question = writing_setup
    attempt_id = save_answer(document, user, question)
    provider = Mock(side_effect=AIProviderUnavailable("provider down"))
    monkeypatch.setattr("apps.knowledge.ai_evaluation._cloudflare_feedback", provider)
    path = f"{base(document)}/attempts/{attempt_id}/ai-evaluation"
    assert client_for(user).post(path).json()["status"] == "unavailable"
    assert client_for(user).post(path).json()["status"] == "unavailable"
    assert provider.call_count == 1
    assert ExplainAIDailyBudget.objects.get().reserved_calls == 1


def test_ai_feedback_parser_rejects_fabricated_or_conflicting_criteria():
    with pytest.raises(AIProviderUnavailable):
        _validate_feedback({"supported": [9], "feedback": "Yes"}, ["Point"])
    with pytest.raises(AIProviderUnavailable):
        _validate_feedback({"supported": [0], "missing": [0], "feedback": "Yes"}, ["Point"])
    with pytest.raises(AIProviderUnavailable):
        _validate_feedback({"supported": ["0"], "feedback": "Yes"}, ["Point"])
    result = _validate_feedback({"supported": [0], "feedback": "Good"}, ["One", "Two"])
    assert result["supported"] == ["One"]
    assert result["uncertain"] == ["Two"]
