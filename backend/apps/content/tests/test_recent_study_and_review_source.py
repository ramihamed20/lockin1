from datetime import timedelta
from unittest.mock import patch

import pytest
from django.test import override_settings
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.accounts.tests.helpers import create_user
from apps.content.models import CatalogWorkspaceSnapshot, LearningObjectVersion
from apps.questions.models import Question, QuestionVersion
from apps.review.models import ReviewItem

from .test_catalog_workspace import catalog_fixture, client_for, grant_focus

pytestmark = pytest.mark.django_db


def review_item(user, document):
    owner = document.version.learning_object.owner
    question = Question.objects.create(owner=owner)
    version = QuestionVersion.objects.create(
        question=question,
        version_number=1,
        academic_node=document.version.academic_node,
        source_learning_object=document.version.learning_object,
        source_page=1,
        question_type="single_choice",
        prompt="Source question",
        created_by=owner,
    )
    now = timezone.now()
    return ReviewItem.objects.create(
        user=user,
        canonical_key="source-question",
        last_question_version=version,
        subject_key="anatomy",
        subject_label_snapshot="Anatomy",
        source_type="sheet",
        prompt_snapshot="Source question",
        first_mistake_at=now,
        last_mistake_at=now,
        next_review_at=now,
    )


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_recent_study_is_owned_reauthorized_and_returns_no_workspace_content():
    document, own, other = catalog_fixture()
    user = create_user(email="recent-owner@example.com", cohort=own)
    stranger = create_user(email="recent-stranger@example.com", cohort=own)
    grant_focus(user)
    grant_focus(stranger)
    CatalogWorkspaceSnapshot.objects.create(
        user=user,
        document=document,
        revision=1,
        state={"private_notes": "private writing", "view": {"page": 3, "zoom": 1.2}},
    )
    LearningObjectVersion.objects.filter(pk=document.version_id).update(page_count=12)
    url = "/api/v1/catalog/workspaces/recent"
    response = client_for(user).get(url)
    assert response.status_code == 200
    assert response.json()["results"][0]["sheet_slug"] == document.sheet_slug
    assert response.json()["results"][0]["current_page"] == 3
    assert response.json()["results"][0]["page_count"] == 12
    assert "private writing" not in response.content.decode()
    assert client_for(stranger).get(url).json()["results"] == []
    user.cohort = other
    user.save(update_fields=("cohort",))
    assert client_for(user).get(url).json()["results"] == []


@pytest.mark.parametrize("saved_page, expected", [(50, 12), (-2, None), (True, None), ("3", None)])
def test_recent_reading_position_ignores_virtual_or_invalid_pages(saved_page, expected):
    document, own, _ = catalog_fixture()
    user = create_user(email="position@example.com", cohort=own)
    grant_focus(user)
    LearningObjectVersion.objects.filter(pk=document.version_id).update(page_count=12)
    CatalogWorkspaceSnapshot.objects.create(
        user=user, document=document, revision=1, state={"view": {"page": saved_page}}
    )
    result = client_for(user).get("/api/v1/catalog/workspaces/recent")
    assert result.status_code == 200
    assert result.json()["results"][0]["current_page"] == expected


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_review_source_checks_owner_entitlement_publication_and_current_page():
    document, own, _ = catalog_fixture()
    user = create_user(email="source-owner@example.com", cohort=own)
    stranger = create_user(email="source-stranger@example.com", cohort=own)
    LearningObjectVersion.objects.filter(pk=document.version_id).update(page_count=1)
    item = review_item(user, document)
    url = f"/api/v1/review-bank/items/{item.id}/source"
    with patch(
        "apps.entitlements.free_access_policy.require_sheet_access",
        side_effect=PermissionDenied("Expired access"),
    ):
        denied = client_for(user).get(url)
        assert denied.status_code == 403, denied.content
    grant_focus(user)
    result = client_for(user).get(url)
    assert result.status_code == 200, result.content
    assert result.json()["page"] == 1
    assert result.json()["document_version_id"] == str(document.version_id)
    assert "correct_option_ids" not in result.json()
    assert client_for(stranger).get(url).status_code == 404
    LearningObjectVersion.objects.filter(pk=document.version_id).update(
        created_at=item.last_question_version.created_at + timedelta(seconds=1)
    )
    assert client_for(user).get(url).status_code == 404


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_verified_active_study_source_rejects_other_users_and_changed_file():
    document, own, _ = catalog_fixture()
    user = create_user(email="verified-source@example.com", cohort=own)
    stranger = create_user(email="verified-stranger@example.com", cohort=own)
    grant_focus(user)
    grant_focus(stranger)
    LearningObjectVersion.objects.filter(pk=document.version_id).update(page_count=3)
    item = review_item(user, document)
    item.last_question_version = None
    item.source_type = ReviewItem.SourceType.ACTIVE_STUDY
    item.source_reference = {
        "sheet_id": str(document.version.learning_object_id),
        "version_id": str(document.version_id),
        "file_id": str(document.managed_file_id),
        "checksum": document.managed_file.checksum_sha256,
        "edition": "university",
        "view": "study",
        "page": 2,
        "bank_revision": 1,
    }
    item.save()
    url = f"/api/v1/review-bank/items/{item.id}/source"
    response = client_for(user).get(url)
    assert response.status_code == 200, response.content
    assert response.json()["page"] == 2
    assert response.json()["document_version_id"] == str(document.version_id)
    assert client_for(stranger).get(url).status_code == 404
    with patch(
        "apps.entitlements.free_access_policy.require_sheet_access",
        side_effect=PermissionDenied("Expired access"),
    ):
        assert client_for(user).get(url).status_code == 403
    item.source_reference["checksum"] = "0" * 64
    item.save(update_fields=("source_reference",))
    assert client_for(user).get(url).status_code == 404
