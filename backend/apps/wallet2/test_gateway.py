from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from io import StringIO
from threading import Barrier
from typing import Any
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from django.apps import apps
from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

if apps.is_installed("apps.wallet2"):
    from apps.administration.models import OperationalCapability, OperationalCapabilityAssignment
    from apps.audit.models import AuditRecord

    from .gateway import (
        GatewayRejected,
        enroll_device,
        gateway_enabled,
        heartbeat_timeout,
        receive_event,
    )
    from .models import GatewayDevice, GatewayObservation, WalletEntry


@skipUnless(
    apps.is_installed("apps.wallet2") and connection.vendor == "postgresql",
    "Requires PostgreSQL wallet migrations",
)
@override_settings(
    WALLET2_ENABLED=True,
    WALLET3_GATEWAY_ENABLED=True,
    WALLET3_GATEWAY_PRIVACY_KEY="synthetic-gateway-privacy-check-0123456789",  # noqa: S106
)
class GatewayTests(TestCase):
    path = "/api/v1/wallet-gateway-pilot/events"

    def setUp(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.device = enroll_device(
            label="Synthetic terminal",
            public_key=self.key.public_key()
            .public_bytes(
                serialization.Encoding.X962,
                serialization.PublicFormat.UncompressedPoint,
            )
            .hex(),
            recipient="0920000000",
        )
        self.stamp = int(timezone.now().timestamp())
        self.message: dict[str, Any] = {
            "type": "transfer",
            "event_id": str(uuid4()),
            "sender": "0940000000",
            "amount_millimes": 5000,
            "occurred_at": self.stamp,
        }

    def submit(
        self,
        payload: bytes | dict[str, Any],
        *,
        signing_payload: bytes | None = None,
        secure: bool = True,
        issued_at: int | None = None,
    ) -> Any:
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        signed = body if signing_payload is None else signing_payload
        stamp = self.stamp if issued_at is None else issued_at
        frame = f"lockin-gateway/v1\n{self.device.pk}\n{stamp}\n".encode("ascii")
        signature = self.key.sign(frame + signed, ec.ECDSA(hashes.SHA256())).hex()
        return APIClient().post(
            self.path,
            body,
            content_type="application/json",
            secure=secure,
            HTTP_X_WALLET_GATEWAY_DEVICE=str(self.device.pk),
            HTTP_X_WALLET_GATEWAY_ISSUED_AT=str(stamp),
            HTTP_X_WALLET_GATEWAY_SIGNATURE=signature,
        )

    def test_signed_observation_replay_conflict_and_duplicate_never_credit(self) -> None:
        first = self.submit(self.message)
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.json(), {"state": "unmatched", "created": True})
        self.assertIn("no-store", first.headers["Cache-Control"])
        self.assertEqual(self.submit(self.message).json(), {"state": "unmatched", "created": False})
        conflict = self.submit({**self.message, "amount_millimes": 6000})
        self.assertEqual(conflict.status_code, 403)
        duplicate = self.submit({**self.message, "event_id": str(uuid4())})
        self.assertEqual(duplicate.json()["state"], "duplicate")
        self.assertEqual(GatewayObservation.objects.count(), 2)
        self.assertFalse(WalletEntry.objects.exists())
        self.assertNotIn(self.message["sender"], str(list(GatewayObservation.objects.values())))

    def test_repeated_carrier_reference_with_new_timestamp_never_credits(self) -> None:
        message = {**self.message, "carrier_reference": "REPLAY-001"}
        self.assertEqual(self.submit(message).json()["state"], "unmatched")
        retry = {
            **message,
            "event_id": str(uuid4()),
            "occurred_at": self.stamp - 1,
        }
        self.assertEqual(self.submit(retry).json()["state"], "duplicate")
        other = {**retry, "event_id": str(uuid4()), "carrier_reference": "REPLAY-002"}
        # A different reference does not override the existing tuple deduplication.
        self.assertEqual(self.submit(other).json()["state"], "duplicate")
        self.assertFalse(WalletEntry.objects.exists())

    def test_invalid_signature_plaintext_stale_and_revoked_requests_are_refused(self) -> None:
        cases: tuple[dict[str, Any], ...] = (
            {"signing_payload": b'{"type":"heartbeat"}'},
            {"issued_at": self.stamp - 360},
            {"secure": False},
        )
        for options in cases:
            with self.subTest(options=options):
                self.assertEqual(self.submit(self.message, **options).status_code, 403)
        self.assertEqual(self.submit({**self.message, "sms": "unexpected input"}).status_code, 403)
        self.device.revoked_at = timezone.now()
        self.device.save(update_fields=["revoked_at"])
        self.assertEqual(self.submit(self.message).status_code, 403)
        self.assertFalse(GatewayObservation.objects.exists())

    def test_heartbeat_replay_does_not_refresh_device(self) -> None:
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 201)
        self.device.refresh_from_db()
        previous = self.device.last_heartbeat_at
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 200)
        self.device.refresh_from_db()
        self.assertEqual(self.device.last_heartbeat_at, previous)
        self.assertFalse(GatewayObservation.objects.exists())

    @override_settings(
        SETTINGS_MODULE="config.settings.production",
        DEPLOYMENT_ENVIRONMENT="production",
        ENVIRONMENT="production",
        DEBUG=False,
        PUBLIC_APP_URL="https://lockin.ly",
        PAYMENT_PROVIDER="none",
        WALLET_PRODUCTION_SCHEMA_ENABLED=True,
        WALLET_PRODUCTION_READ_ENABLED=True,
        WALLET_PRODUCTION_WRITES_ENABLED=False,
        WALLET2_ENABLED=False,
        WALLET3_LEDGER_ENABLED=False,
        WALLET3_GATEWAY_ENABLED=False,
        WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=False,
        WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=True,
        WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY="x" * 32,
    )
    def test_production_device_observes_without_funding(self) -> None:
        self.assertTrue(gateway_enabled())
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.device = enroll_device(
            label="Production observation fixture",
            public_key=self.key.public_key()
            .public_bytes(
                serialization.Encoding.X962,
                serialization.PublicFormat.UncompressedPoint,
            )
            .hex(),
            recipient="0920000000",
        )

        def receive(payload: dict[str, Any]) -> tuple[str, bool]:
            body = json.dumps(payload).encode()
            frame = f"lockin-gateway/v1\n{self.device.pk}\n{self.stamp}\n".encode("ascii")
            return receive_event(
                device_id=self.device.pk,
                issued_at=str(self.stamp),
                signature=self.key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex(),
                body=body,
            )

        self.assertEqual(receive({"type": "heartbeat"}), ("heartbeat", True))
        self.assertEqual(receive(self.message), ("review", True))
        self.assertEqual(receive(self.message), ("review", False))
        self.assertEqual(receive({**self.message, "event_id": str(uuid4())}), ("duplicate", True))
        with self.assertRaises(GatewayRejected):
            receive({"type": "test_transfer"})
        self.assertFalse(WalletEntry.objects.exists())
        self.assertEqual(GatewayObservation.objects.count(), 2)

    def test_android_probe_is_off_by_default(self) -> None:
        payload = {key: value for key, value in self.message.items() if key != "sender"}
        self.assertEqual(self.submit({**payload, "type": "test_transfer"}).status_code, 403)
        self.assertFalse(GatewayObservation.objects.exists())

    @override_settings(WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=True)
    def test_probe_wire_body_replays_without_a_sender_and_cannot_be_reclassified(self) -> None:
        probe = (
            f'{{"type":"test_transfer","event_id":"{self.message["event_id"]}",'
            f'"amount_millimes":1000,"occurred_at":{self.stamp}}}'
        ).encode()
        first = self.submit(probe)
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.json(), {"state": "test", "created": True})
        retry = self.submit(probe, issued_at=self.stamp + 1)
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.json(), {"state": "test", "created": False})
        self.assertEqual(self.submit(self.message).status_code, 403)
        self.assertEqual(self.submit({**self.message, "type": "test_transfer"}).status_code, 403)
        with self.assertRaises(IntegrityError), transaction.atomic():
            GatewayObservation.objects.update(state="unmatched")
        self.assertFalse(WalletEntry.objects.exists())

    @override_settings(
        WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=True,
        WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS=2700,
        WALLET2_ADMIN_API_ENABLED=True,
    )
    def test_admin_shows_probes_separately_and_supports_mobile_heartbeat_interval(self) -> None:
        self.submit(self.message)
        self.submit(
            {
                "type": "test_transfer",
                "event_id": str(uuid4()),
                "amount_millimes": 1000,
                "occurred_at": self.stamp,
            }
        )
        self.device.last_heartbeat_at = timezone.now() - timedelta(minutes=16)
        self.device.save(update_fields=["last_heartbeat_at"])
        operator = get_user_model().objects.create_user(
            email="gateway-reviewer@example.test",
            full_name="Synthetic Gateway Reviewer",
        )
        view, _ = OperationalCapability.objects.get_or_create(pk="payments.view")
        client = APIClient()
        client.force_authenticate(operator)
        self.assertEqual(client.get("/api/v1/wallet-admin-pilot/gateway").status_code, 403)
        OperationalCapabilityAssignment.objects.create(user=operator, capability=view)
        client.force_authenticate(get_user_model().objects.get(pk=operator.pk))
        response = client.get("/api/v1/wallet-admin-pilot/gateway")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["state"] for item in response.json()["observations"]], ["unmatched"])
        self.assertEqual([item["state"] for item in response.json()["test_observations"]], ["test"])
        self.assertEqual(response.json()["devices"][0]["status"], "online")
        self.assertEqual(response.json()["last_seven_days"], {"unmatched": 1, "test": 1})
        filtered = client.get(
            "/api/v1/wallet-admin-pilot/gateway",
            {"q": self.message["event_id"], "state": "unmatched"},
        )
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(filtered.json()["observations"][0]["event_id"], self.message["event_id"])
        self.assertEqual(filtered.json()["test_observations"], [])
        with override_settings(WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS="2700"):
            self.assertEqual(heartbeat_timeout(), timedelta(minutes=5))
            response = client.get("/api/v1/wallet-admin-pilot/gateway")
            self.assertEqual(response.json()["devices"][0]["status"], "offline")

    def test_revocation_command_is_idempotent_and_blocks_signed_heartbeats(self) -> None:
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 201)
        output = StringIO()
        for _ in range(2):
            call_command(
                "revoke_wallet_gateway",
                device=self.device.pk,
                reason="Isolated device retired",
                stdout=output,
            )
        self.assertIn("already revoked", output.getvalue())
        self.assertEqual(
            self.submit({"type": "heartbeat"}, issued_at=self.stamp + 1).status_code, 403
        )
        self.assertEqual(
            AuditRecord.objects.filter(action="wallet3.gateway_device_revoked").count(), 1
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            GatewayDevice.objects.filter(pk=self.device.pk).update(revoked_at=None)

    def test_duplicate_key_rotation_rolls_back_revocation_and_audit(self) -> None:
        with self.assertRaises(CommandError):
            call_command(
                "rotate_wallet_gateway",
                device=self.device.pk,
                public_key=self.device.public_key,
                reason="Synthetic credential rotation",
                stdout=StringIO(),
            )
        self.device.refresh_from_db()
        self.assertIsNone(self.device.revoked_at)
        self.assertFalse(
            AuditRecord.objects.filter(action="wallet3.gateway_device_revoked").exists()
        )

    def test_rotation_revokes_old_signer_without_losing_observation_history(self) -> None:
        self.assertEqual(self.submit(self.message).status_code, 201)
        key = ec.generate_private_key(ec.SECP256R1())
        public_key = (
            key.public_key()
            .public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
            .hex()
        )
        output = StringIO()
        call_command(
            "rotate_wallet_gateway",
            device=self.device.pk,
            public_key=public_key,
            reason="Synthetic credential rotation",
            stdout=output,
        )
        replacement = GatewayDevice.objects.get(pk=output.getvalue().strip())
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 403)
        self.device = replacement
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 403)
        self.key = key
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 201)
        self.assertEqual(GatewayObservation.objects.count(), 1)

    def test_invalid_device_ids_share_a_network_budget(self) -> None:
        body = b'{"type":"heartbeat"}'
        for _ in range(60):
            response = APIClient().post(
                self.path,
                body,
                content_type="application/json",
                secure=True,
                HTTP_X_WALLET_GATEWAY_DEVICE=str(uuid4()),
            )
            self.assertEqual(response.status_code, 403)
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 429)

    @override_settings(
        ENVIRONMENT="production",
        LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=True,
        LIBYANA_STAGING_GATEWAY_PRIVACY_KEY="synthetic-staging-privacy-key-0123456789",  # noqa: S106
        WALLET3_GATEWAY_ENABLED=False,
    )
    def test_staging_entry_requires_isolation_and_accepts_only_probes(self) -> None:
        probe = {k: v for k, v in self.message.items() if k != "sender"}
        probe["type"] = "test_transfer"
        self.assertEqual(self.submit(probe).status_code, 404)
        with patch("apps.wallet2.gateway.staging_wallet_environment", return_value=True):
            self.assertEqual(self.submit(self.message).status_code, 403)
            self.assertEqual(self.submit(probe).json(), {"state": "test", "created": True})
            self.assertEqual(self.submit(probe).json(), {"state": "test", "created": False})
            with override_settings(LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=False):
                self.assertEqual(self.submit(probe).status_code, 404)
        self.assertFalse(WalletEntry.objects.exists())


