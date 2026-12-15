"""Regression coverage for the removal of implicit trial reconciliation.

Protected requests must never create a legacy trial, regardless of whether
the historical trial plan is healthy, missing or archived. Existing valid
subscriptions must continue to grant access. Disable the independent
resource-level free-access policy in this module to exercise the premium
subscription gate itself.
"""

from typing import Any

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.entitlements.access_permissions import subscription_access_decision
from apps.product_catalog.models import Plan
from apps.subscriptions.models import Subscription

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def production_subscription_policy(settings: Any) -> None:
    settings.FREE_ACCESS_V1_ENABLED = False
    settings.FREE_TRIAL_CREATION_ENABLED = False


def test_absent_trial_plan_denies_access_without_raising(settings: Any) -> None:
    settings.DEFAULT_TRIAL_PLAN_CODE = "no-such-plan"
    user = create_user(email="no-trial-plan@example.com")
    client = APIClient()
    client.force_authenticate(user)

    response = client.get("/api/v1/progress/resume")

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "permission_denied"
    assert not Subscription.objects.filter(account__primary_user=user).exists()


def test_absent_trial_plan_does_not_trigger_reconciliation(settings: Any) -> None:
    settings.DEFAULT_TRIAL_PLAN_CODE = "no-such-plan"
    user = create_user(email="observable-trial-plan@example.com")

    decision = subscription_access_decision(user=user, entitlement_code="content.premium")

    assert decision.allowed is False
    assert decision.reason == "entitlement_required"
    assert not Subscription.objects.filter(account__primary_user=user).exists()


def test_archived_trial_plan_denies_access_without_raising(settings: Any) -> None:
    user = create_user(email="archived-trial-plan@example.com")
    Plan.objects.filter(code=settings.DEFAULT_TRIAL_PLAN_CODE).update(status=Plan.Status.ARCHIVED)
    client = APIClient()
    client.force_authenticate(user)

    response = client.get("/api/v1/progress/resume")

    assert response.status_code == 403
    assert not Subscription.objects.filter(account__primary_user=user).exists()


def test_a_healthy_trial_plan_does_not_create_a_trial_on_access() -> None:
    user = create_user(email="reconciled-trial@example.com")

    decision = subscription_access_decision(user=user, entitlement_code="content.premium")

    assert decision.allowed is False
    assert decision.reason == "entitlement_required"
    assert not Subscription.objects.filter(account__primary_user=user).exists()


def test_existing_valid_trial_still_grants_study_access() -> None:
    # The explicit test helper creates a historical subscription and grants,
    # not a trial created by a protected request.
    user = create_user(email="first-request-trial@example.com", with_trial=True)
    client = APIClient()
    client.force_authenticate(user)

    decision = subscription_access_decision(user=user, entitlement_code="content.premium")
    assert decision.allowed is True
    assert client.get("/api/v1/progress/resume").status_code == 200
    assert Subscription.objects.filter(account__primary_user=user).count() == 1
