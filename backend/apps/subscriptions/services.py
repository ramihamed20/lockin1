import calendar
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.product_catalog.models import Plan, PlanVersion, Price, fixed_period_end
from platform_core.events import publish_after_commit

from .events import (
    SubscriptionCancellationScheduled,
    SubscriptionCreated,
    SubscriptionStatusChanged,
)
from .models import Subscription, SubscriptionAccount, SubscriptionTransition
from .validation import validate_transition


@dataclass(frozen=True, slots=True)
class TransitionResult:
    subscription: Subscription
    changed: bool


def advance_billing_period(start: datetime, *, interval: str, count: int) -> datetime:
    """Advance an authoritative billing anchor without client-owned duration math."""
    if count <= 0:
        raise ValueError("A billing interval count must be positive.")
    if interval == Price.Interval.DAY:
        return start + timedelta(days=count)
    if interval == Price.Interval.MONTH:
        months = count
    elif interval == Price.Interval.YEAR:
        months = count * 12
    else:
        raise ValueError("Unsupported billing interval.")
    total_month = start.month - 1 + months
    year = start.year + total_month // 12
    month = total_month % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return start.replace(year=year, month=month, day=day)


def paid_period_window(
    *, subscription: Subscription, price: Price, effective_at: datetime
) -> tuple[datetime, datetime]:
    """Return the paid segment anchor/end while preserving trial and grace accounting."""
    if (
        subscription.status == Subscription.Status.TRIALING
        and subscription.trial_ends_at
        and subscription.trial_ends_at > effective_at
    ):
        anchor = subscription.trial_ends_at
    elif (
        subscription.status in (Subscription.Status.ACTIVE, Subscription.Status.GRACE)
        and subscription.current_period_ends_at
    ) or (
        subscription.current_period_ends_at
        and subscription.grace_ends_at
        and effective_at <= subscription.grace_ends_at
    ):
        anchor = subscription.current_period_ends_at
    else:
        anchor = effective_at
    fixed_end = fixed_period_end(price.plan_version)
    if fixed_end is not None:
        # A term plan ends on its calendar date whenever it is bought.
        if fixed_end <= effective_at:
            raise ValueError("This term has already ended.")
        if fixed_end <= anchor:
            current_questions_only = bool(
                (subscription.plan_version.terms or {}).get("questions_only")
            )
            target_questions_only = bool((price.plan_version.terms or {}).get("questions_only"))
            if current_questions_only and not target_questions_only:
                return effective_at, fixed_end
            raise ValueError("This term has already ended.")
        return anchor, fixed_end
    return anchor, advance_billing_period(
        anchor, interval=price.interval, count=price.interval_count
    )


def _converge_entitlements(*, subscription_id: UUID) -> None:
    """Bring entitlement state to the subscription state, in this transaction.

    Entitlements used to be granted only by a subscriber on
    ``SubscriptionStatusChanged``, dispatched after commit through a bus that
    isolates handlers by swallowing their exceptions. A transient failure there
    -- a lock timeout, a dropped connection -- left an ACTIVE subscription with
    no grant and no error anywhere the request could see. A reader who had just
    paid was refused every study endpoint until reconciliation next ran, hours
    later, and nothing said why.

    Calling it here makes the two states converge or fail together: if the grant
    cannot be written, the transition that required it is not committed either,
    and the caller is told. The subscriber stays subscribed as a repair path and
    is idempotent, so running twice grants nothing twice.
    """

    # Imported here rather than at module scope: entitlements reads subscription
    # models, and a module-level import in this direction would close the loop.
    from apps.entitlements.services import sync_subscription_entitlements

    sync_subscription_entitlements(subscription_id=subscription_id)


@transaction.atomic
def get_or_create_individual_account(*, user: User) -> SubscriptionAccount:
    try:
        account, _ = SubscriptionAccount.objects.select_for_update().get_or_create(
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            primary_user=user,
            defaults={"display_name": user.full_name or user.email},
        )
    except IntegrityError:
        # ``get_or_create`` cannot lock a row that does not exist yet, so two
        # concurrent first requests for the same reader both reach the INSERT
        # and the unique index rejects one of them. That loser is not an error
        # the reader can act on: the account it asked for now exists.
        account = SubscriptionAccount.objects.select_for_update().get(
            kind=SubscriptionAccount.Kind.INDIVIDUAL, primary_user=user
        )
    return account


def lock_individual_account(*, user: User) -> SubscriptionAccount:
    """Return the reader's account with its row locked for the caller's work.

    Every write that decides what a reader's single subscription should be --
    granting the trial, submitting a manual payment -- must serialise against
    the others, or two requests each read "no live subscription" and each create
    one, and the one-live-per-account index rejects the loser with a 500.
    """

    account = get_or_create_individual_account(user=user)
    return SubscriptionAccount.objects.select_for_update().get(id=account.id)


