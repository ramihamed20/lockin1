from __future__ import annotations

import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.audit.services import record_audit
from apps.entitlements.services import sync_subscription_entitlements
from apps.notifications.models import Notification
from apps.notifications.services import create_notification
from apps.product_catalog.models import Plan, PlanVersion, Price, fixed_period_end
from apps.product_catalog.selectors import (
    active_libyana_price_for_plan,
    plan_version_available_to_user,
)
from apps.subscriptions.models import Subscription, SubscriptionTransition
from apps.subscriptions.services import (
    advance_billing_period,
    lock_individual_account,
    refresh_subscription,
)

from .models import (
    LOCKIN_DISCOUNT_PERCENTAGES,
    LockinCode,
    LockinCodeRedemption,
    ManualRechargeSubmission,
    Payment,
)

CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9-]{3,39}$")
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_BATCH_QUANTITY = 100
MAX_DURATION_DAYS = 730


class LockinCodeError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class FreeCodeRedemptionResult:
    redemption: LockinCodeRedemption
    subscription: Subscription
    created: bool


def normalize_lockin_code(raw: str) -> str:
    code = str(raw or "").strip().upper()
    if not CODE_PATTERN.fullmatch(code):
        raise LockinCodeError(
            "Enter a valid Lock-in code (4 to 40 letters, numbers, or hyphens)."
        )
    return code


def generate_lockin_code(*, kind: str, discount_percent: int | None) -> str:
    prefix = f"LOCKIN-{discount_percent}" if kind == LockinCode.Kind.DISCOUNT else "LOCKIN-FREE"
    part1 = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
    part2 = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
    return f"{prefix}-{part1}-{part2}"


def compute_discount(*, amount_minor: int, discount_percent: int) -> tuple[int, int]:
    if amount_minor <= 0:
        raise LockinCodeError("Price amount must be positive.")
    if discount_percent not in LOCKIN_DISCOUNT_PERCENTAGES:
        raise LockinCodeError("Discount must be 25%, 50%, or 75%.")
    discount_minor = (amount_minor * discount_percent) // 100
    final_minor = amount_minor - discount_minor
    if final_minor <= 0:
        raise LockinCodeError("Discounted amount must remain positive.")
    return discount_minor, final_minor


def validate_lockin_code_for_user(
    *,
    lockin_code: LockinCode,
    user: User,
    now: datetime,
    expected_kind: str | None = None,
    plan_id: UUID | None = None,
) -> None:
    if lockin_code.status != LockinCode.Status.ACTIVE:
        raise LockinCodeError("This Lock-in code is disabled.")
    if lockin_code.expires_at is not None and lockin_code.expires_at <= now:
        raise LockinCodeError("This Lock-in code has expired.")
    if lockin_code.uses_count >= lockin_code.max_uses:
        raise LockinCodeError("This Lock-in code has reached its usage limit.")
    if expected_kind is not None and lockin_code.kind != expected_kind:
        if expected_kind == LockinCode.Kind.DISCOUNT:
            raise LockinCodeError(
                "This code grants a free subscription. "
                "Activate it directly from the Lock-in code box."
            )
        raise LockinCodeError(
            "This is a discount code. Apply it to a plan checkout instead of direct activation."
        )
    if (
        lockin_code.kind == LockinCode.Kind.DISCOUNT
        and lockin_code.plan_id is not None
        and plan_id is not None
        and lockin_code.plan_id != plan_id
    ):
        raise LockinCodeError("This discount code is valid only for its assigned plan.")
    if LockinCodeRedemption.objects.filter(
        lockin_code=lockin_code,
        user=user,
        status=LockinCodeRedemption.Status.APPLIED,
    ).exists():
        raise LockinCodeError("You have already used this Lock-in code.")


def _free_period_window(
    *,
    subscription: Subscription | None,
    plan_version: PlanVersion,
    duration_days: int | None,
    now: datetime,
) -> tuple[datetime, datetime]:
    has_live_paid = bool(
        subscription is not None
        and subscription.status in (Subscription.Status.ACTIVE, Subscription.Status.GRACE)
        and subscription.current_period_ends_at is not None
        and subscription.current_period_ends_at > now
    )
    anchor = (
        subscription.current_period_ends_at
        if has_live_paid and subscription is not None and subscription.current_period_ends_at
        else now
    )
    if duration_days is not None:
        return anchor, anchor + timedelta(days=duration_days)
    fixed_end = fixed_period_end(plan_version)
    if fixed_end is not None:
        if fixed_end <= now:
            raise LockinCodeError("This plan's term has already ended.")
        if (
            has_live_paid
            and subscription is not None
            and subscription.current_period_ends_at
            and subscription.current_period_ends_at >= fixed_end
        ):
            raise LockinCodeError("Your current subscription already covers this term.")
        return now, fixed_end
    active_price = (
        Price.objects.filter(
            plan_version=plan_version,
            status=Price.Status.ACTIVE,
            currency="LYD",
        )
        .order_by("amount_minor")
        .first()
    )
    if active_price is not None:
        return anchor, advance_billing_period(
            anchor, interval=active_price.interval, count=active_price.interval_count
        )
    return anchor, anchor + timedelta(days=30)


