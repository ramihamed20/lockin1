"""Temporary access backed by pending card claims, never by fictitious money."""

from datetime import datetime, timedelta
from typing import Any, cast
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.db.models import QuerySet, Sum
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.policies import USER_POLICY_VERSION, policy_effective_at
from apps.administration.permissions import has_operational_capability
from apps.audit.services import record_audit
from apps.entitlements.models import EntitlementGrant, PlanEntitlementRule
from apps.entitlements.services import grant_manual_entitlement, revoke_manual_entitlement
from apps.product_catalog.models import Price, fixed_period_end
from apps.subscriptions.models import SubscriptionAccount
from apps.system_configuration.models import ConfigurationEntry
from apps.system_configuration.services import update_configuration
from platform_core.wallet_environment import wallet_financial_environment

from .models import NightPurchase, TransferTopup, Wallet
from .notifications import notify_wallet
from .services import WalletUnavailable

KEY = "wallet.night_mode"
WINDOW = timedelta(hours=12)
LIMIT = 50000
SITE_LIMIT = 500000
MODES = ("new", "trial_conversion", "installments", "trial_installments")


def configured() -> bool:
    from .transfers import live_manual_cards_enabled

    return bool(
        wallet_financial_environment()
        and getattr(settings, "WALLET2_ENABLED", False)
        and getattr(settings, "WALLET2_CHECKOUT_ENABLED", False)
        and getattr(settings, "WALLET2_TRANSFERS_ENABLED", False)
        and (
            live_manual_cards_enabled()
            or getattr(settings, "WALLET2_LIBYANA_DEMO_CARDS_ENABLED", False)
        )
    )


def _switch(*, lock: bool = False) -> ConfigurationEntry | None:
    rows = ConfigurationEntry.objects.select_related("updated_by")
    if lock:
        rows = rows.select_for_update(of=("self",))
    entry = rows.filter(key=KEY).first()
    if (
        entry is None
        or entry.value is not True
        or entry.updated_at + WINDOW <= timezone.now()
        or not entry.updated_by
        or not entry.updated_by.is_active
        or not entry.updated_by.is_superuser
        or not has_operational_capability(entry.updated_by, "payments.manage")
        or not configured()
    ):
        return None
    return entry


def state() -> dict[str, Any]:
    switch = _switch()
    return {"enabled": switch is not None, "available": configured()}


@transaction.atomic
def toggle(*, actor: User, enabled: bool) -> dict[str, Any]:
    if not actor.is_superuser or not actor.is_active or not configured():
        raise WalletUnavailable("Night mode unavailable.")
    entry, _ = ConfigurationEntry.objects.select_for_update().get_or_create(
        key=KEY, defaults={"value_type": "boolean", "value": False}
    )
    update_configuration(
        key=KEY,
        value=enabled,
        expected_version=entry.version,
        actor=actor,
        reason="Night mode operator switch",
        source="wallet2.admin_panel",
    )
    return state()


def card_expiry(*, account: SubscriptionAccount, amount: int) -> datetime | None:
    """Called under account lock; switch row serializes the global exposure cap."""
    entry = _switch(lock=True)
    if not entry:
        return None
    pending = TransferTopup.objects.filter(
        night_expires_at__isnull=False, status__in=("pending", "review")
    )
    if (
        pending.filter(account=account).aggregate(n=Sum("amount_millimes"))["n"] or 0
    ) + amount > LIMIT or (
        pending.aggregate(n=Sum("amount_millimes"))["n"] or 0
    ) + amount > SITE_LIMIT:
        return None
    return min(entry.updated_at + WINDOW, timezone.now() + WINDOW)


def _available(account: SubscriptionAccount) -> QuerySet[TransferTopup]:
    return TransferTopup.objects.filter(
        account=account,
        night_expires_at__gt=timezone.now(),
        status="pending",
        night_purchase__isnull=True,
    )


