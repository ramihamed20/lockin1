"""Explicit next-installment payment for test-only, wallet-funded agreements."""

from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.policies import USER_POLICY_VERSION, policy_effective_at
from apps.audit.models import AuditRecord
from apps.invoices.services import issue_paid_invoice
from apps.payments.installments import installment_snapshot, is_installment_suspension
from apps.payments.models import (
    InstallmentAgreement,
    ManualRechargeSubmission,
    Payment,
    PaymentTransition,
)
from apps.payments.services import create_payment
from apps.refunds.models import Refund, RefundClaim
from apps.subscriptions.models import Subscription, SubscriptionAccount
from apps.subscriptions.services import lock_individual_account, refresh_subscription
from platform_core.wallet_environment import wallet_financial_environment

from .accounting import post_event
from .checkout import _KEY, CheckoutResult, _result, to_millimes
from .ledger import assert_wallet_reconciled
from .models import JournalEntry, Wallet, WalletEntry
from .notifications import notify_wallet
from .services import WalletUnavailable, next_balance


@transaction.atomic
def pay_next_installment(
    *,
    authenticated_user_id: UUID,
    agreement_id: UUID,
    expected_number: int,
    quoted_millimes: int,
    idempotency_key: str,
) -> CheckoutResult:
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
        or getattr(settings, "WALLET2_CHECKOUT_ENABLED", False) is not True
        or getattr(settings, "WALLET2_INSTALLMENTS_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Wallet installments disabled.")
    if (
        not isinstance(idempotency_key, str)
        or not _KEY.fullmatch(idempotency_key)
        or type(expected_number) is not int
        or expected_number < 2
        or type(quoted_millimes) is not int
        or quoted_millimes <= 0
    ):
        raise ValueError("An exact installment quote is required.")
    user = User.objects.filter(
        pk=authenticated_user_id,
        status=User.Status.ACTIVE,
        is_active=True,
        email_verified_at__isnull=False,
    ).first()
    if (
        not user
        or user.policy_version != settings.ACCOUNT_POLICY_VERSION
        or not user.policy_accepted_at
    ):
        raise WalletUnavailable("Verified account with accepted policy required.")
    if user.policy_version == USER_POLICY_VERSION:
        effective = policy_effective_at()
        if effective is None or effective > timezone.now():
            raise WalletUnavailable("Purchase policy is not effective.")
    account = lock_individual_account(user=user)
    if account.status != SubscriptionAccount.Status.ACTIVE:
        raise WalletUnavailable("Account unavailable.")
    key = "wallet2:" + idempotency_key
    existing = Payment.objects.filter(account=account, idempotency_key=key).first()
    if existing:
        if (
            existing.method != Payment.Method.WALLET
            or existing.installment_agreement_id != agreement_id
            or existing.installment_number != expected_number
            or existing.status
            not in (
                Payment.Status.SUCCEEDED,
                Payment.Status.PARTIALLY_REFUNDED,
                Payment.Status.REFUNDED,
            )
            or to_millimes(existing.amount_minor, existing.currency_exponent, existing.currency)
            != quoted_millimes
        ):
            raise WalletUnavailable("Installment key conflict.")
        return _result(existing, account.pk, created=False)
    stub = InstallmentAgreement.objects.get(pk=agreement_id, account=account)
    sub = Subscription.objects.select_for_update().get(pk=stub.subscription_id, account=account)
    agreement = InstallmentAgreement.objects.select_for_update().get(
        pk=agreement_id, account=account, status=InstallmentAgreement.Status.ACTIVE
    )
    if (
        agreement.subscription_id != sub.pk
        or sub.plan_version_id != agreement.price.plan_version_id
        or sub.payment_verification != Subscription.PaymentVerification.VERIFIED
        or sub.provisional_payment_id is not None
        or sub.cancel_at_period_end
        or sub.status not in (Subscription.Status.ACTIVE, Subscription.Status.SUSPENDED)
        or (sub.status == Subscription.Status.SUSPENDED and not is_installment_suspension(sub))
        or not sub.current_period_started_at
        or not sub.current_period_ends_at
        or sub.current_period_ends_at <= timezone.now()
    ):
        raise WalletUnavailable("Installment subscription requires review.")
    if (
        not agreement.payments.filter(
            installment_number=1, status=Payment.Status.SUCCEEDED, method=Payment.Method.WALLET
        ).exists()
        or agreement.payments.exclude(method=Payment.Method.WALLET).exists()
        or agreement.payments.filter(
            status__in=(Payment.Status.REFUNDED, Payment.Status.PARTIALLY_REFUNDED)
        ).exists()
        or ManualRechargeSubmission.objects.filter(
            user=user, status=ManualRechargeSubmission.Status.PENDING
        ).exists()
        or Payment.objects.filter(
            account=account, status__in=(Payment.Status.PENDING, Payment.Status.INITIATED)
        ).exists()
        or RefundClaim.objects.filter(
            payment__account=account,
            status__in=("requested", "needs_info", "approved", "compensating"),
        ).exists()
        or Refund.objects.filter(
            payment__account=account, status__in=(Refund.Status.REQUESTED, Refund.Status.PENDING)
        ).exists()
    ):
        raise WalletUnavailable("Existing payments or claims require reconciliation.")
    now = timezone.now()
    snapshot = installment_snapshot(agreement, now=now)
    if (
        snapshot.next_number != expected_number
        or snapshot.next_amount_minor is None
        or snapshot.pending_number is not None
        or to_millimes(snapshot.next_amount_minor, agreement.currency_exponent, agreement.currency)
        != quoted_millimes
        or agreement.price.currency != agreement.currency
        or agreement.price.currency_exponent != agreement.currency_exponent
    ):
        raise WalletUnavailable("Installment quote changed.")
    wallet = Wallet.objects.select_for_update().get(account=account, frozen=False)
    balance = next_balance(assert_wallet_reconciled(wallet), quoted_millimes, "debit")
    payment, created = create_payment(
        account=account,
        subscription=sub,
        price=agreement.price,
        idempotency_key=key,
        amount_minor=snapshot.next_amount_minor,
    )
    if not created:
        raise WalletUnavailable("Payment already exists.")
    entry = WalletEntry.objects.create(
        wallet=wallet,
        direction=WalletEntry.Direction.DEBIT,
        source=WalletEntry.Source.PURCHASE,
        source_reference=str(payment.pk),
        amount_millimes=quoted_millimes,
        balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=["balance_millimes"])
    payment.method = Payment.Method.WALLET
    payment.status = Payment.Status.SUCCEEDED
    payment.succeeded_at = now
    payment.installment_agreement = agreement
    payment.installment_number = expected_number
    payment.revision += 1
    payment.save(
        update_fields=[
            "method",
            "status",
            "succeeded_at",
            "installment_agreement",
            "installment_number",
            "revision",
            "updated_at",
        ]
    )
    PaymentTransition.objects.create(
        payment=payment,
        from_status=Payment.Status.INITIATED,
        to_status=Payment.Status.SUCCEEDED,
        source=PaymentTransition.Source.SYSTEM,
        reason_code="wallet_installment_committed",
        idempotency_key=f"wallet-debit:{payment.pk}",
        source_reference=str(entry.pk),
        effective_at=now,
    )
    # Derive the access state using the existing installment schedule; never extend its end.
    original_end = sub.current_period_ends_at
    sub = refresh_subscription(subscription=sub, now=now)
    if sub.current_period_ends_at != original_end:
        raise WalletUnavailable("Unexpected term extension.")
    sub.last_payment_at = now
    sub.save(update_fields=["last_payment_at", "updated_at"])
    issue_paid_invoice(payment_id=payment.pk)
    post_event(JournalEntry.Kind.PURCHASE, payment.pk)
    notify_wallet(user.pk, "installment", payment.pk)
    AuditRecord.objects.create(
        actor=user,
        action="wallet2.installment_paid",
        domain="wallet2",
        target_type="payment",
        target_id=str(payment.pk),
        reason="Wallet installment payment",
        source="wallet2_internal",
        new_state={"number": expected_number, "amount_millimes": quoted_millimes},
    )
    return _result(payment, account.pk, created=True)
