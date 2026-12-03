"""Test-only full-price new subscription checkout. Never expose as a live API."""
from dataclasses import dataclass
import re
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.free_access import free_access_ends_at
from apps.invoices.models import Invoice
from apps.invoices.services import issue_paid_invoice
from apps.payments.events import PaymentSucceeded
from apps.payments.manual_services import price_eligibilities, purchase_block_reason
from apps.payments.models import InstallmentAgreement, ManualRechargeSubmission, Payment, PaymentTransition
from apps.payments.services import create_payment
from apps.payments.validation import validate_payment_transition
from apps.product_catalog.models import PlanVersion, Price, Product
from apps.product_catalog.selectors import active_libyana_price_for_plan, plan_version_available_to_user
from apps.subscriptions.models import Subscription, SubscriptionAccount, SubscriptionTransition
from apps.subscriptions.services import create_pending_subscription, lock_individual_account, paid_period_window, transition_subscription
from platform_core.events import publish_after_commit

from .ledger import assert_wallet_reconciled
from .models import Wallet, WalletEntry
from .services import MAX_AMOUNT, WalletUnavailable, next_balance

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
        result = amount_minor * 10 ** (3 - exponent)
    else:
        result, remainder = divmod(amount_minor, 10)
        if remainder:
            raise ValueError("Amount cannot be represented exactly in millimes.")
    if not 0 < result <= MAX_AMOUNT:
        raise ValueError("Wallet amount out of range.")
    return result


def _result(payment: Payment, account_id: UUID, *, created: bool) -> CheckoutResult:
    entry = WalletEntry.objects.get(
        wallet__account_id=account_id, source=WalletEntry.Source.PURCHASE,
        source_reference=str(payment.pk), direction=WalletEntry.Direction.DEBIT,
    )
    invoice = Invoice.objects.get(payment=payment)
    if (
        entry.amount_millimes != to_millimes(payment.amount_minor, payment.currency_exponent, payment.currency)
        or invoice.total_minor != payment.amount_minor
        or invoice.currency != payment.currency
    ):
        raise WalletUnavailable("Checkout reconciliation required.")
    return CheckoutResult(payment.pk, payment.subscription_id, invoice.pk, entry.pk, created)