def summary(account: SubscriptionAccount | None) -> dict[str, Any]:
    pending = NightPurchase.objects.filter(account=account, status="pending").first()
    return {
        "night_available_millimes": str(
            (_available(account).aggregate(n=Sum("amount_millimes"))["n"] or 0)
            if account and not pending and configured()
            else 0
        ),
        "night_purchase": {
            "id": str(pending.pk),
            "expires_at": pending.expires_at.isoformat(),
            "title": pending.quote["title"],
        }
        if pending
        else None,
    }


@transaction.atomic
def reserve(
    *,
    account_id: UUID,
    user: User,
    plan_id: UUID,
    price_id: UUID,
    amount: int,
    mode: str,
    key: str,
    subscription_id: UUID | None = None,
    expected_revision: str | None = None,
    schedule_millimes: list[str] | None = None,
) -> NightPurchase:
    from .checkout import _KEY
    from .quotes import checkout_quotes
    from .transfers import _lock_account

    if not configured() or mode not in MODES or not _KEY.fullmatch(key):
        raise WalletUnavailable("Night checkout unavailable.")
    account = _lock_account(account_id)
    if (
        account.primary_user_id != user.pk
        or Wallet.objects.filter(account=account, frozen=True).exists()
    ):
        raise WalletUnavailable("Wallet unavailable.")

    if user.policy_version == USER_POLICY_VERSION:
        effective = policy_effective_at()
        if effective is None or effective > timezone.now():
            raise WalletUnavailable("Purchase policy is not yet effective.")

    def same_terms(quote: dict[str, Any]) -> bool:
        return (
            quote.get("subscription_id") == (str(subscription_id) if subscription_id else None)
            and quote.get("expected_revision") == expected_revision
            and quote.get("schedule_millimes") == schedule_millimes
        )

    prior = NightPurchase.objects.filter(account=account, idempotency_key=key).first()
    if prior:
        if (
            prior.quote["plan_id"] != str(plan_id)
            or prior.quote["price_id"] != str(price_id)
            or prior.quote["mode"] != mode
            or prior.quote["amount_millimes"] != str(amount)
            or not same_terms(prior.quote)
        ):
            raise WalletUnavailable("Night checkout key conflict.")
        return prior
    if NightPurchase.objects.filter(account=account, status="pending").exists():
        raise WalletUnavailable("Night checkout awaiting settlement.")
    quote = next(
        (
            q
            for q in checkout_quotes(user, account)
            if q["plan_id"] == str(plan_id)
            and q.get("price_id") == str(price_id)
            and q["mode"] == mode
            and q["amount_millimes"] == str(amount)
            and same_terms(q)
        ),
        None,
    )
    if not quote or not 0 < amount <= LIMIT:
        raise WalletUnavailable("Night checkout quote unavailable.")
    actor = ConfigurationEntry.objects.filter(key=KEY).select_related("updated_by").first()
    if (
        not actor
        or not actor.updated_by
        or not actor.updated_by.is_superuser
        or not actor.updated_by.is_active
        or not has_operational_capability(actor.updated_by, "payments.manage")
    ):
        raise WalletUnavailable("Night mode operator unavailable.")
    selected = []
    total = 0
    for card in _available(account).select_for_update().order_by("created_at", "id"):
        selected.append(card)
        total += card.amount_millimes
        if total >= amount:
            break
    if total < amount:
        raise WalletUnavailable("Insufficient temporary card balance.")
    now = timezone.now()
    price = Price.objects.select_related("plan_version").get(pk=price_id)
    expiry = min(cast(datetime, c.night_expires_at) for c in selected)
    fixed_end = fixed_period_end(price.plan_version)
    if fixed_end:
        expiry = min(expiry, fixed_end)
    if expiry <= now:
        raise WalletUnavailable("Temporary access expired.")
    purchase = NightPurchase.objects.create(
        account=account, quote=quote, idempotency_key=key, expires_at=expiry
    )
    rules = PlanEntitlementRule.objects.filter(
        plan_version=price.plan_version,
        entitlement__is_active=True,
    ).select_related("entitlement")
    if (price.plan_version.terms or {}).get("questions_only"):
        rules = rules.filter(entitlement__code="questions.access")
    # Do not offer irreversible file downloads against unverified money.
    selected_rules = list(rules.exclude(entitlement__code="files.download"))
    if not selected_rules:
        raise WalletUnavailable("No temporary study entitlement for this plan.")
    for rule in selected_rules:
        grant_manual_entitlement(
            user=user,
            entitlement_code=rule.entitlement.code,
            source_id=purchase.pk,
            starts_at=now,
            ends_at=expiry,
            actor=actor.updated_by,
            reason_code="night_card_pending",
            quantity_limit=rule.quantity_limit,
            configuration=rule.configuration,
        )
    TransferTopup.objects.filter(pk__in=[c.pk for c in selected]).update(night_purchase=purchase)
    record_audit(
        actor=user,
        action="night_purchase_reserved",
        domain="wallet2",
        target_type="night_purchase",
        target_id=str(purchase.pk),
        reason="Temporary access pending redemption",
        source="wallet2.api",
        new_state={"status": purchase.status, "expires_at": expiry.isoformat()},
    )
    notify_wallet(user.pk, "night_reserved", purchase.pk)
    return purchase


