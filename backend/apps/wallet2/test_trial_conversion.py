from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from typing import Any
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.db import close_old_connections, connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if apps.is_installed("apps.wallet2"):
    from apps.entitlements.models import (
        EntitlementDefinition,
        EntitlementGrant,
        PlanEntitlementRule,
    )
    from apps.entitlements.services import entitlement_decision
    from apps.invoices.models import Invoice
    from apps.payments.models import Payment
    from apps.product_catalog.models import Plan, PlanVersion
    from apps.refunds.policy import activation_at
    from apps.subscriptions.models import Subscription
    from apps.subscriptions.services import create_trial_for_user, refresh_subscription

    from .checkout import CheckoutResult, purchase_subscription
    from .models import JournalEntry, LedgerAccount, Wallet
    from .quotes import checkout_quotes
    from .services import WalletUnavailable

SETTINGS: dict[str, Any] = {
    **ACCOUNTING_SETTINGS,
    "WALLET2_STUDENT_API_ENABLED": True,
    "WALLET2_TRIAL_CONVERSION_ENABLED": True,
    "WALLET2_INSTALLMENTS_ENABLED": True,
}


class ConversionFixture(AccountingFixture):
    def setUp(self) -> None:
        self.create_records()
        for code, kind in (
            ("bank_clearing", "asset"),
            ("paid_wallet", "liability"),
            ("deferred_subscription", "liability"),
        ):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})
        self.fund_from_bank()

    def convert(self, trial: Subscription, **overrides: Any) -> CheckoutResult:
        return purchase_subscription(
            **{
                "authenticated_user_id": self.student.pk,
                "plan_id": self.plan.pk,
                "quoted_price_id": self.price.pk,
                "quoted_millimes": 25000,
                "idempotency_key": "trial-wallet-conversion-once",
                "trial_subscription_id": trial.pk,
                "expected_revision": trial.revision,
                **overrides,
            }
        )