@transaction.atomic
def create_trial_for_user(
    *, user: User, started_at: datetime | None = None, source_reference: str = ""
) -> tuple[Subscription, bool]:
    if not getattr(settings, "FREE_TRIAL_CREATION_ENABLED", False):
        raise ValueError("Free trials are no longer available.")
    if user.email_verified_at is None or user.status != User.Status.ACTIVE:
        raise ValueError("A trial requires a verified active account.")
    # Locked before the "has this account any subscription at all" question is
    # asked. Two verification callbacks, or a callback racing the reconciliation
    # in ``entitlements.access_permissions``, otherwise both answer "none" and
    # both insert a trial; one loses to the one-live-per-account index with a
    # 500, and which one loses is a coin toss.
    account = lock_individual_account(user=user)
    existing = account.subscriptions.order_by("-created_at").first()
    if existing is not None:
        # One trial per account, ever. A second call -- a reconnected OAuth
        # identity, a repeated verification link, a protected endpoint
        # reconciling -- returns the subscription that already exists rather
        # than restarting the clock.
        return existing, False
    plan = Plan.objects.select_related("current_version").get(
        code=settings.DEFAULT_TRIAL_PLAN_CODE,
        status=Plan.Status.ACTIVE,
        current_version__isnull=False,
    )
    version = plan.current_version
    if version is None or version.trial_days <= 0:
        raise ValueError("The configured trial plan is not published with a trial period.")
    start = started_at or user.email_verified_at or timezone.now()
    end = start + timedelta(days=version.trial_days)
    subscription = Subscription.objects.create(
        account=account,
        plan_version=version,
        status=Subscription.Status.TRIALING,
        started_at=start,
        trial_started_at=start,
        trial_ends_at=end,
        current_period_started_at=start,
        current_period_ends_at=end,
        status_reason="trial_started",
    )
    SubscriptionTransition.objects.create(
        subscription=subscription,
        from_status="",
        to_status=Subscription.Status.TRIALING,
        source=SubscriptionTransition.Source.SYSTEM,
        reason_code="trial_started",
        source_reference=source_reference,
        idempotency_key=f"trial:{user.id}",
        effective_at=start,
    )
    publish_after_commit(
        SubscriptionCreated(
            subscription_id=subscription.id,
            user_id=user.id,
            status=subscription.status,
        )
    )
    publish_after_commit(
        SubscriptionStatusChanged(
            subscription_id=subscription.id,
            user_id=user.id,
            from_status="",
            to_status=subscription.status,
            effective_at=start,
            reason_code="trial_started",
        )
    )
    # A trial that grants nothing is not a trial. Converge here rather than
    # waiting on the after-commit subscriber; see _converge_entitlements.
    _converge_entitlements(subscription_id=subscription.id)
    return subscription, True


@transaction.atomic
def create_pending_subscription(
    *, account: SubscriptionAccount, plan_version: PlanVersion, idempotency_key: str
) -> tuple[Subscription, bool]:
    if not idempotency_key:
        raise ValueError("An idempotency key is required.")
    existing = SubscriptionTransition.objects.filter(
        subscription__account=account,
        idempotency_key=idempotency_key,
    ).first()
    if existing is not None:
        return existing.subscription, False
    pending = account.subscriptions.filter(status=Subscription.Status.PENDING).first()
    if pending is not None and pending.plan_version_id == plan_version.id:
        return pending, False
    if pending is not None:
        raise ValueError("The account already has a pending subscription change.")
    subscription = Subscription.objects.create(
        account=account,
        plan_version=plan_version,
        status=Subscription.Status.PENDING,
        status_reason="awaiting_payment",
    )
    SubscriptionTransition.objects.create(
        subscription=subscription,
        from_status="",
        to_status=Subscription.Status.PENDING,
        source=SubscriptionTransition.Source.USER,
        reason_code="checkout_started",
        idempotency_key=idempotency_key,
        effective_at=timezone.now(),
    )
    publish_after_commit(
        SubscriptionCreated(
            subscription_id=subscription.id,
            user_id=account.primary_user_id,
            status=subscription.status,
        )
    )
    return subscription, True


