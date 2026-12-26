"""Platform-wide parameterized subscription availability & checkout parity matrix.

Audits every supported academic cohort, every published subscription plan,
every account lifecycle state, and every permitted/blocked transition across:
- Product Catalog API (GET /api/v1/catalog/products)
- Wallet Checkout API (GET/POST /api/v1/wallet-pilot)
- Manual Libyana Checkout (purchase_block_reason / submit_manual_recharge)
"""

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
    from apps.payments.lockin_codes import redeem_free_subscription_code
    from apps.payments.manual_services import (
        ManualPaymentError,
        price_eligibilities,
        purchase_block_reason,
        submit_manual_recharge,
    )
    from apps.payments.models import InstallmentAgreement, LockinCode, Payment
    from apps.product_catalog.dentistry_terms import (
        FIRST_MONTH_OFFER_ENDS_AT,
        POST_MIDTERM_ENDS_AT,
        PRE_MIDTERM_ENDS_AT,
    )
    from apps.product_catalog.models import Plan, Price
    from apps.product_catalog.selectors import active_libyana_price_for_plan
    from apps.refunds.models import RefundClaim
    from apps.subscriptions.models import Subscription, SubscriptionAccount
    from apps.subscriptions.services import create_trial_for_user

    from .checkout import purchase_subscription
    from .ledger import assert_wallet_reconciled
    from .models import Wallet, WalletEntry
    from .quotes import checkout_quotes_with_reason

DEC_2026 = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
MAR_2027 = datetime(2027, 3, 1, 12, 0, tzinfo=UTC)
BENGHAZI_MIDTERM_END = datetime(2027, 4, 30, 21, 59, 59, tzinfo=UTC)
BENGHAZI_FINAL_END = datetime(2027, 8, 6, 21, 59, 59, tzinfo=UTC)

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

ALL_COHORT_SPECS: tuple[tuple[str | None, str | None], ...] = (
    ("dentistry-tripoli", "year-1"),
    ("dentistry-tripoli", "year-2"),
    ("dentistry-benghazi", "year-1"),
    ("dentistry-benghazi", "year-2"),
    ("dentistry-zawiya", "year-1"),
    ("dentistry-zawiya", "year-2"),
    ("human-medicine", "60"),
    ("human-medicine", "61"),
    ("medical-sciences-tripoli", "preparatory"),
    (None, None),
)


