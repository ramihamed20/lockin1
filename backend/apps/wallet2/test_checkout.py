"""Test-only checkout unit checks; database integration still required."""

from unittest import skipUnless

from django.apps import apps
from django.test import SimpleTestCase

if apps.is_installed("apps.wallet2"):
    from .checkout import to_millimes


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
class WalletCheckoutTests(SimpleTestCase):
    def test_currency_precision(self) -> None:
        self.assertEqual(to_millimes(2500, 2, "LYD"), 25000)
        self.assertEqual(to_millimes(25000, 3, "LYD"), 25000)
        self.assertEqual(to_millimes(250000, 4, "LYD"), 25000)

    def test_nonrepresentable_amount(self) -> None:
        with self.assertRaises(ValueError):
            to_millimes(250001, 4, "LYD")

    def test_invalid_money(self) -> None:
        for amount, exponent, currency in [
            (0, 3, "LYD"),
            (True, 3, "LYD"),
            (10, 5, "LYD"),
            (10, 3, "USD"),
        ]:
            with self.assertRaises(ValueError):
                to_millimes(amount, exponent, currency)