def preview_lockin_code(
    *,
    user: User,
    raw_code: str,
    plan_id: UUID | None = None,
) -> dict[str, Any]:
    from .manual_services import price_eligibilities

    code = normalize_lockin_code(raw_code)
    lockin_code = (
        LockinCode.objects.select_related("plan__current_version")
        .filter(code=code)
        .first()
    )
    if lockin_code is None:
        raise LockinCodeError("Lock-in code not found.")
    now = timezone.now()
    validate_lockin_code_for_user(
        lockin_code=lockin_code,
        user=user,
        now=now,
        plan_id=plan_id,
    )
    if lockin_code.kind == LockinCode.Kind.FREE_SUBSCRIPTION:
        plan = lockin_code.plan
        if plan is None or plan.current_version is None or plan.status != Plan.Status.ACTIVE:
            raise LockinCodeError("The plan assigned to this code is not currently available.")
        version = plan.current_version
        from apps.subscriptions.selectors import current_subscription_for_user

        subscription = current_subscription_for_user(user=user)
        _, period_end = _free_period_window(
            subscription=subscription,
            plan_version=version,
            duration_days=lockin_code.duration_days,
            now=now,
        )
        return {
            "code": lockin_code.code,
            "kind": lockin_code.kind,
            "discount_percent": None,
            "plan_id": str(plan.id),
            "plan_code": plan.code,
            "plan_title": version.title,
            "duration_days": lockin_code.duration_days,
            "period_ends_at": period_end.isoformat(),
            "expires_at": lockin_code.expires_at.isoformat() if lockin_code.expires_at else None,
        }

    # Discount code preview
    discount_percent = int(lockin_code.discount_percent or 0)
    target_plan_id = plan_id or lockin_code.plan_id
    result: dict[str, Any] = {
        "code": lockin_code.code,
        "kind": lockin_code.kind,
        "discount_percent": discount_percent,
        "restricted_plan_id": str(lockin_code.plan_id) if lockin_code.plan_id else None,
        "restricted_plan_code": lockin_code.plan.code if lockin_code.plan else None,
        "restricted_plan_title": (
            lockin_code.plan.current_version.title
            if lockin_code.plan and lockin_code.plan.current_version
            else None
        ),
        "expires_at": lockin_code.expires_at.isoformat() if lockin_code.expires_at else None,
    }
    if target_plan_id is not None:
        try:
            price = active_libyana_price_for_plan(
                plan_id=target_plan_id,
                eligibilities=price_eligibilities(user=user),
            )
        except Price.DoesNotExist as error:
            raise LockinCodeError(
                "The selected plan is not available for this discount code."
            ) from error
        discount_minor, final_minor = compute_discount(
            amount_minor=price.amount_minor,
            discount_percent=discount_percent,
        )
        result.update(
            {
                "plan_id": str(target_plan_id),
                "plan_title": price.plan_version.title,
                "original_amount_minor": price.amount_minor,
                "discount_amount_minor": discount_minor,
                "final_amount_minor": final_minor,
                "currency": price.currency,
                "currency_exponent": price.currency_exponent,
            }
        )
    return result


def lock_and_validate_discount_code(
    *,
    raw_code: str,
    user: User,
    plan_id: UUID,
    now: datetime,
) -> LockinCode:
    code = normalize_lockin_code(raw_code)
    lockin_code = (
        LockinCode.objects.select_for_update()
        .filter(code=code)
        .first()
    )
    if lockin_code is None:
        raise LockinCodeError("Lock-in code not found.")
    validate_lockin_code_for_user(
        lockin_code=lockin_code,
        user=user,
        now=now,
        expected_kind=LockinCode.Kind.DISCOUNT,
        plan_id=plan_id,
    )
    return lockin_code


