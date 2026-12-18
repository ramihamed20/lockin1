"""Comprehensive PostgreSQL tests for Libyana Hybrid AutoPay 1.0."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from threading import Barrier
from typing import Any
from unittest import skipUnless
from unittest.mock import patch
from uuid import NAMESPACE_URL, UUID, uuid3, uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection, connections
from django.test import SimpleTestCase, TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.payments.models import TelegramPaymentOperator
from apps.payments.telegram import build_topup_callback_data
from apps.payments.telegram_actions import handle_callback_query

from .libyana_sms import normalize_libyana_phone, parse_libyana_sms

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.audit.models import AuditRecord
    from apps.subscriptions.models import SubscriptionAccount
    from apps.system_configuration.models import ConfigurationEntry

    from .gateway import enroll_device, receive_event
    from .libyana_autopay import set_autopay_emergency_switch
    from .models import (
        GatewayObservation,
        JournalEntry,
        LedgerAccount,
        ProviderSettlement,
        TransferTopup,
        Wallet,
        WalletEntry,
    )
    from .transfers import (
        approve_libyana_topup_telegram,
        approve_transfer,
        request_topup,
        review_transfer,
    )


class LibyanaSmsParserTests(SimpleTestCase):
    def setUp(self) -> None:
        self.received_at = datetime(2026, 12, 13, 18, 0, 0, tzinfo=UTC)

    def test_parses_genuine_libyana_50_and_10_lyd_templates(self) -> None:
        msg_50 = "تم تحويل 50.000 دينار من الرقم 941234567 إلى رصيدك بنجاح."
        parsed_50 = parse_libyana_sms(origin="Libyana", body=msg_50, received_at=self.received_at)
        self.assertIsNotNone(parsed_50)
        if parsed_50 is None:
            self.fail("Expected a parsed transfer message.")
        self.assertEqual(parsed_50.amount_lyd, Decimal("50.000"))
        self.assertEqual(parsed_50.amount_millimes, 50_000)
        self.assertEqual(parsed_50.sender_phone, "0941234567")
        self.assertIsNone(parsed_50.carrier_reference)

        msg_10 = "تم تحويل 10.000 دينار من الرقم 949876543 إلى رصيدك بنجاح."
        parsed_10 = parse_libyana_sms(origin="Libyana", body=msg_10, received_at=self.received_at)
        self.assertIsNotNone(parsed_10)
        if parsed_10 is None:
            self.fail("Expected a parsed transfer message.")
        self.assertEqual(parsed_10.amount_lyd, Decimal("10.000"))
        self.assertEqual(parsed_10.amount_millimes, 10_000)
        self.assertEqual(parsed_10.sender_phone, "0949876543")

    def test_supports_arabic_digits_and_harmless_formatting_variations(self) -> None:
        msg = "\u200fتم تحويل   ٥٠٫٠٠٠  دينار من الرقم +218941234567 الى رصيدك بنجاح"
        parsed = parse_libyana_sms(origin=" Libyana ", body=msg, received_at=self.received_at)
        self.assertIsNotNone(parsed)
        if parsed is None:
            self.fail("Expected a parsed transfer message.")
        self.assertEqual(parsed.amount_millimes, 50_000)
        self.assertEqual(parsed.sender_phone, "0941234567")

        msg_eastern = (
            "تم تحويل ۱۰.۵۰۰ دينار من الرقم 00218921112233 إلى رصيدك بنجاح. رقم العملية: LBY-9001"
        )
        parsed_ref = parse_libyana_sms(
            origin="Libyana", body=msg_eastern, received_at=self.received_at
        )
        self.assertIsNotNone(parsed_ref)
        if parsed_ref is None:
            self.fail("Expected a parsed transfer message.")
        self.assertEqual(parsed_ref.amount_millimes, 10_500)
        self.assertEqual(parsed_ref.sender_phone, "0921112233")
        self.assertEqual(parsed_ref.carrier_reference, "LBY-9001")

    def test_ignores_unrelated_promo_suspension_outgoing_and_wrong_origin(self) -> None:
        rejected_cases = [
            ("Almadar", "تم تحويل 10.000 دينار من الرقم 941234567 إلى رصيدك بنجاح."),
            ("Libyana", "تم تحويل 10.000 دينار إلى الرقم 941234567 بنجاح."),
            ("Libyana", "عزيزي المشترك تم إيقاف حسابك مؤقتا بسبب عدم التجديد"),
            ("Libyana", "عرض خاص! اشترك في باقة الإنترنت الأسبوعية الآن"),
            ("Libyana", "رمز التحقق الخاص بك هو 482910"),
            ("Libyana", "تم تحويل 0.500 دينار من الرقم 941234567 إلى رصيدك بنجاح."),
            ("Libyana", "تم تحويل 100.000 دينار من الرقم 941234567 إلى رصيدك بنجاح."),
        ]
        for origin, body in rejected_cases:
            with self.subTest(origin=origin, body=body):
                self.assertIsNone(
                    parse_libyana_sms(origin=origin, body=body, received_at=self.received_at)
                )

    def test_phone_normalization(self) -> None:
        self.assertEqual(normalize_libyana_phone("941234567"), "0941234567")
        self.assertEqual(normalize_libyana_phone("0941234567"), "0941234567")
        self.assertEqual(normalize_libyana_phone("+218941234567"), "0941234567")
        self.assertEqual(normalize_libyana_phone("00218921234567"), "0921234567")
        self.assertIsNone(normalize_libyana_phone("0911234567"))


@skipUnless(
    apps.is_installed("apps.wallet2") and connection.vendor == "postgresql",
    "Requires PostgreSQL wallet migrations",
)
@override_settings(
    WALLET2_ENABLED=True,
    WALLET2_TRANSFERS_ENABLED=True,
    WALLET2_ADMIN_API_ENABLED=True,
    WALLET3_LEDGER_ENABLED=True,
    WALLET3_GATEWAY_ENABLED=True,
    WALLET3_GATEWAY_PRIVACY_KEY="hybrid-autopay-test-privacy-key-0123456789",  # noqa: S106
    LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=False,
    TELEGRAM_BOT_TOKEN="123456:hybrid-test-token",  # noqa: S106
    TELEGRAM_ADMIN_CHAT_ID="-100999888",
    TELEGRAM_WEBHOOK_SECRET_TOKEN="hybrid-webhook-secret",  # noqa: S106
)
class LibyanaHybridAutoPayTests(TestCase):
    gateway_path = "/api/v1/wallet-gateway-pilot/events"

    def setUp(self) -> None:
        users = get_user_model().objects
        now = timezone.now()
        self.student = users.create_user(
            email="hybrid-student@example.test",
            full_name="Hybrid Student",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        self.operator_a = users.create_user(
            email="hybrid-op-a@example.test", full_name="Operator A", username="op_a"
        )
        self.operator_b = users.create_user(
            email="hybrid-op-b@example.test", full_name="Operator B", username="op_b"
        )
        for cap_code in ("payments.view", "payments.manage", "audit.view"):
            cap, _ = OperationalCapability.objects.get_or_create(pk=cap_code)
            OperationalCapabilityAssignment.objects.get_or_create(
                user=self.operator_a, capability=cap
            )
            OperationalCapabilityAssignment.objects.get_or_create(
                user=self.operator_b, capability=cap
            )

        self.tg_operator = TelegramPaymentOperator.objects.create(
            user=self.operator_a,
            telegram_user_id="777001",
            label="Owner Ops",
            is_active=True,
        )
        self.account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=self.student,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": self.student.full_name},
        )
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.device = enroll_device(
            label="Owner Personal Android",
            public_key=self.key.public_key()
            .public_bytes(
                serialization.Encoding.X962,
                serialization.PublicFormat.UncompressedPoint,
            )
            .hex(),
            recipient="0920000001",
        )
        ConfigurationEntry.objects.update_or_create(
            key="wallet.libyana_autopay_enabled",
            defaults={"value_type": "boolean", "value": False, "version": 1},
        )

    def _submit_gateway(self, payload: dict[str, Any], *, issued_at: int | None = None) -> Any:
        stamp = issued_at or int(timezone.now().timestamp())
        body = json.dumps(payload).encode()
        frame = f"lockin-gateway/v1\n{self.device.pk}\n{stamp}\n".encode("ascii")
        sig = self.key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex()
        return APIClient().post(
            self.gateway_path,
            body,
            content_type="application/json",
            secure=True,
            HTTP_X_WALLET_GATEWAY_DEVICE=str(self.device.pk),
            HTTP_X_WALLET_GATEWAY_ISSUED_AT=str(stamp),
            HTTP_X_WALLET_GATEWAY_SIGNATURE=sig,
        )

    def _create_provider_settlement(
        self,
        topup: TransferTopup,
        *,
        reference: str | None = None,
        intent: UUID | None = None,
    ) -> ProviderSettlement:
        return ProviderSettlement.objects.create(
            reference=reference or f"libyana:carrier:TXN-{topup.pk.hex[:8]}",
            intent_reference=intent or topup.pk,
            provider="libyana",
            recipient="libyana-main",
            amount_millimes=topup.amount_millimes,
            occurred_at=timezone.now(),
            signing_key_id="libyana-k1",
            statement_digest="a" * 64,
            purpose="topup",
        )

    def test_live_carrier_only_profile_credits_signed_receipt_after_sms(self) -> None:
        from django.core.management import call_command

        from apps.system_configuration.services import update_configuration
        from platform_core.wallet_environment import production_libyana_funding_environment

        from .settlements import import_statement

        carrier = Ed25519PrivateKey.generate()
        public = (
            carrier.public_key()
            .public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
            .hex()
        )
        profile = dict(
            SETTINGS_MODULE="config.settings.production",
            ENVIRONMENT="production",
            DEPLOYMENT_ENVIRONMENT="production",
            DEBUG=False,
            PUBLIC_APP_URL="https://lockin.ly",
            PAYMENT_PROVIDER="none",
            WALLET_PRODUCTION_SCHEMA_ENABLED=True,
            WALLET_PRODUCTION_READ_ENABLED=True,
            WALLET_PRODUCTION_WRITES_ENABLED=True,
            WALLET2_ENABLED=True,
            WALLET2_TRANSFERS_ENABLED=True,
            WALLET3_LEDGER_ENABLED=True,
            WALLET2_LIBYANA_DEMO_CARDS_ENABLED=False,
            WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=False,
            LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=False,
            LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=False,
            LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED=False,
            WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY="x" * 32,
            WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED=True,
            WALLET3_BANK_STATEMENTS_ENABLED=False,
            WALLET3_BANK_STATEMENT_KEYS={},
            WALLET3_GATEWAY_ENABLED=False,
            LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True,
            WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS={"carrier": ("ly", public)},
        )
        with override_settings(**profile):
            for name, expected in profile.items():
                self.assertEqual(getattr(settings, name, None), expected, name)
            self.assertEqual(
                settings.DATABASES["default"]["ENGINE"], "django.db.backends.postgresql"
            )
            self.assertNotIn(settings.DATABASES["default"]["NAME"], (None, "", "lockin_staging"))
            self.assertTrue(production_libyana_funding_environment(), "Invalid live profile")
            self.key = ec.generate_private_key(ec.SECP256R1())
            self.device = enroll_device(
                label="Production test receiver",
                public_key=self.key.public_key()
                .public_bytes(
                    serialization.Encoding.X962,
                    serialization.PublicFormat.UncompressedPoint,
                )
                .hex(),
                recipient="0920000001",
            )
            update_configuration(
                key="wallet.libyana_receiving_phone",
                value="0920000001",
                expected_version=1,
                actor=self.operator_a,
                reason="Configure production test SIM",
                source="test",
            )
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Verify production carrier fixture"
            )
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=15000,
                idempotency_key="live-carrier-test-001",
                sender_phone="0941234567",
            )
            self.assertTrue(topup.carrier_evidence_required)

            def send(payload: dict[str, Any]) -> tuple[str, bool]:
                stamp = int(timezone.now().timestamp())
                body = json.dumps(payload).encode()
                frame = f"lockin-gateway/v1\n{self.device.pk}\n{stamp}\n".encode("ascii")
                return receive_event(
                    device_id=self.device.pk,
                    issued_at=str(stamp),
                    signature=self.key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex(),
                    body=body,
                )

            payload = {
                "type": "transfer",
                "event_id": str(uuid4()),
                "sender": "0941234567",
                "amount_millimes": 15000,
                "occurred_at": int(timezone.now().timestamp()),
            }
            self.assertEqual(send(payload), ("matched", True))
            self.assertFalse(WalletEntry.objects.exists())
            external = {**payload, "event_id": str(uuid4()), "sender": "0949876543"}
            self.assertEqual(send(external), ("review", True))
            self.assertFalse(WalletEntry.objects.exists())

            statement = json.dumps(
                {
                    "recipient": "ly",
                    "credits": [
                        {
                            "reference": "verified-carrier-001",
                            "intent_reference": str(topup.pk),
                            "amount_millimes": 15000,
                            "occurred_at": int(topup.created_at.timestamp()) + 1,
                            "currency": "LYD",
                            "direction": "credit",
                        }
                    ],
                }
            ).encode()
            signature = (
                carrier.sign(b"lockin-settlement/libyana/v1\ncarrier\n" + statement)
                .hex()
                .encode("ascii")
            )
            self.assertEqual(
                import_statement(
                    provider="libyana", body=statement, key_id="carrier", signature=signature
                ),
                (1, 0),
            )
            call_command("reconcile_libyana_settlements")
            call_command("reconcile_libyana_settlements")
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 15000)
            self.assertEqual(WalletEntry.objects.count(), 1)
            self.assertEqual(
                JournalEntry.objects.filter(kind=JournalEntry.Kind.TRANSFER).count(), 1
            )
            self.assertEqual(send(payload), ("auto_approved", False))

    def test_explicit_production_sms_profile_credits_once_without_provider_record(self) -> None:
        from apps.system_configuration.services import update_configuration
        from platform_core.wallet_environment import production_libyana_sms_environment

        profile = dict(
            SETTINGS_MODULE="config.settings.production",
            ENVIRONMENT="production",
            DEPLOYMENT_ENVIRONMENT="production",
            DEBUG=False,
            PUBLIC_APP_URL="https://lockin.ly",
            PAYMENT_PROVIDER="none",
            WALLET_PRODUCTION_SCHEMA_ENABLED=True,
            WALLET_PRODUCTION_READ_ENABLED=True,
            WALLET_PRODUCTION_WRITES_ENABLED=True,
            WALLET2_ENABLED=True,
            WALLET2_CODE_HMAC_KEY="fixture-wallet-hmac-material-0123456789",  # noqa: S106
            PAYMENT_CODE_ENCRYPTION_KEY="fixture-card-encryption",  # noqa: S106
            WALLET2_TRANSFERS_ENABLED=True,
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
        )
        with override_settings(**profile):
            self.assertTrue(production_libyana_sms_environment())
            self.key = ec.generate_private_key(ec.SECP256R1())
            self.device = enroll_device(
                label="SMS production fixture",
                public_key=self.key.public_key()
                .public_bytes(
                    serialization.Encoding.X962,
                    serialization.PublicFormat.UncompressedPoint,
                )
                .hex(),
                recipient="0920000001",
            )
            update_configuration(
                key="wallet.libyana_receiving_phone",
                value="0920000001",
                expected_version=1,
                actor=self.operator_a,
                reason="Configure SMS fixture receiving SIM",
                source="test",
            )
            profile["WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID"] = str(self.device.pk)
            with override_settings(**profile):
                self.assertTrue(production_libyana_sms_environment())
                set_autopay_emergency_switch(
                    actor=self.operator_a, enabled=True, reason="Enable SMS fixture only"
                )

                def create(amount: int, sender: str, request_key: str) -> TransferTopup:
                    return request_topup(
                        account_id=self.account.pk,
                        authenticated_user_id=self.student.pk,
                        channel="libyana",
                        amount_millimes=amount,
                        idempotency_key=request_key,
                        sender_phone=sender,
                    )

                def send(payload: dict[str, Any]) -> tuple[str, bool]:
                    stamp = int(timezone.now().timestamp())
                    body = json.dumps(payload).encode()
                    frame = f"lockin-gateway/v1\n{self.device.pk}\n{stamp}\n".encode("ascii")
                    return receive_event(
                        device_id=self.device.pk,
                        issued_at=str(stamp),
                        signature=self.key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex(),
                        body=body,
                    )

                topup = create(1000, "0941234567", "live-sms-test-001")
                self.assertTrue(topup.sms_credit_allowed)
                self.assertTrue(topup.carrier_evidence_required)
                payload = {
                    "type": "transfer",
                    "event_id": str(uuid3(NAMESPACE_URL, "sms-pdu-test-001")),
                    "sender": "0941234567",
                    "amount_millimes": 1000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
                external = {**payload, "sender": "0949876543", "event_id": str(uuid4())}
                self.assertEqual(send(external), ("review", True))
                self.assertFalse(WalletEntry.objects.exists())
                self.assertEqual(send(payload), ("auto_approved", True))
                self.assertEqual(send(payload), ("auto_approved", False))
                topup.refresh_from_db()
                self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
                self.assertTrue(str(topup.settlement_id).startswith("libyana:sms:"))
                self.assertFalse(ProviderSettlement.objects.exists())
                self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)
                self.assertEqual(WalletEntry.objects.count(), 1)
                self.assertEqual(
                    JournalEntry.objects.filter(kind=JournalEntry.Kind.TRANSFER).count(), 1
                )
                self.assertTrue(
                    AuditRecord.objects.filter(
                        action="wallet3.libyana_sms_auto_credit", target_id=str(topup.pk)
                    ).exists()
                )

                old_request = create(2000, "0941234567", "live-sms-old-002")
                old = {
                    **payload,
                    "event_id": str(uuid4()),
                    "amount_millimes": 2000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
                self.assertEqual(send(old), ("auto_approved", True))
                self.assertEqual(send(old), ("auto_approved", False))
                old_request.refresh_from_db()
                self.assertEqual(old_request.status, TransferTopup.Status.CREDITED)
                self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 3000)
                # Even with a new random UUID and receipt timestamp, a repeated
                # unreferenced sender/amount cannot credit a second request.
                retry_request = create(2000, "0941234567", "live-sms-retry-004")
                redelivery = {
                    **old,
                    "event_id": str(uuid4()),
                    "occurred_at": int(str(old["occurred_at"])) + 1,
                }
                self.assertIn(send(redelivery)[0], ("review", "duplicate"))
                retry_request.refresh_from_db()
                self.assertEqual(retry_request.status, TransferTopup.Status.PENDING)
                self.assertEqual(WalletEntry.objects.count(), 2)

                set_autopay_emergency_switch(
                    actor=self.operator_a, enabled=False, reason="Disable SMS fixture now"
                )
                stopped = create(3000, "0941234567", "live-sms-stop-003")
                stopped_event = {
                    **payload,
                    "event_id": str(uuid3(NAMESPACE_URL, "sms-pdu-test-003")),
                    "amount_millimes": 3000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
                self.assertEqual(send(stopped_event), ("matched", True))
                stopped.refresh_from_db()
                self.assertEqual(stopped.status, TransferTopup.Status.PENDING)
                self.assertEqual(WalletEntry.objects.count(), 2)

                from .transfers import request_libyana_card, reveal_libyana_card

                card = request_libyana_card(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    code="1234567890123",
                    amount_millimes=10000,
                    idempotency_key="live-card-0001",
                )
                with self.assertRaises(ValueError):
                    approve_libyana_topup_telegram(
                        actor_id=self.operator_a.pk,
                        topup_id=card.pk,
                        reason="Attempt before redemption",
                    )
                self.assertEqual(
                    reveal_libyana_card(actor_id=self.operator_a.pk, topup_id=card.pk),
                    "1234567890123",
                )
                result, changed = approve_libyana_topup_telegram(
                    actor_id=self.operator_a.pk,
                    topup_id=card.pk,
                    reason="Test operator confirms physical redemption",
                )
                self.assertTrue(changed)
                self.assertEqual(result.status, "credited")
                self.assertEqual(result.card_ciphertext, "")
                _, changed = approve_libyana_topup_telegram(
                    actor_id=self.operator_a.pk,
                    topup_id=card.pk,
                    reason="Duplicate confirmation",
                )
                self.assertFalse(changed)
                self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 13000)
                self.assertEqual(WalletEntry.objects.count(), 3)
                self.assertFalse(ProviderSettlement.objects.exists())

    def test_sms_alone_never_credits_even_when_auto_credit_and_switch_are_enabled(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Enable for verification test"
            )
            with (
                patch(
                    "apps.payments.telegram._call_json",
                    return_value={"ok": True, "result": {"message_id": 501}},
                ),
                self.captureOnCommitCallbacks(execute=True),
            ):
                topup = request_topup(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    channel="libyana",
                    amount_millimes=50_000,
                    idempotency_key="hybrid-sms-only-001",
                    sender_phone="941234567",
                )
            resp = self._submit_gateway(
                {
                    "type": "transfer",
                    "event_id": str(uuid4()),
                    "sender": "0941234567",
                    "amount_millimes": 50_000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
            )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json(), {"state": "matched", "created": True})
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.PENDING)
            self.assertFalse(WalletEntry.objects.exists())

    def test_verified_independent_settlement_auto_credits_and_updates_telegram(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Enable verified auto-credit test"
            )
            with (
                patch(
                    "apps.payments.telegram._call_json",
                    return_value={"ok": True, "result": {"message_id": 777}},
                ),
                self.captureOnCommitCallbacks(execute=True),
            ):
                topup = request_topup(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    channel="libyana",
                    amount_millimes=10_000,
                    idempotency_key="hybrid-auto-ok-001",
                    sender_phone="941112233",
                )
            topup.refresh_from_db()
            self.assertEqual(topup.telegram_message_id, 777)
            self._create_provider_settlement(topup)

            with (
                patch("apps.payments.telegram._call_json", return_value={"ok": True}) as mock_tg,
                self.captureOnCommitCallbacks(execute=True),
            ):
                resp = self._submit_gateway(
                    {
                        "type": "transfer",
                        "event_id": str(uuid4()),
                        "sender": "941112233",
                        "amount_millimes": 10_000,
                        "occurred_at": int(timezone.now().timestamp()),
                    }
                )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json(), {"state": "auto_approved", "created": True})
            self.assertEqual(resp.headers["X-Wallet-Gateway-Auto-Credit"], "on")
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
            self.assertEqual(topup.approval_mode, TransferTopup.ApprovalMode.AUTOMATIC)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 10_000)
            self.assertEqual(WalletEntry.objects.count(), 1)
            self.assertEqual(
                JournalEntry.objects.filter(kind=JournalEntry.Kind.TRANSFER).count(), 1
            )
            # Verify Telegram original message was edited and buttons removed
            mock_tg.assert_called_once()
            method, payload = mock_tg.call_args.args
            self.assertEqual(method, "editMessageText")
            self.assertEqual(payload["message_id"], 777)
            self.assertEqual(payload["reply_markup"], {"inline_keyboard": []})
            self.assertIn("Auto-approved", payload["text"])

    def test_matched_one_dinar_can_be_reprocessed_after_verified_settlement_once(self) -> None:
        """Use a fresh test database, never a live staging settlement record."""
        from django.db import transaction

        from .libyana_autopay import process_gateway_observation

        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Verify delayed settlement test"
            )
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=1000,
                idempotency_key="hybrid-one-dinar-delayed",
                sender_phone="0941234567",
            )
            event_id = uuid4()
            payload = {
                "type": "transfer",
                "event_id": str(event_id),
                "sender": "0941234567",
                "amount_millimes": 1000,
                "occurred_at": int(timezone.now().timestamp()),
            }
            response = self._submit_gateway(payload)
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["state"], "matched")
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.PENDING)
            self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())

            # Independent evidence is synthesized only inside Django's test DB.
            self._create_provider_settlement(topup)
            with transaction.atomic():
                observation = GatewayObservation.objects.select_for_update().get(
                    device=self.device, event_id=event_id
                )
                result = process_gateway_observation(observation=observation, now=timezone.now())
            self.assertEqual(result, GatewayObservation.State.AUTO_APPROVED)
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
            self.assertEqual(topup.approval_mode, TransferTopup.ApprovalMode.AUTOMATIC)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)

            # Replay the same signed transfer through the actual gateway API.
            response = self._submit_gateway(payload)
            self.assertIn(response.status_code, (200, 201))
            self.assertEqual(response.json()["state"], "auto_approved")
            self.assertFalse(response.json()["created"])
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)
            self.assertEqual(WalletEntry.objects.filter(wallet__account=self.account).count(), 1)
            self.assertEqual(
                JournalEntry.objects.filter(kind=JournalEntry.Kind.TRANSFER).count(), 1
            )

    @override_settings(LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=True)
    def test_staging_replay_is_dry_run_first_and_credits_only_once(self) -> None:
        from io import StringIO

        from django.core.management import call_command
        from django.core.management.base import CommandError

        topup = request_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            channel="libyana",
            amount_millimes=1000,
            idempotency_key="staging-replay-test-001",
            sender_phone="0941234567",
        )
        event_id = uuid4()
        response = self._submit_gateway(
            {
                "type": "transfer",
                "event_id": str(event_id),
                "sender": "0941234567",
                "amount_millimes": 1000,
                "occurred_at": int(timezone.now().timestamp()),
            }
        )
        self.assertEqual(response.json()["state"], "matched")
        observation = GatewayObservation.objects.get(device=self.device, event_id=event_id)
        # Simulate a timely observation replayed after the request expired.
        offset = timedelta(minutes=35)
        if topup.auto_verify_expires_at is None:
            self.fail("Expected auto_verify_expires_at to be set.")
        TransferTopup.objects.filter(pk=topup.pk).update(
            created_at=topup.created_at - offset,
            auto_verify_expires_at=topup.auto_verify_expires_at - offset,
        )
        GatewayObservation.objects.filter(pk=observation.pk).update(
            observation_at=observation.observation_at - offset,
            received_at=observation.received_at - offset,
        )
        args = (
            "replay_libyana_staging_test",
            "--topup",
            str(topup.pk),
            "--observation",
            str(event_id),
            "--device",
            str(self.device.pk),
        )
        with self.assertRaises(CommandError):
            call_command(*args, "--apply-test-credit")
        with patch(
            "apps.wallet2.management.commands.replay_libyana_staging_test.staging_wallet_environment",
            return_value=True,
        ):
            output = StringIO()
            call_command(*args, stdout=output)
            self.assertIn("DRY_RUN_OK", output.getvalue())
            self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())
            with self.captureOnCommitCallbacks(execute=True):
                call_command(*args, "--apply-test-credit", stdout=StringIO())
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
            self.assertTrue((topup.settlement_id or "").startswith("staging:libyana-sms-test:"))
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)
            self.assertFalse(ProviderSettlement.objects.exists())
            self.assertTrue(
                AuditRecord.objects.filter(
                    action="wallet3.libyana_staging_test_credit",
                    target_id=str(topup.pk),
                ).exists()
            )
            output = StringIO()
            call_command(*args, "--apply-test-credit", stdout=output)
            self.assertIn("ALREADY_CREDITED_TEST_ONLY", output.getvalue())
            self.assertEqual(WalletEntry.objects.filter(wallet__account=self.account).count(), 1)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)

    def test_live_staging_sms_test_pilot_is_scoped_and_idempotent(self) -> None:
        from .libyana_autopay import get_autopay_switch_state

        def request(sender: str, key: str, amount: int = 1000) -> TransferTopup:
            return request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=amount,
                idempotency_key=key,
                sender_phone=sender,
            )

        def payload(sender: str, amount: int = 1000) -> dict[str, Any]:
            return {
                "type": "transfer",
                "event_id": str(uuid4()),
                "sender": sender,
                "amount_millimes": amount,
                "occurred_at": int(timezone.now().timestamp()),
            }

        with override_settings(
            LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=True,
            LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED=True,
            LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID=str(self.account.pk),
            LIBYANA_STAGING_SMS_TEST_DEVICE_ID=str(self.device.pk),
        ):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Test scoped staging SMS pilot"
            )
            # Even opt-in flags cannot enable SMS-only credit outside staging.
            topup = request("0941234567", "sms-test-outside-staging")
            self.assertEqual(self._submit_gateway(payload("0941234567")).json()["state"], "matched")
            topup.refresh_from_db()
            self.assertEqual(topup.status, "pending")

            with patch(
                "apps.wallet2.libyana_autopay.staging_wallet_environment", return_value=True
            ):
                self.assertTrue(get_autopay_switch_state()["staging_test_enabled"])
                self.assertFalse(get_autopay_switch_state()["effective_enabled"])
                with override_settings(LIBYANA_STAGING_SMS_TEST_DEVICE_ID=str(uuid4())):
                    wrong_device = request("0941234568", "sms-test-wrong-device")
                    self.assertEqual(
                        self._submit_gateway(payload("0941234568")).json()["state"], "matched"
                    )
                    wrong_device.refresh_from_db()
                    self.assertEqual(wrong_device.status, "pending")
                with override_settings(LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID=str(uuid4())):
                    wrong_account = request("0941234569", "sms-test-wrong-account")
                    self.assertEqual(
                        self._submit_gateway(payload("0941234569")).json()["state"], "matched"
                    )
                    wrong_account.refresh_from_db()
                    self.assertEqual(wrong_account.status, "pending")

                wrong_amount = request("0941234570", "sms-test-wrong-amount", 2000)
                self.assertEqual(
                    self._submit_gateway(payload("0941234570", 2000)).json()["state"], "matched"
                )
                wrong_amount.refresh_from_db()
                self.assertEqual(wrong_amount.status, "pending")
                approved = request("0941234571", "sms-test-approved")
                transfer = payload("0941234571")
                with patch("apps.wallet2.libyana_autopay.notify_staging_test_credit") as notify:
                    with self.captureOnCommitCallbacks(execute=True):
                        response = self._submit_gateway(transfer)
                    notify.assert_called_once_with(approved.pk)
                self.assertEqual(response.json()["state"], "auto_approved")
                approved.refresh_from_db()
                self.assertEqual(approved.status, "credited")
                self.assertTrue(
                    (approved.settlement_id or "").startswith("staging:libyana-sms-test:")
                )
                self.assertFalse(ProviderSettlement.objects.exists())
                self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)
                self.assertFalse(self._submit_gateway(transfer).json()["created"])
                self.assertEqual(
                    WalletEntry.objects.filter(wallet__account=self.account).count(), 1
                )
                # Competing same-sender requests must not be credited.
                first = request("0941234573", "sms-test-ambiguous-first")
                second = request("0941234573", "sms-test-ambiguous-second")
                self.assertEqual(
                    self._submit_gateway(payload("0941234573")).json()["state"], "review"
                )
                first.refresh_from_db()
                second.refresh_from_db()
                self.assertEqual(first.status, "pending")
                self.assertEqual(second.status, "pending")

                set_autopay_emergency_switch(
                    actor=self.operator_a, enabled=False, reason="Stop scoped staging SMS pilot"
                )
                stopped = request("0941234572", "sms-test-stopped")
                self.assertEqual(
                    self._submit_gateway(payload("0941234572")).json()["state"], "matched"
                )
                stopped.refresh_from_db()
                self.assertEqual(stopped.status, "pending")
                self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 1000)

    @override_settings(
        LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True,
        WALLET2_STUDENT_API_ENABLED=True,
        TELEGRAM_BOT_TOKEN="",
        TELEGRAM_CHAT_ID="",
    )
    def test_exact_match_and_request_must_exist_when_transfer_arrives(self) -> None:
        from .libyana_autopay import process_gateway_observation

        set_autopay_emergency_switch(
            actor=self.operator_a, enabled=True, reason="Test exact matching"
        )
        stamp = int(timezone.now().timestamp()) - 5
        external: dict[str, Any] = {
            "type": "transfer",
            "event_id": str(uuid4()),
            "sender": "0941234570",
            "amount_millimes": 2000,
            "occurred_at": stamp,
        }
        self.assertEqual(self._submit_gateway(external).json()["state"], "unmatched")
        with self.captureOnCommitCallbacks(execute=True):
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=2000,
                idempotency_key="exact-match-request",
                sender_phone="0941234570",
            )
        self._create_provider_settlement(topup)
        observation = GatewayObservation.objects.get(event_id=external["event_id"])
        self.assertEqual(
            process_gateway_observation(observation=observation, now=timezone.now()),
            "unmatched",
        )

        for sender, amount in (("0941234571", 2000), ("0941234570", 1000), ("0941234570", 3000)):
            event = {
                **external,
                "event_id": str(uuid4()),
                "sender": sender,
                "amount_millimes": amount,
                "occurred_at": int(timezone.now().timestamp()),
            }
            self.assertEqual(self._submit_gateway(event).json()["state"], "unmatched")
        # A provider reference explicitly bound to another request cannot be claimed.
        self._create_provider_settlement(
            topup,
            reference="libyana:carrier:OTHER-INTENT",
            intent=uuid4(),
        )
        exact = {
            **external,
            "event_id": str(uuid4()),
            "carrier_reference": "OTHER-INTENT",
            "occurred_at": int(timezone.now().timestamp()),
        }
        self.assertEqual(self._submit_gateway(exact).json()["state"], "matched")
        duplicate = self._submit_gateway({**exact, "event_id": str(uuid4())})
        self.assertEqual(duplicate.json()["state"], "duplicate")
        topup.refresh_from_db()
        self.assertEqual(topup.status, "pending")
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())

        # The same wallet endpoint the browser polls exposes the committed credit,
        # even with Telegram credentials missing.
        with self.captureOnCommitCallbacks(execute=True):
            approved = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=3000,
                idempotency_key="exact-match-approved",
                sender_phone="0941234572",
            )
        self._create_provider_settlement(approved)
        valid = {
            **external,
            "event_id": str(uuid4()),
            "sender": "0941234572",
            "amount_millimes": 3000,
            "occurred_at": int(timezone.now().timestamp()),
        }
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self._submit_gateway(valid).json()["state"], "auto_approved")
        self.assertFalse(self._submit_gateway(valid).json()["created"])
        client = APIClient()
        client.force_authenticate(self.student)
        summary = client.get("/api/v1/wallet-pilot").json()
        self.assertEqual(summary["balance_millimes"], "3000")
        self.assertEqual(len(summary["entries"]), 1)
        self.assertEqual(summary["entries"][0]["amount_millimes"], "3000")
        self.assertEqual(
            {item["id"]: item["status"] for item in summary["topups"]},
            {str(topup.pk): "pending", str(approved.pk): "credited"},
        )

    def test_expired_30m_window_does_not_auto_credit_but_allows_manual_approval(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Test 30-min window expiry"
            )
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=10_000,
                idempotency_key="hybrid-expired-001",
                sender_phone="0942223344",
            )
            # Backdate request to 35 minutes ago (outside 30-min automatic window)
            past = timezone.now() - timedelta(minutes=35)
            TransferTopup.objects.filter(pk=topup.pk).update(
                created_at=past,
                auto_verify_expires_at=past + timedelta(minutes=30),
            )
            topup.refresh_from_db()
            self._create_provider_settlement(topup)

            resp = self._submit_gateway(
                {
                    "type": "transfer",
                    "event_id": str(uuid4()),
                    "sender": "0942223344",
                    "amount_millimes": 10_000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
            )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json()["state"], "unmatched")
            topup.refresh_from_db()
            self.assertEqual(topup.status, TransferTopup.Status.PENDING)
            self.assertFalse(WalletEntry.objects.exists())

            # Manual approval still works after 30 minutes
            review_transfer(
                actor_id=self.operator_a.pk,
                topup_id=topup.pk,
                reference="libyana:manual:after30m",
                confirmed_amount_millimes=10_000,
            )
            entry = approve_transfer(actor_id=self.operator_b.pk, topup_id=topup.pk)
            self.assertEqual(entry.amount_millimes, 10_000)

    def test_ambiguous_pending_requests_remain_pending_for_manual_review(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Test ambiguous match guard"
            )
            t1 = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=10_000,
                idempotency_key="hybrid-ambig-001",
                sender_phone="0943334455",
            )
            t2 = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=10_000,
                idempotency_key="hybrid-ambig-002",
                sender_phone="0943334455",
            )
            self._create_provider_settlement(t1)
            resp = self._submit_gateway(
                {
                    "type": "transfer",
                    "event_id": str(uuid4()),
                    "sender": "0943334455",
                    "amount_millimes": 10_000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
            )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json()["state"], "review")
            t1.refresh_from_db()
            t2.refresh_from_db()
            self.assertEqual(t1.status, TransferTopup.Status.PENDING)
            self.assertEqual(t2.status, TransferTopup.Status.PENDING)
            self.assertFalse(WalletEntry.objects.exists())

    def test_telegram_manual_approval_prevents_late_auto_credit_and_syncs_gateway(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Test manual wins over auto"
            )
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=50_000,
                idempotency_key="hybrid-tg-manual-001",
                sender_phone="0945556677",
            )
            self._create_provider_settlement(topup)

            callback_data = build_topup_callback_data(action="approve", topup_id=topup.pk)
            with patch("apps.payments.telegram._call_json", return_value={"ok": True}):
                outcome = handle_callback_query(
                    callback_query={
                        "id": "cb-101",
                        "from": {"id": "777001"},
                        "data": callback_data,
                        "message": {
                            "message_id": 888,
                            "text": "Libyana top-up",
                            "chat": {"id": "-100999888"},
                        },
                    }
                )
            self.assertTrue(outcome.changed)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 50_000)

            # Late gateway SMS must not double credit and syncs as manual_approved.
            resp = self._submit_gateway(
                {
                    "type": "transfer",
                    "event_id": str(uuid4()),
                    "sender": "0945556677",
                    "amount_millimes": 50_000,
                    "occurred_at": int(timezone.now().timestamp()),
                }
            )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json()["state"], "manual_approved")
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 50_000)
            self.assertEqual(WalletEntry.objects.count(), 1)

    def test_telegram_failure_never_interrupts_payment_settlement(self) -> None:
        with override_settings(LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True):
            set_autopay_emergency_switch(
                actor=self.operator_a, enabled=True, reason="Test Telegram outage resilience"
            )
            with (
                patch("apps.payments.telegram._call_json", side_effect=OSError("Telegram down")),
                self.captureOnCommitCallbacks(execute=True),
            ):
                topup = request_topup(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    channel="libyana",
                    amount_millimes=10_000,
                    idempotency_key="hybrid-tg-fail-001",
                    sender_phone="0946667788",
                )
            self._create_provider_settlement(topup)
            with (
                patch("apps.payments.telegram._call_json", side_effect=OSError("Telegram down")),
                self.captureOnCommitCallbacks(execute=True),
            ):
                resp = self._submit_gateway(
                    {
                        "type": "transfer",
                        "event_id": str(uuid4()),
                        "sender": "0946667788",
                        "amount_millimes": 10_000,
                        "occurred_at": int(timezone.now().timestamp()),
                    }
                )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json()["state"], "auto_approved")
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 10_000)

    @override_settings(
        WALLET2_LIBYANA_DEMO_CARDS_ENABLED=True,
        WALLET2_CODE_HMAC_KEY="test-manual-card-key-only-not-for-production",
    )  # noqa: S106
    def test_manual_card_is_encrypted_and_requires_independent_review(self) -> None:
        from .transfers import request_libyana_card, reveal_libyana_card

        code = "1234567890123"
        with patch("apps.wallet2.transfers.notify_libyana_topup_created") as notify:
            with self.captureOnCommitCallbacks(execute=True):
                topup = request_libyana_card(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    code=code,
                    amount_millimes=10000,
                    idempotency_key="card-test-0001",
                )
            notify.assert_called_once_with(topup.pk)
        self.assertEqual(topup.status, "pending")
        self.assertFalse(topup.sender_digest)
        self.assertIsNone(topup.auto_verify_expires_at)
        self.assertNotIn(code, topup.card_ciphertext)
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())
        retry = request_libyana_card(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            code=code,
            amount_millimes=10000,
            idempotency_key="card-test-0001",
        )
        self.assertEqual(retry.pk, topup.pk)
        with self.assertRaises(ValueError):
            request_libyana_card(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                code=code,
                amount_millimes=10000,
                idempotency_key="card-test-0002",
            )
        with self.assertRaises(ValueError):
            reveal_libyana_card(actor_id=self.student.pk, topup_id=topup.pk)
        self.assertEqual(reveal_libyana_card(actor_id=self.operator_a.pk, topup_id=topup.pk), code)
        from .libyana_autopay import format_libyana_topup_telegram_text

        self.assertNotIn(code, format_libyana_topup_telegram_text(topup))
        with self.assertRaises(ValueError):
            approve_libyana_topup_telegram(
                actor_id=self.operator_a.pk,
                topup_id=topup.pk,
                reason="Test direct approval refused",
            )
        review_transfer(
            actor_id=self.operator_a.pk,
            topup_id=topup.pk,
            reference=f"libyana:card:{topup.card_digest}",
            confirmed_amount_millimes=10000,
        )
        with self.assertRaises(ValueError):
            approve_transfer(actor_id=self.operator_a.pk, topup_id=topup.pk)
        with patch("apps.payments.telegram._call_json", return_value={"ok": True}):
            entry = approve_transfer(actor_id=self.operator_b.pk, topup_id=topup.pk)
        self.assertEqual(entry.amount_millimes, 10000)
        topup.refresh_from_db()
        self.assertEqual(topup.status, "credited")
        self.assertEqual(topup.card_ciphertext, "")
        self.assertEqual(WalletEntry.objects.filter(wallet__account=self.account).count(), 1)

    @override_settings(
        WALLET2_LIBYANA_DEMO_CARDS_ENABLED=True,
        WALLET2_CODE_HMAC_KEY="test-manual-card-key-only-not-for-production",
    )  # noqa: S106
    def test_card_reveal_from_admin_and_telegram_is_private(self) -> None:
        from apps.payments.telegram import (
            TelegramCallbackError,
            parse_callback_data,
            parse_topup_callback_data,
            topup_action_keyboard,
        )
        from apps.payments.telegram_actions import TelegramAuthorizationError

        from .transfers import request_libyana_card

        code = "1234567890123"
        with patch("apps.wallet2.transfers.notify_libyana_topup_created"):
            topup = request_libyana_card(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                code=code,
                amount_millimes=10000,
                idempotency_key="card-reveal-test-01",
            )
        keyboard = topup_action_keyboard(topup.pk, card=True)
        data = keyboard["inline_keyboard"][0][0]["callback_data"]
        self.assertEqual(parse_topup_callback_data(data), ("reveal", topup.pk))
        with self.assertRaises(TelegramCallbackError):
            parse_callback_data(data)
        self.assertNotIn(code, json.dumps(keyboard))
        callback = {
            "id": "card-reveal",
            "from": {"id": "777001"},
            "data": data,
            "message": {"message_id": 888, "chat": {"id": "-100999888"}},
        }
        with patch("apps.payments.telegram_actions.answer_callback_query") as answer:
            with self.assertRaises(TelegramAuthorizationError):
                handle_callback_query(callback_query={**callback, "from": {"id": "777002"}})
            answer.assert_not_called()
            with patch("apps.wallet2.transfers.live_manual_cards_enabled", return_value=True):
                outcome = handle_callback_query(callback_query=callback)
            self.assertFalse(outcome.changed)
            self.assertNotIn(code, outcome.message)
            answer.assert_called_once_with(
                callback_query_id="card-reveal", text=f"رقم الكرت: {code}", alert=True
            )
        topup.refresh_from_db()
        self.assertEqual(topup.status, "pending")
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())

        client = APIClient()
        client.force_authenticate(self.operator_a)
        payload = {"action": "reveal_card", "topup_id": str(topup.pk)}
        with patch("apps.wallet2.admin_views.wallet_production_environment", return_value=True):
            with patch("apps.wallet2.admin_views.live_manual_cards_enabled", return_value=False):
                refused = client.post("/api/v1/wallet-admin-pilot", payload, format="json")
            self.assertEqual(refused.status_code, 400)
            with patch("apps.wallet2.admin_views.live_manual_cards_enabled", return_value=True):
                response = client.post("/api/v1/wallet-admin-pilot", payload, format="json")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["code"], code)
            self.assertIn("no-store", response["Cache-Control"])

    def test_matched_transfer_sends_notification_without_approval(self) -> None:
        from .libyana_autopay import notify_matched_libyana_transfer

        with patch("apps.wallet2.transfers.notify_libyana_topup_created"):
            topup = request_topup(
                account_id=self.account.pk,
                authenticated_user_id=self.student.pk,
                channel="libyana",
                amount_millimes=10000,
                idempotency_key="matched-test-0001",
                sender_phone="0941234567",
            )
        with patch("apps.payments.telegram.notify_wallet_financial_event") as notify:
            notify_matched_libyana_transfer(topup.pk)
            notify.assert_called_once()
            self.assertIn(str(topup.pk), notify.call_args.kwargs["text"])
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())

    def test_receiving_number_configuration_is_validated_and_authorized(self) -> None:
        from apps.system_configuration.services import get_configuration_value

        client = APIClient()
        client.force_authenticate(self.student)
        payload = {
            "action": "set_receiving_phone",
            "receiving_phone": "0920000001",
            "expected_version": 1,
            "reason": "Configure test SIM",
            "attested": True,
        }
        self.assertEqual(
            client.post("/api/v1/wallet-admin-pilot/gateway", payload, format="json").status_code,
            403,
        )
        client.force_authenticate(self.operator_a)
        self.assertEqual(
            client.post(
                "/api/v1/wallet-admin-pilot/gateway",
                {**payload, "receiving_phone": "0910000001"},
                format="json",
            ).status_code,
            400,
        )
        response = client.post("/api/v1/wallet-admin-pilot/gateway", payload, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_configuration_value("wallet.libyana_receiving_phone"), "0920000001")
        self.assertEqual(response.json()["receiving_phone"]["phone"], "0920000001")
        self.assertEqual(
            client.post("/api/v1/wallet-admin-pilot/gateway", payload, format="json").status_code,
            400,
        )

    @override_settings(WALLET2_STUDENT_API_ENABLED=True)
    def test_configured_student_transfer_returns_destination_without_credit(self) -> None:
        from apps.system_configuration.services import update_configuration

        update_configuration(
            key="wallet.libyana_receiving_phone",
            value="0920000001",
            expected_version=1,
            actor=self.operator_a,
            reason="Configure test SIM",
            source="test",
        )
        client = APIClient()
        client.force_authenticate(self.student)
        path = "/api/v1/wallet-pilot"
        self.assertTrue(client.get(path).json()["can_libyana_transfer"])
        self.assertFalse(client.get(path).json()["libyana_gateway_online"])
        self.assertEqual(self._submit_gateway({"type": "heartbeat"}).status_code, 201)
        self.assertTrue(client.get(path).json()["libyana_gateway_online"])
        payload = {
            "action": "request",
            "channel": "libyana",
            "amount_millimes": "1000",
            "sender_phone": "0941234567",
        }
        response = client.post(path, payload, format="json", HTTP_IDEMPOTENCY_KEY="test-topup-0001")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["receiving_phone"], "0920000001")
        self.assertEqual(response.json()["status"], "pending")
        self.assertTrue(response.json()["auto_verify_expires_at"])
        retry = client.post(path, payload, format="json", HTTP_IDEMPOTENCY_KEY="test-topup-0001")
        self.assertEqual(retry.json()["topup_id"], response.json()["topup_id"])
        self.assertEqual(
            client.post(
                path,
                {**payload, "sender_phone": "0941234568"},
                format="json",
                HTTP_IDEMPOTENCY_KEY="test-topup-0001",
            ).status_code,
            400,
        )
        self.assertEqual(TransferTopup.objects.filter(account=self.account).count(), 1)
        self.assertFalse(WalletEntry.objects.filter(wallet__account=self.account).exists())
        self.assertEqual(
            client.post(
                path,
                {**payload, "sender_phone": "0920000001"},
                format="json",
                HTTP_IDEMPOTENCY_KEY="test-topup-0002",
            ).status_code,
            400,
        )

    def test_admin_panel_gateway_dashboard_and_emergency_switch(self) -> None:
        # Trigger a gateway error first
        bad_resp = self._submit_gateway({"type": "unexpected_type"})
        self.assertEqual(bad_resp.status_code, 403)

        client = APIClient()
        client.force_authenticate(self.operator_a)

        # Toggle emergency switch ON then OFF
        on_resp = client.post(
            "/api/v1/wallet-admin-pilot/gateway",
            {
                "action": "toggle_autopay",
                "enabled": True,
                "reason": "Staging operator enabling switch",
                "attested": True,
            },
            format="json",
        )
        self.assertEqual(on_resp.status_code, 200)
        self.assertTrue(on_resp.json()["autopay_switch"]["runtime_enabled"])
        self.assertFalse(on_resp.json()["autopay_switch"]["effective_enabled"])

        off_resp = client.post(
            "/api/v1/wallet-admin-pilot/gateway",
            {
                "action": "toggle_autopay",
                "enabled": False,
                "reason": "Emergency disable automatic approval",
                "attested": True,
            },
            format="json",
        )
        self.assertEqual(off_resp.status_code, 200)
        self.assertFalse(off_resp.json()["autopay_switch"]["runtime_enabled"])

        dashboard = client.get("/api/v1/wallet-admin-pilot/gateway")
        self.assertEqual(dashboard.status_code, 200)
        body = dashboard.json()
        self.assertIn("autopay_switch", body)
        self.assertIn("pending_payments", body)
        self.assertIn("auto_approved_payments", body)
        self.assertIn("manual_approved_payments", body)
        self.assertIn("gateway_errors", body)
        self.assertIn("audit_history", body)
        self.assertGreaterEqual(len(body["gateway_errors"]), 1)
        self.assertTrue(
            any(
                item["action"] == "wallet3.libyana_autopay_switch_updated"
                for item in body["audit_history"]
            )
        )

    def test_staging_notifications_carry_prefix_and_omit_buttons_by_default(self) -> None:
        from apps.payments.telegram_actions import TelegramAuthorizationError

        with override_settings(
            DEPLOYMENT_ENVIRONMENT="staging",
            LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED=True,
            LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED=False,
        ):
            with (
                patch(
                    "apps.payments.telegram._call_json",
                    return_value={"ok": True, "result": {"message_id": 901}},
                ) as mock_send,
                self.captureOnCommitCallbacks(execute=True),
            ):
                topup = request_topup(
                    account_id=self.account.pk,
                    authenticated_user_id=self.student.pk,
                    channel="libyana",
                    amount_millimes=10_000,
                    idempotency_key="staging-notify-only-001",
                    sender_phone="0941239999",
                )
            mock_send.assert_called_once()
            method, payload = mock_send.call_args.args
            self.assertEqual(method, "sendMessage")
            self.assertTrue(payload["text"].startswith("🧪 [STAGING TEST]\n"))
            self.assertIn("Staging Admin Panel", payload["text"])
            self.assertNotIn("reply_markup", payload)

            # Callbacks are refused while Staging shares Production's webhook
            with self.assertRaises(TelegramAuthorizationError) as ctx:
                handle_callback_query(
                    callback_query={
                        "id": "cb-staging-off",
                        "from": {"id": "777001"},
                        "data": build_topup_callback_data(action="approve", topup_id=topup.pk),
                        "message": {
                            "message_id": 901,
                            "text": payload["text"],
                            "chat": {"id": "-100999888"},
                        },
                    }
                )
            self.assertEqual(ctx.exception.code, "staging_callbacks_disabled")
            self.assertFalse(WalletEntry.objects.exists())

            # Manual approval in Staging Admin Panel credits once and edits Telegram with prefix
            review_transfer(
                actor_id=self.operator_a.pk,
                topup_id=topup.pk,
                reference="libyana:staging:manual-901",
                confirmed_amount_millimes=10_000,
            )
            with (
                patch("apps.payments.telegram._call_json", return_value={"ok": True}) as mock_edit,
                self.captureOnCommitCallbacks(execute=True),
            ):
                approve_transfer(actor_id=self.operator_b.pk, topup_id=topup.pk)
            mock_edit.assert_called_once()
            edit_method, edit_payload = mock_edit.call_args.args
            self.assertEqual(edit_method, "editMessageText")
            self.assertTrue(edit_payload["text"].startswith("🧪 [STAGING TEST]\n"))
            self.assertEqual(edit_payload["reply_markup"], {"inline_keyboard": []})
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 10_000)

    def test_staging_and_production_callbacks_are_strictly_isolated(self) -> None:
        from apps.payments.telegram_actions import TelegramAuthorizationError

        topup = request_topup(
            account_id=self.account.pk,
            authenticated_user_id=self.student.pk,
            channel="libyana",
            amount_millimes=50_000,
            idempotency_key="env-iso-topup-001",
            sender_phone="0948887766",
        )
        with override_settings(DEPLOYMENT_ENVIRONMENT="production"):
            prod_cb = build_topup_callback_data(action="approve", topup_id=topup.pk)
        with override_settings(DEPLOYMENT_ENVIRONMENT="staging"):
            staging_cb = build_topup_callback_data(action="approve", topup_id=topup.pk)

        self.assertTrue(prod_cb.startswith("t1:a:"))
        self.assertTrue(staging_cb.startswith("st1:a:"))
        self.assertNotEqual(prod_cb.split(":")[-1], staging_cb.split(":")[-1])

        # 1. Production MUST reject Staging callback before DB mutation
        with override_settings(DEPLOYMENT_ENVIRONMENT="production"):
            with self.assertRaises(TelegramAuthorizationError) as prod_ctx:
                handle_callback_query(
                    callback_query={
                        "id": "cb-cross-1",
                        "from": {"id": "777001"},
                        "data": staging_cb,
                        "message": {"message_id": 1, "text": "test", "chat": {"id": "-100999888"}},
                    }
                )
            self.assertEqual(prod_ctx.exception.code, "wrong_environment")
        self.assertFalse(WalletEntry.objects.exists())

        # 2. Staging MUST reject Production callback before DB mutation
        with override_settings(
            DEPLOYMENT_ENVIRONMENT="staging",
            LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED=True,
        ):
            with self.assertRaises(TelegramAuthorizationError) as stg_ctx:
                handle_callback_query(
                    callback_query={
                        "id": "cb-cross-2",
                        "from": {"id": "777001"},
                        "data": prod_cb,
                        "message": {"message_id": 2, "text": "test", "chat": {"id": "-100999888"}},
                    }
                )
            self.assertEqual(stg_ctx.exception.code, "wrong_environment")
            self.assertFalse(WalletEntry.objects.exists())

            # 3. Staging accepts its own st1: callback once; duplicate click is idempotent
            with patch("apps.payments.telegram._call_json", return_value={"ok": True}):
                first = handle_callback_query(
                    callback_query={
                        "id": "cb-stg-ok-1",
                        "from": {"id": "777001"},
                        "data": staging_cb,
                        "message": {"message_id": 3, "text": "test", "chat": {"id": "-100999888"}},
                    }
                )
                second = handle_callback_query(
                    callback_query={
                        "id": "cb-stg-ok-2",
                        "from": {"id": "777001"},
                        "data": staging_cb,
                        "message": {"message_id": 3, "text": "test", "chat": {"id": "-100999888"}},
                    }
                )
            self.assertTrue(first.changed)
            self.assertFalse(second.changed)
            self.assertEqual(Wallet.objects.get(account=self.account).balance_millimes, 50_000)
            self.assertEqual(WalletEntry.objects.count(), 1)


@skipUnless(
    apps.is_installed("apps.wallet2") and connection.vendor == "postgresql",
    "Requires PostgreSQL wallet migrations",
)
@override_settings(
    WALLET2_ENABLED=True,
    WALLET2_TRANSFERS_ENABLED=True,
    WALLET3_LEDGER_ENABLED=True,
    WALLET3_GATEWAY_ENABLED=True,
    WALLET3_GATEWAY_PRIVACY_KEY="hybrid-concurrency-privacy-key-0123456789",  # noqa: S106
    LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True,
)
class LibyanaHybridConcurrencyTests(TransactionTestCase):
    def test_concurrent_manual_and_automatic_approval_credits_exactly_once(self) -> None:
        # TransactionTestCase flushes migration-seeded ledger accounts between tests.
        for code, kind in (("libyana_clearing", "asset"), ("paid_wallet", "liability")):
            LedgerAccount.objects.get_or_create(pk=code, defaults={"kind": kind, "label": code})
        users = get_user_model().objects
        now = timezone.now()
        student = users.create_user(
            email="race-student@example.test",
            full_name="Race Student",
            email_verified_at=now,
            policy_accepted_at=now,
            policy_version=settings.ACCOUNT_POLICY_VERSION,
        )
        operator = users.create_user(email="race-op@example.test", full_name="Race Op")
        cap, _ = OperationalCapability.objects.get_or_create(pk="payments.manage")
        OperationalCapabilityAssignment.objects.get_or_create(user=operator, capability=cap)
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=student,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": student.full_name},
        )
        key = ec.generate_private_key(ec.SECP256R1())
        device = enroll_device(
            label="Race Gateway",
            public_key=key.public_key()
            .public_bytes(
                serialization.Encoding.X962,
                serialization.PublicFormat.UncompressedPoint,
            )
            .hex(),
            recipient="0920000009",
        )
        ConfigurationEntry.objects.update_or_create(
            key="wallet.libyana_autopay_enabled",
            defaults={"value_type": "boolean", "value": True, "version": 1},
        )
        topup = request_topup(
            account_id=account.pk,
            authenticated_user_id=student.pk,
            channel="libyana",
            amount_millimes=50_000,
            idempotency_key="race-topup-001",
            sender_phone="0949998877",
        )
        ProviderSettlement.objects.create(
            reference=f"libyana:carrier:RACE-{topup.pk.hex[:8]}",
            intent_reference=topup.pk,
            provider="libyana",
            recipient="libyana-main",
            amount_millimes=50_000,
            occurred_at=timezone.now(),
            signing_key_id="libyana-k1",
            statement_digest="b" * 64,
            purpose="topup",
        )
        stamp = int(timezone.now().timestamp())
        body = json.dumps(
            {
                "type": "transfer",
                "event_id": str(uuid4()),
                "sender": "0949998877",
                "amount_millimes": 50_000,
                "occurred_at": stamp,
            }
        ).encode()
        frame = f"lockin-gateway/v1\n{device.pk}\n{stamp}\n".encode("ascii")
        sig = key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex()
        barrier = Barrier(2)

        def run_auto() -> tuple[str, bool]:
            try:
                barrier.wait(timeout=10)
                return receive_event(
                    device_id=device.pk, issued_at=str(stamp), signature=sig, body=body
                )
            finally:
                connections.close_all()

        def run_manual() -> tuple[TransferTopup, bool]:
            try:
                barrier.wait(timeout=10)
                return approve_libyana_topup_telegram(
                    actor_id=operator.pk,
                    topup_id=topup.pk,
                    reason="Concurrent Telegram approval",
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_auto = pool.submit(run_auto)
            f_manual = pool.submit(run_manual)
            auto_result = f_auto.result(timeout=15)
            manual_result = f_manual.result(timeout=15)

        self.assertEqual(Wallet.objects.get(account=account).balance_millimes, 50_000)
        self.assertEqual(WalletEntry.objects.count(), 1)
        self.assertEqual(JournalEntry.objects.filter(kind=JournalEntry.Kind.TRANSFER).count(), 1)
        topup.refresh_from_db()
        self.assertEqual(topup.status, TransferTopup.Status.CREDITED)
        # Exactly one winner: automatic approval or manual approval.
        self.assertNotEqual(auto_result[0] == "auto_approved", manual_result[1])