@skipUnless(
    apps.is_installed("apps.wallet2") and connection.vendor == "postgresql",
    "Requires PostgreSQL wallet migrations",
)
@override_settings(
    WALLET2_ENABLED=True,
    WALLET3_GATEWAY_ENABLED=True,
    WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED=True,
    WALLET3_GATEWAY_PRIVACY_KEY="synthetic-gateway-privacy-check-0123456789",  # noqa: S106
)
class GatewayConcurrencyTests(TransactionTestCase):
    def test_simultaneous_retries_commit_one_observation(self) -> None:
        key = ec.generate_private_key(ec.SECP256R1())
        device = enroll_device(
            label="Concurrency fixture",
            public_key=key.public_key()
            .public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
            .hex(),
            recipient="0920000000",
        )
        stamp = int(timezone.now().timestamp())
        body = json.dumps(
            {
                "type": "test_transfer",
                "event_id": str(uuid4()),
                "amount_millimes": 1000,
                "occurred_at": stamp,
            }
        ).encode()
        frame = f"lockin-gateway/v1\n{device.pk}\n{stamp}\n".encode()
        signature = key.sign(frame + body, ec.ECDSA(hashes.SHA256())).hex()
        start = Barrier(2)

        def submit() -> tuple[str, bool]:
            try:
                start.wait(timeout=10)
                return receive_event(
                    device_id=device.pk, issued_at=str(stamp), signature=signature, body=body
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(submit) for _ in range(2)]
            self.assertCountEqual(
                [future.result(timeout=15) for future in futures], [("test", True), ("test", False)]
            )
        self.assertEqual(GatewayObservation.objects.count(), 1)
        self.assertFalse(WalletEntry.objects.exists())