def record_discount_redemption(
    *,
    lockin_code: LockinCode,
    user: User,
    payment: Payment,
    subscription: Subscription,
    original_amount_minor: int,
    discount_amount_minor: int,
    final_amount_minor: int,
    now: datetime,
) -> LockinCodeRedemption:
    lockin_code.uses_count += 1
    lockin_code.save(update_fields=("uses_count", "updated_at"))
    try:
        return LockinCodeRedemption.objects.create(
            lockin_code=lockin_code,
            user=user,
            status=LockinCodeRedemption.Status.APPLIED,
            payment=payment,
            subscription=subscription,
            discount_percent=lockin_code.discount_percent,
            original_amount_minor=original_amount_minor,
            discount_amount_minor=discount_amount_minor,
            final_amount_minor=final_amount_minor,
            redeemed_at=now,
        )
    except IntegrityError as error:
        raise LockinCodeError("You have already used this Lock-in code.") from error


def release_discount_code_for_payment(*, payment: Payment, now: datetime) -> None:
    """Release a discount code redemption when its manual Libyana payment is rejected."""
    redemption = (
        LockinCodeRedemption.objects.select_for_update()
        .filter(payment=payment, status=LockinCodeRedemption.Status.APPLIED)
        .first()
    )
    if redemption is None:
        return
    lockin_code = LockinCode.objects.select_for_update().get(id=redemption.lockin_code_id)
    redemption.status = LockinCodeRedemption.Status.RELEASED
    redemption.released_at = now
    redemption.save(update_fields=("status", "released_at"))
    if lockin_code.uses_count > 0:
        lockin_code.uses_count -= 1
        lockin_code.save(update_fields=("uses_count", "updated_at"))


