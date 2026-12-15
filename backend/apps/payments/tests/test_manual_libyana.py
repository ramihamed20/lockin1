import base64
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.admin_control.selectors import operational_analytics
from apps.admin_control.services import manage_subscription
from apps.audit.models import AuditRecord
from apps.entitlements.services import entitlement_decision
from apps.notifications.models import Notification
from apps.payments.models import ManualRechargeSubmission, Payment
from apps.product_catalog.models import Plan, Price
from apps.refunds.models import Refund
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user, refresh_subscription

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("legacy_duration_prices")]


@pytest.fixture(autouse=True)
def manual_payment_settings(settings):  # type: ignore[no-untyped-def]
    settings.PAYMENT_CODE_ENCRYPTION_KEY = base64.urlsafe_b64encode(b"a" * 32).decode()
    settings.TELEGRAM_BOT_TOKEN = ""
    settings.TELEGRAM_PAYMENT_CHAT_ID = ""


def _trial_user(*, email: str = "libyana@example.com"):
    username = email.split("@", maxsplit=1)[0].replace("-", "_")[:30]
    user = create_user(email=email, username=username)
    subscription, created = create_trial_for_user(user=user, source_reference="test")
    assert created is True
    return user, subscription


def _monthly_plan_and_price() -> tuple[Plan, Price]:
    plan = Plan.objects.select_related("current_version").get(code="lockin_monthly")
    assert plan.current_version_id is not None
    price = Price.objects.get(
        plan_version_id=plan.current_version_id,
        currency="LYD",
        status=Price.Status.ACTIVE,
    )
    return plan, price


