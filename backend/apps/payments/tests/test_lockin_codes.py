import base64
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.audit.models import AuditRecord
from apps.entitlements.services import entitlement_decision
from apps.invoices.models import Invoice
from apps.payments.manual_services import review_manual_recharge
from apps.payments.models import LockinCode, LockinCodeRedemption, Payment
from apps.product_catalog.models import Plan, Price
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("legacy_duration_prices")]


@pytest.fixture(autouse=True)
def manual_payment_settings(settings):  # type: ignore[no-untyped-def]
    settings.PAYMENT_CODE_ENCRYPTION_KEY = base64.urlsafe_b64encode(b"b" * 32).decode()
    settings.TELEGRAM_BOT_TOKEN = ""
    settings.TELEGRAM_PAYMENT_CHAT_ID = ""


def _admin_client(email: str = "codes-admin@example.com") -> tuple[APIClient, object]:
    admin = create_user(
        email=email,
        username=email.split("@")[0].replace("-", "_"),
        is_superuser=True,
        is_staff=True,
    )
    client = APIClient()
    client.force_authenticate(admin)
    return client, admin


def _student_with_trial(email: str = "student-codes@example.com"):
    user = create_user(email=email, username=email.split("@")[0].replace("-", "_"))
    subscription, _ = create_trial_for_user(user=user, source_reference="test")
    client = APIClient()
    client.force_authenticate(user)
    return client, user, subscription


def _monthly_plan_and_price() -> tuple[Plan, Price]:
    plan = Plan.objects.select_related("current_version").get(code="lockin_monthly")
    assert plan.current_version_id is not None
    price = Price.objects.get(
        plan_version_id=plan.current_version_id,
        currency="LYD",
        status=Price.Status.ACTIVE,
    )
    return plan, price


def test_admin_can_create_discount_25_50_75_and_free_codes_and_students_are_denied() -> None:
    admin_client, _ = _admin_client()
    student_client, _, _ = _student_with_trial(email="denied-student@example.com")
    plan, _ = _monthly_plan_and_price()

    # Non-admin is refused
    denied = student_client.post(
        "/api/v1/operations/admin/lockin-codes",
        {
            "kind": "discount",
            "discount_percent": 25,
            "reason": "Student should not create codes.",
        },
        format="json",
    )
    assert denied.status_code == 403

    # Invalid discount percentage is rejected
    bad_pct = admin_client.post(
        "/api/v1/operations/admin/lockin-codes",
        {
            "kind": "discount",
            "discount_percent": 40,
            "reason": "Invalid discount percentage test.",
        },
        format="json",
    )
    assert bad_pct.status_code == 400

    # Create 25%, 50%, 75% discount codes
    for pct in (25, 50, 75):
        resp = admin_client.post(
            "/api/v1/operations/admin/lockin-codes",
            {
                "kind": "discount",
                "discount_percent": pct,
                "code": f"SAVE{pct}",
                "max_uses": 5,
                "reason": f"Create {pct}% promotional discount code.",
            },
            format="json",
        )
        assert resp.status_code == 201
        created = resp.data["results"][0]
        assert created["code"] == f"SAVE{pct}"
        assert created["discount_percent"] == pct
        assert created["kind"] == "discount"

    # Create bulk free subscription codes with custom duration
    free_resp = admin_client.post(
        "/api/v1/operations/admin/lockin-codes",
        {
            "kind": "free_subscription",
            "plan_id": str(plan.id),
            "duration_days": 45,
            "quantity": 3,
            "max_uses": 1,
            "note": "Top 3 giveaway",
            "reason": "Issue 3 free 45-day subscriptions for winners.",
        },
        format="json",
    )
    assert free_resp.status_code == 201
    assert len(free_resp.data["results"]) == 3
    for item in free_resp.data["results"]:
        assert item["kind"] == "free_subscription"
        assert item["plan_id"] == str(plan.id)
        assert item["duration_days"] == 45
        assert item["code"].startswith("LOCKIN-FREE-")

    # List endpoint returns summary counts
    listing = admin_client.get("/api/v1/operations/admin/lockin-codes")
    assert listing.status_code == 200
    assert listing.data["summary"]["discount"] == 3
    assert listing.data["summary"]["free_subscription"] == 3
    assert AuditRecord.objects.filter(action="lockin_codes_created").count() == 4


