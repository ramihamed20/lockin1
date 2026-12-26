"""Question-only plans must never unlock PDFs or survive a rejected payment."""

import base64
from datetime import datetime, timedelta
from datetime import timezone as dt_timezone

import pytest
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.education.models import StudentCohort
from apps.entitlements.services import entitlement_decision, sync_subscription_entitlements
from apps.payments.models import Payment
from apps.product_catalog.models import Plan, Price
from apps.product_catalog.selectors import plan_version_available_to_user
from apps.subscriptions.models import Subscription

pytestmark = pytest.mark.django_db

TRIPOLI = dt_timezone(timedelta(hours=2))
YEAR_END = datetime(2027, 5, 21, 23, 59, 59, tzinfo=TRIPOLI)
PLANS = {
    "tripoli_y2_questions_pre": 15_000,
    "tripoli_y2_questions_post": 35_000,
    "tripoli_y2_questions_year": 50_000,
}


@pytest.fixture(autouse=True)
def payment_settings(settings):
    settings.PAYMENT_CODE_ENCRYPTION_KEY = base64.urlsafe_b64encode(b"a" * 32).decode()
    settings.TELEGRAM_BOT_TOKEN = ""
    settings.TELEGRAM_PAYMENT_CHAT_ID = ""


def _student(*, email, cohort_code="year-2"):
    user = create_user(email=email, username=email.split("@")[0].replace("-", "_")[:30])
    user.cohort = StudentCohort.objects.get(program__code="dentistry-tripoli", code=cohort_code)
    user.save(update_fields=["cohort", "updated_at"])
    return user


def _client(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def _paid_subscription(user, code):
    from apps.subscriptions.models import SubscriptionAccount

    account, _ = SubscriptionAccount.objects.get_or_create(primary_user=user)
    plan = Plan.objects.select_related("current_version").get(code=code)
    now = timezone.now()
    subscription = Subscription.objects.create(
        account=account,
        plan_version=plan.current_version,
        status=Subscription.Status.ACTIVE,
        started_at=now,
        current_period_started_at=now,
        current_period_ends_at=YEAR_END,
        grace_ends_at=YEAR_END,
    )
    sync_subscription_entitlements(subscription_id=subscription.id)
    return subscription


def _expired_subscription(user):
    from apps.subscriptions.models import SubscriptionAccount

    account, _ = SubscriptionAccount.objects.get_or_create(primary_user=user)
    plan = Plan.objects.select_related("current_version").get(code="lockin_monthly")
    now = timezone.now()
    subscription = Subscription.objects.create(
        account=account,
        plan_version=plan.current_version,
        status=Subscription.Status.EXPIRED,
        started_at=now - timedelta(days=32),
        current_period_started_at=now - timedelta(days=32),
        current_period_ends_at=now - timedelta(days=1),
        ended_at=now - timedelta(days=1),
    )
    sync_subscription_entitlements(subscription_id=subscription.id)
    return subscription


def _manual_payment(client, code="tripoli_y2_questions_pre", key="question-plan-payment-0001"):
    plan = Plan.objects.get(code=code)
    return client.post(
        "/api/v1/payments/manual-libyana",
        {"plan_id": str(plan.id), "recharge_codes": ["1234567890123"]},
        format="json",
        HTTP_IDEMPOTENCY_KEY=key,
    )


def _review(payment_id, decision, key):
    admin = create_user(
        email=f"questions-review-{decision}@example.com",
        username=f"question_review_{decision}",
        is_staff=True,
        is_superuser=True,
    )
    return _client(admin).post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": decision, "reason": "Verified recharge card review"},
        format="json",
        HTTP_IDEMPOTENCY_KEY=key,
    )


def test_question_only_prices_and_scoped_access_rules():
    year2 = _student(email="questions-plan-year2@example.com")
    year1 = _student(email="questions-plan-year1@example.com", cohort_code="year-1")
    for plan_code, price_minor in PLANS.items():
        plan = Plan.objects.select_related("current_version").get(code=plan_code)
        price = Price.objects.get(plan_version=plan.current_version, status="active")
        assert price.amount_minor == price_minor
        assert price.currency == "LYD"
        assert plan_version_available_to_user(version=plan.current_version, user=year2)
        assert not plan_version_available_to_user(version=plan.current_version, user=year1)
        granted = set(
            plan.current_version.entitlement_rules.values_list("entitlement__code", flat=True)
        )
        assert granted == {"questions.access"}
        assert plan.current_version.terms["questions_only"] is True
    assert Price.objects.get(code="tripoli_y2_questions_post_35_lyd").valid_from == datetime(
        2027, 1, 26, tzinfo=TRIPOLI
    )