@transaction.atomic
def transition_subscription(
    *,
    subscription_id: UUID,
    to_status: str,
    reason_code: str,
    source: str,
    effective_at: datetime,
    idempotency_key: str,
    actor: User | None = None,
    source_reference: str = "",
    period_started_at: datetime | None = None,
    period_ends_at: datetime | None = None,
    allow_out_of_order: bool = False,
    restore_trial: bool = False,
) -> TransitionResult:
    subscription = (
        Subscription.objects.select_for_update(of=("self",))
        .select_related("account", "plan_version")
        .get(id=subscription_id)
    )
    duplicate = SubscriptionTransition.objects.filter(
        subscription=subscription, idempotency_key=idempotency_key
    ).first()
    if duplicate is not None:
        return TransitionResult(subscription=subscription, changed=False)
    latest = subscription.transitions.order_by("-effective_at", "-created_at").first()
    if not allow_out_of_order and latest is not None and effective_at < latest.effective_at:
        SubscriptionTransition.objects.create(
            subscription=subscription,
            from_status=subscription.status,
            to_status=subscription.status,
            source=source,
            reason_code="out_of_order_ignored",
            actor=actor,
            source_reference=source_reference,
            idempotency_key=idempotency_key,
            effective_at=effective_at,
            metadata={"requested_status": to_status},
        )
        return TransitionResult(subscription=subscription, changed=False)
    from_status = subscription.status
    if restore_trial:
        if (
            from_status != Subscription.Status.ACTIVE
            or to_status != Subscription.Status.TRIALING
            or source != SubscriptionTransition.Source.ADMIN
            or actor is None
            or not subscription.trial_plan_version_id
            or subscription.plan_version_id != subscription.trial_plan_version_id
            or period_started_at != subscription.trial_started_at
            or period_ends_at != subscription.trial_ends_at
            or period_started_at is None
            or period_ends_at is None
            or not period_started_at <= effective_at < period_ends_at
            or subscription.last_payment_at is not None
        ):
            raise ValueError("Only the unexpired original trial can be restored after a refund.")
    else:
        validate_transition(from_status=from_status, to_status=to_status)
    if period_started_at and period_ends_at and period_ends_at <= period_started_at:
        raise ValueError("A subscription period must end after it starts.")
    subscription.status = to_status
    subscription.status_reason = reason_code
    subscription.revision += 1
    if period_started_at is not None:
        subscription.current_period_started_at = period_started_at
    if period_ends_at is not None:
        subscription.current_period_ends_at = period_ends_at
        subscription.grace_ends_at = period_ends_at + timedelta(
            days=subscription.plan_version.grace_days
        )
    if to_status == Subscription.Status.ACTIVE:
        subscription.started_at = subscription.started_at or effective_at
        subscription.suspended_at = None
        subscription.ended_at = None
    elif restore_trial:
        subscription.grace_ends_at = None
    elif to_status == Subscription.Status.SUSPENDED:
        subscription.suspended_at = effective_at
    elif to_status == Subscription.Status.CANCELLED:
        subscription.cancelled_at = effective_at
        subscription.ended_at = effective_at
    elif to_status in (Subscription.Status.EXPIRED, Subscription.Status.REFUNDED):
        subscription.ended_at = effective_at
    subscription.save()
    SubscriptionTransition.objects.create(
        subscription=subscription,
        from_status=from_status,
        to_status=to_status,
        source=source,
        reason_code=reason_code,
        actor=actor,
        source_reference=source_reference,
        idempotency_key=idempotency_key,
        effective_at=effective_at,
        metadata={
            "period_started_at": period_started_at.isoformat() if period_started_at else None,
            "period_ends_at": period_ends_at.isoformat() if period_ends_at else None,
        },
    )
    publish_after_commit(
        SubscriptionStatusChanged(
            subscription_id=subscription.id,
            user_id=subscription.account.primary_user_id,
            from_status=from_status,
            to_status=to_status,
            effective_at=effective_at,
            reason_code=reason_code,
            actor_id=actor.id if actor else None,
        )
    )
    _converge_entitlements(subscription_id=subscription.id)
    return TransitionResult(subscription=subscription, changed=True)


@transaction.atomic
def schedule_cancellation(*, subscription: Subscription, user: User) -> Subscription:
    subscription = (
        Subscription.objects.select_for_update()
        .select_related("account")
        .get(
            id=subscription.id,
            account__primary_user=user,
            status__in=(
                Subscription.Status.TRIALING,
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
            ),
        )
    )
    if subscription.cancel_at_period_end:
        return subscription
    now = timezone.now()
    subscription.cancel_at_period_end = True
    subscription.cancellation_requested_at = now
    subscription.revision += 1
    subscription.save(
        update_fields=(
            "cancel_at_period_end",
            "cancellation_requested_at",
            "revision",
            "updated_at",
        )
    )
    SubscriptionTransition.objects.create(
        subscription=subscription,
        from_status=subscription.status,
        to_status=subscription.status,
        source=SubscriptionTransition.Source.USER,
        reason_code="cancellation_scheduled",
        actor=user,
        idempotency_key=f"cancel:{subscription.id}:{subscription.revision}",
        effective_at=now,
    )
    publish_after_commit(
        SubscriptionCancellationScheduled(
            subscription_id=subscription.id,
            user_id=user.id,
            effective_at=subscription.current_period_ends_at,
            actor_id=user.id,
        )
    )
    return subscription


