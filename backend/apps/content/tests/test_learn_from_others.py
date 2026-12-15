from uuid import uuid4

import pytest
from django.contrib.admin.sites import site
from django.test import RequestFactory, override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.content.models import (
    CatalogDocument,
    CatalogSubject,
    LearnFromOthersAnswer,
    LearnFromOthersCampaign,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
)
from apps.questions.models import Question, QuestionAnswer
from apps.xp.models import XpBalance

from .test_catalog_questions import _client, _year_fixture

OPTIONS = "/api/v1/catalog/learn-from-others/options"
pytestmark = pytest.mark.django_db


@pytest.fixture
def pilot():
    fixture = _year_fixture()
    first, second = (fixture["years"][year] for year in ("year-1", "year-2"))
    student = create_user(email="pilot-free@example.com", cohort=first["student"].cohort)
    route = LearnFromOthersRoute.objects.create(
        source=student.cohort,
        destination=second["student"].cohort,
        enabled=True,
        normal_questions=True,
        sheets=True,
    )
    campaign, _ = LearnFromOthersCampaign.objects.update_or_create(id=1, defaults={"enabled": True})
    sheet = second["sheet"]
    question = Question.objects.get(published_version__source_learning_object=sheet)
    endpoint = f"/api/v1/catalog/learn-from-others/{route.destination_id}"
    return fixture["admin"], student, route, campaign, sheet, question, endpoint, second["student"]


def test_preference_requires_an_eligible_direction_and_is_shared_between_sessions(pilot):
    _, student, route, campaign, _, _, _, target_student = pilot
    client = _client(student)
    assert APIClient().get(OPTIONS).status_code in {401, 403}
    assert _client(target_student).get(OPTIONS).json()["results"] == []
    assert client.put(OPTIONS, {"destination_id": str(uuid4())}, format="json").status_code == 400
    assert client.get(OPTIONS).json()["selected"] is None

    response = client.put(OPTIONS, {"destination_id": str(route.destination_id)}, format="json")
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "private, no-store"
    assert _client(student).get(OPTIONS).json()["selected"]["id"] == str(route.destination_id)
    student.refresh_from_db()
    assert student.cohort_id == route.source_id

    campaign.enabled = False
    campaign.save(update_fields=["enabled"])
    assert client.get(OPTIONS).json() == {"results": [], "selected": None}
    assert client.put(OPTIONS, {"destination_id": None}, format="json").status_code == 200
    assert not LearnFromOthersPreference.objects.get(user=student).enabled


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_free_questions_are_scoped_and_never_write_to_primary_progress(pilot):
    _, student, route, _, sheet, question, endpoint, _ = pilot
    client = _client(student)
    directory_url = f"{endpoint}/questions/ai-sheet"
    detail_url = f"{directory_url}/{sheet.id}"
    answer_url = f"{detail_url}/{question.id}/answer"
    assert client.get(detail_url).status_code == 404
    assert (
        client.put(
            OPTIONS, {"destination_id": str(route.destination_id)}, format="json"
        ).status_code
        == 200
    )
    assert client.get(f"{endpoint}/questions/exam/{sheet.id}").status_code == 404
    assert client.get(f"{endpoint}/questions/sheets/{sheet.id}").status_code == 404
    assert client.get(f"/api/v1/catalog/sheets/{sheet.id}/questions").status_code in {403, 404}
    directory = client.get(directory_url)
    assert directory.status_code == 200
    assert directory.json()["results"][0]["sheets"][0]["id"] == str(sheet.id)

    detail = client.get(detail_url)
    assert detail.status_code == 200
    assert detail.headers["Cache-Control"] == "private, no-store"
    payload = detail.json()["results"][0]
    assert payload["answer"] is None
    assert payload["xp_value"] == 0
    assert "is_correct" not in payload["choices"][0]
    correct = question.published_version.options.get(is_correct=True)
    response = client.post(answer_url, {"choice_ids": [str(correct.id)]}, format="json")
    assert response.status_code == 201
    assert response.json()["answer"]["is_correct"] is True
    assert (
        client.post(answer_url, {"choice_ids": [str(correct.id)]}, format="json").status_code == 200
    )
    assert LearnFromOthersAnswer.objects.filter(user=student).count() == 1
    assert not QuestionAnswer.objects.filter(user=student).exists()
    assert not XpBalance.objects.filter(user=student).exists()

    assert client.put(OPTIONS, {"destination_id": None}, format="json").status_code == 200
    assert client.get(detail_url).status_code == 404
    assert (
        client.post(answer_url, {"choice_ids": [str(correct.id)]}, format="json").status_code == 404
    )
    assert LearnFromOthersAnswer.objects.filter(user=student).count() == 1


def test_uncategorized_and_unpublished_content_remains_unavailable(pilot):
    _, student, route, _, sheet, question, endpoint, _ = pilot
    LearnFromOthersPreference.objects.create(user=student, route=route)
    client = _client(student)
    question.published_version = None
    question.save(update_fields=["published_version"])
    assert client.get(f"{endpoint}/questions/ai-sheet").json()["results"] == []
    assert client.get(f"{endpoint}/questions/ai-sheet/{sheet.id}").status_code == 404


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_pdf_has_a_revocable_and_separate_delivery_address(pilot):
    _, student, route, _, sheet, _, endpoint, _ = pilot
    client = _client(student)
    version = sheet.published_version
    document = CatalogDocument.objects.create(
        material_slug=CatalogSubject.objects.get(cohort=route.destination).material_slug,
        sheet_slug="published-pilot-sheet",
        version=version,
        managed_file=version.assets.get(role="primary").managed_file,
    )
    pdf_url = f"{endpoint}/sheets/{document.id}/view"
    assert client.get(pdf_url).status_code == 404
    LearnFromOthersPreference.objects.create(user=student, route=route)
    response = client.get(f"{endpoint}/sheets")
    assert response.status_code == 200
    assert response.json()["results"][0]["sheets"][0]["id"] == str(document.id)
    assert client.get(f"/api/v1/files/{document.managed_file_id}/view").status_code in {403, 404}
    response = client.get(pdf_url, HTTP_RANGE="bytes=0-3")
    assert response.status_code == 206
    assert response.headers["Cache-Control"] == "private, no-store"
    assert b"".join(response.streaming_content) == b"%PDF"
    route.sheets = False
    route.save(update_fields=["sheets"])
    assert client.get(pdf_url).status_code == 404


def test_admin_counts_preferences_without_duplicate_joins(pilot):
    admin, student, route, _, _, _, _, _ = pilot
    LearnFromOthersPreference.objects.create(user=student, route=route)
    request = RequestFactory().get("/admin/content/learnfromothersroute/")
    request.user = admin
    item = site.get_model_admin(LearnFromOthersRoute).get_queryset(request).get(pk=route.pk)
    assert item.active_count == 1
    assert item.answer_count == 0
