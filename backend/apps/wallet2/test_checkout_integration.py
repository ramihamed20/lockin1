"""Database integration cases for the isolated wallet checkout."""
from unittest import skipUnless
from uuid import uuid4
from types import SimpleNamespace
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

if apps.is_installed("apps.wallet2"):
    from django.conf import settings
    from apps.invoices.models import Invoice
    from apps.payments.models import Payment
    from apps.payments.services import apply_successful_refund, apply_provider_payment_state
    from apps.provider_integrations.services import create_checkout_session, create_refund_request
    from apps.product_catalog.models import Plan, PlanVersion, Price, Product
    from apps.subscriptions.models import Subscription, SubscriptionAccount
    from .checkout import purchase_subscription
    from .models import Wallet, WalletEntry
    from .services import WalletUnavailable


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_CHECKOUT_ENABLED=True)
class WalletCheckoutIntegrationTests(TestCase):
    def setUp(self):
        now = timezone.now()
        self.user = get_user_model().objects.create_user(
            email="wallet-checkout@example.test", full_name="Wallet test",
            email_verified_at=now, policy_version=settings.ACCOUNT_POLICY_VERSION,
            policy_accepted_at=now,
        )
        self.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.user, kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": self.user.full_name},
        )
        # Synthetic funded balance, not an example of a real top-up path.
        self.wallet = Wallet.objects.create(account=self.account, balance_millimes=50000)
        WalletEntry.objects.create(
            wallet=self.wallet, direction=WalletEntry.Direction.CREDIT,
            source=WalletEntry.Source.TRANSFER, source_reference="synthetic-checkout-fixture",
            amount_millimes=50000, balance_after_millimes=50000,
        )
        product = Product.objects.create(code="wallet-fixture", title="Test", status=Product.Status.ACTIVE)
        self.plan = Plan.objects.create(product=product, code="wallet-fixture-plan", status=Plan.Status.ACTIVE)
        version = PlanVersion.objects.create(plan=self.plan, version=1, title="Test plan", published_at=now)
        self.plan.current_version = version
        self.plan.save(update_fields=["current_version"])
        self.price = Price.objects.create(
            plan_version=version, code="wallet-fixture-price", amount_minor=25000,
            currency="LYD", currency_exponent=3, interval=Price.Interval.MONTH,
            status=Price.Status.ACTIVE, published_at=now,
        )
        # This fixture exercises checkout, not the separate entitlement free-access policy.
        guard = patch("apps.wallet2.checkout.free_access_ends_at", return_value=None)
        guard.start()
        self.addCleanup(guard.stop)

    def buy(self, key="checkout-test-001", amount=25000):
        return purchase_subscription(
            authenticated_user_id=self.user.pk, plan_id=self.plan.pk,
            quoted_price_id=self.price.pk, quoted_millimes=amount, idempotency_key=key,
        )

    def test_purchase_and_replay(self):
        result = self.buy()
        replay = self.buy()
        self.assertTrue(result.created)
        self.assertFalse(replay.created)
        self.assertEqual(result.payment_id, replay.payment_id)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 25000)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)
        self.assertEqual(Payment.objects.get(pk=result.payment_id).method, Payment.Method.WALLET)
        self.assertEqual(Subscription.objects.get(pk=result.subscription_id).status, Subscription.Status.ACTIVE)
        self.assertTrue(Invoice.objects.filter(pk=result.invoice_id, payment_id=result.payment_id).exists())

    def test_insufficient_funds(self):
        self.price.amount_minor = 60000
        self.price.save(update_fields=["amount_minor"])
        with self.assertRaises(ValueError):
            self.buy(amount=60000)
        self.assert_unchanged()

    def test_invoice_failure_rolls_back(self):
        with patch("apps.wallet2.checkout.issue_paid_invoice", side_effect=RuntimeError("synthetic failure")):
            with self.assertRaises(RuntimeError):
                self.buy()
        self.assert_unchanged()

    def test_changed_quote_rejected(self):
        with self.assertRaises(WalletUnavailable):
            self.buy(amount=24000)
        self.assert_unchanged()

    def test_conflicting_replay(self):
        self.buy()
        with self.assertRaises(WalletUnavailable):
            self.buy(amount=24000)
        self.assertEqual(WalletEntry.objects.filter(source="purchase").count(), 1)

    @override_settings(WALLET2_CHECKOUT_ENABLED=False)
    def test_flag_off(self):
        with self.assertRaises(WalletUnavailable):
            self.buy()
        self.assert_unchanged()

    def test_wallet_payment_cannot_use_legacy_provider_or_refund(self):
        result = self.buy()
        payment = Payment.objects.get(pk=result.payment_id)
        with self.assertRaises(ValueError):
            create_checkout_session(payment=payment)
        with self.assertRaises(ValueError):
            create_refund_request(refund=SimpleNamespace(payment=payment))
        with self.assertRaises(ValueError):
            apply_successful_refund(payment_id=payment.pk, amount_minor=1000, refund_id=uuid4())
        with self.assertRaises(ValueError):
            apply_provider_payment_state(
                payment_id=payment.pk, to_status=Payment.Status.FAILED,
                amount_minor=payment.amount_minor, currency=payment.currency,
                effective_at=timezone.now(), provider_event_id=uuid4(),
            )
        payment.refresh_from_db()
        self.wallet.refresh_from_db()
        self.assertEqual(payment.status, Payment.Status.SUCCEEDED)
        self.assertEqual(payment.refunded_amount_minor, 0)
        self.assertEqual(self.wallet.balance_millimes, 25000)

    def assert_unchanged(self):
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.balance_millimes, 50000)
        self.assertFalse(WalletEntry.objects.filter(source="purchase").exists())
        self.assertFalse(Payment.objects.filter(account=self.account).exists())
        self.assertFalse(Invoice.objects.filter(account=self.account).exists())
        self.assertFalse(Subscription.objects.filter(account=self.account, status=Subscription.Status.ACTIVE).exists())
