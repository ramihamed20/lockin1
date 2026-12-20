"""Entitlement changes for a wallet refund. The caller holds the account and subscription locks."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from django.conf import settings
from django.db.models import QuerySet
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.accounts.models import User
from apps.invoices.models import Invoice
from apps.payments.models import PARTIAL_COLLECTION_FAILURE_CODE, InstallmentAgreement, Payment
from apps.product_catalog.models import PlanVersion
from apps.subscriptions.models import Subscription, SubscriptionTransition
from apps.subscriptions.services import transition_subscription
from platform_core.wallet_environment import wallet_financial_environment

from .models import RefundClaim


def wallet_refunds_enabled() -> bool:
    return (
        wallet_financial_environment()
        and getattr(settings, "WALLET2_ENABLED", False) is True
        and getattr(settings, "WALLET2_REFUNDS_ENABLED", False) is True
    )


@dataclass(frozen=True, slots=True)
class RestoredPeriod:
    plan_version: PlanVersion
    started_at: datetime
    ends_at: datetime
    last_payment_at: datetime | None
    trial: bool = False


def _instant(value: object) -> datetime:
    try:
        parsed = parse_datetime(value) if isinstance(value, str) else None
    except ValueError:
        parsed = None
    if parsed is None or timezone.is_naive(parsed):
        raise ValueError("Wallet payment period requires reconciliation.")
    return parsed


def _restored_period(
    *,
    payment: Payment,
    subscription: Subscription,
    earlier_payments: QuerySet[Payment],
    mode: str,
) -> RestoredPeriod:
    snapshot = payment.price_snapshot
    paid_start = _instant(snapshot.get("wallet2_paid_start"))
    paid_end = _instant(snapshot.get("wallet2_paid_end"))
    invoice = Invoice.objects.filter(payment=payment, subscription=subscription).first()
    if invoice is None or (invoice.period_started_at, invoice.period_ends_at) != (
        paid_start,
        paid_end,
    ):
        raise ValueError("Wallet payment period does not match its invoice.")

    original = snapshot.get("wallet2_previous_access")
    start: datetime | None
    if isinstance(original, dict):
        start = _instant(original.get("started_at"))
        end = _instant(original.get("ends_at"))
        version_id = original.get("plan_version_id")
    else:
        # Older builds recorded the renewal boundary and the previous upgrade plan.
        end = paid_start if mode == "renewal" else paid_end
        start = subscription.current_period_started_at
        version_id = (
            str(subscription.plan_version_id)
            if mode == "renewal"
            else snapshot.get(
                "wallet2_previous_plan_version",
            )
        )
    try:
        previous_id = UUID(str(version_id))
    except ValueError:
        raise ValueError("Previous wallet plan requires reconciliation.") from None
    if (
        start is None
        or start >= end
        or paid_start >= paid_end
        or (
            mode == "renewal"
            and (
                (not isinstance(original, dict) and previous_id != payment.price.plan_version_id)
                or (end != paid_start and not (start <= paid_start < paid_end == end))
            )
        )
        or (
            mode == "upgrade"
            and (
                (start, end) != (paid_start, paid_end)
                or previous_id == payment.price.plan_version_id
            )
        )
    ):
        raise ValueError("Previous wallet plan or period requires reconciliation.")

    earlier_paid = earlier_payments.filter(
        status=Payment.Status.SUCCEEDED,
        refunded_amount_minor=0,
        price__plan_version_id=previous_id,
    ).exclude(failure_code=PARTIAL_COLLECTION_FAILURE_CODE)
    if not isinstance(original, dict):
        earlier_paid = earlier_paid.filter(
            invoice__period_started_at__gte=start,
            invoice__period_ends_at=end,
        )
    previous_payment_at = (
        earlier_paid.exclude(succeeded_at=None)
        .order_by("-succeeded_at")
        .values_list("succeeded_at", flat=True)
        .first()
    )
    if previous_payment_at is None:
        raise ValueError("The earlier paid period requires reconciliation.")
    if (
        subscription.plan_version_id != payment.price.plan_version_id
        or subscription.current_period_started_at != start
        or subscription.current_period_ends_at != paid_end
        or subscription.provisional_payment_id is not None
    ):
        raise ValueError("Subscription access changed after the payment. Review it separately.")
    return RestoredPeriod(PlanVersion.objects.get(pk=previous_id), start, end, previous_payment_at)


def _restored_trial(*, payment: Payment, subscription: Subscription) -> RestoredPeriod:
    snapshot = payment.price_snapshot
    original = snapshot.get("wallet2_previous_access")
    invoice = Invoice.objects.filter(payment=payment, subscription=subscription).first()
    trial_plan_version = subscription.trial_plan_version
    trial_started_at = subscription.trial_started_at
    trial_ends_at = subscription.trial_ends_at
    if (
        not isinstance(original, dict)
        or trial_plan_version is None
        or trial_started_at is None
        or trial_ends_at is None
        or original.get("plan_version_id") != str(trial_plan_version.id)
        or _instant(original.get("started_at")) != trial_started_at
        or _instant(original.get("ends_at")) != trial_ends_at
        or subscription.provisional_payment_id is not None
        or subscription.plan_version_id != payment.price.plan_version_id
        or invoice is None
        or invoice.period_started_at != _instant(snapshot.get("wallet2_paid_start"))
        or invoice.period_ends_at != _instant(snapshot.get("wallet2_paid_end"))
        or subscription.current_period_started_at != invoice.period_started_at
        or subscription.current_period_ends_at != invoice.period_ends_at
    ):
        raise ValueError("The original trial and its paid conversion require reconciliation.")
    return RestoredPeriod(
        trial_plan_version,
        trial_started_at,
        trial_ends_at,
        last_payment_at=None,
        trial=True,
    )


def wallet_refund_access(
    *,
    claim: RefundClaim,
    subscription: Subscription,
) -> RestoredPeriod | None:
    payment = claim.payment
    if (
        payment.method != Payment.Method.WALLET
        or claim.kind not in (RefundClaim.Kind.VOLUNTARY, RefundClaim.Kind.PLATFORM_ERROR)
        or claim.remedy != "refund"
    ):
        raise ValueError("This wallet refund requires separate financial review.")
    context = payment.price_snapshot.get("wallet2_context", {})
    mode = context.get("mode", "new") if isinstance(context, dict) else None
    other = Payment.objects.filter(subscription=subscription).exclude(pk=payment.pk)
    conversion = mode in ("trial_conversion", "trial_installments")
    if conversion:
        other = other.exclude(status__in=(Payment.Status.FAILED, Payment.Status.REFUNDED))
    if payment.installment_agreement_id:
        agreement = payment.installment_agreement
        if (
            agreement is None
            or mode not in ("installments", "trial_installments", "renewal_installments")
            or payment.installment_number != 1
            or agreement.account_id != payment.account_id
            or agreement.subscription_id != subscription.pk
            or subscription.plan_version_id != payment.price.plan_version_id
            or subscription.provisional_payment_id is not None
            or (
                mode != "renewal_installments"
                and other.exclude(installment_agreement_id=agreement.pk).exists()
            )
            or other.filter(installment_agreement_id=agreement.pk)
            .exclude(method=Payment.Method.WALLET)
            .exists()
            or other.filter(status__in=(Payment.Status.INITIATED, Payment.Status.PENDING)).exists()
        ):
            raise ValueError(
                "Installment refund requires separate funding or access reconciliation."
            )
        if mode == "installments":
            return None
        if mode == "renewal_installments":
            if subscription.status not in (
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
                Subscription.Status.EXPIRED,
                Subscription.Status.CANCELLED,
            ):
                raise ValueError("Wallet purchase needs a verified access restoration.")
            if (
                other.exclude(installment_agreement_id=agreement.pk)
                .filter(
                    created_at__gte=payment.created_at,
                    status__in=(
                        Payment.Status.INITIATED,
                        Payment.Status.PENDING,
                        Payment.Status.SUCCEEDED,
                        Payment.Status.PARTIALLY_REFUNDED,
                    ),
                )
                .exists()
            ):
                raise ValueError("A later purchase needs separate access reconciliation.")
            return _restored_period(
                payment=payment,
                subscription=subscription,
                earlier_payments=other.exclude(installment_agreement_id=agreement.pk).filter(
                    created_at__lt=payment.created_at,
                ),
                mode="renewal",
            )
    if conversion:
        if subscription.status not in (
            Subscription.Status.ACTIVE,
            Subscription.Status.GRACE,
            Subscription.Status.EXPIRED,
            Subscription.Status.CANCELLED,
        ) or (not payment.installment_agreement_id and other.exists()):
            raise ValueError("Trial conversion access requires financial reconciliation.")
        return _restored_trial(payment=payment, subscription=subscription)
    if mode == "new" and not other.exists():
        return None
    if mode not in ("renewal", "upgrade") or subscription.status not in (
        Subscription.Status.ACTIVE,
        Subscription.Status.GRACE,
        Subscription.Status.EXPIRED,
        Subscription.Status.CANCELLED,
    ):
        raise ValueError("Wallet purchase needs a verified access restoration.")
    if other.filter(
        created_at__gte=payment.created_at,
        status__in=(
            Payment.Status.INITIATED,
            Payment.Status.PENDING,
            Payment.Status.SUCCEEDED,
            Payment.Status.PARTIALLY_REFUNDED,
        ),
    ).exists():
        raise ValueError("A later purchase needs separate access reconciliation.")
    return _restored_period(
        payment=payment,
        subscription=subscription,
        earlier_payments=other.filter(
            created_at__lt=payment.created_at,
        ),
        mode=mode,
    )


def apply_wallet_refund_access(
    *,
    claim: RefundClaim,
    subscription: Subscription,
    restored: RestoredPeriod | None,
    actor: User,
    now: datetime,
) -> None:
    status = Subscription.Status
    if claim.payment.installment_agreement_id:
        agreement = InstallmentAgreement.objects.select_for_update().get(
            pk=claim.payment.installment_agreement_id,
        )
        if agreement.status != InstallmentAgreement.Status.CANCELLED:
            agreement.status = InstallmentAgreement.Status.CANCELLED
            agreement.cancelled_at = now
            agreement.save(update_fields=("status", "cancelled_at", "updated_at"))
    if subscription.status in (status.EXPIRED, status.CANCELLED, status.REFUNDED):
        return
    target = status.CANCELLED
    if restored is not None:
        if restored.trial:
            target = status.TRIALING if restored.ends_at > now else status.EXPIRED
        elif restored.ends_at > now:
            target = status.ACTIVE
        elif not subscription.cancel_at_period_end:
            grace_end = restored.ends_at + timedelta(days=restored.plan_version.grace_days)
            target = status.GRACE if grace_end > now else status.EXPIRED
        subscription.plan_version = restored.plan_version
        subscription.last_payment_at = restored.last_payment_at
        subscription.save(update_fields=("plan_version", "last_payment_at", "updated_at"))
    result = transition_subscription(
        subscription_id=subscription.pk,
        to_status=target,
        reason_code=(
            "wallet_refund_restored_trial"
            if target == status.TRIALING
            else "wallet_refund_restored_period"
            if restored is not None
            else "wallet_refund_cancelled"
        ),
        source=SubscriptionTransition.Source.ADMIN,
        actor=actor,
        effective_at=now,
        idempotency_key=f"wallet-refund-access:{claim.pk}",
        source_reference=str(claim.pk),
        period_started_at=restored.started_at if restored else None,
        period_ends_at=restored.ends_at if restored else None,
        restore_trial=target == status.TRIALING,
    )
    if not result.changed:
        raise ValueError("Subscription access did not converge. Review before settling.")