@override_settings(FREE_ACCESS_V1_ENABLED=False)
def test_questions_plan_unblocks_questions_but_not_pdf_or_workspace():
    user = _student(email="questions-access@example.com")
    subscription = _paid_subscription(user, "tripoli_y2_questions_year")
    client = _client(user)
    assert entitlement_decision(user=user, entitlement_code="questions.access").allowed
    assert not entitlement_decision(user=user, entitlement_code="content.premium").allowed
    assert not entitlement_decision(user=user, entitlement_code="focus.workspace").allowed
    assert client.get("/api/v1/subscriptions/current").json()["subscription"]["access_allowed"]
    for url in (
        "/api/v1/catalog/questions",
        "/api/v1/catalog/questions?source=lab",
        "/api/v1/catalog/questions/mix",
        "/api/v1/review-bank",
        "/api/v1/quizzes",
    ):
        assert client.get(url).status_code == 200, url
    for url in (
        "/api/v1/catalog/materials",
        "/api/v1/catalog/workspaces/recent",
    ):
        assert client.get(url).status_code == 403, url
    # Unknown managed files may 404 before per-object permission is evaluated;
    # either is a denial, never a download.
    assert client.get("/api/v1/files/00000000-0000-0000-0000-000000000001/view").status_code in (
        403,
        404,
    )

    subscription.status = Subscription.Status.EXPIRED
    # A valid expired period must still end after its start (database constraint).
    subscription.current_period_started_at = timezone.now() - timedelta(days=2)
    subscription.current_period_ends_at = timezone.now() - timedelta(days=1)
    subscription.grace_ends_at = None
    subscription.save()
    sync_subscription_entitlements(subscription_id=subscription.id)
    assert client.get("/api/v1/catalog/questions").status_code == 403
    assert client.get("/api/v1/review-bank").status_code == 403


def test_other_cohort_cannot_buy_questions_plan():
    user = _student(email="wrong-cohort-questions@example.com", cohort_code="year-1")
    _expired_subscription(user)
    response = _manual_payment(_client(user), key="questions-wrong-cohort-0001")
    assert response.status_code == 400


@override_settings(FREE_ACCESS_V1_ENABLED=False)
def test_rejected_question_plan_revokes_provisional_access():
    user = _student(email="rejected-questions@example.com")
    _expired_subscription(user)
    client = _client(user)
    payment = _manual_payment(client, key="questions-reject-submission-0001")
    assert payment.status_code == 201, payment.data
    payment_id = payment.json()["payment"]["id"]
    rejected = _review(payment_id, "reject", "questions-reject-decision-0001")
    assert rejected.status_code == 200, rejected.data
    assert Payment.objects.get(id=payment_id).status == Payment.Status.FAILED
    assert not entitlement_decision(user=user, entitlement_code="questions.access").allowed
    assert client.get("/api/v1/catalog/questions").status_code == 403
    assert client.get("/api/v1/review-bank").status_code == 403


@override_settings(FREE_ACCESS_V1_ENABLED=False)
def test_approved_question_plan_works_and_standard_paid_plan_remains_full():
    user = _student(email="approved-questions@example.com")
    _expired_subscription(user)
    client = _client(user)
    payment = _manual_payment(client, key="questions-approve-submission-0001")
    assert payment.status_code == 201, payment.data
    approved = _review(
        payment.json()["payment"]["id"], "approve", "questions-approve-decision-0001"
    )
    assert approved.status_code == 200, approved.data
    assert client.get("/api/v1/catalog/questions").status_code == 200
    assert client.get("/api/v1/review-bank").status_code == 200
    assert client.get("/api/v1/catalog/materials").status_code == 403

    full = _student(email="standard-full-paid@example.com")
    _paid_subscription(full, "dentistry_full_year")
    full_client = _client(full)
    assert full_client.get("/api/v1/catalog/questions").status_code == 200
    assert full_client.get("/api/v1/catalog/materials").status_code == 200
    assert full_client.get("/api/v1/review-bank").status_code == 200


@override_settings(FREE_ACCESS_V1_ENABLED=True)
def test_questions_only_subscriber_with_free_access_v1_enabled():
    user = _student(email="questions-v1@example.com")
    subscription = _paid_subscription(user, "tripoli_y2_questions_year")
    client = _client(user)
    assert entitlement_decision(user=user, entitlement_code="questions.access").allowed
    assert not entitlement_decision(user=user, entitlement_code="content.premium").allowed
    assert client.get("/api/v1/catalog/questions").status_code == 200
    assert client.get("/api/v1/catalog/questions/mix").status_code == 200
    assert client.get("/api/v1/review-bank").status_code == 200
    # Materials directory returns 200 with free/locked metadata; paid PDFs remain locked.
    assert client.get("/api/v1/catalog/materials").status_code == 200
    download_url = "/api/v1/files/00000000-0000-0000-0000-000000000001/download"
    assert client.get(download_url).status_code in (403, 404)
    # Expiring questions-only plan revokes questions.access and closes mixed bank immediately.
    subscription.status = Subscription.Status.EXPIRED
    subscription.current_period_started_at = timezone.now() - timedelta(days=2)
    subscription.current_period_ends_at = timezone.now() - timedelta(days=1)
    subscription.grace_ends_at = None
    subscription.save()
    sync_subscription_entitlements(subscription_id=subscription.id)
    assert not entitlement_decision(user=user, entitlement_code="questions.access").allowed
    assert client.get("/api/v1/catalog/questions/mix").status_code == 403


