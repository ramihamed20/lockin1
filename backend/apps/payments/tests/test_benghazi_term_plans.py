"""Regression coverage for Benghazi's separate full-access subscription offers."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import StudentCohort
from apps.payments.installments import installments_available
from apps.product_catalog.models import Plan, Price
from apps.product_catalog.selectors import plan_version_available_to_user

pytestmark = pytest.mark.django_db

TRIPOLI = timezone(timedelta(hours=2))
NOW = datetime(2026, 12, 16, 12, tzinfo=TRIPOLI)
MIDTERM = "benghazi_dentistry_midterm"
FINAL = "benghazi_dentistry_final"
LEGACY = ("dentistry_pre_midterm", "dentistry_post_midterm", "dentistry_full_year")


@pytest.mark.parametrize(
    ("code", "amount", "installments", "end"),
    [
        (
            MIDTERM,
            35_000,
            [15_000, 10_000, 10_000],
            datetime(2027, 4, 30, 23, 59, 59, tzinfo=TRIPOLI),
        ),
        (
            FINAL,
            60_000,
            [20_000, 10_000, 10_000, 10_000, 10_000],
            datetime(2027, 8, 6, 23, 59, 59, tzinfo=TRIPOLI),
        ),
    ],
)
def test_benghazi_prices_and_full_access(
    code: str, amount: int, installments: list[int], end: datetime
) -> None:
    price = Price.objects.select_related("plan_version").get(
        plan_version__plan__code=code, status="active"
    )
    assert price.amount_minor == amount
    assert price.currency == "LYD"
    assert price.currency_exponent == 3
    assert price.installment_amounts_minor == installments
    assert price.fixed_period_ends_at == end
    assert price.valid_until == end
    assert installments_available(price=price, now=NOW)
    assert not installments_available(price=price, now=end - timedelta(days=1))
    assert {"content.premium", "focus.workspace", "files.download"}.issubset(
        price.plan_version.entitlement_rules.values_list("entitlement__code", flat=True)
    )


@pytest.mark.parametrize(
    ("program", "year", "allowed"),
    [
        ("dentistry-benghazi", "year-1", True),
        ("dentistry-benghazi", "year-2", True),
        ("dentistry-tripoli", "year-1", False),
        ("dentistry-tripoli", "year-2", False),
        ("dentistry-zawiya", "year-1", False),
        ("dentistry-zawiya", "year-2", False),
    ],
)
def test_catalog_scope(program: str, year: str, allowed: bool) -> None:
    cohort = StudentCohort.objects.get(program__code=program, code=year)
    user = create_user(email="benghazi-scope@example.com", cohort=cohort)
    client = APIClient()
    client.force_authenticate(user)
    with patch("django.utils.timezone.now", return_value=NOW):
        response = client.get("/api/v1/catalog/products")
    assert response.status_code == 200
    offers = {
        plan["code"]: plan["current_version"]["prices"]
        for product in response.json()["results"]
        for plan in product["plans"]
        if plan["current_version"]
    }
    for code in (MIDTERM, FINAL):
        assert bool(offers[code]) == allowed
        version = Plan.objects.select_related("current_version").get(code=code).current_version
        assert version is not None
        assert plan_version_available_to_user(version=version, user=user) == allowed
    for code in LEGACY:
        version = Plan.objects.select_related("current_version").get(code=code).current_version
        assert version is not None
        assert plan_version_available_to_user(version=version, user=user) != allowed


def test_new_offers_reject_missing_and_future_cohorts() -> None:
    version = Plan.objects.select_related("current_version").get(code=MIDTERM).current_version
    assert version is not None
    assert not plan_version_available_to_user(version=version, user=SimpleNamespace(cohort=None))
    future = SimpleNamespace(
        cohort=SimpleNamespace(
            program=SimpleNamespace(code="dentistry-benghazi"), code="year-3"
        )
    )
    assert not plan_version_available_to_user(version=version, user=future)
