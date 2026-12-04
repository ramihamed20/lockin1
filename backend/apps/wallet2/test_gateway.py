import json
from unittest import skipUnless
from uuid import uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from django.apps import apps
from django.db import connection
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

if apps.is_installed("apps.wallet2"):
    from .gateway import enroll_device
    from .models import GatewayObservation, WalletEntry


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

    def setUp(self):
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
        self.message = {
            "type": "transfer",
            "event_id": str(uuid4()),
            "sender": "0940000000",
            "amount_millimes": 5000,
            "occurred_at": self.stamp,
        }

    def submit(self, payload, *, signing_payload=None, secure=True, issued_at=None):
        body = json.dumps(payload).encode()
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

    def test_signed_observation_replay_conflict_and_duplicate_never_credit(self):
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

    def test_invalid_signature_plaintext_stale_and_revoked_requests_are_refused(self):
        cases = (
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

    def test_heartbeat_replay_does_not_refresh_device(self):
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 201)
        self.device.refresh_from_db()
        previous = self.device.last_heartbeat_at
        self.assertEqual(self.submit({"type": "heartbeat"}).status_code, 200)
        self.device.refresh_from_db()
        self.assertEqual(self.device.last_heartbeat_at, previous)
        self.assertFalse(GatewayObservation.objects.exists())