def _submit(client: APIClient, *, plan: Plan, code: str, key: str, second_code: str = ""):
    return client.post(
        "/api/v1/payments/manual-libyana",
        {
            "plan_id": str(plan.id),
            "recharge_codes": [code, *([second_code] if second_code else [])],
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY=key,
    )


def test_new_user_receives_exactly_one_seven_day_trial() -> None:
    user, first = _trial_user(email="single-trial@example.com")
    second, created = create_trial_for_user(user=user, source_reference="oauth-reconnect")

    assert first.trial_ends_at - first.trial_started_at == timedelta(days=7)
    assert second.id == first.id
    assert created is False
    assert Subscription.objects.filter(account__primary_user=user).count() == 1


def test_recharge_pause_preserves_review_and_retry(settings):
    user, _ = _trial_user(email="recharge-pause@example.com")
    new_user, _ = _trial_user(email="recharge-paused-new@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)
    code = "5634567890123"
    key = "manual-recharge-pause-test"
    started = _submit(client, plan=plan, code=code, key=key)
    assert started.status_code == 201
    payment_id = started.json()["payment"]["id"]

    settings.LEGACY_RECHARGE_NEW_PURCHASES_PAUSED = True
    replay = _submit(client, plan=plan, code=code, key=key)
    assert replay.status_code == 200
    assert replay.json()["payment"]["id"] == payment_id
    client.force_authenticate(new_user)
    paused = _submit(client, plan=plan, code="6634567890123", key="manual-recharge-paused-new")
    assert paused.status_code == 400
    assert "temporarily unavailable" in str(paused.json())

    from apps.payments.manual_services import review_manual_recharge

    admin = create_user(email="recharge-pause-admin@example.com", is_superuser=True)
    review_manual_recharge(
        payment_id=payment_id,
        actor=admin,
        decision="approve",
        reason="Verified synthetic recharge",
        idempotency_key="manual-recharge-pause-review",
    )
    assert Payment.objects.get(pk=payment_id).status == Payment.Status.SUCCEEDED
    settings.LEGACY_RECHARGE_NEW_PURCHASES_PAUSED = False
    resumed = _submit(client, plan=plan, code="6634567890123", key="manual-recharge-paused-new")
    assert resumed.status_code == 201


def test_submission_uses_server_plan_terms_and_grants_provisional_access() -> None:
    user, trial = _trial_user()
    plan, price = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)

    tampered = client.post(
        "/api/v1/payments/manual-libyana",
        {
            "plan_id": str(plan.id),
            "recharge_codes": ["1234567890123"],
            "price": 1,
            "duration": 999,
            "status": "active",
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-tamper-attempt-001",
    )
    response = _submit(
        client,
        plan=plan,
        code="1234567890123",
        key="manual-payment-submit-001",
    )

    assert tampered.status_code == 400
    assert response.status_code == 201
    payment = Payment.objects.get(id=response.json()["payment"]["id"])
    submission = payment.manual_submission
    trial.refresh_from_db()
    assert payment.amount_minor == price.amount_minor
    assert payment.currency == price.currency
    assert submission.status == ManualRechargeSubmission.Status.PENDING
    assert "1234567890123" not in submission.recharge_code_ciphertext
    assert trial.status == Subscription.Status.ACTIVE
    assert trial.payment_verification == Subscription.PaymentVerification.PROVISIONAL
    assert trial.current_period_ends_at == trial.trial_ends_at + timedelta(days=30)
    assert response.json()["subscription"]["status"] == Subscription.Status.ACTIVE
    assert response.json()["subscription"]["payment_verification"] == "provisional"
    assert response.json()["subscription"]["expires_at"] == (
        trial.current_period_ends_at.isoformat().replace("+00:00", "Z")
    )
    assert "recharge_code" not in response.json()["submission"]
    assert AuditRecord.objects.filter(action="payment_submitted").exists()


def test_manual_recharge_submission_requires_csrf_for_session_authentication() -> None:
    user, _ = _trial_user(email="csrf-payment@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)

    response = _submit(
        client,
        plan=plan,
        code="2222333344445",
        key="manual-csrf-rejected-001",
    )

    assert response.status_code == 403
    assert not ManualRechargeSubmission.objects.filter(user=user).exists()


def test_a_card_number_seen_before_is_recorded_rather_than_refused() -> None:
    """Approval is a person's decision, so a repeat reaches that person.

    The digest used to be globally unique, which meant the first submission of a
    card number consumed it permanently -- a card rejected in error could never
    be re-sent. The repeat is now accepted, kept as its own auditable attempt,
    and counted for the reviewer.
    """

    first_user, _ = _trial_user(email="first-card@example.com")
    second_user, _ = _trial_user(email="second-card@example.com")
    plan, _ = _monthly_plan_and_price()
    first_client = APIClient()
    first_client.force_authenticate(first_user)
    second_client = APIClient()
    second_client.force_authenticate(second_user)

    assert (
        _submit(
            first_client,
            plan=plan,
            code="5555444433335",
            key="manual-duplicate-first-001",
        ).status_code
        == 201
    )
    repeat = _submit(
        second_client,
        plan=plan,
        code="5555444433335",
        key="manual-duplicate-second-001",
    )

    assert repeat.status_code == 201
    assert ManualRechargeSubmission.objects.count() == 2
    # Both attempts survive as evidence, and neither was auto-approved.
    assert set(ManualRechargeSubmission.objects.values_list("status", flat=True)) == {
        ManualRechargeSubmission.Status.PENDING
    }


def test_the_same_card_can_be_resubmitted_after_a_rejection() -> None:
    """The case the old rule made impossible: a mistaken rejection.

    A user whose valid card was rejected in error may send it again; nothing in
    the schema stands in the way, and the reviewer decides again.
    """

    user, _ = _trial_user(email="resubmit-card@example.com")
    admin = create_user(email="resubmit-admin@example.com", is_superuser=True, is_staff=True)
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)
    admin_client = APIClient()
    admin_client.force_authenticate(admin)

    first = _submit(client, plan=plan, code="1234512345123", key="manual-resubmit-001")
    assert first.status_code == 201
    payment_id = first.json()["payment"]["id"]
    rejected = admin_client.post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": "reject", "reason": "Rejected by mistake during review"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-resubmit-review-001",
    )
    assert rejected.status_code == 200

    again = _submit(client, plan=plan, code="1234512345123", key="manual-resubmit-002")

    assert again.status_code == 201
    assert ManualRechargeSubmission.objects.filter(user=user).count() == 2


def test_one_idempotency_key_still_produces_one_submission() -> None:
    """Allowing a repeat card must not weaken transport-retry protection.

    Same key means the same logical attempt, so the replay returns the original
    rows rather than creating a second payment.
    """

    user, _ = _trial_user(email="replayed-card@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)

    first = _submit(client, plan=plan, code="7777888899990", key="manual-replay-0001")
    replay = _submit(client, plan=plan, code="7777888899990", key="manual-replay-0001")

    assert first.status_code == 201
    assert replay.status_code == 200
    assert first.json()["payment"]["id"] == replay.json()["payment"]["id"]
    assert ManualRechargeSubmission.objects.filter(user=user).count() == 1
    assert Payment.objects.filter(account__primary_user=user).count() == 1


def test_the_reviewer_is_told_how_often_a_card_was_seen_before() -> None:
    first_user, _ = _trial_user(email="repeat-context-a@example.com")
    second_user, _ = _trial_user(email="repeat-context-b@example.com")
    admin = create_user(email="repeat-context-admin@example.com", is_superuser=True, is_staff=True)
    plan, _ = _monthly_plan_and_price()
    for user, key in ((first_user, "manual-context-001"), (second_user, "manual-context-002")):
        client = APIClient()
        client.force_authenticate(user)
        assert _submit(client, plan=plan, code="2468013579246", key=key).status_code == 201

    admin_client = APIClient()
    admin_client.force_authenticate(admin)
    second_payment = Payment.objects.get(account__primary_user=second_user)
    detail = admin_client.get(f"/api/v1/operations/admin/purchases/{second_payment.id}")

    assert detail.status_code == 200
    assert detail.json()["manual_submission"]["repeat_submission_count"] == 1


def test_the_same_card_cannot_fill_both_slots_of_one_submission() -> None:
    """Two cards means two cards; the same number twice would double-count it."""

    user, _ = _trial_user(email="same-card-twice@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)

    response = _submit(
        client,
        plan=plan,
        code="3333222211110",
        second_code="3333222211110",
        key="manual-same-twice-001",
    )

    assert response.status_code == 400
    assert not ManualRechargeSubmission.objects.filter(user=user).exists()


def test_only_admin_can_review_and_approval_is_idempotent() -> None:
    user, subscription = _trial_user(email="approval-user@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)
    submitted = _submit(
        client,
        plan=plan,
        code="9876543210123",
        key="manual-approval-submit-001",
    )
    payment_id = submitted.json()["payment"]["id"]
    expected_end = Subscription.objects.get(id=subscription.id).current_period_ends_at
    today = timezone.now().date()
    revenue_before = operational_analytics(start=today, end=today)["revenue"]
    gross_before = revenue_before["gross_minor"]
    refunds_before = revenue_before["refund_total_minor"]

    denied = client.post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": "approve", "reason": "Card is valid"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-review-denied-001",
    )
    assert denied.status_code == 403

    admin = create_user(
        email="payment-admin@example.com",
        username="payment_admin",
        is_staff=True,
        is_superuser=True,
    )
    admin_client = APIClient()
    admin_client.force_authenticate(admin)
    pending_list = admin_client.get("/api/v1/operations/admin/purchases?manual_status=pending")
    pending_detail = admin_client.get(f"/api/v1/operations/admin/purchases/{payment_id}")
    assert pending_list.status_code == 200
    assert pending_detail.status_code == 200
    assert pending_detail.json()["manual_submission"]["recharge_code"] == "9876543210123"
    first = admin_client.post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": "approve", "reason": "Card value verified"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-review-approve-001",
    )
    repeated = admin_client.post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": "approve", "reason": "Repeated safe request"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-review-approve-002",
    )

    assert first.status_code == 200
    assert repeated.status_code == 200
    subscription.refresh_from_db()
    submission = ManualRechargeSubmission.objects.get(payment_id=payment_id)
    assert subscription.payment_verification == Subscription.PaymentVerification.VERIFIED
    assert subscription.current_period_ends_at == expected_end
    assert submission.recharge_code_ciphertext == ""
    reviewed_detail = admin_client.get(f"/api/v1/operations/admin/purchases/{payment_id}")
    assert reviewed_detail.json()["manual_submission"]["recharge_code"] == "********0123"
    assert AuditRecord.objects.filter(action="payment_approved").count() == 1
    payment = Payment.objects.get(id=payment_id)
    revenue = operational_analytics(start=today, end=today)["revenue"]
    assert revenue["gross_minor"] == gross_before + payment.amount_minor
    assert revenue["paying_users"] == 1
    manage_subscription(
        subscription_id=subscription.id,
        action="cancel_now",
        actor=admin,
        reason="Cancel approved website payment subscription immediately.",
        idempotency_key="website-approved-cancel-001",
        source="test",
    )
    subscription.refresh_from_db()
    payment.refresh_from_db()
    assert subscription.status == Subscription.Status.CANCELLED
    assert payment.status == Payment.Status.SUCCEEDED
    assert ManualRechargeSubmission.objects.get(payment=payment).status == "approved"
    assert entitlement_decision(user=user, entitlement_code="content.premium").allowed is False
    refunded_at = timezone.now()
    payment.status = Payment.Status.REFUNDED
    payment.refunded_amount_minor = payment.amount_minor
    payment.save(update_fields=("status", "refunded_amount_minor", "updated_at"))
    Refund.objects.create(
        payment=payment,
        requested_by=admin,
        amount_minor=payment.amount_minor,
        currency=payment.currency,
        currency_exponent=payment.currency_exponent,
        status=Refund.Status.SUCCEEDED,
        reason="Accounting reporting regression coverage.",
        idempotency_key="manual-approved-refund-001",
        requested_at=refunded_at,
        succeeded_at=refunded_at,
    )
    refunded_revenue = operational_analytics(start=today, end=today)["revenue"]
    assert refunded_revenue["gross_minor"] == gross_before + payment.amount_minor
    assert refunded_revenue["refund_total_minor"] == refunds_before + payment.amount_minor
    assert refunded_revenue["net_minor"] == (
        refunded_revenue["gross_minor"] - refunded_revenue["refund_total_minor"]
    )


def test_rejection_revokes_only_provisional_access_and_keeps_account_data() -> None:
    user, subscription = _trial_user(email="rejection-user@example.com")
    user.full_name = "Saved Study Owner"
    user.save(update_fields=("full_name", "updated_at"))
    # Relative to the real clock, which the trial above was created on.
    now = timezone.now().replace(microsecond=0) + timedelta(days=1)
    subscription.status = Subscription.Status.EXPIRED
    subscription.trial_started_at = None
    subscription.trial_ends_at = None
    subscription.current_period_started_at = now - timedelta(days=31)
    subscription.current_period_ends_at = now - timedelta(days=1)
    subscription.ended_at = now - timedelta(days=1)
    subscription.save()
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)
    with patch("apps.payments.manual_services.timezone.now", return_value=now):
        response = _submit(
            client,
            plan=plan,
            code="1111222233334",
            key="manual-rejection-submit-001",
        )
    payment_id = response.json()["payment"]["id"]
    admin = create_user(
        email="rejection-admin@example.com",
        username="rejection_admin",
        is_staff=True,
        is_superuser=True,
    )
    admin_client = APIClient()
    admin_client.force_authenticate(admin)
    today = timezone.now().date()
    gross_before = operational_analytics(start=today, end=today)["revenue"]["gross_minor"]
    rejected = admin_client.post(
        f"/api/v1/operations/admin/purchases/{payment_id}/manual-review",
        {"decision": "reject", "reason": "Recharge code invalid"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="manual-review-reject-001",
    )

    assert rejected.status_code == 200
    subscription.refresh_from_db()
    user.refresh_from_db()
    assert subscription.status == Subscription.Status.EXPIRED
    assert subscription.payment_verification == Subscription.PaymentVerification.VERIFIED
    assert user.full_name == "Saved Study Owner"
    assert user.__class__.objects.filter(id=user.id).exists()
    assert AuditRecord.objects.filter(action="payment_rejected").exists()
    assert operational_analytics(start=today, end=today)["revenue"]["gross_minor"] == gross_before


def test_grace_renewal_remains_anchored_to_original_expiration() -> None:
    user, subscription = _trial_user(email="grace-renewal@example.com")
    plan, _ = _monthly_plan_and_price()
    expiration = datetime(2026, 9, 1, 12, tzinfo=UTC)
    renewed_at = datetime(2026, 9, 8, 9, tzinfo=UTC)
    subscription.status = Subscription.Status.GRACE
    subscription.current_period_started_at = expiration - timedelta(days=30)
    subscription.current_period_ends_at = expiration
    subscription.grace_ends_at = expiration + timedelta(days=7)
    subscription.trial_started_at = None
    subscription.trial_ends_at = None
    subscription.save()
    client = APIClient()
    client.force_authenticate(user)
    with patch("apps.payments.manual_services.timezone.now", return_value=renewed_at):
        response = _submit(
            client,
            plan=plan,
            code="7777888899990",
            key="manual-grace-renewal-001",
        )

    assert response.status_code == 201
    subscription.refresh_from_db()
    assert subscription.current_period_ends_at == datetime(2026, 10, 1, 12, tzinfo=UTC)


def test_lifecycle_reminders_grace_and_expiration_are_server_driven() -> None:
    user, subscription = _trial_user(email="lifecycle@example.com")
    plan, _ = _monthly_plan_and_price()
    version = plan.current_version
    assert version is not None
    now = timezone.now().replace(microsecond=0)
    subscription.plan_version = version
    subscription.status = Subscription.Status.ACTIVE
    subscription.trial_started_at = None
    subscription.trial_ends_at = None
    subscription.current_period_started_at = now - timedelta(days=23)
    subscription.current_period_ends_at = now + timedelta(days=7)
    subscription.grace_ends_at = now + timedelta(days=14)
    subscription.save()

    with patch(
        "apps.subscriptions.management.commands.process_subscription_lifecycle.timezone.now",
        return_value=now,
    ):
        call_command("process_subscription_lifecycle")
        call_command("process_subscription_lifecycle")
    assert (
        Notification.objects.filter(
            recipient=user,
            template_key="billing.expiry.7_days",
        ).count()
        == 1
    )

    subscription.refresh_from_db()
    assert subscription.current_period_ends_at is not None
    grace = refresh_subscription(subscription=subscription, now=subscription.current_period_ends_at)
    assert grace.status == Subscription.Status.GRACE
    assert grace.grace_ends_at - grace.current_period_ends_at == timedelta(days=7)
    expired = refresh_subscription(subscription=grace, now=grace.grace_ends_at)
    assert expired.status == Subscription.Status.EXPIRED
    assert user.__class__.objects.filter(id=user.id).exists()


def test_overview_counts_recharge_cards_waiting_for_review() -> None:
    from apps.administration.selectors import overview_dashboard
    from apps.education.tests.helpers import create_admin

    admin = create_admin(email="overview-queue-admin@example.com")
    assert overview_dashboard(user=admin, days=7)["queues"]["pending_payment_reviews"] == 0

    user, _ = _trial_user(email="overview-queue@example.com")
    plan, _ = _monthly_plan_and_price()
    client = APIClient()
    client.force_authenticate(user)
    response = _submit(client, plan=plan, code="9876598765987", key="overview-queue-key-1")
    assert response.status_code in {200, 201}, response.content

    pending = ManualRechargeSubmission.objects.filter(
        status=ManualRechargeSubmission.Status.PENDING
    ).count()
    assert pending == 1
    assert overview_dashboard(user=admin, days=7)["queues"]["pending_payment_reviews"] == 1