YEAR1_PLANS = {
    "tripoli_y1_questions_pre": 15_000,
    "tripoli_y1_questions_post": 35_000,
    "tripoli_y1_questions_year": 50_000,
}


def test_year1_question_only_prices_dates_cohort_isolation_and_idempotency():
    from importlib import import_module

    from django.apps import apps
    from django.db import connection

    year1 = _student(email="y1-questions-plan-year1@example.com", cohort_code="year-1")
    year2 = _student(email="y1-questions-plan-year2@example.com", cohort_code="year-2")
    for plan_code, price_minor in YEAR1_PLANS.items():
        plan = Plan.objects.select_related("current_version").get(code=plan_code)
        price = Price.objects.get(plan_version=plan.current_version, status="active")
        assert price.amount_minor == price_minor
        assert price.currency == "LYD"
        assert plan_version_available_to_user(version=plan.current_version, user=year1)
        assert not plan_version_available_to_user(version=plan.current_version, user=year2)
        granted = set(
            plan.current_version.entitlement_rules.values_list("entitlement__code", flat=True)
        )
        assert granted == {"questions.access"}
        assert plan.current_version.terms["questions_only"] is True
        assert plan.current_version.terms["scope"] == {
            "program_code": "dentistry-tripoli",
            "cohort_code": "year-1",
        }
    assert Price.objects.get(code="tripoli_y1_questions_pre_15_lyd").valid_until == datetime(
        2027, 1, 25, 23, 59, 59, tzinfo=TRIPOLI
    )
    assert Price.objects.get(code="tripoli_y1_questions_post_35_lyd").valid_from == datetime(
        2027, 1, 26, 0, 0, 0, tzinfo=TRIPOLI
    )
    assert Price.objects.get(code="tripoli_y1_questions_post_35_lyd").valid_until == YEAR_END
    assert Price.objects.get(code="tripoli_y1_questions_year_50_lyd").valid_until == YEAR_END

    # Re-running the Year 1 seed migrations must be idempotent and never create duplicate rows.
    catalog_mig = import_module(
        "apps.product_catalog.migrations.0012_tripoli_y1_question_only_plans"
    )
    entitlement_mig = import_module(
        "apps.entitlements.migrations.0010_tripoli_y1_questions_entitlement"
    )
    catalog_mig.seed_question_offers(apps, connection.schema_editor())
    entitlement_mig.seed_question_entitlements(apps, connection.schema_editor())
    for plan_code in YEAR1_PLANS:
        plan = Plan.objects.get(code=plan_code)
        assert Price.objects.filter(plan_version=plan.current_version).count() == 1
        assert plan.current_version.entitlement_rules.count() == 1


@override_settings(FREE_ACCESS_V1_ENABLED=False)
def test_year1_questions_plan_unblocks_questions_blocks_premium_and_blocks_year2_purchase():
    year1 = _student(email="y1-questions-access@example.com", cohort_code="year-1")
    year2 = _student(email="y2-blocked-from-y1-q@example.com", cohort_code="year-2")

    # Year 2 cannot buy Year 1 Questions Only plans.
    denied = _manual_payment(
        _client(year2),
        code="tripoli_y1_questions_pre",
        key=f"y2-denied-{year2.pk}",
    )
    assert denied.status_code == 400

    # Year 1 gets questions.access only — never premium sheets, focus workspace, or study plan.
    _paid_subscription(year1, "tripoli_y1_questions_year")
    client = _client(year1)
    assert entitlement_decision(user=year1, entitlement_code="questions.access").allowed
    assert not entitlement_decision(user=year1, entitlement_code="content.premium").allowed
    assert not entitlement_decision(user=year1, entitlement_code="focus.workspace").allowed
    assert not entitlement_decision(user=year1, entitlement_code="files.download").allowed
    for url in (
        "/api/v1/catalog/questions",
        "/api/v1/catalog/questions/mix",
        "/api/v1/review-bank",
        "/api/v1/quizzes",
    ):
        assert client.get(url).status_code == 200, url
    for url in (
        "/api/v1/catalog/materials",
        "/api/v1/catalog/workspaces/recent",
    ):
        assert client.get(url).status_code == 403, url