@skipUnless(POSTGRES_WALLET, "Requires isolated wallet PostgreSQL migrations")
@override_settings(**SETTINGS)
class WalletTrialConversionTests(ConversionFixture, TestCase):
    def setUp(self) -> None:
        super().setUp()
        version = self.price.plan_version
        version.terms = {"questions_only": True}
        version.save(update_fields=["terms"])
        question = EntitlementDefinition.objects.get(code="questions.access")
        PlanEntitlementRule.objects.create(plan_version=version, entitlement=question)
        self.price.first_subscription_only = True
        self.price.save(update_fields=["first_subscription_only"])

    def test_api_uses_first_offer_and_preserves_original_trial_until_paid_segment(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        if trial.trial_ends_at is None:
            self.fail("Expected trial_ends_at to be set.")
        self.assertTrue(
            entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
        )
        client = APIClient()
        client.force_authenticate(self.student)
        response = client.get("/api/v1/wallet-pilot")
        offer = next(
            row
            for row in response.json()["checkout_quotes"]
            if row["price_id"] == str(self.price.pk)
        )
        self.assertEqual(offer["mode"], "trial_conversion")
        self.assertEqual(offer["paid_starts_at"], trial.trial_ends_at.isoformat())
        body = {
            field: offer[field]
            for field in (
                "subscription_id",
                "expected_revision",
                "plan_id",
                "price_id",
                "amount_millimes",
            )
        }
        body["action"] = offer["mode"]
        key = "trial-wallet-api-replay-test"
        response = client.post(
            "/api/v1/wallet-pilot", body, format="json", HTTP_IDEMPOTENCY_KEY=key
        )
        self.assertIn(response.status_code, (200, 201))
        self.assertEqual(response.json()["subscription_id"], str(trial.pk))
        history = client.get(
            "/api/v1/wallet-pilot/operation?kind=payment", HTTP_IDEMPOTENCY_KEY=key
        )
        self.assertEqual(response.json()["payment_id"], history.json()["payment_id"])
        retry = client.post("/api/v1/wallet-pilot", body, format="json", HTTP_IDEMPOTENCY_KEY=key)
        self.assertEqual(retry.json()["payment_id"], response.json()["payment_id"])
        payment = Payment.objects.get(pk=response.json()["payment_id"])
        trial.refresh_from_db()
        self.assertEqual(trial.status, "active")
        self.assertEqual(trial.plan_version_id, self.price.plan_version_id)
        self.assertEqual(trial.trial_ends_at, activation_at(payment))
        self.assertEqual(payment.invoice.period_started_at, trial.trial_ends_at)
        self.assertEqual(self.balances()["paid_wallet"], 25000)
        self.assertEqual(self.balances()["deferred_subscription"], 25000)
        self.assertTrue(
            entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
        )
        self.assertFalse(
            entitlement_decision(
                user=self.student,
                entitlement_code="content.premium",
                at=trial.trial_ends_at,
            ).allowed
        )
        self.assertTrue(
            entitlement_decision(
                user=self.student,
                entitlement_code="questions.access",
                at=trial.trial_ends_at,
            ).allowed
        )

    def test_disabled_and_stale_quotes_do_not_charge_or_activate(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        with override_settings(WALLET2_TRIAL_CONVERSION_ENABLED=False):
            self.assertEqual(checkout_quotes(self.student, self.account), [])
            with self.assertRaises(WalletUnavailable):
                self.convert(trial)
        with self.assertRaises(WalletUnavailable):
            self.convert(trial, expected_revision=trial.revision + 1)
        with self.assertRaises(WalletUnavailable):
            self.convert(trial, trial_subscription_id=uuid4())
        with self.assertRaises(WalletUnavailable):
            self.convert(trial, quoted_millimes=25001)
        self.assertFalse(Payment.objects.filter(subscription=trial).exists())
        self.assertEqual(self.balances()["paid_wallet"], 50000)

    def test_failed_invoice_and_grant_projection_roll_back_original_trial(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        for target in (
            "apps.wallet2.checkout.issue_paid_invoice",
            "apps.entitlements.services.sync_subscription_entitlements",
        ):
            with patch(target, side_effect=RuntimeError), self.assertRaises(RuntimeError):
                self.convert(trial)
            self.assertEqual(Subscription.objects.get(pk=trial.pk).status, "trialing")
            self.assertTrue(
                entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
            )
            self.assertEqual(self.balances()["paid_wallet"], 50000)
            self.assertFalse(Invoice.objects.filter(subscription=trial).exists())
        self.assertTrue(self.convert(trial).created)

    def test_expired_trial_conversion_starts_at_payment_without_extra_trial(self) -> None:
        trial, _ = create_trial_for_user(
            user=self.student, started_at=timezone.now() - timedelta(days=9)
        )
        trial = refresh_subscription(subscription=trial)
        self.assertEqual(trial.status, "expired")
        result = self.convert(trial)
        payment = Payment.objects.get(pk=result.payment_id)
        self.assertEqual(payment.invoice.period_started_at, payment.succeeded_at)
        self.assertEqual(result.subscription_id, trial.pk)
        self.assertFalse(
            EntitlementGrant.objects.filter(
                source_type="trial_remainder", source_id=trial.pk
            ).exists()
        )

    def test_refund_before_paid_start_restores_only_original_trial(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        result = self.convert(trial)
        claim = self.approve_wallet_claim(result.payment_id)
        self.assertEqual(Subscription.objects.get(pk=trial.pk).status, "active")
        entry = self.settle_wallet_claim(claim)
        self.assertEqual(self.settle_wallet_claim(claim).pk, entry.pk)
        restored = Subscription.objects.get(pk=trial.pk)
        self.assertEqual(restored.status, "trialing")
        self.assertEqual(restored.plan_version_id, trial.plan_version_id)
        self.assertEqual(restored.current_period_ends_at, trial.trial_ends_at)
        self.assertIsNone(restored.last_payment_at)
        self.assertTrue(
            entitlement_decision(user=self.student, entitlement_code="content.premium").allowed
        )
        self.assertFalse(
            entitlement_decision(
                user=self.student,
                entitlement_code="content.premium",
                at=trial.trial_ends_at,
            ).allowed
        )
        self.assertEqual(self.balances()["paid_wallet"], 50000)

    def test_refund_after_trial_end_does_not_restart_it(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        if trial.trial_ends_at is None:
            self.fail("Expected trial_ends_at to be set.")
        result = self.convert(trial)
        after_end = trial.trial_ends_at + timedelta(seconds=1)
        with patch("django.utils.timezone.now", return_value=after_end):
            self.settle_wallet_claim(self.approve_wallet_claim(result.payment_id))
            self.assertFalse(
                entitlement_decision(
                    user=self.student,
                    entitlement_code="content.premium",
                ).allowed
            )
        restored = Subscription.objects.get(pk=trial.pk)
        self.assertEqual(restored.status, "expired")
        self.assertEqual(restored.trial_ends_at, trial.trial_ends_at)
        self.assertEqual(self.balances()["paid_wallet"], 50000)

    def test_installment_conversion_and_refund_cancel_remaining_schedule(self) -> None:
        trial, _ = create_trial_for_user(user=self.student)
        version = self.price.plan_version
        version.terms = {"fixed_period_ends_at": (timezone.now() + timedelta(days=120)).isoformat()}
        version.save(update_fields=["terms"])
        self.price.installment_amounts_minor = [10000, 15000]
        self.price.save(update_fields=["installment_amounts_minor"])
        offer = next(
            row
            for row in checkout_quotes(self.student, self.account)
            if row.get("price_id") == str(self.price.pk) and row["mode"] == "trial_installments"
        )
        result = self.convert(
            trial,
            quoted_millimes=int(offer["amount_millimes"]),
            pay_in_installments=True,
            expected_schedule_millimes=offer["schedule_millimes"],
        )
        payment = Payment.objects.get(pk=result.payment_id)
        self.assertEqual(payment.invoice.period_started_at, trial.trial_ends_at)
        agreement = payment.installment_agreement
        if agreement is None:
            self.fail("Expected installment agreement to be created.")
        self.assertEqual(agreement.total_amount_minor, 25000)
        self.assertEqual(payment.amount_minor, 10000)
        self.settle_wallet_claim(self.approve_wallet_claim(payment.pk))
        self.assertEqual(Subscription.objects.get(pk=trial.pk).status, "trialing")
        updated_agreement = Payment.objects.get(pk=payment.pk).installment_agreement
        if updated_agreement is None:
            self.fail("Expected installment agreement to exist.")
        self.assertEqual(updated_agreement.status, "cancelled")
        self.assertEqual(self.balances()["paid_wallet"], 50000)


@skipUnless(POSTGRES_WALLET, "Requires isolated wallet PostgreSQL migrations")
@override_settings(**SETTINGS)
class ConcurrentTrialConversionTests(ConversionFixture, TransactionTestCase):
    def test_different_requests_race_for_one_trial(self) -> None:
        trial_plan = Plan.objects.create(
            product=self.plan.product,
            code="wallet-trial-concurrency",
            status="active",
        )
        trial_plan.current_version = PlanVersion.objects.create(
            plan=trial_plan,
            version=1,
            title="Trial",
            trial_days=7,
            published_at=timezone.now(),
        )
        trial_plan.save(update_fields=("current_version",))
        self.enterContext(override_settings(DEFAULT_TRIAL_PLAN_CODE=trial_plan.code))
        trial, _ = create_trial_for_user(user=self.student)
        both = Barrier(2)

        def attempt(key: str) -> bool:
            close_old_connections()
            try:
                both.wait(timeout=8)
                return self.convert(trial, idempotency_key=key).created
            except WalletUnavailable:
                return False
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as workers:
            requests = [
                workers.submit(attempt, key) for key in ("trial-race-one", "trial-race-two")
            ]
            self.assertCountEqual(
                [request.result(timeout=15) for request in requests], [True, False]
            )
        self.assertEqual(Payment.objects.filter(subscription=trial).count(), 1)
        self.assertEqual(JournalEntry.objects.filter(kind="purchase").count(), 1)
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 25000)