@transaction.atomic
def redeem_free_subscription_code(
    *,
    user: User,
    raw_code: str,
    idempotency_key: str,
) -> FreeCodeRedemptionResult:
    if len(idempotency_key.strip()) < 12:
        raise LockinCodeError("A stable idempotency key is required.")
    code = normalize_lockin_code(raw_code)
    account = lock_individual_account(user=user)
    existing = (
        LockinCodeRedemption.objects.select_related("subscription", "lockin_code")
        .filter(user=user, idempotency_key=idempotency_key)
        .first()
    )
    if existing is not None and existing.subscription is not None:
        return FreeCodeRedemptionResult(
            redemption=existing,
            subscription=existing.subscription,
            created=False,
        )

    lockin_code = (
        LockinCode.objects.select_for_update()
        .filter(code=code)
        .first()
    )
    if lockin_code is None:
        raise LockinCodeError("Lock-in code not found.")
    now = timezone.now()
    validate_lockin_code_for_user(
        lockin_code=lockin_code,
        user=user,
        now=now,
        expected_kind=LockinCode.Kind.FREE_SUBSCRIPTION,
    )
    plan = lockin_code.plan
    if plan is None or plan.current_version is None or plan.status != Plan.Status.ACTIVE:
        raise LockinCodeError("The plan assigned to this code is not currently available.")
    version = plan.current_version
    if not plan_version_available_to_user(version=version, user=user):
        raise LockinCodeError("This plan is not available for your academic profile.")

    if ManualRechargeSubmission.objects.filter(
        user=user, status=ManualRechargeSubmission.Status.PENDING
    ).exists():
        raise LockinCodeError("Wait until your pending payment review finishes before redeeming.")

    subscription = (
        Subscription.objects.select_for_update()
        .select_related("plan_version", "account")
        .filter(account=account)
        .order_by("-created_at")
        .first()
    )
    if subscription is not None:
        subscription = refresh_subscription(subscription=subscription, now=now)
        if subscription.status == Subscription.Status.SUSPENDED:
            raise LockinCodeError("This subscription is suspended. Contact support.")

    period_start, period_end = _free_period_window(
        subscription=subscription,
        plan_version=version,
        duration_days=lockin_code.duration_days,
        now=now,
    )

    if subscription is None:
        from_status = ""
        subscription = Subscription.objects.create(
            account=account,
            plan_version=version,
            status=Subscription.Status.ACTIVE,
            payment_verification=Subscription.PaymentVerification.VERIFIED,
            started_at=now,
            current_period_started_at=period_start,
            current_period_ends_at=period_end,
            grace_ends_at=period_end + timedelta(days=version.grace_days),
            last_payment_at=now,
            status_reason="lockin_code_redeemed",
        )
    else:
        from_status = subscription.status
        subscription.plan_version = version
        subscription.status = Subscription.Status.ACTIVE
        subscription.payment_verification = Subscription.PaymentVerification.VERIFIED
        subscription.provisional_payment_id = None
        subscription.started_at = subscription.started_at or now
        subscription.current_period_started_at = period_start
        subscription.current_period_ends_at = period_end
        subscription.grace_ends_at = period_end + timedelta(days=version.grace_days)
        subscription.cancel_at_period_end = False
        subscription.cancellation_requested_at = None
        subscription.cancelled_at = None
        subscription.ended_at = None
        subscription.last_payment_at = now
        subscription.status_reason = "lockin_code_redeemed"
        subscription.revision += 1
        subscription.save()

    lockin_code.uses_count += 1
    lockin_code.save(update_fields=("uses_count", "updated_at"))
    try:
        redemption = LockinCodeRedemption.objects.create(
            lockin_code=lockin_code,
            user=user,
            status=LockinCodeRedemption.Status.APPLIED,
            subscription=subscription,
            discount_percent=None,
            original_amount_minor=0,
            discount_amount_minor=0,
            final_amount_minor=0,
            idempotency_key=idempotency_key,
            redeemed_at=now,
        )
    except IntegrityError as error:
        raise LockinCodeError("You have already used this Lock-in code.") from error

    SubscriptionTransition.objects.create(
        subscription=subscription,
        from_status=from_status,
        to_status=Subscription.Status.ACTIVE,
        source=SubscriptionTransition.Source.USER,
        reason_code="lockin_code_redeemed",
        actor=user,
        source_reference=f"lockin_code:{lockin_code.id}",
        idempotency_key=f"lockin-code:{redemption.id}",
        effective_at=now,
        metadata={
            "code": lockin_code.code,
            "plan_code": plan.code,
            "duration_days": lockin_code.duration_days,
            "period_ends_at": period_end.isoformat(),
        },
    )
    sync_subscription_entitlements(subscription_id=subscription.id)

    arabic = user.preferred_language == User.Language.ARABIC
    create_notification(
        recipient_id=user.id,
        category=Notification.Category.BILLING,
        template_key="lockin_code_redeemed",
        title="تم تفعيل اشتراكك المجاني" if arabic else "Free subscription activated",
        body=(
            f"تم تفعيل رمز Lock-in ({lockin_code.code}) واشتراكك نشط الآن."
            if arabic
            else (
                f"Lock-in code ({lockin_code.code}) was redeemed "
                "and your subscription is now active."
            )
        ),
        deduplication_key=f"lockin-code-redeemed:{redemption.id}",
        data={
            "code": lockin_code.code,
            "subscription_id": str(subscription.id),
            "plan_code": plan.code,
        },
        target_type="subscriptions.subscription",
        target_id=subscription.id,
        target_route="/subscription",
    )
    record_audit(
        actor=user,
        action="lockin_code_redeemed",
        domain="subscriptions",
        source="payments.lockin_codes",
        target_type="payments.lockincode",
        target_id=str(lockin_code.id),
        reason="Student redeemed free subscription Lock-in code.",
        metadata={
            "code": lockin_code.code,
            "subscription_id": str(subscription.id),
            "plan_code": plan.code,
            "period_ends_at": period_end.isoformat(),
        },
    )
    return FreeCodeRedemptionResult(
        redemption=redemption,
        subscription=subscription,
        created=True,
    )


