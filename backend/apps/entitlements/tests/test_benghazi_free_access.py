from datetime import datetime, timedelta

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import StudentCohort
from apps.entitlements import free_access
from apps.entitlements.services import entitlement_decision

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("year", ["year-1", "year-2"])
def test_benghazi_dentistry_has_no_full_access_promotion(year: str) -> None:
    user = create_user(
        email=f"benghazi-{year}@example.com",
        username=f"benghazi_{year}".replace("-", "_"),
        cohort=StudentCohort.objects.get(program__code="dentistry-benghazi", code=year),
    )
    during_old_offer = datetime(2026, 12, 20, 12, tzinfo=free_access.TRIPOLI)
    assert free_access.free_access_ends_at(user, at=during_old_offer) is None
    assert not entitlement_decision(
        user=user, entitlement_code="content.premium", at=during_old_offer
    ).allowed


@pytest.mark.parametrize("year", ["year-1", "year-2"])
def test_benghazi_unsubscribed_student_uses_free_tier(
    settings, monkeypatch: pytest.MonkeyPatch, year: str
) -> None:
    settings.FREE_ACCESS_V1_ENABLED = True
    before = free_access.FREE_ACCESS_ENDS_AT - timedelta(days=1)
    monkeypatch.setattr(free_access.timezone, "now", lambda: before)
    user = create_user(
        email=f"benghazi-api-{year}@example.com",
        username=f"benghazi_api_{year}".replace("-", "_"),
        cohort=StudentCohort.objects.get(program__code="dentistry-benghazi", code=year),
    )
    client = APIClient()
    client.force_authenticate(user)
    response = client.get("/api/v1/subscriptions/current")
    assert response.status_code == 200
    payload = response.json()
    assert payload["subscription"] is None
    assert payload["free_access_v1_enabled"] is True
    assert payload["access_tier"] == "free"
