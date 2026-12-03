from django.test import SimpleTestCase, override_settings

from .services import InvalidCode, WalletUnavailable, code_digest, next_balance, redeem_prepaid_code


class WalletFoundationTests(SimpleTestCase):
    def test_integer_credit_and_debit(self):
        self.assertEqual(next_balance(0, 25000, "credit"), 25000)
        self.assertEqual(next_balance(25000, 10000, "debit"), 15000)
        self.assertEqual(next_balance(15000, 15000, "debit"), 0)

    def test_insufficient_funds(self):
        with self.assertRaises(ValueError):
            next_balance(1000, 2000, "debit")

    def test_invalid_amount(self):
        for value in (0, -1, True, 1.5):
            with self.assertRaises(ValueError):
                next_balance(1000, value, "credit")

    def test_invalid_direction(self):
        with self.assertRaises(ValueError):
            next_balance(1000, 1000, "other")

    def test_overflow(self):
        with self.assertRaises(ValueError):
            next_balance(9223372036854775807, 1, "credit")

    @override_settings(WALLET2_CODE_HMAC_KEY="test-only-not-a-production-key-0123456789")
    def test_digest_format_and_stability(self):
        code = "LK-" + "A" * 26
        self.assertEqual(len(code_digest(code)), 64)
        self.assertEqual(code_digest(code), code_digest(code))
        self.assertNotEqual(code_digest(code), code_digest("LK-" + "B" * 26))
        with self.assertRaises(InvalidCode):
            code_digest("invalid")

    @override_settings(WALLET2_CODE_HMAC_KEY="")
    def test_secret_required(self):
        with self.assertRaises(WalletUnavailable):
            code_digest("LK-" + "A" * 26)
