"""Independent carrier receipts cannot be substituted with bank or SMS evidence."""

import json
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.apps import apps
from django.test import SimpleTestCase, override_settings
from django.utils import timezone

if apps.is_installed("apps.wallet2"):
    from .settlements import LibyanaStatementAdapter, StatementRejected


class LibyanaStatementAdapterTests(SimpleTestCase):
    def setUp(self) -> None:
        if not apps.is_installed("apps.wallet2"):
            self.skipTest("Wallet not installed")
        self.key = Ed25519PrivateKey.generate()
        public = self.key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
        self.enterContext(
            override_settings(WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS={"carrier": ("ly", public)})
        )
        self.intent = uuid4()
        self.row: dict[str, str | int | None] = {
            "reference": "carrier-ref-1",
            "intent_reference": str(self.intent),
            "amount_millimes": 1000,
            "occurred_at": int(timezone.now().timestamp()),
            "currency": "LYD",
            "direction": "credit",
        }

    def body(self) -> bytes:
        return json.dumps({"recipient": "ly", "credits": [self.row]}).encode("utf-8")

    def sign(self, body: bytes, provider: str = "libyana") -> bytes:
        domain = f"lockin-settlement/{provider}/v1\ncarrier\n".encode("ascii")
        return self.key.sign(domain + body).hex().encode("ascii")

    def test_valid_receipt(self) -> None:
        body = self.body()
        recipient, credits = LibyanaStatementAdapter.verify(
            body=body, key_id="carrier", signature=self.sign(body)
        )
        self.assertEqual(recipient, "ly")
        self.assertEqual(credits[0].reference, "libyana:carrier:carrier-ref-1")
        self.assertEqual(credits[0].intent_reference, self.intent)
        self.assertEqual(credits[0].amount_millimes, 1000)

    def test_bank_signature_is_not_carrier_evidence(self) -> None:
        body = self.body()
        with self.assertRaises(StatementRejected):
            LibyanaStatementAdapter.verify(
                body=body, key_id="carrier", signature=self.sign(body, "bank")
            )

    def test_tampered_amount_is_rejected(self) -> None:
        signature = self.sign(self.body())
        self.row["amount_millimes"] = 2000
        with self.assertRaises(StatementRejected):
            LibyanaStatementAdapter.verify(body=self.body(), key_id="carrier", signature=signature)

    def test_unassigned_external_credit_is_rejected(self) -> None:
        self.row["intent_reference"] = None
        body = self.body()
        with self.assertRaises(StatementRejected):
            LibyanaStatementAdapter.verify(body=body, key_id="carrier", signature=self.sign(body))

    def test_voucher_receipt_is_rejected(self) -> None:
        self.row["intent_reference"] = None
        self.row["purpose"] = "voucher_batch"
        body = self.body()
        with self.assertRaises(StatementRejected):
            LibyanaStatementAdapter.verify(body=body, key_id="carrier", signature=self.sign(body))
