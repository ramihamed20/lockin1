"""What a missing or archived trial plan does to a request under Free Access v1.

In 0.1.6 Free Access v1, ``subscription_access_decision`` no longer auto-creates
legacy trials on protected study requests. A retired, missing, or archived
``DEFAULT_TRIAL_PLAN_CODE`` must therefore never turn study endpoints into 500s:
paid-only routes fail closed with 403, Free Access routes remain available when
enabled, and explicit trial subscriptions continue to grant full access.
"""

from typing import Any

import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.entitlements.access_permissions import subscription_access_decision
from apps.product_catalog.models import Plan

pytestmark = pytest.mark.django_db


def test_absent_trial_plan_denies_access_without_raising(settings: Any) -> None:
    settings.DEFAULT_TRIAL_PLAN_CODE = "no-such-plan"
    user = create_user(email="no-trial-plan@example.com")
    client = APIClient()
    client.force_authenticate(user)

    with override_settings(FREE_ACCESS_V1_ENABLED=False):
        response = client.get("/api/v1/progress/resume")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "permission_denied"

    paid_response = client.get("/api/v1/biweekly/progress")
    assert paid_response.status_code == 403


def test_absent_trial_plan_fails_closed_in_subscription_decision(settings: Any) -> None:
    settings.DEFAULT_TRIAL_PLAN_CODE = "no-such-plan"
    user = create_user(email="observable-trial-plan@example.com")

    decision = subscription_access_decision(user=user, entitlement_code="content.premium")

    assert decision.allowed is False
    assert not user.subscription_accounts.exists()


def test_archived_trial_plan_denies_access_without_raising(settings: Any) -> None:
    user = create_user(email="archived-trial-plan@example.com")
    Plan.objects.filter(code=settings.DEFAULT_TRIAL_PLAN_CODE).update(status=Plan.Status.ARCHIVED)
    client = APIClient()
    client.force_authenticate(user)

    with override_settings(FREE_ACCESS_V1_ENABLED=False):
        response = client.get("/api/v1/progress/resume")
    assert response.status_code == 403

    paid_response = client.get("/api/v1/biweekly/progress")
    assert paid_response.status_code == 403


def test_subscription_decision_skips_legacy_auto_trial_and_honors_explicit_trial() -> None:
    unsubscribed = create_user(email="no-auto-trial@example.com")
    denied = subscription_access_decision(user=unsubscribed, entitlement_code="content.premium")
    assert denied.allowed is False
    assert not unsubscribed.subscription_accounts.exists()

    trial_user = create_user(email="explicit-trial@example.com", with_trial=True)
    allowed = subscription_access_decision(user=trial_user, entitlement_code="content.premium")
    assert allowed.allowed is True
    assert trial_user.subscription_accounts.get().subscriptions.count() == 1


def test_a_reader_reaches_study_content_with_free_access_or_explicit_trial() -> None:
    user = create_user(email="first-request-trial@example.com")
    client = APIClient()
    client.force_authenticate(user)

    response = client.get("/api/v1/progress/resume")
    assert response.status_code == 200
