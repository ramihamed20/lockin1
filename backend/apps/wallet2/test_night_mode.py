from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

if apps.is_installed("apps.wallet2"):
    from apps.entitlements.models import (
        EntitlementDefinition,
        EntitlementGrant,
        PlanEntitlementRule,
    )
    from apps.entitlements.selectors import effective_grants_for_user
    from apps.invoices.models import Invoice
    from apps.payments.models import Payment
    from apps.product_catalog.models import Plan, PlanVersion, Price, Product
    from apps.subscriptions.models import SubscriptionAccount

    from .models import NightPurchase, TransferTopup, Wallet, WalletEntry
    from .night_mode import reserve, summary, toggle
    from .transfers import (
        approve_libyana_topup_telegram,
        approve_transfer,
        reject_libyana_topup_telegram,
        request_libyana_card,
        reveal_libyana_card,
        review_transfer,
    )


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(
    WALLET2_ENABLED=True,
    WALLET2_TRANSFERS_ENABLED=True,
    WALLET2_CHECKOUT_ENABLED=True,
    WALLET2_LIBYANA_DEMO_CARDS_ENABLED=True,
    WALLET2_CODE_HMAC_KEY="test-wallet-night-card-key-0123456789",  # noqa: S106
    FREE_ACCESS_V1_ENABLED=False,
)
class NightModeTests(TestCase):
    def setUp(self) -> None:
        self.purchase_key = uuid4().hex
        now = timezone.now()
        users = get_user_model().objects
        self.user = users.create_user(
            email="night-student@example.test",
            full_name="Night student",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        self.admin = users.create_user(
            email="night-owner@example.test",
            full_name="Night owner",
            is_superuser=True,
        )
        self.approver = users.create_user(
            email="night-approver@example.test",
            full_name="Night approver",
            is_superuser=True,
        )
        self.account = SubscriptionAccount.objects.get_or_create(
            primary_user=self.user,
            kind="individual",
            defaults={"display_name": self.user.full_name},
        )[0]
        product = Product.objects.create(code="night-product", title="Test", status="active")
        self.plan = Plan.objects.create(product=product, code="night-plan", status="active")
        version = PlanVersion.objects.create(
            plan=self.plan, version=1, title="Night plan", published_at=now
        )
        self.plan.current_version = version
        self.plan.save(update_fields=("current_version",))
        self.price = Price.objects.create(
            plan_version=version,
            code="night-price",
            amount_minor=25000,
            currency="LYD",
            currency_exponent=3,
            interval="month",
            status="active",
            published_at=now,
        )
        self.entitlement = EntitlementDefinition.objects.create(
            code="night.test", title="Temporary study test"
        )
        PlanEntitlementRule.objects.create(plan_version=version, entitlement=self.entitlement)
        for path in (
            "apps.wallet2.quotes.free_access_ends_at",
            "apps.wallet2.checkout.free_access_ends_at",
        ):
            guard = patch(path, return_value=None)
            guard.start()
            self.addCleanup(guard.stop)

    def card(
        self, code: str = "1234567890123", key: str = "night-card-test-01", amount: int = 25000
    ) -> TransferTopup:
        return request_libyana_card(
            account_id=self.account.pk,
            authenticated_user_id=self.user.pk,
            code=code,
            amount_millimes=amount,
            idempotency_key=key,
        )

    def purchase(self) -> NightPurchase:
        return reserve(
            account_id=self.account.pk,
            user=self.user,
            plan_id=self.plan.pk,
            price_id=self.price.pk,
            amount=25000,
            mode="new",
            key=self.purchase_key,
        )

    def confirm(self, card: TransferTopup) -> None:
        review_transfer(
            actor_id=self.admin.pk,
            topup_id=card.pk,
            reference=f"libyana:card:{card.card_digest}",
            confirmed_amount_millimes=card.amount_millimes,
        )
        approve_transfer(actor_id=self.approver.pk, topup_id=card.pk)

    def test_switch_plaintext_and_no_real_balance(self) -> None:
        with self.assertRaises(ValueError):
            toggle(actor=self.user, enabled=True)
        toggle(actor=self.admin, enabled=True)
        card = self.card()
        self.assertEqual(card.card_ciphertext, "plain:1234567890123")
        self.assertEqual(
            reveal_libyana_card(actor_id=self.admin.pk, topup_id=card.pk), "1234567890123"
        )
        with self.assertRaises(ValueError):
            reveal_libyana_card(actor_id=self.user.pk, topup_id=card.pk)
        self.assertEqual(summary(self.account)["night_available_millimes"], "25000")
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())
        self.assertEqual(self.card().pk, card.pk)
        with self.assertRaises(ValueError):
            self.card(key="night-card-test-02")
        toggle(actor=self.admin, enabled=False)
        other = self.card(code="1234567890124", key="night-card-test-03")
        self.assertIsNone(other.night_expires_at)
        self.assertNotIn("1234567890124", other.card_ciphertext)

    def test_confirmation_waits_for_all_cards_and_creates_real_purchase_once(self) -> None:
        toggle(actor=self.admin, enabled=True)
        first = self.card(amount=10000)
        second = self.card(code="1234567890124", key="night-card-test-02", amount=15000)
        order = self.purchase()
        self.assertEqual(order.pk, self.purchase().pk)
        self.assertTrue(
            effective_grants_for_user(user=self.user)
            .filter(source_id=order.pk, entitlement=self.entitlement)
            .exists()
        )
        self.assertFalse(Payment.objects.filter(account=self.account).exists())
        self.confirm(first)
        order.refresh_from_db()
        self.assertEqual(order.status, "pending")
        self.confirm(second)
        order.refresh_from_db()
        self.assertEqual(order.status, "paid")
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 0)
        self.assertEqual(
            Payment.objects.filter(account=self.account, status="succeeded").count(), 1
        )
        self.assertEqual(Invoice.objects.filter(payment__account=self.account).count(), 1)
        self.assertFalse(
            EntitlementGrant.objects.filter(source_id=order.pk, status="active").exists()
        )

    def test_rejection_revokes_only_provisional_grants(self) -> None:
        toggle(actor=self.admin, enabled=True)
        card = self.card()
        order = self.purchase()
        reject_libyana_topup_telegram(
            actor_id=self.admin.pk, topup_id=card.pk, reason="Invalid card."
        )
        order.refresh_from_db()
        self.assertEqual(order.status, "rejected")
        self.assertFalse(
            effective_grants_for_user(user=self.user).filter(source_id=order.pk).exists()
        )
        self.assertFalse(Payment.objects.filter(account=self.account).exists())
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())

    def test_quota_and_switch_expiry(self) -> None:
        from datetime import timedelta

        from apps.system_configuration.models import ConfigurationEntry

        toggle(actor=self.admin, enabled=True)
        self.card(amount=50000)
        extra = self.card(code="1234567890124", key="night-card-test-02", amount=1000)
        self.assertIsNone(extra.night_expires_at)
        ConfigurationEntry.objects.filter(key="wallet.night_mode").update(
            updated_at=timezone.now() - timedelta(hours=13)
        )
        expired = self.card(code="1234567890125", key="night-card-test-03", amount=1000)
        self.assertIsNone(expired.night_expires_at)

    def test_changed_offer_keeps_confirmed_funds(self) -> None:
        toggle(actor=self.admin, enabled=True)
        card = self.card()
        order = self.purchase()
        with patch("apps.wallet2.checkout.purchase_subscription", side_effect=ValueError):
            self.confirm(card)
        order.refresh_from_db()
        self.assertEqual(order.status, "review_needed")
        self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 25000)
        self.assertFalse(
            effective_grants_for_user(user=self.user).filter(source_id=order.pk).exists()
        )

    @override_settings(WALLET2_STUDENT_API_ENABLED=True, WALLET2_ADMIN_API_ENABLED=True)
    def test_student_api_never_returns_card_and_requires_complete_checkout(self) -> None:
        toggle(actor=self.admin, enabled=True)
        client = APIClient()
        client.force_authenticate(self.user)
        response = client.post(
            "/api/v1/wallet-pilot",
            {
                "action": "request_card",
                "code": "1234567890123",
                "amount_millimes": "25000",
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY="night-api-card-001",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["night_accepted"])
        response = client.get("/api/v1/wallet-pilot")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("1234567890123", response.content.decode())
        incomplete = client.post(
            "/api/v1/wallet-pilot",
            {
                "action": "night_purchase",
                "plan_id": str(self.plan.pk),
                "price_id": str(self.price.pk),
                "amount_millimes": "25000",
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY=uuid4().hex,
        )
        self.assertEqual(incomplete.status_code, 400)
        purchase = client.post(
            "/api/v1/wallet-pilot",
            {
                "action": "night_purchase",
                "plan_id": str(self.plan.pk),
                "price_id": str(self.price.pk),
                "amount_millimes": "25000",
                "night_mode": "new",
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY=uuid4().hex,
        )
        self.assertEqual(purchase.status_code, 200)
        self.assertEqual(purchase.json()["status"], "pending")
        denied = client.post(
            "/api/v1/wallet-admin-pilot",
            {
                "action": "reveal_card",
                "topup_id": response.json()["topups"][0]["id"],
                "attested": True,
            },
            format="json",
        )
        self.assertEqual(denied.status_code, 403)

    def test_production_profile_posts_actual_journal_only_after_confirmation(self) -> None:
        from platform_core.wallet_environment import production_libyana_sms_environment

        from .accounting import accounting_snapshot
        from .models import JournalEntry

        with override_settings(
            SETTINGS_MODULE="config.settings.production",
            ENVIRONMENT="production",
            DEPLOYMENT_ENVIRONMENT="production",
            DEBUG=False,
            PUBLIC_APP_URL="https://lockin.ly",
            PAYMENT_PROVIDER="none",
            WALLET_PRODUCTION_SCHEMA_ENABLED=True,
            WALLET_PRODUCTION_READ_ENABLED=True,
            WALLET_PRODUCTION_WRITES_ENABLED=True,
            PAYMENT_CODE_ENCRYPTION_KEY="fixture-card-encryption",  # noqa: S106
            WALLET3_LEDGER_ENABLED=True,
            WALLET2_LIBYANA_DEMO_CARDS_ENABLED=False,
            WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=False,
            LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=False,
            LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=False,
            LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED=False,
            WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY="x" * 32,
            WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED=False,
            WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS={},
            WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID=str(uuid4()),
            WALLET3_BANK_STATEMENTS_ENABLED=False,
            WALLET3_BANK_STATEMENT_KEYS={},
            WALLET3_GATEWAY_ENABLED=False,
            LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True,
        ):
            self.assertTrue(production_libyana_sms_environment())
            toggle(actor=self.admin, enabled=True)
            card = self.card()
            order = self.purchase()
            self.assertEqual(JournalEntry.objects.count(), 0)
            with self.assertRaises(ValueError):
                approve_libyana_topup_telegram(
                    actor_id=self.admin.pk, topup_id=card.pk, reason="Not revealed"
                )
            self.assertEqual(
                reveal_libyana_card(actor_id=self.admin.pk, topup_id=card.pk), "1234567890123"
            )
            approve_libyana_topup_telegram(
                actor_id=self.admin.pk, topup_id=card.pk, reason="Verified physical redemption"
            )
            order.refresh_from_db()
            self.assertEqual(order.status, "paid")
            self.assertEqual(JournalEntry.objects.count(), 2)
            self.assertTrue(accounting_snapshot().reconciled)
            _, changed = approve_libyana_topup_telegram(
                actor_id=self.admin.pk, topup_id=card.pk, reason="Duplicate confirmation"
            )
            self.assertFalse(changed)
            self.assertEqual(JournalEntry.objects.count(), 2)