@skipUnless(apps.is_installed("apps.wallet2"), "Wallet pilot not installed")
@override_settings(**FULL_WALLET_SETTINGS)
class PlatformWideSubscriptionAvailabilityMatrixTests(APITestCase):
    wallet_path = "/api/v1/wallet-pilot"
    catalog_path = "/api/v1/catalog/products"

    def make_user(
        self,
        email: str,
        *,
        program_code: str | None = "dentistry-tripoli",
        cohort_code: str | None = "year-2",
        create_account: bool = True,
        account_status: str = SubscriptionAccount.Status.ACTIVE,
        balance_millimes: int = 200_000,
        frozen: bool = False,
    ) -> tuple[User, SubscriptionAccount | None, Wallet | None]:
        cohort = (
            StudentCohort.objects.get(program__code=program_code, code=cohort_code)
            if program_code and cohort_code
            else None
        )
        user = get_user_model().objects.create_user(
            email=email,
            full_name=email.split("@")[0],
            email_verified_at=DEC_2026 - timedelta(days=30),
            policy_version=settings.ACCOUNT_POLICY_VERSION,
            policy_accepted_at=DEC_2026 - timedelta(days=30),
            cohort=cohort,
        )
        if not create_account:
            return user, None, None
        account, _ = SubscriptionAccount.objects.get_or_create(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            defaults={"display_name": user.full_name, "status": account_status},
        )
        if account.status != account_status:
            account.status = account_status
            account.save(update_fields=["status"])
        wallet = Wallet.objects.create(
            account=account, balance_millimes=balance_millimes, frozen=frozen
        )
        if balance_millimes > 0 and not frozen:
            WalletEntry.objects.create(
                wallet=wallet,
                direction=WalletEntry.Direction.CREDIT,
                source=WalletEntry.Source.TRANSFER,
                source_reference=f"matrix-seed:{email}",
                amount_millimes=balance_millimes,
                balance_after_millimes=balance_millimes,
            )
        return user, account, wallet

    def seed_subscription(
        self,
        *,
        account: SubscriptionAccount,
        plan_code: str,
        price_code: str | None,
        started_at: datetime,
        ends_at: datetime,
        status: str = Subscription.Status.ACTIVE,
        grace_ends_at: datetime | None = None,
        cancel_at_period_end: bool = False,
        payment_created_at: datetime | None = None,
    ) -> tuple[Subscription, Payment | None]:
        plan = Plan.objects.select_related("current_version").get(code=plan_code)
        if plan.current_version is None:
            self.fail(f"Expected current_version on {plan_code}")
        sub = Subscription.objects.create(
            account=account,
            plan_version=plan.current_version,
            status=status,
            payment_verification=Subscription.PaymentVerification.VERIFIED,
            started_at=started_at,
            current_period_started_at=started_at,
            current_period_ends_at=ends_at,
            grace_ends_at=grace_ends_at,
            cancel_at_period_end=cancel_at_period_end,
            last_payment_at=started_at if price_code else None,
        )
        payment = None
        if price_code is not None:
            price = Price.objects.get(code=price_code)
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
                idempotency_key=f"matrix-pay:{sub.pk}:{price.code}",
                price_snapshot={"plan_code": plan_code, "price_code": price_code},
            )
            Payment.objects.filter(pk=payment.pk).update(
                created_at=payment_created_at or started_at
            )
            payment.refresh_from_db()
        return sub, payment

    def catalog_buyable_map(self, user: User) -> dict[str, tuple[int, bool]]:
        self.client.force_authenticate(user=user)
        res = self.client.get(self.catalog_path)
        self.assertEqual(res.status_code, 200)
        buyable: dict[str, tuple[int, bool]] = {}
        for product in res.data["results"]:
            for plan in product["plans"]:
                version = plan.get("current_version")
                if not version or not version.get("prices"):
                    continue
                price = version["prices"][0]
                if not price.get("purchase_blocked_reason"):
                    buyable[plan["code"]] = (
                        int(price["amount_minor"]),
                        bool(price.get("installments_available")),
                    )
        return buyable

    def wallet_buyable_map(self, user: User) -> tuple[dict[str, tuple[int, bool]], str | None]:
        self.client.force_authenticate(user=user)
        res = self.client.get(self.wallet_path)
        self.assertEqual(res.status_code, 200)
        quotes = res.data["checkout_quotes"]
        reason = res.data["checkout_unavailable_reason"]
        installment_plans = {q["plan_code"] for q in quotes if q.get("schedule_millimes")}
        buyable = {
            q["plan_code"]: (int(q["amount_millimes"]), q["plan_code"] in installment_plans)
            for q in quotes
            if not q.get("schedule_millimes") and q.get("plan_code")
        }
        return buyable, reason

    def test_all_cohorts_across_dec_2026_and_mar_2027_catalog_wallet_manual_parity(self) -> None:
        expected_dec_2026: dict[tuple[str | None, str | None], set[str]] = {
            ("dentistry-tripoli", "year-1"): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
                "tripoli_y1_questions_pre",
                "tripoli_y1_questions_year",
            },
            ("dentistry-tripoli", "year-2"): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
                "tripoli_y2_questions_pre",
                "tripoli_y2_questions_year",
            },
            ("dentistry-benghazi", "year-1"): {
                "benghazi_dentistry_midterm",
                "benghazi_dentistry_final",
            },
            ("dentistry-benghazi", "year-2"): {
                "benghazi_dentistry_midterm",
                "benghazi_dentistry_final",
            },
            ("dentistry-zawiya", "year-1"): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
            },
            ("dentistry-zawiya", "year-2"): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
            },
            ("human-medicine", "60"): set(),
            ("human-medicine", "61"): set(),
            ("medical-sciences-tripoli", "preparatory"): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
            },
            (None, None): {
                "dentistry_pre_midterm",
                "dentistry_post_midterm",
                "dentistry_full_year",
            },
        }
        expected_mar_2027: dict[tuple[str | None, str | None], set[str]] = {
            ("dentistry-tripoli", "year-1"): {
                "dentistry_post_midterm",
                "dentistry_full_year",
                "tripoli_y1_questions_post",
                "tripoli_y1_questions_year",
            },
            ("dentistry-tripoli", "year-2"): {
                "dentistry_post_midterm",
                "dentistry_full_year",
                "tripoli_y2_questions_post",
                "tripoli_y2_questions_year",
            },
            ("dentistry-benghazi", "year-1"): {
                "benghazi_dentistry_midterm",
                "benghazi_dentistry_final",
            },
            ("dentistry-benghazi", "year-2"): {
                "benghazi_dentistry_midterm",
                "benghazi_dentistry_final",
            },
            ("dentistry-zawiya", "year-1"): {"dentistry_post_midterm", "dentistry_full_year"},
            ("dentistry-zawiya", "year-2"): {"dentistry_post_midterm", "dentistry_full_year"},
            ("human-medicine", "60"): {"dentistry_post_midterm", "dentistry_full_year"},
            ("human-medicine", "61"): {"dentistry_post_midterm", "dentistry_full_year"},
            ("medical-sciences-tripoli", "preparatory"): {
                "dentistry_post_midterm",
                "dentistry_full_year",
            },
            (None, None): {"dentistry_post_midterm", "dentistry_full_year"},
        }

        for label, now, expected_map in (
            ("dec-2026", DEC_2026, expected_dec_2026),
            ("mar-2027", MAR_2027, expected_mar_2027),
        ):
            for idx, (program_code, cohort_code) in enumerate(ALL_COHORT_SPECS):
                with self.subTest(date=label, program=program_code, cohort=cohort_code):
                    user, _, _ = self.make_user(
                        f"matrix-{label}-{idx}@example.test",
                        program_code=program_code,
                        cohort_code=cohort_code,
                    )
                    with patch("django.utils.timezone.now", return_value=now):
                        catalog_map = self.catalog_buyable_map(user)
                        wallet_map, reason = self.wallet_buyable_map(user)
                        expected_codes = expected_map[(program_code, cohort_code)]

                        self.assertEqual(set(catalog_map), expected_codes)
                        self.assertEqual(wallet_map, catalog_map)

                        if not expected_codes:
                            self.assertEqual(reason, "free_access_active")
                        else:
                            self.assertIsNone(reason)
                            # Academic scope isolation: Benghazi vs non-Benghazi never cross.
                            if program_code == "dentistry-benghazi":
                                self.assertFalse(
                                    any(c.startswith("dentistry_") for c in wallet_map)
                                )
                            else:
                                self.assertFalse(any(c.startswith("benghazi_") for c in wallet_map))
                            # Manual checkout accepts one eligible plan cleanly.
                            sample_code = sorted(expected_codes)[0]
                            price = active_libyana_price_for_plan(
                                plan_id=Plan.objects.get(code=sample_code).pk,
                                eligibilities=price_eligibilities(user=user),
                            )
                            self.assertIsNone(
                                purchase_block_reason(subscription=None, price=price, now=now)
                            )

    def test_account_lifecycle_state_matrix_eligible_and_restricted(self) -> None:
        # 1. Verified user with NO SubscriptionAccount row yet: GET is read-only & returns quotes.
        with self.subTest(state="new_without_account"):
            user, _, _ = self.make_user("no-account@example.test", create_account=False)
            with patch("django.utils.timezone.now", return_value=DEC_2026):
                catalog_map = self.catalog_buyable_map(user)
                wallet_map, reason = self.wallet_buyable_map(user)
                self.assertEqual(wallet_map, catalog_map)
                self.assertIsNone(reason)
                self.assertGreater(len(wallet_map), 0)
                # GET must stay read-only and not create a SubscriptionAccount or Wallet.
                self.assertFalse(SubscriptionAccount.objects.filter(primary_user=user).exists())
                self.assertFalse(Wallet.objects.filter(account__primary_user=user).exists())

        # 2. Orphaned PENDING subscription (no pending payment/submission) allows checkout.
        with self.subTest(state="orphaned_pending"):
            user, account, wallet = self.make_user("orphaned-pending@example.test")
            if account is None or wallet is None:
                self.fail("Expected account and wallet")
            version = Plan.objects.get(code="dentistry_pre_midterm").current_version
            if version is None:
                self.fail("Expected a published pre-midterm plan version")
            pending_sub = Subscription.objects.create(
                account=account,
                plan_version=version,
                status=Subscription.Status.PENDING,
                status_reason="awaiting_payment",
            )
            with patch("django.utils.timezone.now", return_value=DEC_2026):
                catalog_map = self.catalog_buyable_map(user)
                wallet_map, reason = self.wallet_buyable_map(user)
                self.assertEqual(wallet_map, catalog_map)
                self.assertIsNone(reason)
                quotes, _ = checkout_quotes_with_reason(user, account)
                post_q = next(
                    q
                    for q in quotes
                    if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "new"
                )
                result = purchase_subscription(
                    authenticated_user_id=user.pk,
                    plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                    quoted_price_id=Price.objects.get(pk=post_q["price_id"]).pk,
                    quoted_millimes=int(post_q["amount_millimes"]),
                    idempotency_key=uuid4().hex,
                )
                self.assertEqual(result.subscription_id, pending_sub.pk)
            pending_sub.refresh_from_db()
            wallet.refresh_from_db()
            self.assertEqual(pending_sub.status, Subscription.Status.ACTIVE)
            self.assertEqual(pending_sub.plan_version.plan.code, "dentistry_post_midterm")
            self.assertEqual(wallet.balance_millimes, 150_000)
            assert_wallet_reconciled(wallet)

        # 3. Active trial, expired trial, expired paid, cancelled paid, stale expired grace,
        #    active grace, manual entitlement grant, free subscription code.
        for state in (
            "active_trial",
            "expired_trial",
            "expired_paid",
            "cancelled_paid",
            "stale_expired_active",
            "stale_expired_grace",
            "active_grace",
            "manual_entitlement_grant",
            "free_subscription_code",
        ):
            with self.subTest(state=state):
                user, account, _ = self.make_user(f"lifecycle-{state}@example.test")
                if account is None:
                    self.fail("Expected account")
                with patch("django.utils.timezone.now", return_value=DEC_2026):
                    if state == "active_trial":
                        create_trial_for_user(user=user, started_at=DEC_2026 - timedelta(days=2))
                    elif state == "expired_trial":
                        trial_sub, _ = create_trial_for_user(
                            user=user, started_at=DEC_2026 - timedelta(days=40)
                        )
                        trial_sub.status = Subscription.Status.EXPIRED
                        trial_sub.save(update_fields=["status"])
                    elif state == "expired_paid":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=40),
                            ends_at=DEC_2026 - timedelta(days=5),
                            status=Subscription.Status.EXPIRED,
                        )
                    elif state == "cancelled_paid":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=40),
                            ends_at=DEC_2026 - timedelta(days=5),
                            status=Subscription.Status.CANCELLED,
                        )
                    elif state == "stale_expired_active":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=40),
                            ends_at=DEC_2026 - timedelta(hours=2),
                            status=Subscription.Status.ACTIVE,
                        )
                    elif state == "stale_expired_grace":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=40),
                            ends_at=DEC_2026 - timedelta(days=5),
                            grace_ends_at=DEC_2026 - timedelta(hours=2),
                            status=Subscription.Status.GRACE,
                        )
                    elif state == "active_grace":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=40),
                            ends_at=DEC_2026 - timedelta(days=1),
                            grace_ends_at=DEC_2026 + timedelta(days=2),
                            status=Subscription.Status.GRACE,
                        )
                    elif state == "manual_entitlement_grant":
                        EntitlementGrant.objects.create(
                            user=user,
                            entitlement=EntitlementDefinition.objects.get(code="content.premium"),
                            source_type=EntitlementGrant.SourceType.MANUAL,
                            source_id=uuid4(),
                            status=EntitlementGrant.Status.ACTIVE,
                            starts_at=DEC_2026 - timedelta(days=2),
                            ends_at=DEC_2026 + timedelta(days=30),
                        )
                    elif state == "free_subscription_code":
                        code = LockinCode.objects.create(
                            code=f"FREEPRE{uuid4().hex[:6].upper()}",
                            kind=LockinCode.Kind.FREE_SUBSCRIPTION,
                            plan=Plan.objects.get(code="dentistry_pre_midterm"),
                            status=LockinCode.Status.ACTIVE,
                        )
                        redeem_free_subscription_code(
                            raw_code=code.code,
                            user=user,
                            idempotency_key=f"free-sub-{code.code}",
                        )

                    catalog_map = self.catalog_buyable_map(user)
                    wallet_map, reason = self.wallet_buyable_map(user)
                    self.assertEqual(wallet_map, catalog_map)
                    self.assertIsNone(reason)
                    self.assertGreater(len(wallet_map), 0)

        # 4. Restricted lifecycle states must remain blocked with accurate reason codes.
        restricted_cases = (
            ("pending_manual_submission", "pending_payment"),
            ("pending_payment_row", "pending_payment"),
            ("open_refund_claim", "pending_refund"),
            ("suspended_subscription", "subscription_suspended"),
            ("cancellation_scheduled", "cancellation_scheduled"),
            ("frozen_wallet", "wallet_frozen"),
            ("inactive_account", "account_unavailable"),
        )
        for state, expected_reason in restricted_cases:
            with self.subTest(restricted_state=state):
                user, account, _ = self.make_user(
                    f"restricted-{state}@example.test",
                    account_status=(
                        SubscriptionAccount.Status.CLOSED
                        if state == "inactive_account"
                        else SubscriptionAccount.Status.ACTIVE
                    ),
                    balance_millimes=0 if state == "frozen_wallet" else 100_000,
                    frozen=(state == "frozen_wallet"),
                )
                if account is None:
                    self.fail("Expected account")
                with patch("django.utils.timezone.now", return_value=DEC_2026):
                    if state == "pending_manual_submission":
                        submit_manual_recharge(
                            user=user,
                            price=Price.objects.get(code="dentistry_pre_midterm_30_lyd"),
                            recharge_codes=["5555555555555"],
                            idempotency_key="matrix-pending-sub-001",
                        )
                    elif state == "pending_payment_row":
                        sub, _ = self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code=None,
                            started_at=DEC_2026 - timedelta(days=1),
                            ends_at=PRE_MIDTERM_ENDS_AT,
                        )
                        Payment.objects.create(
                            account=account,
                            subscription=sub,
                            price=Price.objects.get(code="dentistry_post_midterm_50_lyd"),
                            amount_minor=50_000,
                            currency="LYD",
                            currency_exponent=3,
                            method=Payment.Method.WALLET,
                            status=Payment.Status.PENDING,
                            initiated_at=DEC_2026,
                            idempotency_key="matrix-pending-pay-row-001",
                            price_snapshot={},
                        )
                    elif state == "open_refund_claim":
                        _, pay = self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=5),
                            ends_at=PRE_MIDTERM_ENDS_AT,
                        )
                        if pay is None:
                            self.fail("Expected payment")
                        RefundClaim.objects.create(
                            payment=pay,
                            user=user,
                            kind=RefundClaim.Kind.VOLUNTARY,
                            remedy="refund",
                            status=RefundClaim.Status.REQUESTED,
                            reason="Matrix refund test",
                            received_at=DEC_2026,
                            due_at=DEC_2026 + timedelta(days=7),
                            idempotency_key="matrix-refund-claim-001",
                        )
                    elif state == "suspended_subscription":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=5),
                            ends_at=PRE_MIDTERM_ENDS_AT,
                            status=Subscription.Status.SUSPENDED,
                        )
                    elif state == "cancellation_scheduled":
                        self.seed_subscription(
                            account=account,
                            plan_code="dentistry_pre_midterm",
                            price_code="dentistry_pre_midterm_30_lyd",
                            started_at=DEC_2026 - timedelta(days=5),
                            ends_at=PRE_MIDTERM_ENDS_AT,
                            cancel_at_period_end=True,
                        )

                    wallet_map, reason = self.wallet_buyable_map(user)
                    self.assertEqual(wallet_map, {})
                    self.assertEqual(reason, expected_reason)

    def test_permitted_and_blocked_subscription_transitions_matrix(self) -> None:
        transition_cases: tuple[
            tuple[
                str,
                str,
                str,
                str,
                str | None,
                datetime,
                datetime,
                dict[str, tuple[str, int]],
                str | None,
            ],
            ...,
        ] = (
            # (name, program, cohort, plan, price, ends_at, now, expected, empty_reason)
            (
                "tripoli_y2_pre_to_subsequent",
                "dentistry-tripoli",
                "year-2",
                "dentistry_pre_midterm",
                "dentistry_pre_midterm_30_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                    "tripoli_y2_questions_year": ("renewal", 50_000),
                },
                None,
            ),
            (
                "tripoli_y2_questions_pre_paid_upgrade_and_subsequent",
                "dentistry-tripoli",
                "year-2",
                "tripoli_y2_questions_pre",
                "tripoli_y2_questions_pre_15_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_pre_midterm": ("upgrade", 15_000),
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                    "tripoli_y2_questions_year": ("renewal", 50_000),
                },
                None,
            ),
            (
                "tripoli_y2_questions_pre_gifted_full_price_switch",
                "dentistry-tripoli",
                "year-2",
                "tripoli_y2_questions_pre",
                None,
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_pre_midterm": ("renewal", 30_000),
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                    "tripoli_y2_questions_year": ("renewal", 50_000),
                },
                None,
            ),
            (
                "tripoli_y2_questions_post_to_full_upgrade_in_mar_2027",
                "dentistry-tripoli",
                "year-2",
                "tripoli_y2_questions_post",
                "tripoli_y2_questions_post_35_lyd",
                POST_MIDTERM_ENDS_AT,
                MAR_2027,
                {
                    "dentistry_post_midterm": ("upgrade", 15_000),
                    "dentistry_full_year": ("renewal", 80_000),
                },
                None,
            ),
            (
                "tripoli_y2_questions_year_to_full_year_upgrade",
                "dentistry-tripoli",
                "year-2",
                "tripoli_y2_questions_year",
                "tripoli_y2_questions_year_50_lyd",
                POST_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_pre_midterm": ("renewal", 30_000),
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("upgrade", 30_000),
                },
                None,
            ),
            (
                "tripoli_y2_full_year_already_covered",
                "dentistry-tripoli",
                "year-2",
                "dentistry_full_year",
                "dentistry_full_year_80_lyd",
                POST_MIDTERM_ENDS_AT,
                DEC_2026,
                {},
                "already_covered",
            ),
            (
                "benghazi_y1_midterm_to_final",
                "dentistry-benghazi",
                "year-1",
                "benghazi_dentistry_midterm",
                "benghazi_dentistry_midterm_35_lyd",
                BENGHAZI_MIDTERM_END,
                DEC_2026,
                {"benghazi_dentistry_final": ("renewal", 60_000)},
                None,
            ),
            (
                "benghazi_y2_final_already_covered",
                "dentistry-benghazi",
                "year-2",
                "benghazi_dentistry_final",
                "benghazi_dentistry_final_60_lyd",
                BENGHAZI_FINAL_END,
                DEC_2026,
                {},
                "already_covered",
            ),
            (
                "zawiya_y1_pre_to_subsequent",
                "dentistry-zawiya",
                "year-1",
                "dentistry_pre_midterm",
                "dentistry_pre_midterm_30_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                },
                None,
            ),
            (
                "preparatory_pre_to_subsequent",
                "medical-sciences-tripoli",
                "preparatory",
                "dentistry_pre_midterm",
                "dentistry_pre_midterm_30_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                },
                None,
            ),
            (
                "legacy_four_month_upgrade_20_lyd",
                "dentistry-tripoli",
                "year-1",
                "lockin_four_months",
                "lockin_four_months_30_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_post_midterm": ("renewal", 20_000),
                    "dentistry_full_year": ("renewal", 20_000),
                    "tripoli_y1_questions_year": ("renewal", 50_000),
                },
                None,
            ),
            (
                "tripoli_y1_questions_pre_paid_upgrade_and_subsequent",
                "dentistry-tripoli",
                "year-1",
                "tripoli_y1_questions_pre",
                "tripoli_y1_questions_pre_15_lyd",
                PRE_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_pre_midterm": ("upgrade", 15_000),
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("renewal", 80_000),
                    "tripoli_y1_questions_year": ("renewal", 50_000),
                },
                None,
            ),
            (
                "tripoli_y1_questions_post_to_full_upgrade_in_mar_2027",
                "dentistry-tripoli",
                "year-1",
                "tripoli_y1_questions_post",
                "tripoli_y1_questions_post_35_lyd",
                POST_MIDTERM_ENDS_AT,
                MAR_2027,
                {
                    "dentistry_post_midterm": ("upgrade", 15_000),
                    "dentistry_full_year": ("renewal", 80_000),
                },
                None,
            ),
            (
                "tripoli_y1_questions_year_to_full_year_upgrade",
                "dentistry-tripoli",
                "year-1",
                "tripoli_y1_questions_year",
                "tripoli_y1_questions_year_50_lyd",
                POST_MIDTERM_ENDS_AT,
                DEC_2026,
                {
                    "dentistry_pre_midterm": ("renewal", 30_000),
                    "dentistry_post_midterm": ("renewal", 50_000),
                    "dentistry_full_year": ("upgrade", 30_000),
                },
                None,
            ),
        )

        for (
            name,
            program_code,
            cohort_code,
            cur_plan,
            cur_price,
            ends_at,
            now,
            expected,
            expected_reason,
        ) in transition_cases:
            with self.subTest(transition=name):
                user, account, _ = self.make_user(
                    f"trans-{name}@example.test",
                    program_code=program_code,
                    cohort_code=cohort_code,
                )
                if account is None:
                    self.fail("Expected account")
                self.seed_subscription(
                    account=account,
                    plan_code=cur_plan,
                    price_code=cur_price,
                    started_at=now - timedelta(days=15),
                    ends_at=ends_at,
                )
                with patch("django.utils.timezone.now", return_value=now):
                    quotes, reason = checkout_quotes_with_reason(user, account)
                    actual = {
                        q["plan_code"]: (q["mode"], int(q["amount_millimes"]))
                        for q in quotes
                        if not q.get("schedule_millimes")
                    }
                    self.assertEqual(actual, expected)
                    self.assertEqual(reason, expected_reason)

                    # Catalog parity check for every transition.
                    catalog_map = self.catalog_buyable_map(user)
                    self.assertEqual(
                        {k: v[0] for k, v in catalog_map.items()},
                        {k: v[1] for k, v in expected.items()},
                    )

    def test_loyalty_2026_restricted_price_parity_and_active_installment_lock(self) -> None:
        # Pre-Oct-10 legacy subscriber receives LOYALTY_2026 prices across catalog & wallet.
        user, account, _ = self.make_user("loyalty-matrix@example.test", cohort_code="year-1")
        if account is None:
            self.fail("Expected account")
        self.seed_subscription(
            account=account,
            plan_code="lockin_first_month",
            price_code="lockin_first_month_5_lyd",
            started_at=FIRST_MONTH_OFFER_ENDS_AT - timedelta(days=20),
            ends_at=FIRST_MONTH_OFFER_ENDS_AT + timedelta(days=10),
            status=Subscription.Status.EXPIRED,
            payment_created_at=FIRST_MONTH_OFFER_ENDS_AT - timedelta(days=5),
        )
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            catalog_map = self.catalog_buyable_map(user)
            wallet_map, reason = self.wallet_buyable_map(user)
            self.assertIsNone(reason)
            self.assertEqual(wallet_map, catalog_map)
            self.assertEqual(wallet_map["dentistry_pre_midterm"][0], 25_000)
            self.assertEqual(wallet_map["dentistry_full_year"][0], 70_000)

        # Active installment agreement blocks buying another plan in both wallet & manual checkout.
        inst_user, inst_account, _ = self.make_user(
            "active-inst-lock@example.test", cohort_code="year-1"
        )
        if inst_account is None:
            self.fail("Expected account")
        with patch("django.utils.timezone.now", return_value=DEC_2026):
            quotes, _ = checkout_quotes_with_reason(inst_user, inst_account)
            post_inst = next(
                q
                for q in quotes
                if q["plan_code"] == "dentistry_post_midterm" and q["mode"] == "installments"
            )
            purchase_subscription(
                authenticated_user_id=inst_user.pk,
                plan_id=Plan.objects.get(code="dentistry_post_midterm").pk,
                quoted_price_id=Price.objects.get(pk=post_inst["price_id"]).pk,
                quoted_millimes=int(post_inst["amount_millimes"]),
                idempotency_key="matrix-inst-lock-001",
                pay_in_installments=True,
                expected_schedule_millimes=post_inst["schedule_millimes"],
            )
            self.assertTrue(
                InstallmentAgreement.objects.filter(
                    account=inst_account, status=InstallmentAgreement.Status.ACTIVE
                ).exists()
            )
            next_quotes, _ = checkout_quotes_with_reason(inst_user, inst_account)
            self.assertEqual([q["mode"] for q in next_quotes], ["next_installment"])
            self.assertEqual(self.catalog_buyable_map(inst_user), {})
            with self.assertRaises(ManualPaymentError):
                submit_manual_recharge(
                    user=inst_user,
                    price=Price.objects.get(code="dentistry_full_year_80_lyd"),
                    recharge_codes=["2222222222222"],
                    idempotency_key="matrix-inst-manual-blocked-001",
                )
