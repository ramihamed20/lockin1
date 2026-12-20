"""Regression tests for subscription availability, term transitions, and checkout parity."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import User

if apps.is_installed("apps.wallet2"):
    from apps.education.models import StudentCohort
    from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
    from apps.entitlements.selectors import effective_grants_for_user
    from apps.invoices.models import Invoice
    from apps.payments.manual_services import (
        ManualPaymentError,
        price_eligibilities,
        submit_manual_recharge,
    )
    from apps.payments.models import (
        InstallmentAgreement,
        LockinCode,
        ManualRechargeSubmission,
        Payment,
    )
    from apps.product_catalog.dentistry_terms import POST_MIDTERM_ENDS_AT, PRE_MIDTERM_ENDS_AT
    from apps.product_catalog.models import Plan, Price
    from apps.refunds.claim_services import create_claim, review_claim
    from apps.refunds.models import RefundClaim
    from apps.subscriptions.models import Subscription, SubscriptionAccount
    from apps.subscriptions.services import create_trial_for_user

    from .checkout import purchase_subscription
    from .ledger import assert_wallet_reconciled
    from .models import Wallet, WalletEntry
    from .quotes import checkout_quotes, checkout_quotes_with_reason
    from .refunds import complete_wallet_refund, consent_to_wallet_refund

DEC_2026 = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

FULL_WALLET_SETTINGS = {
    "WALLET2_ENABLED": True,
    "WALLET2_STUDENT_API_ENABLED": True,
    "WALLET2_CHECKOUT_ENABLED": True,
    "WALLET2_RENEWALS_ENABLED": True,
    "WALLET2_UPGRADES_ENABLED": True,
    "WALLET2_INSTALLMENTS_ENABLED": True,
    "WALLET2_TRIAL_CONVERSION_ENABLED": True,
    "WALLET2_REFUNDS_ENABLED": True,
}


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(**FULL_WALLET_SETTINGS)
class SubscriptionAvailabilityAndCheckoutTests(APITestCase):
    wallet_path = "/api/v1/wallet-pilot"
    catalog_path = "/api/v1/catalog/products"

    def make_student(
        self,
        email: str,
        *,
        program_code: str = "dentistry-tripoli",
        cohort_code: str = "year-2",
        balance_millimes: int = 200_000,
        frozen: bool = False,
    ) -> tuple[User, SubscriptionAccount, Wallet]:
        cohort = StudentCohort.objects.get(program__code=program_code, code=cohort_code)
        user = get_user_model().objects.create_user(
            email=email,
            full_name=email.split("@")[0],
            email_verified_at=DEC_2026 - timedelta(days=30),
            policy_version=settings.ACCOUNT_POLICY_VERSION,
            policy_accepted_at=DEC_2026 - timedelta(days=30),
            cohort=cohort,
        )
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": user.full_name},
        )
        wallet = Wallet.objects.create(
            account=account, balance_millimes=balance_millimes, frozen=frozen
        )
        if balance_millimes > 0:
            WalletEntry.objects.create(
                wallet=wallet,
                direction=WalletEntry.Direction.CREDIT,
                source=WalletEntry.Source.TRANSFER,
                source_reference=f"synthetic-seed:{email}",
                amount_millimes=balance_millimes,
                balance_after_millimes=balance_millimes,
            )
        return user, account, wallet

    def seed_paid_subscription(
        self,
        *,
        account: SubscriptionAccount,
        plan_code: str,
        price_code: str,
        started_at: datetime,
        ends_at: datetime,
        status: str = Subscription.Status.ACTIVE,
        grace_ends_at: datetime | None = None,
        payment_created_at: datetime | None = None,
    ) -> tuple[Subscription, Payment]:
        plan = Plan.objects.select_related("current_version").get(code=plan_code)
        if plan.current_version is None:
            self.fail(f"Expected current_version on {plan_code}")
        price = Price.objects.get(code=price_code)
        sub = Subscription.objects.create(
            account=account,
            plan_version=plan.current_version,
            status=status,
            payment_verification=Subscription.PaymentVerification.VERIFIED,
            started_at=started_at,
            current_period_started_at=started_at,
            current_period_ends_at=ends_at,
            grace_ends_at=grace_ends_at,
            last_payment_at=started_at,
        )
        payment = Payment.objects.create(
            account=account,
            subscription=sub,
            price=price,
            amount_minor=price.amount_minor,
            currency=price.currency,
            currency_exponent=price.currency_exponent,
            method=Payment.Method.WALLET,
            status=Payment.Status.SUCCEEDED,
            initiated_at=started_at,
            succeeded_at=started_at,
            idempotency_key=f"seed-pay:{sub.pk}:{price.code}",
            price_snapshot={"plan_code": plan_code, "price_code": price_code},
        )
        Payment.objects.filter(pk=payment.pk).update(created_at=payment_created_at or started_at)
        payment.refresh_from_db()
        return sub, payment

    def test_new_tripoli_y2_and_y1_offer_counts(self) -> None:
        y2_user, y2_account, _ = self.make_student("roudina@example.test", cohort_code="year-2")
        y1_user, y1_account, _ = self.make_student("omimadafous@example.test", cohort_code="year-1")
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            y2_quotes, y2_reason = checkout_quotes_with_reason(y2_user, y2_account)
            y1_quotes, y1_reason = checkout_quotes_with_reason(y1_user, y1_account)
        self.assertIsNone(y2_reason)
        self.assertIsNone(y1_reason)
        self.assertEqual(len(y2_quotes), 7)
        self.assertEqual(len(y1_quotes), 5)

    def test_active_pre_midterm_subscriber_sees_and_can_buy_post_midterm_and_full_year(
        self,
    ) -> None:
        user, account, wallet = self.make_student("malak_06@example.test", cohort_code="year-2")
        sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=20),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(reason)
            by_key = {(q["plan_code"], q["mode"]): q for q in quotes}
            # Pre-midterm is covered; post-midterm and full-year are available.
            self.assertNotIn(("dentistry_pre_midterm", "renewal"), by_key)
            self.assertIn(("dentistry_post_midterm", "renewal"), by_key)
            self.assertIn(("dentistry_post_midterm", "renewal_installments"), by_key)
            self.assertIn(("dentistry_full_year", "renewal"), by_key)
            self.assertIn(("dentistry_full_year", "renewal_installments"), by_key)

            post_quote = by_key[("dentistry_post_midterm", "renewal")]
            self.assertEqual(post_quote["amount_millimes"], "50000")
            self.client.force_authenticate(user=user)
            response = self.client.post(
                self.wallet_path,
                {
                    "action": "renewal",
                    "plan_id": post_quote["plan_id"],
                    "price_id": post_quote["price_id"],
                    "amount_millimes": post_quote["amount_millimes"],
                    "subscription_id": post_quote["subscription_id"],
                    "expected_revision": post_quote["expected_revision"],
                },
                format="json",
                HTTP_IDEMPOTENCY_KEY="malak-post-midterm-001",
            )
            self.assertEqual(response.status_code, 200)
            # Idempotent replay returns same payment without double debit.
            replay = self.client.post(
                self.wallet_path,
                {
                    "action": "renewal",
                    "plan_id": post_quote["plan_id"],
                    "price_id": post_quote["price_id"],
                    "amount_millimes": post_quote["amount_millimes"],
                    "subscription_id": post_quote["subscription_id"],
                    "expected_revision": post_quote["expected_revision"],
                },
                format="json",
                HTTP_IDEMPOTENCY_KEY="malak-post-midterm-001",
            )
            self.assertEqual(replay.status_code, 200)
            self.assertEqual(replay.data["payment_id"], response.data["payment_id"])
            self.assertFalse(replay.data["created"])

        sub.refresh_from_db()
        wallet.refresh_from_db()
        self.assertEqual(sub.plan_version.plan.code, "dentistry_post_midterm")
        self.assertEqual(sub.current_period_started_at, DEC_2026 - timedelta(days=20))
        self.assertEqual(sub.current_period_ends_at, POST_MIDTERM_ENDS_AT)
        self.assertEqual(wallet.balance_millimes, 150_000)
        assert_wallet_reconciled(wallet)
        invoice = Invoice.objects.get(payment_id=response.data["payment_id"])
        self.assertEqual(invoice.period_started_at, PRE_MIDTERM_ENDS_AT)
        self.assertEqual(invoice.period_ends_at, POST_MIDTERM_ENDS_AT)

        # Now that full year / post-midterm end date is covered, accurate reason is returned.
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            summary = self.client.get(self.wallet_path)
            self.assertEqual(summary.status_code, 200)
            self.assertEqual(summary.data["checkout_quotes"], [])
            self.assertEqual(summary.data["checkout_unavailable_reason"], "already_covered")

    def test_questions_only_subscriber_sees_upgrade_and_post_midterm_full_plans(self) -> None:
        user, account, wallet = self.make_student("raghadhh@example.test", cohort_code="year-2")
        sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="tripoli_y2_questions_pre",
            price_code="tripoli_y2_questions_pre_15_lyd",
            started_at=DEC_2026 - timedelta(days=15),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(reason)
            by_key = {(q["plan_code"], q["mode"]): q for q in quotes}
            # Same-term upgrade (15 LYD) AND subsequent full-content plans are all available!
            self.assertIn(("dentistry_pre_midterm", "upgrade"), by_key)
            self.assertEqual(
                by_key[("dentistry_pre_midterm", "upgrade")]["amount_millimes"], "15000"
            )
            self.assertIn(("dentistry_post_midterm", "renewal"), by_key)
            self.assertIn(("dentistry_post_midterm", "renewal_installments"), by_key)
            self.assertIn(("dentistry_full_year", "renewal"), by_key)
            self.assertIn(("tripoli_y2_questions_year", "renewal"), by_key)

            # Purchase post-midterm full plan via installments from wallet.
            inst_quote = by_key[("dentistry_post_midterm", "renewal_installments")]
            self.assertEqual(inst_quote["amount_millimes"], "25000")
            self.assertEqual(inst_quote["schedule_millimes"], ["25000", "15000", "10000"])
            self.client.force_authenticate(user=user)
            response = self.client.post(
                self.wallet_path,
                {
                    "action": "renewal_installments",
                    "plan_id": inst_quote["plan_id"],
                    "price_id": inst_quote["price_id"],
                    "amount_millimes": inst_quote["amount_millimes"],
                    "subscription_id": inst_quote["subscription_id"],
                    "expected_revision": inst_quote["expected_revision"],
                    "schedule_millimes": inst_quote["schedule_millimes"],
                },
                format="json",
                HTTP_IDEMPOTENCY_KEY="raghadhh-post-inst-001",
            )
            self.assertEqual(response.status_code, 200)

        sub.refresh_from_db()
        wallet.refresh_from_db()
        self.assertEqual(sub.plan_version.plan.code, "dentistry_post_midterm")
        self.assertEqual(sub.current_period_ends_at, POST_MIDTERM_ENDS_AT)
        self.assertEqual(wallet.balance_millimes, 175_000)
        assert_wallet_reconciled(wallet)
        grants = set(
            effective_grants_for_user(user=user, at=DEC_2026).values_list(
                "entitlement__code", flat=True
            )
        )
        self.assertIn("content.premium", grants)
        self.assertTrue(
            InstallmentAgreement.objects.filter(
                account=account, subscription=sub, status=InstallmentAgreement.Status.ACTIVE
            ).exists()
        )
        # While an installment agreement is active, only next_installment is offered.
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            next_quotes, next_reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(next_reason)
            self.assertEqual(len(next_quotes), 1)
            self.assertEqual(next_quotes[0]["mode"], "next_installment")
            self.assertEqual(next_quotes[0]["expected_number"], 2)

    def test_refund_of_term_transition_restores_previous_plan_and_period(self) -> None:
        user, account, wallet = self.make_student("refund-term@example.test", cohort_code="year-2")
        sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=20),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            post_quote = next(
                q
                for q in checkout_quotes(user, account)
                if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "renewal"
            )
            result = purchase_subscription(
                authenticated_user_id=user.pk,
                plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                quoted_price_id=Price.objects.get(pk=post_quote["price_id"]).pk,
                quoted_millimes=int(post_quote["amount_millimes"]),
                idempotency_key="refund-term-transition-001",
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
            )
            reviewer = get_user_model().objects.create_user(
                email="term-reviewer@example.test", full_name="Reviewer"
            )
            approver = get_user_model().objects.create_user(
                email="term-approver@example.test", full_name="Approver"
            )
            claim, _ = create_claim(
                payment_id=result.payment_id,
                user=user,
                actor=user,
                kind="voluntary",
                remedy="refund",
                reason="Changed mind on post-midterm",
                receiver_phone="",
                idempotency_key="refund-term-claim-001",
            )
            claim = review_claim(
                claim_id=claim.pk, actor=reviewer, action="approve", reason="Approved"
            )
            consent_to_wallet_refund(
                claim_id=claim.pk, authenticated_user_id=user.pk, approved_amount_minor=50_000
            )
            with patch("apps.wallet2.refunds.has_operational_capability", return_value=True):
                complete_wallet_refund(
                    claim_id=claim.pk, actor_id=approver.pk, reason="Completed term refund"
                )
        sub.refresh_from_db()
        wallet.refresh_from_db()
        self.assertEqual(sub.status, Subscription.Status.ACTIVE)
        self.assertEqual(sub.plan_version.plan.code, "dentistry_pre_midterm")
        self.assertEqual(sub.current_period_ends_at, PRE_MIDTERM_ENDS_AT)
        self.assertEqual(wallet.balance_millimes, 200_000)
        assert_wallet_reconciled(wallet)

    def test_four_month_upgrade_and_loyalty_restricted_prices_in_wallet_and_catalog(self) -> None:
        user, account, wallet = self.make_student("four-month@example.test", cohort_code="year-2")
        self.seed_paid_subscription(
            account=account,
            plan_code="lockin_four_months",
            price_code="lockin_four_months_30_lyd",
            started_at=DEC_2026 - timedelta(days=90),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            self.assertIn(Price.Eligibility.FOUR_MONTH_UPGRADE, price_eligibilities(user=user))
            quotes = checkout_quotes(user, account)
            post_quote = next(
                q
                for q in quotes
                if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "renewal"
            )
            self.assertEqual(post_quote["amount_millimes"], "20000")
            self.assertEqual(
                Price.objects.get(pk=post_quote["price_id"]).code,
                "dentistry_post_midterm_upgrade_20_lyd",
            )
            # Wallet checkout succeeds at the authoritative 20 LYD upgrade price.
            result = purchase_subscription(
                authenticated_user_id=user.pk,
                plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                quoted_price_id=Price.objects.get(pk=post_quote["price_id"]).pk,
                quoted_millimes=20_000,
                idempotency_key="four-month-upgrade-wallet-001",
                renewal_subscription_id=Subscription.objects.get(account=account).pk,
                expected_revision=int(post_quote["expected_revision"]),
            )
            self.assertTrue(result.created)
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 180_000)

    def test_stale_expired_subscription_allows_new_purchase(self) -> None:
        user, account, wallet = self.make_student("stale-exp@example.test", cohort_code="year-1")
        stale_sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=60),
            ends_at=DEC_2026 - timedelta(days=1),
            status=Subscription.Status.ACTIVE,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(reason)
            self.assertTrue(any(q["mode"] == "new" for q in quotes))
            quote = next(
                q
                for q in quotes
                if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "new"
            )
            result = purchase_subscription(
                authenticated_user_id=user.pk,
                plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                quoted_price_id=Price.objects.get(pk=quote["price_id"]).pk,
                quoted_millimes=int(quote["amount_millimes"]),
                idempotency_key="stale-expired-new-001",
            )
            self.assertTrue(result.created)
        stale_sub.refresh_from_db()
        self.assertEqual(stale_sub.status, Subscription.Status.EXPIRED)
        new_sub = Subscription.objects.get(pk=result.subscription_id)
        self.assertEqual(new_sub.status, Subscription.Status.ACTIVE)
        self.assertEqual(new_sub.current_period_ends_at, POST_MIDTERM_ENDS_AT)
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 150_000)

    def test_trial_and_manual_entitlement_grants_preserved(self) -> None:
        user, account, wallet = self.make_student("trial-manual@example.test", cohort_code="year-1")
        defn = EntitlementDefinition.objects.get(code="content.premium")
        manual_grant = EntitlementGrant.objects.create(
            user=user,
            entitlement=defn,
            source_type=EntitlementGrant.SourceType.MANUAL,
            source_id=uuid4(),
            status=EntitlementGrant.Status.ACTIVE,
            starts_at=DEC_2026 - timedelta(days=5),
            ends_at=DEC_2026 + timedelta(days=30),
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            trial_sub, _ = create_trial_for_user(user=user, started_at=DEC_2026 - timedelta(days=1))
            quotes, reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(reason)
            quote = next(
                q
                for q in quotes
                if q["plan_code"] == "dentistry_pre_midterm" and q["mode"] == "trial_conversion"
            )
            result = purchase_subscription(
                authenticated_user_id=user.pk,
                plan_id=Plan.objects.get(code="dentistry_pre_midterm").pk,
                quoted_price_id=Price.objects.get(pk=quote["price_id"]).pk,
                quoted_millimes=int(quote["amount_millimes"]),
                idempotency_key="trial-manual-conv-001",
                trial_subscription_id=trial_sub.pk,
                expected_revision=trial_sub.revision,
            )
            self.assertTrue(result.created)
        manual_grant.refresh_from_db()
        self.assertEqual(manual_grant.status, EntitlementGrant.Status.ACTIVE)
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 170_000)

    def test_benghazi_midterm_to_final_transition(self) -> None:
        user, account, wallet = self.make_student(
            "benghazi-mid@example.test", program_code="dentistry-benghazi", cohort_code="year-2"
        )
        sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="benghazi_dentistry_midterm",
            price_code="benghazi_dentistry_midterm_35_lyd",
            started_at=DEC_2026 - timedelta(days=10),
            ends_at=datetime(2027, 4, 30, 21, 59, 59, tzinfo=UTC),
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(user, account)
            self.assertIsNone(reason)
            plan_codes = {q["plan_code"] for q in quotes}
            self.assertEqual(plan_codes, {"benghazi_dentistry_final"})
            final_quote = next(q for q in quotes if q["mode"] == "renewal")
            self.assertEqual(final_quote["amount_millimes"], "60000")
            result = purchase_subscription(
                authenticated_user_id=user.pk,
                plan_id=Plan.objects.get(code="benghazi_dentistry_final").pk,
                quoted_price_id=Price.objects.get(pk=final_quote["price_id"]).pk,
                quoted_millimes=60_000,
                idempotency_key="benghazi-final-transition-001",
                renewal_subscription_id=sub.pk,
                expected_revision=sub.revision,
            )
            self.assertTrue(result.created)
        sub.refresh_from_db()
        self.assertEqual(sub.plan_version.plan.code, "benghazi_dentistry_final")
        wallet.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 140_000)

    def test_legitimate_restrictions_return_accurate_reasons(self) -> None:
        # 1. Free access cohort (Human Medicine 60)
        hm_user, hm_account, _ = self.make_student(
            "human-med@example.test", program_code="human-medicine", cohort_code="60"
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(hm_user, hm_account)
            self.assertEqual(quotes, [])
            self.assertEqual(reason, "free_access_active")

        # 2. Suspended subscription
        susp_user, susp_account, _ = self.make_student("suspended@example.test")
        self.seed_paid_subscription(
            account=susp_account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=10),
            ends_at=PRE_MIDTERM_ENDS_AT,
            status=Subscription.Status.SUSPENDED,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(susp_user, susp_account)
            self.assertEqual(quotes, [])
            self.assertEqual(reason, "subscription_suspended")

        # 3. Pending manual payment
        pend_user, pend_account, _ = self.make_student("pending-manual@example.test")
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            submit_manual_recharge(
                user=pend_user,
                price=Price.objects.get(code="dentistry_pre_midterm_30_lyd"),
                recharge_codes=["1234567890123"],
                idempotency_key="pending-manual-key-001",
            )
            quotes, reason = checkout_quotes_with_reason(pend_user, pend_account)
            self.assertEqual(quotes, [])
            self.assertEqual(reason, "pending_payment")

        # 4. Frozen wallet via student API
        frz_user, _, _ = self.make_student(
            "frozen-wallet@example.test", balance_millimes=0, frozen=True
        )
        self.client.force_authenticate(user=frz_user)
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            response = self.client.get(self.wallet_path)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data["checkout_quotes"], [])
            self.assertEqual(response.data["checkout_unavailable_reason"], "wallet_frozen")

        # 5. Open refund claim
        ref_user, ref_account, _ = self.make_student("open-refund@example.test")
        _, pay = self.seed_paid_subscription(
            account=ref_account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=5),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        RefundClaim.objects.create(
            payment=pay,
            user=ref_user,
            kind=RefundClaim.Kind.VOLUNTARY,
            remedy="refund",
            status=RefundClaim.Status.REQUESTED,
            reason="Need refund",
            received_at=DEC_2026,
            due_at=DEC_2026 + timedelta(days=7),
            idempotency_key="open-refund-claim-001",
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, reason = checkout_quotes_with_reason(ref_user, ref_account)
            self.assertEqual(quotes, [])
            self.assertEqual(reason, "pending_refund")

    def test_insufficient_wallet_balance_rejected_without_side_effects(self) -> None:
        user, account, wallet = self.make_student("low-bal@example.test", balance_millimes=10_000)
        sub, _ = self.seed_paid_subscription(
            account=account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=10),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            post_quote = next(
                q
                for q in checkout_quotes(user, account)
                if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "renewal"
            )
            with self.assertRaises(ValueError):
                purchase_subscription(
                    authenticated_user_id=user.pk,
                    plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                    quoted_price_id=Price.objects.get(pk=post_quote["price_id"]).pk,
                    quoted_millimes=50_000,
                    idempotency_key="low-bal-post-001",
                    renewal_subscription_id=sub.pk,
                    expected_revision=sub.revision,
                )
        wallet.refresh_from_db()
        sub.refresh_from_db()
        self.assertEqual(wallet.balance_millimes, 10_000)
        self.assertEqual(sub.plan_version.plan.code, "dentistry_pre_midterm")
        self.assertEqual(sub.current_period_ends_at, PRE_MIDTERM_ENDS_AT)

    def test_wallet_manual_and_catalog_parity_and_discount_codes(self) -> None:
        user, account, _ = self.make_student("parity@example.test", cohort_code="year-2")
        self.seed_paid_subscription(
            account=account,
            plan_code="dentistry_pre_midterm",
            price_code="dentistry_pre_midterm_30_lyd",
            started_at=DEC_2026 - timedelta(days=10),
            ends_at=PRE_MIDTERM_ENDS_AT,
        )
        self.client.force_authenticate(user=user)
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            catalog_res = self.client.get(self.catalog_path)
            self.assertEqual(catalog_res.status_code, 200)
            catalog_buyable: dict[str, int] = {}
            for product in catalog_res.data["results"]:
                for plan in product["plans"]:
                    version = plan.get("current_version")
                    if not version or not version.get("prices"):
                        continue
                    price = version["prices"][0]
                    if not price.get("purchase_blocked_reason"):
                        catalog_buyable[plan["code"]] = int(price["amount_minor"])

            wallet_quotes = checkout_quotes(user, account)
            wallet_buyable = {
                q["plan_code"]: int(q["amount_millimes"])
                for q in wallet_quotes
                if not q.get("schedule_millimes")
            }
            self.assertEqual(wallet_buyable, catalog_buyable)

            # Discount code still works on manual checkout for subsequent term.
            post_plan = Plan.objects.get(code="dentistry_post_midterm")
            code = LockinCode.objects.create(
                code="POST25OFF",
                kind=LockinCode.Kind.DISCOUNT,
                discount_percent=25,
                plan=post_plan,
                status=LockinCode.Status.ACTIVE,
            )
            manual_res = submit_manual_recharge(
                user=user,
                price=Price.objects.get(code="dentistry_post_midterm_50_lyd"),
                recharge_codes=["9876543210987"],
                idempotency_key="parity-manual-discount-001",
                lockin_code=code.code,
            )
            self.assertEqual(manual_res.payment.amount_minor, 37_500)
            self.assertEqual(manual_res.submission.status, ManualRechargeSubmission.Status.PENDING)
            # Duplicate pending manual submission rejected.
            with self.assertRaises(ManualPaymentError):
                submit_manual_recharge(
                    user=user,
                    price=Price.objects.get(code="dentistry_full_year_80_lyd"),
                    recharge_codes=["1111111111111"],
                    idempotency_key="parity-manual-dup-002",
                )
