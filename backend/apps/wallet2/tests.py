from typing import Any
from unittest import skipUnless

from django.apps import apps
from django.test import SimpleTestCase, override_settings

if apps.is_installed("apps.wallet2"):
    from .services import InvalidCode, WalletUnavailable, code_digest, next_balance
    from .vouchers import generate_code


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot is not installed")
class WalletFoundationTests(SimpleTestCase):
    def test_integer_credit_and_debit(self) -> None:
        self.assertEqual(next_balance(0, 25000, "credit"), 25000)
        self.assertEqual(next_balance(25000, 10000, "debit"), 15000)
        self.assertEqual(next_balance(15000, 15000, "debit"), 0)

    def test_insufficient_funds(self) -> None:
        with self.assertRaises(ValueError):
            next_balance(1000, 2000, "debit")

    def test_invalid_amount(self) -> None:
        invalid_values: tuple[Any, ...] = (0, -1, True, 1.5)
        for value in invalid_values:
            with self.assertRaises(ValueError):
                next_balance(1000, value, "credit")

    def test_invalid_direction(self) -> None:
        with self.assertRaises(ValueError):
            next_balance(1000, 1000, "other")

    def test_overflow(self) -> None:
        with self.assertRaises(ValueError):
            next_balance(9223372036854775807, 1, "credit")

    @override_settings(WALLET2_CODE_HMAC_KEY="test-only-not-a-production-key-0123456789")
    def test_digest_format_and_stability(self) -> None:
        code = "LK-" + "A" * 26
        self.assertEqual(len(code_digest(code)), 64)
        self.assertEqual(code_digest(code), code_digest(code))
        self.assertNotEqual(code_digest(code), code_digest("LK-" + "B" * 26))
        with self.assertRaises(InvalidCode):
            code_digest("invalid")

    @override_settings(WALLET2_CODE_HMAC_KEY="")
    def test_secret_required(self) -> None:
        with self.assertRaises(WalletUnavailable):
            code_digest("LK-" + "A" * 26)

    @override_settings(WALLET2_CODE_HMAC_KEY="test-only-not-a-production-key-0123456789")
    def test_generated_code_format(self) -> None:
        codes = {generate_code() for _ in range(100)}
        self.assertEqual(len(codes), 100)
        for code in codes:
            self.assertEqual(len(code), 29)
            self.assertEqual(len(code_digest(code)), 64)
