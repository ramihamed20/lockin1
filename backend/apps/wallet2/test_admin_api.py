"""Permission and response-boundary tests for the admin wallet pilot."""

from unittest import skipUnless
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

if apps.is_installed("apps.wallet2"):
    from .models import PrepaidCode, VoucherFunding


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(WALLET2_ENABLED=True, WALLET2_ADMIN_API_ENABLED=True)
class WalletAdminApiTests(APITestCase):
    path = "/api/v1/wallet-admin-pilot"

    def setUp(self) -> None:
        self.user = get_user_model().objects.create_user(
            email="wallet-admin-test@example.test",
            full_name="Operator",
        )
        self.client.force_authenticate(user=self.user)

    def test_no_permission(self) -> None:
        with patch("apps.wallet2.admin_views.has_operational_capability", return_value=False):
            self.assertEqual(self.client.get(self.path).status_code, 403)

    def test_read_only_cannot_write(self) -> None:
        with patch(
            "apps.wallet2.admin_views.has_operational_capability",
            side_effect=lambda user, cap: cap == "payments.view",
        ):
            self.assertEqual(self.client.get(self.path).status_code, 200)
            response = self.client.post(
                self.path,
                {
                    "action": "request_funding",
                    "reference": "bank:test:1",
                    "amount_millimes": "25000",
                    "attested": True,
                },
                format="json",
            )
            self.assertEqual(response.status_code, 403)
        self.assertFalse(VoucherFunding.objects.exists())

    def test_unauthenticated_denied(self) -> None:
        self.client.force_authenticate(user=None)
        self.assertIn(self.client.get(self.path).status_code, (401, 403))

    @override_settings(WALLET2_ADMIN_API_ENABLED=False)
    def test_disabled(self) -> None:
        self.assertEqual(self.client.get(self.path).status_code, 404)

    @override_settings(ENVIRONMENT="production")
    def test_non_test_environment(self) -> None:
        self.assertEqual(self.client.get(self.path).status_code, 404)

    def test_confirmation_required(self) -> None:
        with patch("apps.wallet2.admin_views.has_operational_capability", return_value=True):
            response = self.client.post(
                self.path,
                {
                    "action": "request_funding",
                    "reference": "bank:test:1",
                    "amount_millimes": "25000",
                    "attested": False,
                },
                format="json",
            )
            self.assertEqual(response.status_code, 400)
        self.assertFalse(VoucherFunding.objects.exists())

    def test_read_no_code_digest_or_cache(self) -> None:
        code = PrepaidCode.objects.create(
            digest="a" * 64, amount_millimes=25000, funding_reference="synthetic:test:code"
        )
        VoucherFunding.objects.create(
            reference=code.funding_reference, amount_millimes=25000, requested_by=self.user
        )
        with patch("apps.wallet2.admin_views.has_operational_capability", return_value=True):
            response = self.client.get(self.path)
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertNotContains(response, code.digest)
        self.assertNotContains(response, "digest")
