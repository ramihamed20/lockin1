from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from typing import Any
from unittest import skipUnless
from uuid import uuid4

from django.apps import apps
from django.db import (
    IntegrityError,
    ProgrammingError,
    close_old_connections,
    connection,
    transaction,
)
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.models import User

from .test_accounting import ACCOUNTING_SETTINGS, POSTGRES_WALLET, AccountingFixture

if apps.is_installed("apps.wallet2"):
    from apps.administration.catalog import Capability
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.audit.models import AuditRecord
    from apps.notifications.models import Notification
    from apps.payments.models import Payment
    from apps.refunds.models import RefundClaim
    from apps.subscriptions.models import Subscription, SubscriptionAccount
    from platform_core.production.database import apply_runtime_grants

    from .models import (
        JournalEntry,
        TransferTopup,
        Wallet,
        WalletEntry,
        WalletRestrictionEvent,
    )
    from .refunds import consent_to_wallet_refund, withdraw_wallet_refund_consent
    from .services import WalletUnavailable
    from .transfers import cancel_topup, request_topup
    from .wallet_restrictions import apply_restriction

SETTINGS: dict[str, Any] = {
    **ACCOUNTING_SETTINGS,
    "WALLET3_RESTRICTIONS_ENABLED": True,
    "WALLET2_ADMIN_API_ENABLED": True,
    "WALLET2_STUDENT_API_ENABLED": True,
}
PASSWORD = "synthetic-only-wallet-restriction"  # noqa: S105


class RestrictionFixture(AccountingFixture):
    wallet: Wallet

    def setUp(self) -> None:
        self.create_records()
        from .models import LedgerAccount

        for code, kind in (
            ("bank_clearing", "asset"),
            ("paid_wallet", "liability"),
            ("deferred_subscription", "liability"),
        ):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})
        self.fund_from_bank()
        self.wallet = Wallet.objects.get(account=self.account)
        for actor in (self.operator, self.approver, self.student):
            actor.set_password(PASSWORD)
            actor.save(update_fields=["password"])
        self.grant(self.operator, "payments.view", Capability.WALLET_RESTRICT)
        self.grant(self.approver, "payments.view", Capability.WALLET_RELEASE)

    def grant(self, actor: User, *codes: str) -> None:
        for code in codes:
            capability, _ = OperationalCapability.objects.get_or_create(
                pk=code,
                defaults={"name": code, "description": "Synthetic restriction test"},
            )
            OperationalCapabilityAssignment.objects.get_or_create(user=actor, capability=capability)

    def decide(
        self,
        *,
        actor: User | None = None,
        action: str = "freeze",
        revision: int = 0,
        key: str | None = None,
        reason: str = "Synthetic financial review",
    ) -> WalletRestrictionEvent:
        return apply_restriction(
            actor_id=(actor or self.operator).pk,
            wallet_id=self.wallet.pk,
            action=action,
            revision=revision,
            reason=reason,
            current_password=PASSWORD,
            key=key or f"restriction-{uuid4()}",
        )

    def deposit(self, key: str | None = None) -> TransferTopup:
        return request_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            channel="bank",
            amount_millimes=10000,
            idempotency_key=key or f"freeze-deposit-{uuid4()}",
        )


