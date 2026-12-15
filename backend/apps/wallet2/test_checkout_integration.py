"""Database integration cases for the isolated wallet checkout."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import User

if apps.is_installed("apps.wallet2"):
    from django.conf import settings

    from apps.education.models import StudentCohort
    from apps.invoices.models import Invoice
    from apps.payments.models import Payment
    from apps.payments.services import apply_provider_payment_state, apply_successful_refund
    from apps.product_catalog.models import Plan, PlanVersion, Price, Product
    from apps.provider_integrations.services import create_checkout_session, create_refund_request
    from apps.refunds.claim_services import create_claim, review_claim
    from apps.refunds.models import Refund, RefundClaim
    from apps.subscriptions.models import Subscription, SubscriptionAccount

    from .checkout import CheckoutResult, purchase_subscription
    from .installment_checkout import pay_next_installment
    from .models import Wallet, WalletEntry
    from .quotes import checkout_quotes
    from .refunds import complete_wallet_refund, consent_to_wallet_refund
    from .services import WalletUnavailable


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_CHECKOUT_ENABLED=True)
class WalletCheckoutIntegrationTests(TestCase):
    def setUp(self) -> None:
        now = timezone.now()
        self.user = get_user_model().objects.create_user(
            email="wallet-checkout@example.test",
            full_name="Wallet test",
            email_verified_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
            policy_accepted_at=now,
        )
        self.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": self.user.full_name},
        )
        # Synthetic funded balance, not an example of a real top-up path.
        self.wallet = Wallet.objects.create(account=self.account, balance_millimes=50000)
        WalletEntry.objects.create(
            wallet=self.wallet,
            direction=WalletEntry.Direction.CREDIT,
            source=WalletEntry.Source.TRANSFER,
            source_reference="synthetic-checkout-fixture",
            amount_millimes=50000,
            balance_after_millimes=50000,
        )
        product = Product.objects.create(
            code="wallet-fixture", title="Test", status=Product.Status.ACTIVE
        )
        self.plan = Plan.objects.create(
            product=product, code="wallet-fixture-plan", status=Plan.Status.ACTIVE
        )
        version = PlanVersion.objects.create(
            plan=self.plan, version=1, title="Test plan", published_at=now
        )
        self.plan.current_version = version
        self.plan.save(update_fields=["current_version"])
        self.price = Price.objects.create(
            plan_version=version,
            code="wallet-fixture-price",
            amount_minor=25000,
            currency="LYD",
            currency_exponent=3,
            interval=Price.Interval.MONTH,
            status=Price.Status.ACTIVE,
            published_at=now,
        )
        # This fixture exercises checkout, not the separate entitlement free-access policy.
        guard = patch("apps.wallet2.checkout.free_access_ends_at", return_value=None)
        guard.start()
        self.addCleanup(guard.stop)

    def buy(self, key: str = "checkout-test-001", amount: int = 25000) -> CheckoutResult:
        return purchase_subscription(
            authenticated_user_id=self.user.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=amount,
            idempotency_key=key,
        )

    def test_purchase_and_replay(self) -> None:
        result = self.buy()
        replay = self.buy()
        self.assertTrue(result.created)
        self.assertFalse(replay.created)
        self.assertEqual(result.payment_id, replay.payment_id)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 25000)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)
        self.assertEqual(Payment.objects.get(pk=result.payment_id).method, Payment.Method.WALLET)
        self.assertEqual(
            Subscription.objects.get(pk=result.subscription_id).status, Subscription.Status.ACTIVE
        )
        self.assertTrue(
            Invoice.objects.filter(pk=result.invoice_id, payment_id=result.payment_id).exists()
        )

    def test_insufficient_funds(self) -> None:
        self.price.amount_minor = 60000
        self.price.save(update_fields=["amount_minor"])
        with self.assertRaises(ValueError):
            self.buy(amount=60000)
        self.assert_unchanged()

    def test_invoice_failure_rolls_back(self) -> None:
        with (
            patch(
                "apps.wallet2.checkout.issue_paid_invoice",
                side_effect=RuntimeError("synthetic failure"),
            ),
            self.assertRaises(RuntimeError),
        ):
            self.buy()
        self.assert_unchanged()

    def test_changed_quote_rejected(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.buy(amount=24000)
        self.assert_unchanged()

    def test_conflicting_replay(self) -> None:
        self.buy()
        with self.assertRaises(WalletUnavailable):
            self.buy(amount=24000)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)

    @override_settings(WALLET2_CHECKOUT_ENABLED=False)
    def test_flag_off(self) -> None:
        with self.assertRaises(WalletUnavailable):
            self.buy()
        self.assert_unchanged()

    def test_wallet_payment_cannot_use_legacy_provider_or_refund(self) -> None:
        result = self.buy()
        payment = Payment.objects.get(pk=result.payment_id)
        with self.assertRaises(ValueError):
            create_checkout_session(payment=payment)
        with self.assertRaises(ValueError):
            create_refund_request(refund=cast(Any, SimpleNamespace(payment=payment)))
        with self.assertRaises(ValueError):
            apply_successful_refund(payment_id=payment.pk, amount_minor=1000, refund_id=uuid4())
        with self.assertRaises(ValueError):
            apply_provider_payment_state(
                payment_id=payment.pk,
                to_status=Payment.Status.FAILED,
                amount_minor=payment.amount_minor,
                currency=payment.currency,
                effective_at=timezone.now(),
                provider_event_id=uuid4(),
            )
        payment.refresh_from_db()
        self.wallet.refresh_from_db()
        self.assertEqual(payment.status, Payment.Status.SUCCEEDED)
        self.assertEqual(payment.refunded_amount_minor, 0)
        self.assertEqual(self.wallet.balance_millimes, 25000)

    def approved_wallet_claim(self) -> tuple[CheckoutResult, RefundClaim, User, User]:
        result = self.buy()
        users = get_user_model().objects
        reviewer = users.create_user(email="refund-review@example.test", full_name="Reviewer")
        approver = users.create_user(email="refund-approve@example.test", full_name="Approver")
        claim, _ = create_claim(
            payment_id=result.payment_id,
            user=self.user,
            actor=self.user,
            kind="voluntary",
            remedy="refund",
            reason="Synthetic refund request",
            receiver_phone="",
            idempotency_key="wallet-refund-claim-test",
        )
        claim = review_claim(
            claim_id=claim.pk, actor=reviewer, action="approve", reason="Synthetic approved refund"
        )
        return result, claim, reviewer, approver

    @override_settings(WALLET2_REFUNDS_ENABLED=True)
    def test_wallet_refund_credit_and_retry(self) -> None:
        result, claim, _, approver = self.approved_wallet_claim()
        consent_to_wallet_refund(
            claim_id=claim.pk, authenticated_user_id=self.user.pk, approved_amount_minor=25000
        )
        with patch("apps.wallet2.refunds.has_operational_capability", return_value=True):
            entry = complete_wallet_refund(
                claim_id=claim.pk, actor_id=approver.pk, reason="Synthetic settlement"
            )
            replay = complete_wallet_refund(
                claim_id=claim.pk, actor_id=approver.pk, reason="Synthetic settlement"
            )
        self.assertEqual(entry.pk, replay.pk)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 50000)
        self.assertEqual(WalletEntry.objects.filter(source="reversal").count(), 1)
        self.assertEqual(Payment.objects.get(pk=result.payment_id).status, Payment.Status.REFUNDED)
        self.assertEqual(
            Invoice.objects.get(payment_id=result.payment_id).amount_refunded_minor, 25000
        )
        self.assertEqual(
            Refund.objects.get(payment_id=result.payment_id).status, Refund.Status.SUCCEEDED
        )
        self.assertEqual(RefundClaim.objects.get(pk=claim.pk).status, RefundClaim.Status.COMPLETED)
        self.assertEqual(
            Subscription.objects.get(pk=result.subscription_id).status,
            Subscription.Status.CANCELLED,
        )

    @override_settings(WALLET2_REFUNDS_ENABLED=True)
    def test_refund_requires_consent_and_independent_approver(self) -> None:
        _, claim, reviewer, approver = self.approved_wallet_claim()
        with patch("apps.wallet2.refunds.has_operational_capability", return_value=True):
            with self.assertRaises(WalletUnavailable):
                complete_wallet_refund(
                    claim_id=claim.pk, actor_id=approver.pk, reason="Synthetic settlement"
                )
            with self.assertRaises(WalletUnavailable):
                consent_to_wallet_refund(
                    claim_id=claim.pk,
                    authenticated_user_id=approver.pk,
                    approved_amount_minor=25000,
                )
            with self.assertRaises(WalletUnavailable):
                consent_to_wallet_refund(
                    claim_id=claim.pk,
                    authenticated_user_id=self.user.pk,
                    approved_amount_minor=1000,
                )
            consent_to_wallet_refund(
                claim_id=claim.pk, authenticated_user_id=self.user.pk, approved_amount_minor=25000
            )
            with self.assertRaises(WalletUnavailable):
                complete_wallet_refund(
                    claim_id=claim.pk, actor_id=reviewer.pk, reason="Synthetic settlement"
                )
        self.assertFalse(WalletEntry.objects.filter(source="reversal").exists())

    @override_settings(WALLET2_REFUNDS_ENABLED=True)
    def test_refund_invoice_failure_rolls_back_credit(self) -> None:
        result, claim, _, approver = self.approved_wallet_claim()
        consent_to_wallet_refund(
            claim_id=claim.pk, authenticated_user_id=self.user.pk, approved_amount_minor=25000
        )
        with (
            patch("apps.wallet2.refunds.has_operational_capability", return_value=True),
            patch(
                "apps.wallet2.refunds.apply_invoice_refund",
                side_effect=RuntimeError("Synthetic failure"),
            ),
            self.assertRaises(RuntimeError),
        ):
            complete_wallet_refund(
                claim_id=claim.pk, actor_id=approver.pk, reason="Synthetic settlement"
            )
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 25000)
        self.assertFalse(WalletEntry.objects.filter(source="reversal").exists())
        self.assertEqual(Payment.objects.get(pk=result.payment_id).status, Payment.Status.SUCCEEDED)
        self.assertEqual(RefundClaim.objects.get(pk=claim.pk).status, RefundClaim.Status.APPROVED)

    @override_settings(WALLET2_REFUNDS_ENABLED=False)
    def test_refund_disabled(self) -> None:
        _, claim, _, _ = self.approved_wallet_claim()
        with self.assertRaises(WalletUnavailable):
            consent_to_wallet_refund(
                claim_id=claim.pk, authenticated_user_id=self.user.pk, approved_amount_minor=25000
            )

    def renewal_fixture(self) -> Subscription:
        result = self.buy()
        sub = Subscription.objects.get(pk=result.subscription_id)
        # Synthetic subscription within the existing seven-day renewal window.
        sub.current_period_ends_at = timezone.now() + timedelta(days=3)
        sub.save(update_fields=["current_period_ends_at"])
        return sub

    def renew(
        self,
        sub: Subscription,
        key: str = "renewal-test-001",
        revision: int | None = None,
    ) -> CheckoutResult:
        return purchase_subscription(
            authenticated_user_id=self.user.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=25000,
            idempotency_key=key,
            renewal_subscription_id=sub.pk,
            expected_revision=sub.revision if revision is None else revision,
        )

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_renewal_preserves_existing_period_and_invoice_segment(self) -> None:
        sub = self.renewal_fixture()
        original_start, original_end = sub.current_period_started_at, sub.current_period_ends_at
        if original_end is None:
            self.fail("Expected subscription current_period_ends_at to be set.")
        result = self.renew(sub)
        replay = self.renew(sub)
        self.assertFalse(replay.created)
        self.assertEqual(result.payment_id, replay.payment_id)
        sub.refresh_from_db()
        if sub.current_period_ends_at is None:
            self.fail("Expected renewed subscription current_period_ends_at to be set.")
        self.assertEqual(result.subscription_id, sub.pk)
        self.assertEqual(sub.current_period_started_at, original_start)
        self.assertGreater(sub.current_period_ends_at, original_end)
        invoice = Invoice.objects.get(payment_id=result.payment_id)
        self.assertEqual(invoice.period_started_at, original_end)
        self.assertEqual(invoice.period_ends_at, sub.current_period_ends_at)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 0)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 2)

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_stale_renewal_quote_cannot_charge_again(self) -> None:
        sub = self.renewal_fixture()
        self.renew(sub)
        with self.assertRaises(WalletUnavailable):
            self.renew(sub, key="renewal-test-002")
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 2)

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_renewal_too_early_rejected(self) -> None:
        result = self.buy()
        sub = Subscription.objects.get(pk=result.subscription_id)
        sub.current_period_ends_at = timezone.now() + timedelta(days=20)
        sub.save(update_fields=["current_period_ends_at"])
        with self.assertRaises(WalletUnavailable):
            self.renew(sub)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_renewal_invoice_failure_does_not_extend_or_debit(self) -> None:
        sub = self.renewal_fixture()
        original_end = sub.current_period_ends_at
        with (
            patch(
                "apps.wallet2.checkout.issue_paid_invoice",
                side_effect=RuntimeError("Synthetic failure"),
            ),
            self.assertRaises(RuntimeError),
        ):
            self.renew(sub)
        sub.refresh_from_db()
        self.wallet.refresh_from_db()
        self.assertEqual(sub.current_period_ends_at, original_end)
        self.assertEqual(self.wallet.balance_millimes, 25000)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)

    @override_settings(WALLET2_RENEWALS_ENABLED=False)
    def test_renewal_flag_off(self) -> None:
        sub = self.renewal_fixture()
        with self.assertRaises(WalletUnavailable):
            self.renew(sub)

    @override_settings(WALLET2_RENEWALS_ENABLED=True)
    def test_multi_payment_claim_retained_without_cancelling_access(self) -> None:
        sub = self.renewal_fixture()
        result = self.renew(sub)
        reviewer = get_user_model().objects.create_user(
            email="renewal-review@example.test", full_name="Reviewer"
        )
        claim, _ = create_claim(
            payment_id=result.payment_id,
            user=self.user,
            actor=self.user,
            kind="voluntary",
            remedy="refund",
            reason="Synthetic refund",
            receiver_phone="",
            idempotency_key="renewal-refund-test",
        )
        with self.assertRaises(ValueError):
            review_claim(
                claim_id=claim.pk, actor=reviewer, action="approve", reason="Synthetic review"
            )
        claim.refresh_from_db()
        sub.refresh_from_db()
        self.assertEqual(claim.status, RefundClaim.Status.REQUESTED)
        self.assertEqual(sub.status, Subscription.Status.ACTIVE)
        self.assertFalse(Refund.objects.filter(payment_id=result.payment_id).exists())

    def installment_fixture(self) -> None:
        version = self.plan.current_version
        if version is None:
            self.fail("Expected plan current_version to be set.")
        version.terms = {"fixed_period_ends_at": (timezone.now() + timedelta(days=120)).isoformat()}
        version.save(update_fields=["terms"])
        self.price.installment_amounts_minor = [10000, 15000]
        self.price.save(update_fields=["installment_amounts_minor"])

    def buy_installments(self, schedule: list[str] | None = None) -> CheckoutResult:
        return purchase_subscription(
            authenticated_user_id=self.user.pk,
            plan_id=self.plan.pk,
            quoted_price_id=self.price.pk,
            quoted_millimes=10000,
            idempotency_key="installment-start-test",
            pay_in_installments=True,
            expected_schedule_millimes=schedule or ["10000", "15000"],
        )

    @override_settings(WALLET2_INSTALLMENTS_ENABLED=True)
    def test_first_and_next_installments_and_replay(self) -> None:
        self.installment_fixture()
        result = self.buy_installments()
        payment = Payment.objects.get(pk=result.payment_id)
        self.assertEqual(payment.installment_number, 1)
        agreement = payment.installment_agreement
        if agreement is None:
            self.fail("Expected installment agreement to be created.")
        sub = Subscription.objects.get(pk=result.subscription_id)
        original_end = sub.current_period_ends_at
        second = pay_next_installment(
            authenticated_user_id=self.user.pk,
            agreement_id=agreement.pk,
            expected_number=2,
            quoted_millimes=15000,
            idempotency_key="installment-next-test",
        )
        replay = pay_next_installment(
            authenticated_user_id=self.user.pk,
            agreement_id=agreement.pk,
            expected_number=2,
            quoted_millimes=15000,
            idempotency_key="installment-next-test",
        )
        self.assertEqual(second.payment_id, replay.payment_id)
        self.assertFalse(replay.created)
        self.wallet.refresh_from_db()
        sub.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 25000)
        self.assertEqual(sub.current_period_ends_at, original_end)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 2)
        agreement.refresh_from_db()
        self.assertEqual(agreement.status, "completed")

    @override_settings(WALLET2_INSTALLMENTS_ENABLED=True)
    def test_changed_installment_schedule_rejected(self) -> None:
        self.installment_fixture()
        with self.assertRaises(WalletUnavailable):
            self.buy_installments(["10000", "14000"])
        self.assert_unchanged()

    @override_settings(WALLET2_INSTALLMENTS_ENABLED=False)
    def test_installment_flag_off(self) -> None:
        self.installment_fixture()
        with self.assertRaises(WalletUnavailable):
            self.buy_installments()
        self.assert_unchanged()

    @override_settings(WALLET2_UPGRADES_ENABLED=True)
    def test_unqualified_upgrade_rejected(self) -> None:
        result = self.buy()
        sub = Subscription.objects.get(pk=result.subscription_id)
        with self.assertRaises(WalletUnavailable):
            purchase_subscription(
                authenticated_user_id=self.user.pk,
                plan_id=self.plan.pk,
                quoted_price_id=self.price.pk,
                quoted_millimes=25000,
                idempotency_key="upgrade-test-001",
                upgrade=True,
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
            )
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)

    @override_settings(WALLET2_INSTALLMENTS_ENABLED=True)
    def test_benghazi_wallet_installment_quotes_and_payment(self) -> None:
        self.user.cohort = StudentCohort.objects.get(
            program__code="dentistry-benghazi", code="year-2"
        )
        self.user.save(update_fields=["cohort"])
        now = datetime(2026, 12, 16, 12, tzinfo=UTC)
        with patch("django.utils.timezone.now", return_value=now):
            offers = checkout_quotes(self.user, self.account)
            schedules = {
                offer["plan_code"]: offer
                for offer in offers
                if offer["mode"] == "installments"
                and offer["plan_code"].startswith("benghazi_dentistry_")
            }
            self.assertEqual(
                set(schedules), {"benghazi_dentistry_midterm", "benghazi_dentistry_final"}
            )
            midterm = schedules["benghazi_dentistry_midterm"]
            final = schedules["benghazi_dentistry_final"]
            self.assertEqual(midterm["total_millimes"], "35000")
            self.assertEqual(midterm["schedule_millimes"], ["15000", "10000", "10000"])
            self.assertEqual(final["total_millimes"], "60000")
            self.assertEqual(
                final["schedule_millimes"], ["20000", "10000", "10000", "10000", "10000"]
            )
            self.assertFalse(
                any(offer.get("plan_code") == "dentistry_full_year" for offer in offers)
            )
            result = purchase_subscription(
                authenticated_user_id=self.user.pk,
                plan_id=Plan.objects.get(code="benghazi_dentistry_final").pk,
                quoted_price_id=Price.objects.get(code="benghazi_dentistry_final_60_lyd").pk,
                quoted_millimes=20000,
                idempotency_key="benghazi-wallet-final-first",
                pay_in_installments=True,
                expected_schedule_millimes=final["schedule_millimes"],
            )
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 30000)
        payment = Payment.objects.get(pk=result.payment_id)
        self.assertEqual(payment.method, Payment.Method.WALLET)
        self.assertEqual(payment.installment_number, 1)
        sub = Subscription.objects.get(pk=result.subscription_id)
        self.assertEqual(sub.current_period_ends_at, datetime(2027, 8, 6, 21, 59, 59, tzinfo=UTC))

    @override_settings(WALLET2_INSTALLMENTS_ENABLED=True)
    def test_benghazi_wallet_checkout_denies_other_colleges(self) -> None:
        self.user.cohort = StudentCohort.objects.get(
            program__code="dentistry-tripoli", code="year-2"
        )
        self.user.save(update_fields=["cohort"])
        with (
            patch("django.utils.timezone.now", return_value=datetime(2026, 12, 16, tzinfo=UTC)),
            self.assertRaises(WalletUnavailable),
        ):
            purchase_subscription(
                authenticated_user_id=self.user.pk,
                plan_id=Plan.objects.get(code="benghazi_dentistry_midterm").pk,
                quoted_price_id=Price.objects.get(code="benghazi_dentistry_midterm_35_lyd").pk,
                quoted_millimes=15000,
                idempotency_key="benghazi-wallet-denied",
                pay_in_installments=True,
                expected_schedule_millimes=["15000", "10000", "10000"],
            )
        self.assert_unchanged()

    def assert_unchanged(self) -> None:
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 50000)
        self.assertFalse(WalletEntry.objects.filter(source="purchase").exists())
        self.assertFalse(Payment.objects.filter(account=self.account).exists())
        self.assertFalse(Invoice.objects.filter(account=self.account).exists())
        self.assertFalse(
            Subscription.objects.filter(
                account=self.account, status=Subscription.Status.ACTIVE
            ).exists()
        )
