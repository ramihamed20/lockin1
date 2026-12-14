"""Read-only candidate quotes. Checkout always revalidates under locks."""

from typing import Any

from django.conf import settings
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.free_access import free_access_ends_at
from apps.payments.installments import (
    installment_snapshot,
    installments_available,
    is_installment_suspension,
)
from apps.payments.manual_services import price_eligibilities, purchase_block_reason
from apps.payments.models import InstallmentAgreement, ManualRechargeSubmission, Payment
from apps.payments.questions_upgrades import UPGRADE_BY_ELIGIBILITY, questions_upgrade_for_price
from apps.product_catalog.models import Plan, PlanVersion, Price, Product, fixed_period_end
from apps.product_catalog.selectors import (
    active_libyana_price_for_plan,
    plan_version_available_to_user,
)
from apps.refunds.models import Refund, RefundClaim
from apps.subscriptions.models import Subscription, SubscriptionAccount
from apps.subscriptions.services import paid_period_window

from .checkout import to_millimes
from .trials import conversion_trial


def checkout_quotes(user: User, account: SubscriptionAccount | None) -> list[dict[str, Any]]:
    if not account or free_access_ends_at(user) is not None:
        return []
    if (
        ManualRechargeSubmission.objects.filter(user=user, status="pending").exists()
        or Payment.objects.filter(account=account, status__in=("pending", "initiated")).exists()
        or Refund.objects.filter(
            payment__account=account, status__in=("requested", "pending")
        ).exists()
        or RefundClaim.objects.filter(
            payment__account=account,
            status__in=("requested", "needs_info", "approved", "compensating"),
        ).exists()
    ):
        return []
    now = timezone.now()
    live = list(
        account.subscriptions.filter(
            status__in=("pending", "trialing", "active", "grace", "suspended")
        )
    )
    agreements = list(InstallmentAgreement.objects.filter(account=account, status="active")[:2])
    sub: Subscription | None
    if agreements:
        if (
            len(agreements) != 1
            or len(live) != 1
            or getattr(settings, "WALLET2_INSTALLMENTS_ENABLED", False) is not True
        ):
            return []
        agreement, sub = agreements[0], live[0]
        if (
            sub.pk != agreement.subscription_id
            or sub.plan_version_id != agreement.price.plan_version_id
            or sub.payment_verification != Subscription.PaymentVerification.VERIFIED
            or sub.provisional_payment_id
            or sub.cancel_at_period_end
            or sub.status not in ("active", "suspended")
            or (sub.status == "suspended" and not is_installment_suspension(sub))
            or not sub.current_period_ends_at
            or sub.current_period_ends_at <= now
            or not agreement.payments.filter(
                installment_number=1, method="wallet", status="succeeded"
            ).exists()
            or agreement.payments.exclude(method="wallet").exists()
            or agreement.payments.filter(status__in=("refunded", "partially_refunded")).exists()
        ):
            return []
        snapshot = installment_snapshot(agreement, now=now)
        if (
            snapshot.next_number is None
            or snapshot.next_number < 2
            or snapshot.next_amount_minor is None
            or snapshot.pending_number is not None
        ):
            return []
        return [
            {
                "mode": "next_installment",
                "title": agreement.price.plan_version.title,
                "agreement_id": str(agreement.pk),
                "expected_number": snapshot.next_number,
                "amount_millimes": str(
                    to_millimes(
                        snapshot.next_amount_minor, agreement.currency_exponent, agreement.currency
                    )
                ),
                "period_ends_at": sub.current_period_ends_at.isoformat(),
            }
        ]
    if len(live) > 1:
        return []
    trial = conversion_trial(account=account, live=live)
    sub = trial or (live[0] if live else None)
    if (
        sub
        and not trial
        and (
            sub.status not in ("active", "grace")
            or sub.payment_verification != Subscription.PaymentVerification.VERIFIED
            or sub.provisional_payment_id
            or sub.cancel_at_period_end
            or not sub.current_period_started_at
            or not sub.current_period_ends_at
            or (sub.status == "active" and sub.current_period_ends_at <= now)
            or (sub.status == "grace" and (not sub.grace_ends_at or sub.grace_ends_at < now))
        )
    ):
        return []
    eligibilities = price_eligibilities(user=user)
    result: list[dict[str, Any]] = []
    used_offer = Payment.objects.filter(
        account=account, status__in=("succeeded", "partially_refunded", "refunded")
    ).exists()
    for plan in Plan.objects.filter(
        status=Plan.Status.ACTIVE,
        product__status=Product.Status.ACTIVE,
        current_version__isnull=False,
    ).order_by("id")[:100]:
        try:
            price = active_libyana_price_for_plan(plan_id=plan.pk, eligibilities=eligibilities)
            version = price.plan_version
            if (
                version.audience != PlanVersion.Audience.INDIVIDUAL
                or not plan_version_available_to_user(version=version, user=user)
            ):
                continue
            if price.first_subscription_only and ((sub and not trial) or used_offer):
                continue
            term_end = fixed_period_end(version)
            if term_end is not None and term_end <= now:
                continue
            if purchase_block_reason(subscription=sub, price=price, now=now):
                continue
            if sub and not trial:
                if price.eligibility in UPGRADE_BY_ELIGIBILITY:
                    if not getattr(
                        settings, "WALLET2_UPGRADES_ENABLED", False
                    ) or not questions_upgrade_for_price(subscription=sub, price=price, now=now):
                        continue
                    mode = "upgrade"
                else:
                    if (
                        not getattr(settings, "WALLET2_RENEWALS_ENABLED", False)
                        or sub.plan_version_id != version.pk
                        or term_end is not None
                        or price.eligibility not in ("", Price.Eligibility.LOYALTY_2026)
                    ):
                        continue
                    mode = "renewal"
            else:
                if price.eligibility not in ("", Price.Eligibility.LOYALTY_2026):
                    continue
                mode = "trial_conversion" if trial else "new"
            base: dict[str, Any] = {
                "mode": mode,
                "title": version.title,
                "plan_id": str(plan.pk),
                "plan_code": plan.code,
                "description": version.description,
                "price_id": str(price.pk),
                "amount_millimes": str(
                    to_millimes(price.amount_minor, price.currency_exponent, price.currency)
                ),
            }
            if term_end is not None:
                base["term_ends_at"] = term_end.isoformat()
            if sub and sub.current_period_ends_at is not None:
                base.update(
                    subscription_id=str(sub.pk),
                    expected_revision=str(sub.revision),
                    period_ends_at=sub.current_period_ends_at.isoformat(),
                )
            if trial and trial.trial_ends_at is not None and trial.trial_ends_at > now:
                start, _ = paid_period_window(subscription=trial, price=price, effective_at=now)
                base["paid_starts_at"] = start.isoformat()
            result.append(base)
            if (
                (not sub or trial)
                and getattr(settings, "WALLET2_INSTALLMENTS_ENABLED", False)
                and installments_available(price=price, now=now)
            ):
                schedule = price.installment_amounts_minor
                if (
                    all(type(n) is int and n > 0 for n in schedule)
                    and sum(schedule) == price.amount_minor
                ):
                    result.append(
                        {
                            **base,
                            "mode": "trial_installments" if trial else "installments",
                            "amount_millimes": str(
                                to_millimes(schedule[0], price.currency_exponent, price.currency)
                            ),
                            "schedule_millimes": [
                                str(to_millimes(n, price.currency_exponent, price.currency))
                                for n in schedule
                            ],
                            "total_millimes": base["amount_millimes"],
                        }
                    )
        except (Price.DoesNotExist, ValueError):
            continue
    return result
