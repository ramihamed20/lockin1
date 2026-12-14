"""Identify a free trial that can be converted using an explicit wallet quote."""

from django.conf import settings

from apps.subscriptions.models import Subscription, SubscriptionAccount


def trial_conversion_enabled() -> bool:
    return getattr(settings, "WALLET2_TRIAL_CONVERSION_ENABLED", False) is True


def conversion_trial(
    *, account: SubscriptionAccount, live: list[Subscription], lock: bool = False
) -> Subscription | None:
    if not trial_conversion_enabled() or len(live) > 1:
        return None
    trial: Subscription | None
    if live:
        trial = live[0]
    else:
        rows = account.subscriptions.all()
        if lock:
            rows = rows.select_for_update()
        trial = rows.first()
    if (
        trial is None
        or trial.status not in (Subscription.Status.TRIALING, Subscription.Status.EXPIRED)
        or trial.payment_verification != Subscription.PaymentVerification.VERIFIED
        or trial.provisional_payment_id is not None
        or trial.cancel_at_period_end
        or trial.last_payment_at is not None
        or trial.trial_started_at is None
        or trial.trial_ends_at is None
        or trial.current_period_started_at != trial.trial_started_at
        or trial.current_period_ends_at != trial.trial_ends_at
        or not trial.plan_version.trial_days
    ):
        return None
    return trial