def resolve_card(topup: TransferTopup, actor: User | None) -> None:
    """Called under account/topup locks, after actual settlement or rejection."""
    if not topup.night_purchase_id:
        return
    purchase = NightPurchase.objects.select_for_update().get(pk=topup.night_purchase_id)
    if purchase.status != "pending":
        return
    owner_id = topup.account.primary_user_id
    if owner_id is None:
        raise WalletUnavailable("Night card account owner unavailable.")
    cards = purchase.cards.all()
    if cards.filter(status="cancelled").exists():
        purchase.status = "rejected"
    elif not cards.exclude(status="credited").exists():
        from .checkout import purchase_subscription

        q = purchase.quote
        try:
            with transaction.atomic():
                trial = q["mode"] in ("trial_conversion", "trial_installments")
                purchase_subscription(
                    authenticated_user_id=owner_id,
                    plan_id=UUID(q["plan_id"]),
                    quoted_price_id=UUID(q["price_id"]),
                    quoted_millimes=int(q["amount_millimes"]),
                    idempotency_key=f"night-{purchase.pk.hex}",
                    trial_subscription_id=UUID(q["subscription_id"]) if trial else None,
                    expected_revision=int(q["expected_revision"]) if trial else None,
                    pay_in_installments=q["mode"] in ("installments", "trial_installments"),
                    expected_schedule_millimes=q.get("schedule_millimes"),
                )
            purchase.status = "paid"
        except (ValueError, ObjectDoesNotExist):
            # Real credited funds remain in the wallet if the offer changed.
            purchase.status = "review_needed"
    else:
        return
    purchase.save(update_fields=("status",))
    if actor is None:
        actor = topup.account.primary_user
    if actor is None:
        raise WalletUnavailable("Night card account owner unavailable.")
    for grant in EntitlementGrant.objects.filter(
        source_id=purchase.pk,
        source_type="manual",
        user_id=owner_id,
    ):
        revoke_manual_entitlement(
            grant_id=grant.pk, actor=actor, reason_code=f"night_card_{purchase.status}"
        )

    record_audit(
        actor=actor,
        action="night_purchase_resolved",
        domain="wallet2",
        target_type="night_purchase",
        target_id=str(purchase.pk),
        reason="Card settlement decision",
        source="wallet2",
        new_state={"status": purchase.status},
    )
    if purchase.status != "paid":
        notify_wallet(owner_id, "night_" + purchase.status, purchase.pk)