def refresh_subscription(
    *, subscription: Subscription, now: datetime | None = None
) -> Subscription:
    current = now or timezone.now()
    subscription = _refresh_lifecycle(subscription=subscription, now=current)
    # Imported here: payments reads subscription models, so a module-level
    # import in this direction would close the loop.
    from apps.payments.installments import enforce_installments

    return enforce_installments(subscription=subscription, now=current)


def _refresh_lifecycle(*, subscription: Subscription, now: datetime) -> Subscription:
    current = now
    if (
        subscription.status == Subscription.Status.ACTIVE
        and not subscription.current_period_ends_at
        and not subscription.grace_ends_at
    ):
        # ACTIVE is a paid, time-bounded state. Historical admin actions could
        # create it without any period, leaving access denied while renewal was
        # also blocked. Expiring that impossible state is non-destructive and
        # immediately restores the normal renewal path.
        return transition_subscription(
            subscription_id=subscription.id,
            to_status=Subscription.Status.EXPIRED,
            reason_code="active_period_missing",
            source=SubscriptionTransition.Source.RECONCILIATION,
            effective_at=current,
            idempotency_key=f"active-period-missing:{subscription.id}",
            allow_out_of_order=True,
        ).subscription
    if (
        subscription.status == Subscription.Status.TRIALING
        and subscription.trial_ends_at
        and subscription.trial_ends_at <= current
    ):
        target = (
            Subscription.Status.CANCELLED
            if subscription.cancel_at_period_end
            else Subscription.Status.EXPIRED
        )
        # ``allow_out_of_order`` and a dated key, exactly as the paid period and
        # the grace window already do.
        #
        # Without them a trial that ends while some later transition is already
        # recorded -- a manual payment submitted on day 6 and rejected on day 9,
        # say -- is refused as out of order, and the refusal consumes the
        # undated ``trial-end:<id>`` key permanently. The account stays TRIALING
        # for ever with a trial end in the past: the study gate denies it (the
        # effective-grant selector fails closed), while the subscription screen
        # still calls it a running trial and never offers a way out.
        return transition_subscription(
            subscription_id=subscription.id,
            to_status=target,
            reason_code="trial_ended",
            source=SubscriptionTransition.Source.RECONCILIATION,
            effective_at=subscription.trial_ends_at,
            idempotency_key=(
                f"trial-end:{subscription.id}:{subscription.trial_ends_at.isoformat()}"
            ),
            allow_out_of_order=True,
        ).subscription
    if (
        subscription.status == Subscription.Status.ACTIVE
        and subscription.current_period_ends_at
        and subscription.current_period_ends_at <= current
    ):
        if subscription.cancel_at_period_end:
            target = Subscription.Status.CANCELLED
        elif subscription.plan_version.grace_days > 0:
            target = Subscription.Status.GRACE
        else:
            target = Subscription.Status.EXPIRED
        transitioned = transition_subscription(
            subscription_id=subscription.id,
            to_status=target,
            reason_code="period_ended",
            source=SubscriptionTransition.Source.RECONCILIATION,
            effective_at=subscription.current_period_ends_at,
            idempotency_key=(
                f"period-end:{subscription.id}:{subscription.current_period_ends_at.isoformat()}"
            ),
            allow_out_of_order=True,
        ).subscription
        # A grace window may already have elapsed when the scheduler catches
        # up. Continue through the authoritative state machine so one run does
        # not leave an already-expired subscription in GRACE for another cycle.
        return _refresh_lifecycle(subscription=transitioned, now=current)
    if (
        subscription.status == Subscription.Status.GRACE
        and subscription.grace_ends_at
        and subscription.grace_ends_at <= current
    ):
        return transition_subscription(
            subscription_id=subscription.id,
            to_status=Subscription.Status.EXPIRED,
            reason_code="grace_ended",
            source=SubscriptionTransition.Source.RECONCILIATION,
            effective_at=subscription.grace_ends_at,
            idempotency_key=(
                f"grace-end:{subscription.id}:{subscription.grace_ends_at.isoformat()}"
            ),
            allow_out_of_order=True,
        ).subscription
    return subscription
