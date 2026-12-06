from datetime import datetime, timedelta

from django.utils import timezone
from rest_framework import serializers

from apps.accounts.roles import is_subscription_exempt
from apps.entitlements.free_access import free_access_ends_at
from apps.entitlements.services import entitlement_decision

from .models import Subscription, SubscriptionTransition

DIRECT_STUDY_ENTITLEMENTS = (
    "focus.workspace",
    "content.premium",
    "files.download",
    "questions.access",
)


def free_access_snapshot(ends_at: datetime) -> dict[str, object]:
    """A subscription-shaped response for a student in a free-access window."""

    return {
        **founder_access_snapshot(),
        "plan_title": "Free access",
        "status": "free_access",
        "status_reason": "free_access_window",
        "free_access_until": ends_at.isoformat(),
        "expires_at": ends_at.isoformat(),
    }


def founder_access_snapshot() -> dict[str, object]:
    """A stable subscription-shaped response for a Founder without a record."""

    return {
        "id": None,
        "product_code": None,
        "plan_code": None,
        "plan_title": "Founder access",
        "status": "founder",
        "payment_verification": None,
        "trial_started_at": None,
        "trial_ends_at": None,
        "current_period_started_at": None,
        "current_period_ends_at": None,
        "grace_ends_at": None,
        "cancel_at_period_end": False,
        "cancellation_requested_at": None,
        "ended_at": None,
        "last_payment_at": None,
        "status_reason": "founder_access",
        "revision": 0,
        "access_allowed": True,
        "access_exempt": True,
        "expires_at": None,
        "remaining_days": 0,
        "early_renewal_available": False,
        "manual_payment_review": None,
        "installment_plan": None,
        "transitions": [],
    }


def _manual_payment_review(subscription: Subscription) -> dict[str, object] | None:
    """The latest manual card review attached to this account, or nothing.

    This rides on the subscription snapshot deliberately. The subscription
    screen used to read the review state from a separate payment-history call
    that was made once when the screen mounted, so an approval or a rejection
    landing afterwards left the reader looking at "awaiting review" with no way
    to submit again -- the exact state readers reported being stuck in. Carrying
    it here makes it part of the one payload the access session already
    re-reads, and the screen cannot disagree with the gate.
    """

    # Imported inside the function: payments reads subscription models, so a
    # module-level import in this direction would close the loop.
    from apps.payments.models import ManualRechargeSubmission

    submission = (
        ManualRechargeSubmission.objects.filter(payment__account_id=subscription.account_id)
        .select_related("payment__price__plan_version")
        .order_by("-submitted_at", "-id")
        .first()
    )
    if submission is None:
        return None
    payment = submission.payment
    return {
        "payment_id": str(payment.id),
        "submission_id": str(submission.id),
        "status": submission.status,
        "submitted_at": submission.submitted_at,
        "reviewed_at": submission.reviewed_at,
        "rejection_reason": submission.rejection_reason,
        "plan_title": payment.price.plan_version.title,
        "amount_minor": payment.amount_minor,
        "currency": payment.currency,
        "currency_exponent": payment.currency_exponent,
        "is_early_renewal": submission.is_early_renewal,
    }


class SubscriptionTransitionSerializer(serializers.ModelSerializer[SubscriptionTransition]):
    class Meta:
        model = SubscriptionTransition
        fields = ("id", "from_status", "to_status", "source", "reason_code", "effective_at")