@transaction.atomic
def create_lockin_codes(
    *,
    actor: User,
    kind: str,
    discount_percent: int | None = None,
    plan_id: UUID | None = None,
    duration_days: int | None = None,
    custom_code: str = "",
    quantity: int = 1,
    max_uses: int = 1,
    expires_at: datetime | None = None,
    note: str = "",
    reason: str = "",
    correlation_id: UUID | None = None,
    ip_address: str = "",
) -> list[LockinCode]:
    if len(reason.strip()) < 8:
        raise LockinCodeError("An administrative reason of at least 8 characters is required.")
    if kind not in (LockinCode.Kind.DISCOUNT, LockinCode.Kind.FREE_SUBSCRIPTION):
        raise LockinCodeError("Unsupported Lock-in code type.")
    if not 1 <= quantity <= MAX_BATCH_QUANTITY:
        raise LockinCodeError(f"Quantity must be between 1 and {MAX_BATCH_QUANTITY}.")
    if max_uses < 1 or max_uses > 10000:
        raise LockinCodeError("Max uses must be between 1 and 10,000.")
    if expires_at is not None and expires_at <= timezone.now():
        raise LockinCodeError("Expiration date must be in the future.")

    plan: Plan | None = None
    if plan_id is not None:
        plan = Plan.objects.select_related("current_version").filter(id=plan_id).first()
        if plan is None:
            raise LockinCodeError("Selected plan does not exist.")

    if kind == LockinCode.Kind.DISCOUNT:
        if discount_percent not in LOCKIN_DISCOUNT_PERCENTAGES:
            raise LockinCodeError("Discount percentage must be 25, 50, or 75.")
        if duration_days is not None:
            raise LockinCodeError("Duration days is only valid for free subscription codes.")
    else:
        if discount_percent is not None:
            raise LockinCodeError("Free subscription codes cannot have a discount percentage.")
        if plan is None or plan.current_version is None:
            raise LockinCodeError("Select an active plan for a free subscription code.")
        if duration_days is not None and not 1 <= duration_days <= MAX_DURATION_DAYS:
            raise LockinCodeError(f"Duration must be between 1 and {MAX_DURATION_DAYS} days.")

    clean_custom = custom_code.strip()
    if clean_custom and quantity > 1:
        raise LockinCodeError("Custom code text can only be used when creating a single code.")

    created_codes: list[LockinCode] = []
    if clean_custom:
        normalized = normalize_lockin_code(clean_custom)
        if LockinCode.objects.filter(code=normalized).exists():
            raise LockinCodeError(f"Code {normalized} already exists.")
        created_codes.append(
            LockinCode.objects.create(
                code=normalized,
                kind=kind,
                discount_percent=discount_percent,
                plan=plan,
                duration_days=duration_days,
                max_uses=max_uses,
                expires_at=expires_at,
                note=note.strip()[:240],
                created_by=actor,
            )
        )
    else:
        for _ in range(quantity):
            for _attempt in range(10):
                candidate = generate_lockin_code(kind=kind, discount_percent=discount_percent)
                if not LockinCode.objects.filter(code=candidate).exists():
                    created_codes.append(
                        LockinCode.objects.create(
                            code=candidate,
                            kind=kind,
                            discount_percent=discount_percent,
                            plan=plan,
                            duration_days=duration_days,
                            max_uses=max_uses,
                            expires_at=expires_at,
                            note=note.strip()[:240],
                            created_by=actor,
                        )
                    )
                    break
            else:
                raise LockinCodeError("Could not generate a unique code. Try again.")

    record_audit(
        actor=actor,
        action="lockin_codes_created",
        domain="subscriptions",
        source="admin_control.api",
        target_type="payments.lockincode",
        target_id=str(created_codes[0].id),
        reason=reason.strip()[:500],
        correlation_id=correlation_id,
        ip_address=ip_address,
        metadata={
            "quantity": len(created_codes),
            "kind": kind,
            "discount_percent": discount_percent,
            "plan_code": plan.code if plan else None,
            "duration_days": duration_days,
            "max_uses": max_uses,
            "codes": [item.code for item in created_codes[:20]],
        },
    )
    return created_codes


@transaction.atomic
def update_lockin_code_status(
    *,
    actor: User,
    code_id: UUID,
    action: str,
    reason: str,
    correlation_id: UUID | None = None,
    ip_address: str = "",
) -> LockinCode:
    if len(reason.strip()) < 8:
        raise LockinCodeError("An administrative reason of at least 8 characters is required.")
    if action not in ("disable", "enable"):
        raise LockinCodeError("Action must be disable or enable.")
    lockin_code = LockinCode.objects.select_for_update().filter(id=code_id).first()
    if lockin_code is None:
        raise LockinCodeError("Lock-in code not found.")
    now = timezone.now()
    if action == "disable":
        if lockin_code.status == LockinCode.Status.DISABLED:
            return lockin_code
        lockin_code.status = LockinCode.Status.DISABLED
        lockin_code.disabled_at = now
        lockin_code.disabled_by = actor
    else:
        if lockin_code.status == LockinCode.Status.ACTIVE:
            return lockin_code
        lockin_code.status = LockinCode.Status.ACTIVE
        lockin_code.disabled_at = None
        lockin_code.disabled_by = None
    lockin_code.save(update_fields=("status", "disabled_at", "disabled_by", "updated_at"))
    record_audit(
        actor=actor,
        action=f"lockin_code_{action}d",
        domain="subscriptions",
        source="admin_control.api",
        target_type="payments.lockincode",
        target_id=str(lockin_code.id),
        reason=reason.strip()[:500],
        correlation_id=correlation_id,
        ip_address=ip_address,
        metadata={"code": lockin_code.code, "status": lockin_code.status},
    )
    return lockin_code
