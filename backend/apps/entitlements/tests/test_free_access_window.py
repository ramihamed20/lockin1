from datetime import timedelta
from types import SimpleNamespace

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import StudentCohort
from apps.entitlements import free_access
from apps.entitlements.services import entitlement_decision

pytestmark = pytest.mark.django_db


def _student(*, program_code: str, cohort_code: str, name: str):
    return create_user(
        email=f"{name}@example.com",
        username=name,
        cohort=StudentCohort.objects.get(program__code=program_code, code=cohort_code),
    )


@pytest.mark.parametrize("cohort_code", ["60", "61"])
def test_medicine_batches_have_full_access_through_february(cohort_code: str) -> None:
    student = _student(
        program_code="human-medicine", cohort_code=cohort_code, name=f"med_{cohort_code}"
    )
    deadline = free_access.FREE_ACCESS_ENDS_AT
    assert deadline.isoformat() == "2027-02-28T23:59:59.999999+02:00"
    for code in ("content.premium", "focus.workspace", "questions.access"):
        decision = entitlement_decision(user=student, entitlement_code=code, at=deadline)
        assert decision.allowed is True
        assert decision.reason == "free_access_window"
        assert decision.expires_at == deadline
        expired = entitlement_decision(
            user=student, entitlement_code=code, at=deadline + timedelta(microseconds=1)
        )
        assert expired.allowed is False


@pytest.mark.parametrize("cohort_code", ["60", "61"])
def test_subscription_endpoint_reports_medicine_window(
    monkeypatch: pytest.MonkeyPatch, cohort_code: str
) -> None:
    before = free_access.FREE_ACCESS_ENDS_AT - timedelta(days=1)
    monkeypatch.setattr(free_access.timezone, "now", lambda: before)
    student = _student(
        program_code="human-medicine", cohort_code=cohort_code, name=f"med_api_{cohort_code}"
    )
    client = APIClient()
    client.force_authenticate(student)
    response = client.get("/api/v1/subscriptions/current")
    assert response.status_code == 200
    payload = response.json()
    assert payload["subscription"]["access_exempt"] is True
    assert payload["subscription"]["free_access_until"].startswith("2027-02-28")
    assert payload["access_tier"] == "free_access_window"


@pytest.mark.parametrize(
    ("program_code", "cohort_code"),
    [
        ("dentistry-tripoli", "year-1"),
        ("dentistry-zawiya", "year-2"),
        ("dentistry-benghazi", "year-1"),
        ("dentistry-benghazi", "year-2"),
        ("human-medicine", "62"),
        ("other-program", "60"),
    ],
)
def test_other_cohorts_are_not_exempt(program_code: str, cohort_code: str) -> None:
    student = SimpleNamespace(
        cohort=SimpleNamespace(code=cohort_code, program=SimpleNamespace(code=program_code))
    )
    during = free_access.FREE_ACCESS_ENDS_AT - timedelta(days=1)
    assert free_access.free_access_ends_at(student, at=during) is None


def test_missing_cohort_is_not_exempt() -> None:
    student = SimpleNamespace(cohort=None)
    assert free_access.free_access_ends_at(student, at=free_access.FREE_ACCESS_ENDS_AT) is None