@skipUnless(POSTGRES_WALLET, "Requires isolated PostgreSQL migrations")
@override_settings(**SETTINGS)
class WalletRestrictionTests(RestrictionFixture, TestCase):
    def test_freeze_and_independent_release_preserve_balance_history_and_cancel(self) -> None:
        pending = self.deposit("freeze-pending-0001")
        freeze = self.decide(key="freeze-replay-0001")
        self.assertEqual(self.decide(key="freeze-replay-0001").pk, freeze.pk)
        self.wallet.refresh_from_db()
        self.assertTrue(self.wallet.frozen)
        self.assertEqual(self.wallet.balance_millimes, 50000)
        self.assertEqual(self.deposit("freeze-pending-0001").pk, pending.pk)
        with self.assertRaises(WalletUnavailable):
            self.deposit()
        with self.assertRaises(WalletUnavailable):
            self.buy()
        cancelled = cancel_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            topup_id=pending.pk,
        )
        self.assertEqual(cancelled.status, "cancelled")
        self.decide(action="request_release", revision=1)
        with self.assertRaises(WalletUnavailable):
            self.decide(actor=self.approver, action="release", revision=1)
        self.grant(self.operator, Capability.WALLET_RELEASE)
        with self.assertRaises(WalletUnavailable):
            self.decide(action="release", revision=2)
        released = self.decide(
            actor=self.approver, action="release", revision=2, key="resume-release-01"
        )
        self.assertEqual(
            self.decide(
                actor=self.approver, action="release", revision=2, key="resume-release-01"
            ).pk,
            released.pk,
        )
        self.wallet.refresh_from_db()
        self.assertFalse(self.wallet.frozen)
        self.assertEqual(self.wallet.restriction_revision, 3)
        self.assertEqual(self.wallet.balance_millimes, 50000)
        self.assertEqual(WalletRestrictionEvent.objects.filter(wallet=self.wallet).count(), 3)
        self.assertEqual(WalletEntry.objects.filter(wallet=self.wallet).count(), 1)
        self.assertEqual(
            AuditRecord.objects.filter(
                action__in=(
                    "wallet3.wallet_freeze",
                    "wallet3.wallet_request_release",
                    "wallet3.wallet_release",
                )
            ).count(),
            3,
        )
        self.assertCountEqual(
            Notification.objects.filter(
                recipient=self.student,
                template_key__in=("wallet3.wallet_frozen", "wallet3.wallet_unfrozen"),
            ).values_list("template_key", flat=True),
            ["wallet3.wallet_frozen", "wallet3.wallet_unfrozen"],
        )
        self.assertTrue(self.buy().created)

    def test_freeze_retains_paid_access_and_refund_consent_remains_withdrawable(self) -> None:
        purchase = self.buy()
        claim = self.approve_wallet_claim(purchase.payment_id)
        if claim.approved_amount_minor is None:
            self.fail("Expected approved_amount_minor to be set.")
        consent_to_wallet_refund(
            claim_id=claim.pk,
            authenticated_user_id=self.student.pk,
            approved_amount_minor=claim.approved_amount_minor,
        )
        self.decide()
        with self.assertRaises(WalletUnavailable):
            self.settle_wallet_claim(claim)
        withdraw_wallet_refund_consent(claim_id=claim.pk, authenticated_user_id=self.student.pk)
        self.assertEqual(RefundClaim.objects.get(pk=claim.pk).status, "approved")
        self.assertEqual(Subscription.objects.get(pk=purchase.subscription_id).status, "active")
        self.assertEqual(Wallet.objects.get(pk=self.wallet.pk).balance_millimes, 25000)
        self.assertFalse(JournalEntry.objects.filter(kind="refund").exists())

    def test_existing_frozen_legacy_wallet_can_enter_the_audited_release_flow(self) -> None:
        reader = self.student.__class__.objects.create_user(
            email="legacy-freeze@example.test", full_name="Legacy"
        )
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=reader,
            kind="individual",
            defaults={"display_name": "Legacy"},
        )
        old_wallet = Wallet.objects.create(account=account, frozen=True)
        self.wallet = old_wallet
        self.decide()
        self.decide(action="request_release", revision=1)
        self.decide(action="release", revision=2, actor=self.approver)
        self.wallet.refresh_from_db()
        self.assertFalse(self.wallet.frozen)
        self.assertEqual(self.wallet.restriction_revision, 3)

    def test_database_blocks_direct_flag_change_frozen_posting_and_event_edit(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            Wallet.objects.filter(pk=self.wallet.pk).update(frozen=True)
        event = self.decide()
        with self.assertRaises(IntegrityError), transaction.atomic():
            Wallet.objects.filter(pk=self.wallet.pk).update(frozen=False)
        with self.assertRaises(IntegrityError), transaction.atomic():
            WalletRestrictionEvent.objects.filter(pk=event.pk).update(reason="rewritten")
        with self.assertRaises(IntegrityError), transaction.atomic():
            WalletEntry.objects.create(
                wallet=self.wallet,
                direction="credit",
                source="transfer",
                source_reference="blocked-synthetic-entry",
                amount_millimes=1000,
                balance_after_millimes=51000,
            )

    def test_admin_api_requires_permission_password_and_idempotency_key(self) -> None:
        endpoint = "/api/v1/wallet-admin-pilot/restrictions"
        client = APIClient()
        body = {
            "action": "freeze",
            "wallet_id": str(self.wallet.pk),
            "revision": "0",
            "reason": "Synthetic suspicious transaction review",
            "current_password": PASSWORD,
        }
        key = "api-wallet-restriction-1"
        self.assertIn(client.post(endpoint, body, format="json").status_code, (401, 403))
        client.force_authenticate(self.student)
        self.grant(self.student, "payments.view")
        self.assertEqual(
            client.post(endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY=key).status_code, 403
        )
        self.grant(self.student, Capability.WALLET_RESTRICT)
        client.force_authenticate(self.student.__class__.objects.get(pk=self.student.pk))
        self.assertEqual(
            client.post(endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY=key).status_code, 400
        )
        client.force_authenticate(self.operator)
        self.assertEqual(
            client.post(
                endpoint,
                {**body, "current_password": "wrong"},
                format="json",
                HTTP_IDEMPOTENCY_KEY=key,
            ).status_code,
            400,
        )
        self.assertEqual(client.post(endpoint, body, format="json").status_code, 400)
        success = client.post(endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY=key)
        self.assertEqual(success.status_code, 200)
        self.assertIn("no-store", success["Cache-Control"])
        self.assertNotContains(success, PASSWORD)
        self.assertEqual(
            client.post(endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY=key).json(),
            success.json(),
        )
        with override_settings(WALLET3_RESTRICTIONS_ENABLED=False):
            self.assertEqual(
                client.post(endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY=key).status_code,
                404,
            )
        summary = client.get("/api/v1/wallet-admin-pilot").json()
        self.assertTrue(summary["can_restrict_wallets"])
        self.assertFalse(summary["can_release_wallets"])
        self.assertEqual(summary["wallets"][0]["restriction_status"], "freeze")

    def test_wrong_password_attempts_are_bounded_before_any_wallet_change(self) -> None:
        client = APIClient()
        client.force_authenticate(self.operator)
        endpoint = "/api/v1/wallet-admin-pilot/restrictions"
        body = {
            "action": "freeze",
            "wallet_id": str(self.wallet.pk),
            "revision": "0",
            "reason": "Synthetic confirmation check",
            "current_password": "incorrect",
        }
        for _ in range(8):
            self.assertEqual(
                client.post(
                    endpoint, body, format="json", HTTP_IDEMPOTENCY_KEY="incorrect-password-1"
                ).status_code,
                400,
            )
        throttled = client.post(
            endpoint,
            {**body, "current_password": PASSWORD},
            format="json",
            HTTP_IDEMPOTENCY_KEY="incorrect-password-1",
        )
        self.assertEqual(throttled.status_code, 429)
        self.assertFalse(WalletRestrictionEvent.objects.exists())
        self.assertFalse(Wallet.objects.get(pk=self.wallet.pk).frozen)


@skipUnless(POSTGRES_WALLET, "Requires isolated PostgreSQL migrations")
@override_settings(**SETTINGS)
class WalletRestrictionTransactionTests(RestrictionFixture, TransactionTestCase):
    def test_freeze_racing_checkout_never_allows_a_later_debit(self) -> None:
        fence = Barrier(2)

        def attempt(operation: Callable[[], object]) -> bool:
            close_old_connections()
            try:
                fence.wait(timeout=10)
                operation()
                return True
            except WalletUnavailable:
                return False
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            froze = pool.submit(attempt, self.decide)
            bought = pool.submit(attempt, self.buy)
            self.assertTrue(froze.result(timeout=15))
            purchased = bought.result(timeout=15)
        self.assertEqual(
            Payment.objects.filter(account=self.account, method="wallet").count(), int(purchased)
        )
        self.assertEqual(JournalEntry.objects.filter(kind="purchase").count(), int(purchased))
        self.wallet.refresh_from_db()
        self.assertTrue(self.wallet.frozen)
        self.assertEqual(self.wallet.balance_millimes, 50000 - 25000 * int(purchased))
        with self.assertRaises(WalletUnavailable):
            self.buy(key="after-freeze-12345")

    def test_runtime_role_cannot_forge_a_restriction_event(self) -> None:
        role = connection.ops.quote_name("wallet_restriction_" + uuid4().hex[:10])
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute(f"CREATE ROLE {role} NOLOGIN")
            apply_runtime_grants(connection=connection, runtime_role=role[1:-1])
            cursor.execute(f"SET LOCAL ROLE {role}")
            with self.assertRaises(ProgrammingError), transaction.atomic():
                cursor.execute("DELETE FROM public.wallet2_walletrestrictionevent")
            # The narrow function is available after the application has authorized the action.
            cursor.execute(
                "SELECT * FROM public.wallet3_restrict(%s,%s,%s,%s,%s,%s)",
                [
                    self.wallet.pk,
                    self.operator.pk,
                    "freeze",
                    0,
                    "Synthetic finance check",
                    "runtime-freeze-001",
                ],
            )
            row = cursor.fetchone()
            if row is None:
                self.fail("Expected restriction result row.")
            self.assertTrue(row[1])
            cursor.execute("RESET ROLE")
            transaction.set_rollback(True)