def test_discount_code_applies_to_libyana_payment_and_invoice_and_releases_on_reject() -> None:
    admin_client, admin = _admin_client(email="discount-admin@example.com")
    student_client, student, _ = _student_with_trial(email="discount-student@example.com")
    plan, price = _monthly_plan_and_price()

    create_resp = admin_client.post(
        "/api/v1/operations/admin/lockin-codes",
        {
            "kind": "discount",
            "discount_percent": 50,
            "code": "HALF50",
            "max_uses": 1,
            "reason": "Create 50% discount code for checkout test.",
        },
        format="json",
    )
    assert create_resp.status_code == 201

    # Preview returns exact 50% math
    preview = student_client.post(
        "/api/v1/payments/lockin-codes/preview",
        {"code": "half50", "plan_id": str(plan.id)},
        format="json",
    )
    assert preview.status_code == 200
    expected_discount = (price.amount_minor * 50) // 100
    expected_final = price.amount_minor - expected_discount
    assert preview.data["discount_percent"] == 50
    assert preview.data["original_amount_minor"] == price.amount_minor
    assert preview.data["discount_amount_minor"] == expected_discount
    assert preview.data["final_amount_minor"] == expected_final

    # Submit manual Libyana payment with HALF50
    submit_resp = student_client.post(
        "/api/v1/payments/manual-libyana",
        {
            "plan_id": str(plan.id),
            "recharge_codes": ["1234567890123"],
            "lockin_code": "HALF50",
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="discount-attempt-0001",
    )
    assert submit_resp.status_code == 201
    payment_id = submit_resp.data["payment"]["id"]
    payment = Payment.objects.get(id=payment_id)
    assert payment.amount_minor == expected_final
    assert payment.price_snapshot["lockin_code"] == "HALF50"
    assert payment.price_snapshot["discount_percent"] == 50
    assert payment.price_snapshot["discount_amount_minor"] == expected_discount

    code_obj = LockinCode.objects.get(code="HALF50")
    assert code_obj.uses_count == 1

    # Rejecting the payment releases the code so the student can retry
    review_manual_recharge(
        payment_id=payment.id,
        decision="reject",
        actor=admin,
        reason="Card unreadable during manual check.",
        idempotency_key="reject-discount-0001",
    )
    code_obj.refresh_from_db()
    assert code_obj.uses_count == 0
    redemption = LockinCodeRedemption.objects.get(payment=payment)
    assert redemption.status == LockinCodeRedemption.Status.RELEASED

    # Retry with the same code and approve -> invoice records discount_minor
    retry_resp = student_client.post(
        "/api/v1/payments/manual-libyana",
        {
            "plan_id": str(plan.id),
            "recharge_codes": ["9876543210987"],
            "lockin_code": "HALF50",
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="discount-attempt-0002",
    )
    assert retry_resp.status_code == 201
    retry_payment = Payment.objects.get(id=retry_resp.data["payment"]["id"])
    review_manual_recharge(
        payment_id=retry_payment.id,
        decision="approve",
        actor=admin,
        reason="Verified Libyana recharge card.",
        idempotency_key="approve-discount-0002",
    )
    invoice = Invoice.objects.get(payment=retry_payment)
    assert invoice.subtotal_minor == price.amount_minor
    assert invoice.discount_minor == expected_discount
    assert invoice.total_minor == expected_final


def test_free_subscription_code_activates_immediately_and_is_idempotent() -> None:
    admin_client, _ = _admin_client(email="free-admin@example.com")
    student_client, student, _ = _student_with_trial(email="free-student@example.com")
    plan, _ = _monthly_plan_and_price()

    create_resp = admin_client.post(
        "/api/v1/operations/admin/lockin-codes",
        {
            "kind": "free_subscription",
            "plan_id": str(plan.id),
            "duration_days": 60,
            "code": "FREE60DAYS",
            "max_uses": 1,
            "reason": "Grant 60-day free subscription code.",
        },
        format="json",
    )
    assert create_resp.status_code == 201
    code_id = create_resp.data["results"][0]["id"]

    # Preview free code
    preview = student_client.post(
        "/api/v1/payments/lockin-codes/preview",
        {"code": "FREE60DAYS"},
        format="json",
    )
    assert preview.status_code == 200
    assert preview.data["kind"] == "free_subscription"
    assert preview.data["duration_days"] == 60

    # Redeem free code
    before = timezone.now()
    redeem = student_client.post(
        "/api/v1/payments/lockin-codes/redeem",
        {"code": "FREE60DAYS"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="free-redeem-key-0001",
    )
    assert redeem.status_code == 201
    assert redeem.data["subscription"]["status"] == Subscription.Status.ACTIVE
    assert (
        redeem.data["subscription"]["payment_verification"]
        == Subscription.PaymentVerification.VERIFIED
    )

    sub = Subscription.objects.get(id=redeem.data["subscription"]["id"])
    assert sub.current_period_ends_at is not None
    assert timedelta(days=59) <= (sub.current_period_ends_at - before) <= timedelta(days=61)
    assert entitlement_decision(user=student, entitlement_code="content.premium").allowed is True

    # Idempotent replay returns 200 and does not double-count or double-extend
    replay = student_client.post(
        "/api/v1/payments/lockin-codes/redeem",
        {"code": "FREE60DAYS"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="free-redeem-key-0001",
    )
    assert replay.status_code == 200
    code_obj = LockinCode.objects.get(id=code_id)
    assert code_obj.uses_count == 1

    # Second student cannot use exhausted code
    other_client, _, _ = _student_with_trial(email="other-student@example.com")
    exhausted = other_client.post(
        "/api/v1/payments/lockin-codes/redeem",
        {"code": "FREE60DAYS"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="free-redeem-key-0002",
    )
    assert exhausted.status_code == 400

    # Student wallet history shows their redeemed code
    mine = student_client.get("/api/v1/payments/lockin-codes/mine")
    assert mine.status_code == 200
    assert len(mine.data["results"]) == 1
    assert mine.data["results"][0]["code"] == "FREE60DAYS"

    # Admin detail shows redemption and disable/enable works
    detail = admin_client.get(f"/api/v1/operations/admin/lockin-codes/{code_id}")
    assert detail.status_code == 200
    assert len(detail.data["redemptions"]) == 1
    assert detail.data["redemptions"][0]["user"]["email"] == "free-student@example.com"

    disable = admin_client.post(
        f"/api/v1/operations/admin/lockin-codes/{code_id}/actions",
        {"action": "disable", "reason": "Archive used promotional code."},
        format="json",
    )
    assert disable.status_code == 200
    assert disable.data["status"] == LockinCode.Status.DISABLED