class SubscriptionSerializer(serializers.ModelSerializer[Subscription]):
    product_code = serializers.CharField(source="plan_version.plan.product.code", read_only=True)
    plan_code = serializers.CharField(source="plan_version.plan.code", read_only=True)
    plan_title = serializers.CharField(source="plan_version.title", read_only=True)
    transitions = SubscriptionTransitionSerializer(many=True, read_only=True)
    access_allowed = serializers.SerializerMethodField()
    access_exempt = serializers.SerializerMethodField()
    free_access_until = serializers.SerializerMethodField()
    expires_at = serializers.SerializerMethodField()
    remaining_days = serializers.SerializerMethodField()
    early_renewal_available = serializers.SerializerMethodField()
    manual_payment_review = serializers.SerializerMethodField()
    installment_plan = serializers.SerializerMethodField()

    class Meta:
        model = Subscription
        fields = (
            "id",
            "product_code",
            "plan_code",
            "plan_title",
            "status",
            "payment_verification",
            "trial_started_at",
            "trial_ends_at",
            "current_period_started_at",
            "current_period_ends_at",
            "grace_ends_at",
            "cancel_at_period_end",
            "cancellation_requested_at",
            "ended_at",
            "last_payment_at",
            "status_reason",
            "revision",
            "access_allowed",
            "access_exempt",
            "free_access_until",
            "expires_at",
            "remaining_days",
            "early_renewal_available",
            "manual_payment_review",
            "installment_plan",
            "transitions",
        )

    def _user_access_flags(self, subscription: Subscription) -> tuple[bool, datetime | None]:
        primary_user = subscription.account.primary_user
        if primary_user is None:
            return False, None
        cache: dict[object, tuple[bool, datetime | None]] = getattr(
            self, "_access_flags_cache", None
        ) or {}
        self._access_flags_cache = cache
        cached = cache.get(primary_user.pk)
        if cached is not None:
            return cached
        ctx_flags = self.context.get("user_access_flags")
        if isinstance(ctx_flags, dict) and primary_user.pk in ctx_flags:
            flags = ctx_flags[primary_user.pk]
            cache[primary_user.pk] = flags
            return flags
        exempt = is_subscription_exempt(primary_user)
        free_until = free_access_ends_at(primary_user)
        flags = (exempt, free_until)
        cache[primary_user.pk] = flags
        return flags

    def get_installment_plan(self, subscription: Subscription) -> dict[str, object] | None:
        # Imported here: payments reads subscription models.
        from apps.payments.installments import installment_payload

        return installment_payload(subscription)

    def get_manual_payment_review(self, subscription: Subscription) -> dict[str, object] | None:
        return _manual_payment_review(subscription)

    def get_free_access_until(self, subscription: Subscription) -> str | None:
        _exempt, ends_at = self._user_access_flags(subscription)
        return ends_at.isoformat() if ends_at else None

    def get_access_allowed(self, subscription: Subscription) -> bool:
        primary_user = subscription.account.primary_user
        if primary_user is None:
            return False
        exempt, free_until = self._user_access_flags(subscription)
        if exempt:
            return True
        if free_until is not None and primary_user.is_active:
            return True
        return any(
            entitlement_decision(user=primary_user, entitlement_code=code).allowed
            for code in DIRECT_STUDY_ENTITLEMENTS
        )

    def get_access_exempt(self, subscription: Subscription) -> bool:
        exempt, free_until = self._user_access_flags(subscription)
        return exempt or free_until is not None

    def get_expires_at(self, subscription: Subscription) -> datetime | None:
        """Return the authoritative deadline for the currently granted access state."""
        if subscription.status == Subscription.Status.TRIALING:
            return subscription.trial_ends_at
        if subscription.status == Subscription.Status.GRACE:
            return subscription.grace_ends_at
        if subscription.status == Subscription.Status.ACTIVE:
            return subscription.current_period_ends_at
        return None

    def get_remaining_days(self, subscription: Subscription) -> int:
        relevant = (
            subscription.grace_ends_at
            if subscription.status == Subscription.Status.GRACE
            else subscription.trial_ends_at
            if subscription.status == Subscription.Status.TRIALING
            else subscription.current_period_ends_at
        )
        if relevant is None:
            return 0
        seconds = max(0.0, (relevant - timezone.now()).total_seconds())
        return int((seconds + 86_399) // 86_400)

    def get_early_renewal_available(self, subscription: Subscription) -> bool:
        exempt, free_until = self._user_access_flags(subscription)
        if exempt or free_until is not None:
            return False
        end = subscription.current_period_ends_at
        now = timezone.now()
        return bool(
            subscription.status == Subscription.Status.ACTIVE
            and end is not None
            and end > now
            and end - now <= timedelta(days=7)
        )


class AdminTransitionSerializer(serializers.Serializer[dict[str, object]]):
    to_status = serializers.ChoiceField(choices=Subscription.Status.choices)
    reason_code = serializers.RegexField(r"^[a-z0-9_]{3,80}$")
