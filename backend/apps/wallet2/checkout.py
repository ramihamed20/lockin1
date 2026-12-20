"""Test-only wallet checkout and explicitly quoted subscription changes."""

import re
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.policies import USER_POLICY_VERSION, policy_effective_at
from apps.entitlements.free_access import free_access_ends_at
from apps.invoices.models import Invoice
from apps.invoices.services import issue_paid_invoice
from apps.payments.events import PaymentSucceeded
from apps.payments.installments import installments_available
from apps.payments.manual_services import price_eligibilities, purchase_block_reason
from apps.payments.models import (
    PARTIAL_COLLECTION_FAILURE_CODE,
    InstallmentAgreement,
    ManualRechargeSubmission,
    Payment,
    PaymentTransition,
)
from apps.payments.questions_upgrades import UPGRADE_BY_ELIGIBILITY, questions_upgrade_for_price
from apps.payments.services import create_payment
from apps.payments.validation import validate_payment_transition
from apps.product_catalog.models import PlanVersion, Price, Product, fixed_period_end
from apps.product_catalog.selectors import (
    active_libyana_price_for_plan,
    plan_version_available_to_user,
)
from apps.refunds.models import Refund, RefundClaim
from apps.subscriptions.models import Subscription, SubscriptionAccount, SubscriptionTransition
from apps.subscriptions.services import (
    create_pending_subscription,
    lock_individual_account,
    paid_period_window,
    refresh_subscription,
    transition_subscription,
)
from platform_core.events import publish_after_commit
from platform_core.wallet_environment import wallet_financial_environment

from .accounting import post_event
from .ledger import assert_wallet_reconciled
from .models import JournalEntry, Wallet, WalletEntry
from .notifications import notify_wallet
from .services import MAX_AMOUNT, WalletUnavailable, next_balance, redeem_prepaid_code
from .trials import conversion_trial, trial_conversion_enabled

_KEY = re.compile(r"[A-Za-z0-9_-]{12,100}", re.ASCII)


@dataclass(frozen=True)
class CheckoutResult:
    payment_id: UUID
    subscription_id: UUID
    invoice_id: UUID
    entry_id: UUID
    created: bool


def to_millimes(amount_minor: int, exponent: int, currency: str) -> int:
    if currency != "LYD" or type(amount_minor) is not int or amount_minor <= 0:
        raise ValueError("A positive LYD amount is required.")
    if type(exponent) is not int or not 0 <= exponent <= 4:
        raise ValueError("Unsupported currency precision.")
    if exponent <= 3:
        result: int = amount_minor * int(10 ** (3 - exponent))
    else:
        result, remainder = divmod(amount_minor, 10)
        if remainder:
            raise ValueError("Amount cannot be represented exactly in millimes.")
    if not 0 < result <= MAX_AMOUNT:
        raise ValueError("Wallet amount out of range.")
    return result


def _result(payment: Payment, account_id: UUID, *, created: bool) -> CheckoutResult:
    entry = WalletEntry.objects.get(
        wallet__account_id=account_id,
        source=WalletEntry.Source.PURCHASE,
        source_reference=str(payment.pk),
        direction=WalletEntry.Direction.DEBIT,
    )
    invoice = Invoice.objects.get(payment=payment)
    if (
        entry.amount_millimes
        != to_millimes(payment.amount_minor, payment.currency_exponent, payment.currency)
        or invoice.total_minor != payment.amount_minor
        or invoice.currency != payment.currency
    ):
        raise WalletUnavailable("Checkout reconciliation required.")
    return CheckoutResult(payment.pk, payment.subscription_id, invoice.pk, entry.pk, created)


