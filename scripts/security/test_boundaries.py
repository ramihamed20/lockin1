"""Run only through pytest-django with isolated PostgreSQL fixtures."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from django.db import connection, connections
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.content.tests.test_catalog_workspace import catalog_fixture, client_for, grant_focus
from apps.entitlements.models import EntitlementGrant
from apps.payments.models import Payment, PaymentTransition
from apps.payments.services import create_payment
from apps.product_catalog.models import Plan, PlanVersion, Price, Product
from apps.subscriptions.models import Subscription, SubscriptionAccount

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("path", [
    "payments", "intelligence/memory", "catalog/documents/anatomy/cranial-nerves",
    "files/00000000-0000-0000-0000-000000000001/view",
])
def test_anonymous_denied(path):
    assert APIClient().get("/api/v1/" + path).status_code in (401, 403)


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_expired_catalog_grant():
    _, own, _ = catalog_fixture()
    student = create_user(email="expired@example.com", cohort=own, verified=False)
    grant_focus(student)
    now = timezone.now()
    grants = EntitlementGrant.objects.filter(user=student)
    assert set(grants.values_list("entitlement__code", flat=True)) == {
        "content.premium", "focus.workspace"
    }
    assert grants.update(
        starts_at=now - timedelta(days=2), ends_at=now - timedelta(days=1)
    ) == 2
    response = client_for(student).get("/api/v1/catalog/documents/anatomy/cranial-nerves")
    assert response.status_code == 403


@pytest.mark.django_db(transaction=True)
def test_payment_concurrent_retry():
    assert connection.vendor == "postgresql"
    user = create_user(email="retry@example.com")
    account = SubscriptionAccount.objects.create(
        primary_user=user, kind="individual", display_name="Fixture"
    )
    product = Product.objects.create(code="retry-product", title="Fixture")
    plan = Plan.objects.create(product=product, code="retry-plan")
    version = PlanVersion.objects.create(plan=plan, version=1, title="Fixture")
    price = Price.objects.create(plan_version=version, code="retry-price",
                                 amount_minor=5000, currency="LYD", interval="month")
    subscription = Subscription.objects.create(
        account=account, plan_version=version, status="pending"
    )
    barrier = Barrier(2)
    key = str(uuid4())

    def submit():
        try:
            local = SubscriptionAccount.objects.get(pk=account.pk)
            local_price = Price.objects.get(pk=price.pk)
            local_sub = Subscription.objects.get(pk=subscription.pk)
            barrier.wait(timeout=10)
            payment, created = create_payment(
                account=local, price=local_price, subscription=local_sub, idempotency_key=key
            )
            return payment.pk, created
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(submit) for _ in range(2)]
        pairs = [f.result(timeout=30) for f in results]
    assert sorted(created for _, created in pairs) == [False, True]
    payment = Payment.objects.get(account=account, idempotency_key=key)
    assert {pk for pk, _ in pairs} == {payment.pk}
    assert payment.amount_minor == price.amount_minor
    assert PaymentTransition.objects.filter(payment=payment).count() == 1
