from datetime import timedelta

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import StudentCohort
from apps.entitlements import free_access
from apps.entitlements.services import entitlement_decision

pytestmark = pytest.mark.django_db


def _student(*, program_code: str, name: str):
    user = create_user(email=f"{name}@example.com", username=name)
    user.cohort = StudentCohort.objects.filter(program__code=program_code).first()
    user.save(update_fields=("cohort", "updated_at"))
    return user


def test_human_medicine_studies_free_until_the_window_ends() -> None:
    student = _student(program_code="human-medicine", name="med_student")
    decision = entitlement_decision(
        user=student,
        entitlement_code="focus.workspace",
        at=free_access.FREE_ACCESS_ENDS_AT - timedelta(days=1),
    )
    assert decision.allowed is True
    assert decision.reason == "free_access_window"

    after = free_access.FREE_ACCESS_ENDS_AT + timedelta(seconds=1)
    assert (
        entitlement_decision(user=student, entitlement_code="focus.workspace", at=after).allowed
        is False
    )


def test_other_programs_are_not_covered() -> None:
    dentist = create_user(email="dentist@example.com", username="dentist_student")
    assert free_access.free_access_ends_at(dentist) is None


def test_subscription_endpoint_reports_the_free_window(monkeypatch: pytest.MonkeyPatch) -> None:
    # Exercise the advertised window independently of the runner's real date.
    before_expiry = free_access.FREE_ACCESS_ENDS_AT - timedelta(days=1)
    monkeypatch.setattr(free_access.timezone, "now", lambda: before_expiry)
    student = _student(program_code="human-medicine", name="med_student_api")
    client = APIClient()
    client.force_authenticate(student)
    subscription = client.get("/api/v1/subscriptions/current").json()["subscription"]
    assert subscription["status"] in {"free_access", "trialing", "active"}
    assert subscription["access_exempt"] is True
    assert subscription["free_access_until"].startswith("2026-10-23")


@pytest.mark.parametrize("cohort_code", ["year-1", "year-2"])
def test_new_benghazi_students_get_free_access_automatically(cohort_code: str) -> None:
    # A student created after the offer is configured needs no manual grant.
    student = create_user(
        email=f"new_benghazi_{cohort_code}@example.com",
        username=f"new_benghazi_{cohort_code.replace('-', '_')}",
    )
    student.cohort = StudentCohort.objects.get(
        program__code="dentistry-benghazi", code=cohort_code
    )
    student.save(update_fields=("cohort", "updated_at"))

    during = free_access.BENGHAZI_FREE_ACCESS_ENDS_AT - timedelta(days=1)
    assert free_access.free_access_ends_at(student, at=during) == (
        free_access.BENGHAZI_FREE_ACCESS_ENDS_AT
    )
    decision = entitlement_decision(
        user=student, entitlement_code="focus.workspace", at=during
    )
    assert decision.allowed is True
    assert decision.reason == "free_access_window"

    after = free_access.BENGHAZI_FREE_ACCESS_ENDS_AT + timedelta(microseconds=1)
    assert free_access.free_access_ends_at(student, at=after) is None
    assert (
        entitlement_decision(user=student, entitlement_code="focus.workspace", at=after).allowed
        is False
    )


@pytest.mark.parametrize("program_code", ["dentistry-tripoli", "dentistry-zawiya"])
def test_benghazi_promotion_does_not_include_other_dentistry_programs(
    program_code: str,
) -> None:
    student = _student(program_code=program_code, name=f"outside_{program_code.replace('-', '_')}")
    during = free_access.BENGHAZI_FREE_ACCESS_ENDS_AT - timedelta(days=1)
    assert free_access.free_access_ends_at(student, at=during) is None


def test_subscription_endpoint_reports_benghazi_promotion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    during = free_access.BENGHAZI_FREE_ACCESS_ENDS_AT - timedelta(days=1)
    monkeypatch.setattr(free_access.timezone, "now", lambda: during)
    student = _student(program_code="dentistry-benghazi", name="benghazi_api")
    client = APIClient()
    client.force_authenticate(student)
    subscription = client.get("/api/v1/subscriptions/current").json()["subscription"]
    assert subscription["access_exempt"] is True
    assert subscription["free_access_until"].startswith("2026-12-25")