@transaction.atomic
def purchase_subscription(
    *,
    authenticated_user_id: UUID,
    plan_id: UUID,
    quoted_price_id: UUID,
    quoted_millimes: int,
    idempotency_key: str,
    renewal_subscription_id: UUID | None = None,
    expected_revision: int | None = None,
    upgrade: bool = False,
    pay_in_installments: bool = False,
    expected_schedule_millimes: list[str] | None = None,
    trial_subscription_id: UUID | None = None,
    card_codes: tuple[str, ...] = (),
    wallet_contribution: int | None = None,
) -> CheckoutResult:
    # Explicit financial environment and independent checkout flag.
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_CHECKOUT_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Wallet checkout is disabled.")
    if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
        raise ValueError("A stable checkout key is required.")
    if type(quoted_millimes) is not int or not 0 < quoted_millimes <= MAX_AMOUNT:
        raise ValueError("Invalid quote.")
    if type(upgrade) is not bool or type(pay_in_installments) is not bool:
        raise ValueError("Invalid checkout mode.")
    if (card_codes or wallet_contribution is not None) and (
        not getattr(settings, "WALLET2_LIBYANA_DEMO_CARDS_ENABLED", False)
        or not 1 <= len(card_codes) <= 5
        or len(set(card_codes)) != len(card_codes)
        or any(not re.fullmatch(r"[0-9]{13}|LK-[A-Z2-7]{26}", code) for code in card_codes)
        or type(wallet_contribution) is not int
        or not 0 <= wallet_contribution < quoted_millimes
    ):
        raise WalletUnavailable("Invalid split funding.")
    renewing = renewal_subscription_id is not None
    converting = trial_subscription_id is not None
    if (upgrade and (not renewing or pay_in_installments)) or (renewing and converting):
        raise WalletUnavailable("Unsupported checkout mode.")
    if converting and not trial_conversion_enabled():
        raise WalletUnavailable("Wallet trial conversion is disabled.")
    if upgrade and getattr(settings, "WALLET2_UPGRADES_ENABLED", False) is not True:
        raise WalletUnavailable("Wallet upgrades are disabled.")
    if pay_in_installments and (
        not isinstance(expected_schedule_millimes, list) or len(expected_schedule_millimes) < 2
    ):
        raise WalletUnavailable("An explicit complete installment schedule is required.")
    if not pay_in_installments and expected_schedule_millimes is not None:
        raise WalletUnavailable("Unexpected installment schedule.")
    if pay_in_installments and getattr(settings, "WALLET2_INSTALLMENTS_ENABLED", False) is not True:
        raise WalletUnavailable("Wallet installments are disabled.")
    if renewing or converting:
        if type(expected_revision) is not int or expected_revision < 1:
            raise WalletUnavailable("Subscription changes require a current explicit quote.")
        if (
            renewing
            and not upgrade
            and getattr(settings, "WALLET2_RENEWALS_ENABLED", False) is not True
        ):
            raise WalletUnavailable("Wallet renewals are disabled.")
    elif expected_revision is not None:
        raise ValueError("Unexpected renewal revision.")
    user = User.objects.filter(
        pk=authenticated_user_id, status=User.Status.ACTIVE, is_active=True
    ).first()
    if user is None or not user.is_email_verified:
        raise WalletUnavailable("Verified active account required.")
    if user.policy_version != settings.ACCOUNT_POLICY_VERSION or user.policy_accepted_at is None:
        raise WalletUnavailable("Current policy must be accepted.")
    if user.policy_version == USER_POLICY_VERSION:
        effective = policy_effective_at()
        if effective is None or effective > timezone.now():
            raise WalletUnavailable("Purchase policy is not yet effective.")
    account = lock_individual_account(user=user)
    if account.status != SubscriptionAccount.Status.ACTIVE:
        raise WalletUnavailable("Account unavailable.")
    key = "wallet2:" + idempotency_key
    context: dict[str, Any] = {
        "mode": "upgrade"
        if upgrade
        else "renewal_installments"
        if (renewing and pay_in_installments)
        else "renewal"
        if renewing
        else "installments"
        if pay_in_installments
        else "new",
        "subscription_id": str(renewal_subscription_id) if renewing else None,
        "expected_revision": expected_revision,
    }
    if converting:
        context.update(
            mode="trial_installments" if pay_in_installments else "trial_conversion",
            subscription_id=str(trial_subscription_id),
        )
    if pay_in_installments:
        context["schedule_millimes"] = expected_schedule_millimes
    funding: dict[str, int] | None = None
    if card_codes:
        if wallet_contribution is None:
            raise WalletUnavailable("Invalid split funding.")
        funding = {
            "wallet_millimes": wallet_contribution,
            "card_millimes": quoted_millimes - wallet_contribution,
        }
        context["funding"] = funding
    existing = (
        Payment.objects.filter(account=account, idempotency_key=key)
        .select_related("price__plan_version")
        .first()
    )
    if existing is not None:
        if (
            existing.method != Payment.Method.WALLET
            or existing.price_snapshot.get(
                "wallet2_context",
                {"mode": "new", "subscription_id": None, "expected_revision": None},
            )
            != context
            or existing.price_id != quoted_price_id
            or existing.price.plan_version.plan_id != plan_id
            or existing.status
            not in (
                Payment.Status.SUCCEEDED,
                Payment.Status.PARTIALLY_REFUNDED,
                Payment.Status.REFUNDED,
            )
            or to_millimes(existing.amount_minor, existing.currency_exponent, existing.currency)
            != quoted_millimes
        ):
            raise WalletUnavailable("Checkout key conflict.")
        return _result(existing, account.pk, created=False)
    if free_access_ends_at(user) is not None:
        raise WalletUnavailable("Free access is currently available.")
    live = list(
        account.subscriptions.select_for_update().filter(
            status__in=(
                Subscription.Status.PENDING,
                Subscription.Status.TRIALING,
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
                Subscription.Status.SUSPENDED,
            )
        )
    )
    if (
        ManualRechargeSubmission.objects.filter(
            user=user,
            status=ManualRechargeSubmission.Status.PENDING,
        ).exists()
        or InstallmentAgreement.objects.filter(
            account=account,
            status=InstallmentAgreement.Status.ACTIVE,
        ).exists()
        or Payment.objects.filter(
            account=account,
            status__in=(Payment.Status.INITIATED, Payment.Status.PENDING),
        ).exists()
    ):
        raise WalletUnavailable(
            "Existing subscription or pending payment requires the existing checkout."
        )
    if (
        RefundClaim.objects.filter(
            payment__account=account,
            status__in=("requested", "needs_info", "approved", "compensating"),
        ).exists()
        or Refund.objects.filter(
            payment__account=account, status__in=(Refund.Status.REQUESTED, Refund.Status.PENDING)
        ).exists()
    ):
        raise WalletUnavailable("An open refund claim requires review.")
    now = timezone.now()
    if not renewing and not converting and live:
        refreshed_live: list[Subscription] = []
        for item in live:
            stale = (
                (
                    item.status == Subscription.Status.ACTIVE
                    and not item.current_period_ends_at
                    and not item.grace_ends_at
                )
                or (
                    item.status == Subscription.Status.ACTIVE
                    and item.current_period_ends_at is not None
                    and item.current_period_ends_at <= now
                    and (
                        item.cancel_at_period_end
                        or not item.grace_ends_at
                        or item.grace_ends_at < now
                    )
                )
                or (
                    item.status == Subscription.Status.GRACE
                    and (not item.grace_ends_at or item.grace_ends_at < now)
                )
                or (
                    item.status == Subscription.Status.TRIALING
                    and item.trial_ends_at is not None
                    and item.trial_ends_at <= now
                    and not trial_conversion_enabled()
                )
            )
            if stale:
                item = refresh_subscription(subscription=item, now=now)
            if item.status in (
                Subscription.Status.PENDING,
                Subscription.Status.TRIALING,
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
                Subscription.Status.SUSPENDED,
            ):
                refreshed_live.append(item)
        live = refreshed_live
    subscription = None
    if renewing:
        if len(live) != 1 or live[0].pk != renewal_subscription_id:
            raise WalletUnavailable("Renewal subscription changed.")
        subscription = live[0]
        active_within_grace = bool(
            subscription.status == Subscription.Status.ACTIVE
            and not subscription.cancel_at_period_end
            and subscription.grace_ends_at
            and subscription.grace_ends_at >= now
        )
        if (
            subscription.revision != expected_revision
            or subscription.status not in (Subscription.Status.ACTIVE, Subscription.Status.GRACE)
            or subscription.payment_verification != Subscription.PaymentVerification.VERIFIED
            or subscription.provisional_payment_id is not None
            or subscription.cancel_at_period_end
            or not subscription.current_period_started_at
            or not subscription.current_period_ends_at
            or (
                subscription.status == Subscription.Status.ACTIVE
                and subscription.current_period_ends_at <= now
                and not active_within_grace
            )
            or (
                subscription.status == Subscription.Status.GRACE
                and (not subscription.grace_ends_at or subscription.grace_ends_at < now)
            )
        ):
            raise WalletUnavailable("Renewal quote or subscription state changed.")
    elif converting:
        subscription = conversion_trial(account=account, live=live, lock=True)
        if (
            subscription is None
            or subscription.pk != trial_subscription_id
            or subscription.revision != expected_revision
        ):
            raise WalletUnavailable("Trial quote or subscription state changed.")
    elif (
        len(live) == 1
        and live[0].status == Subscription.Status.PENDING
        and live[0].provisional_payment_id is None
    ):
        subscription = live[0]
    elif live or conversion_trial(account=account, live=live, lock=True):
        raise WalletUnavailable("Use an explicit renewal quote or existing checkout.")
    price = active_libyana_price_for_plan(
        plan_id=plan_id, eligibilities=price_eligibilities(user=user)
    )
    upgrade_rule = (
        questions_upgrade_for_price(subscription=subscription, price=price) if upgrade else None
    )
    allowed_eligibilities = (
        UPGRADE_BY_ELIGIBILITY
        if upgrade
        else ("", Price.Eligibility.LOYALTY_2026, Price.Eligibility.FOUR_MONTH_UPGRADE)
    )
    if upgrade and not upgrade_rule:
        raise WalletUnavailable("Verified same-term upgrade required.")
    if (
        price.pk != quoted_price_id
        or price.eligibility not in allowed_eligibilities
        or price.plan_version.audience != PlanVersion.Audience.INDIVIDUAL
        or price.plan_version.plan.product.status != Product.Status.ACTIVE
        or not plan_version_available_to_user(version=price.plan_version, user=user)
    ):
        raise WalletUnavailable("Price is not available in the wallet pilot.")
    if price.first_subscription_only and (
        renewing
        or Payment.objects.filter(
            account=account,
            status__in=(
                Payment.Status.SUCCEEDED,
                Payment.Status.PARTIALLY_REFUNDED,
                Payment.Status.REFUNDED,
            ),
        )
        .exclude(failure_code=PARTIAL_COLLECTION_FAILURE_CODE)
        .exists()
    ):
        raise WalletUnavailable("Introductory offer unavailable.")
    term_end = fixed_period_end(price.plan_version)
    if (
        renewing
        and not upgrade
        and (
            subscription is None
            or (term_end is None and subscription.plan_version_id != price.plan_version_id)
        )
    ):
        raise WalletUnavailable(
            "Only the same version of a duration plan may be renewed in this pilot."
        )
    schedule = price.installment_amounts_minor or [] if pay_in_installments else []
    if pay_in_installments and (
        not installments_available(price=price, now=now)
        or any(type(n) is not int or n <= 0 for n in schedule)
        or sum(schedule) != price.amount_minor
    ):
        raise WalletUnavailable("Installment schedule unavailable.")
    if pay_in_installments and expected_schedule_millimes != [
        str(to_millimes(n, price.currency_exponent, price.currency)) for n in schedule
    ]:
        raise WalletUnavailable("Installment schedule changed.")
    charge_minor = schedule[0] if pay_in_installments else price.amount_minor
    amount = to_millimes(charge_minor, price.currency_exponent, price.currency)
    if amount != quoted_millimes:
        raise WalletUnavailable("Price changed. Review the new quote.")
    blocked = purchase_block_reason(subscription=subscription, price=price, now=now)
    if blocked:
        raise WalletUnavailable(blocked)
    wallet = Wallet.objects.select_for_update().filter(account=account).first()
    if wallet is None and card_codes:
        wallet = Wallet.objects.create(account=account)
    if wallet is None or wallet.frozen:
        raise WalletUnavailable("Wallet unavailable.")
    starting_balance = assert_wallet_reconciled(wallet)
    if card_codes:
        if funding is None:
            raise WalletUnavailable("Invalid split funding.")
        if starting_balance < funding["wallet_millimes"]:
            raise WalletUnavailable("Insufficient existing wallet balance.")
        for code in card_codes:
            redeem_prepaid_code(account_id=account.pk, authenticated_user_id=user.pk, code=code)
        wallet.refresh_from_db(fields=("balance_millimes",))
        if assert_wallet_reconciled(wallet) - starting_balance != funding["card_millimes"]:
            raise WalletUnavailable("Cards must cover the quoted card contribution.")
    balance = next_balance(assert_wallet_reconciled(wallet), amount, "debit")
    if subscription is None:
        subscription, created = create_pending_subscription(
            account=account,
            plan_version=price.plan_version,
            idempotency_key=key,
        )
        if not created:
            raise WalletUnavailable("Subscription checkout conflict.")
    previous_version = str(subscription.plan_version_id)
    previous_questions_only = bool((subscription.plan_version.terms or {}).get("questions_only"))
    target_questions_only = bool((price.plan_version.terms or {}).get("questions_only"))
    previous_access = None
    if renewing or converting:
        if (
            subscription.current_period_started_at is None
            or subscription.current_period_ends_at is None
        ):
            raise WalletUnavailable("Subscription checkout conflict.")
        previous_access = {
            "plan_version_id": previous_version,
            "started_at": subscription.current_period_started_at.isoformat(),
            "ends_at": subscription.current_period_ends_at.isoformat(),
        }
    now = timezone.now()
    if upgrade:
        if upgrade_rule is None or subscription.current_period_started_at is None:
            raise WalletUnavailable("Subscription upgrade unavailable.")
        start, end = subscription.current_period_started_at, upgrade_rule.period_ends_at
    else:
        start, end = paid_period_window(subscription=subscription, price=price, effective_at=now)
    same_term_full_switch = bool(
        renewing
        and not upgrade
        and previous_questions_only
        and not target_questions_only
        and subscription.current_period_ends_at is not None
        and end == subscription.current_period_ends_at
    )
    if end <= now or (
        renewing
        and not upgrade
        and not same_term_full_switch
        and subscription.current_period_ends_at is not None
        and end <= subscription.current_period_ends_at
    ):
        raise WalletUnavailable("New paid period must extend access.")
    if converting:
        subscription.trial_plan_version_id = subscription.plan_version_id
        subscription.plan_version = price.plan_version
        subscription.save(update_fields=["trial_plan_version", "plan_version", "updated_at"])
    elif (
        upgrade
        or (renewing and subscription.plan_version_id != price.plan_version_id)
        or (
            subscription.status == Subscription.Status.PENDING
            and subscription.plan_version_id != price.plan_version_id
        )
    ):
        subscription.plan_version = price.plan_version
        subscription.save(update_fields=["plan_version", "updated_at"])
    payment, created = create_payment(
        account=account,
        subscription=subscription,
        price=price,
        idempotency_key=key,
        amount_minor=charge_minor if pay_in_installments else None,
    )
    if not created:
        raise WalletUnavailable("Payment checkout conflict.")
    validate_payment_transition(from_status=payment.status, to_status=Payment.Status.SUCCEEDED)
    WalletEntry.objects.create(
        wallet=wallet,
        direction=WalletEntry.Direction.DEBIT,
        source=WalletEntry.Source.PURCHASE,
        source_reference=str(payment.pk),
        amount_millimes=amount,
        balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    payment.price_snapshot = {
        **payment.price_snapshot,
        "wallet2_context": context,
        "wallet2_paid_start": start.isoformat(),
        "wallet2_paid_end": end.isoformat(),
    }
    if upgrade:
        payment.price_snapshot["wallet2_previous_plan_version"] = previous_version
    if previous_access is not None:
        payment.price_snapshot["wallet2_previous_access"] = previous_access
    if pay_in_installments:
        if not installments_available(price=price, now=now):
            raise WalletUnavailable("Installment schedule expired.")
        agreement = InstallmentAgreement.objects.create(
            account=account,
            subscription=subscription,
            price=price,
            total_amount_minor=price.amount_minor,
            currency=price.currency,
            currency_exponent=price.currency_exponent,
            installment_amounts_minor=schedule,
            anchor_at=now,
        )
        payment.installment_agreement = agreement
        payment.installment_number = 1
    payment.method = Payment.Method.WALLET
    payment.status = Payment.Status.SUCCEEDED
    payment.succeeded_at = now
    payment.revision += 1
    payment.save(
        update_fields=(
            "method",
            "status",
            "succeeded_at",
            "revision",
            "price_snapshot",
            "installment_agreement",
            "installment_number",
            "updated_at",
        )
    )
    PaymentTransition.objects.create(
        payment=payment,
        from_status=Payment.Status.INITIATED,
        to_status=Payment.Status.SUCCEEDED,
        source=PaymentTransition.Source.SYSTEM,
        reason_code="wallet_debit_committed",
        idempotency_key=f"wallet-debit:{payment.pk}",
        source_reference=str(payment.pk),
        effective_at=now,
    )
    activated = transition_subscription(
        subscription_id=subscription.pk,
        to_status=Subscription.Status.ACTIVE,
        reason_code=(
            "wallet_trial_converted"
            if converting
            else "wallet_upgrade_succeeded"
            if upgrade
            else "wallet_payment_succeeded"
        ),
        source=SubscriptionTransition.Source.SYSTEM,
        effective_at=now,
        idempotency_key=f"wallet-payment:{payment.pk}",
        source_reference=str(payment.pk),
        actor=user,
        period_started_at=subscription.current_period_started_at if renewing else start,
        period_ends_at=end,
    )
    if not activated.changed or activated.subscription.status != Subscription.Status.ACTIVE:
        raise WalletUnavailable("Subscription activation failed.")
    activated.subscription.last_payment_at = now
    activated.subscription.save(update_fields=("last_payment_at", "updated_at"))
    if renewing:
        issue_paid_invoice(payment_id=payment.pk, period_override=(start, end))
    else:
        issue_paid_invoice(payment_id=payment.pk)
    post_event(JournalEntry.Kind.PURCHASE, payment.pk)
    notify_wallet(user.pk, "installment" if pay_in_installments else "purchase", payment.pk)
    publish_after_commit(
        PaymentSucceeded(
            payment_id=payment.pk,
            subscription_id=subscription.pk,
            user_id=user.pk,
            amount_minor=payment.amount_minor,
            currency=payment.currency,
            effective_at=now,
        )
    )
    return _result(payment, account.pk, created=True)