@transaction.atomic
def purchase_subscription(
    *, authenticated_user_id: UUID, plan_id: UUID, quoted_price_id: UUID,
    quoted_millimes: int, idempotency_key: str,
) -> CheckoutResult:
    # Hard test-only boundary in addition to the independent feature flag.
    if (
        getattr(settings, "ENVIRONMENT", "") != "testing"
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_CHECKOUT_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Wallet checkout is disabled.")
    if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
        raise ValueError("A stable checkout key is required.")
    if type(quoted_millimes) is not int or not 0 < quoted_millimes <= MAX_AMOUNT:
        raise ValueError("Invalid quote.")
    user = User.objects.filter(pk=authenticated_user_id, status=User.Status.ACTIVE, is_active=True).first()
    if user is None or not user.is_email_verified:
        raise WalletUnavailable("Verified active account required.")
    if user.policy_version != settings.ACCOUNT_POLICY_VERSION or user.policy_accepted_at is None:
        raise WalletUnavailable("Current policy must be accepted.")
    account = lock_individual_account(user=user)
    if account.status != SubscriptionAccount.Status.ACTIVE:
        raise WalletUnavailable("Account unavailable.")
    key = "wallet2:" + idempotency_key
    existing = Payment.objects.filter(account=account, idempotency_key=key).select_related("price__plan_version").first()
    if existing is not None:
        if (
            existing.method != Payment.Method.WALLET
            or existing.price_id != quoted_price_id
            or existing.price.plan_version.plan_id != plan_id
            or existing.status not in (Payment.Status.SUCCEEDED, Payment.Status.PARTIALLY_REFUNDED, Payment.Status.REFUNDED)
            or to_millimes(existing.amount_minor, existing.currency_exponent, existing.currency) != quoted_millimes
        ):
            raise WalletUnavailable("Checkout key conflict.")
        return _result(existing, account.pk, created=False)
    if free_access_ends_at(user) is not None:
        raise WalletUnavailable("Free access is currently available.")
    if account.subscriptions.filter(status__in=(
        Subscription.Status.PENDING, Subscription.Status.TRIALING,
        Subscription.Status.ACTIVE, Subscription.Status.GRACE, Subscription.Status.SUSPENDED,
    )).exists() or ManualRechargeSubmission.objects.filter(
        user=user, status=ManualRechargeSubmission.Status.PENDING,
    ).exists() or InstallmentAgreement.objects.filter(
        account=account, status=InstallmentAgreement.Status.ACTIVE,
    ).exists() or Payment.objects.filter(
        account=account, status__in=(Payment.Status.INITIATED, Payment.Status.PENDING),
    ).exists():
        raise WalletUnavailable("Existing subscription or pending payment requires the existing checkout.")
    price = active_libyana_price_for_plan(plan_id=plan_id, eligibilities=price_eligibilities(user=user))
    # Restricted/introductory offers need separate lifecycle verification.
    if (
        price.pk != quoted_price_id or price.eligibility or price.first_subscription_only
        or price.plan_version.audience != PlanVersion.Audience.INDIVIDUAL
        or price.plan_version.plan.product.status != Product.Status.ACTIVE
        or not plan_version_available_to_user(version=price.plan_version, user=user)
    ):
        raise WalletUnavailable("Price is not available in the wallet pilot.")
    amount = to_millimes(price.amount_minor, price.currency_exponent, price.currency)
    if amount != quoted_millimes:
        raise WalletUnavailable("Price changed. Review the new quote.")
    blocked = purchase_block_reason(subscription=None, price=price, now=timezone.now())
    if blocked:
        raise WalletUnavailable(blocked)
    wallet = Wallet.objects.select_for_update().filter(account=account, frozen=False).first()
    if wallet is None:
        raise WalletUnavailable("Wallet unavailable.")
    balance = next_balance(assert_wallet_reconciled(wallet), amount, "debit")
    subscription, created = create_pending_subscription(
        account=account, plan_version=price.plan_version, idempotency_key=key,
    )
    if not created:
        raise WalletUnavailable("Subscription checkout conflict.")
    payment, created = create_payment(
        account=account, subscription=subscription, price=price, idempotency_key=key,
    )
    if not created:
        raise WalletUnavailable("Payment checkout conflict.")
    now = timezone.now()
    start, end = paid_period_window(subscription=subscription, price=price, effective_at=now)
    validate_payment_transition(from_status=payment.status, to_status=Payment.Status.SUCCEEDED)
    WalletEntry.objects.create(
        wallet=wallet, direction=WalletEntry.Direction.DEBIT, source=WalletEntry.Source.PURCHASE,
        source_reference=str(payment.pk), amount_millimes=amount, balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    payment.method = Payment.Method.WALLET
    payment.status = Payment.Status.SUCCEEDED
    payment.succeeded_at = now
    payment.revision += 1
    payment.save(update_fields=("method", "status", "succeeded_at", "revision", "updated_at"))
    PaymentTransition.objects.create(
        payment=payment, from_status=Payment.Status.INITIATED, to_status=Payment.Status.SUCCEEDED,
        source=PaymentTransition.Source.SYSTEM, reason_code="wallet_debit_committed",
        idempotency_key=f"wallet-debit:{payment.pk}", source_reference=str(payment.pk), effective_at=now,
    )
    activated = transition_subscription(
        subscription_id=subscription.pk, to_status=Subscription.Status.ACTIVE,
        reason_code="wallet_payment_succeeded", source=SubscriptionTransition.Source.SYSTEM,
        effective_at=now, idempotency_key=f"wallet-payment:{payment.pk}",
        source_reference=str(payment.pk), actor=user, period_started_at=start, period_ends_at=end,
    )
    if not activated.changed or activated.subscription.status != Subscription.Status.ACTIVE:
        raise WalletUnavailable("Subscription activation failed.")
    activated.subscription.last_payment_at = now
    activated.subscription.save(update_fields=("last_payment_at", "updated_at"))
    issue_paid_invoice(payment_id=payment.pk)
    publish_after_commit(PaymentSucceeded(
        payment_id=payment.pk, subscription_id=subscription.pk, user_id=user.pk,
        amount_minor=payment.amount_minor, currency=payment.currency, effective_at=now,
    ))
    return _result(payment, account.pk, created=True)
