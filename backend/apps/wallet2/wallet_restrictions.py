"""Authorized wallet restrictions, preserving the balance and access history."""

import re
from uuid import UUID

from django.conf import settings
from django.db import DatabaseError, connection, transaction
from django.views.decorators.debug import sensitive_variables

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.subscriptions.models import SubscriptionAccount
from platform_core.wallet_environment import wallet_financial_environment

from .models import Wallet, WalletRestrictionEvent
from .notifications import notify_wallet
from .services import WalletUnavailable

_KEY = re.compile(r"[A-Za-z0-9_-]{12,100}", re.ASCII)


def wallet_restrictions_enabled() -> bool:
    return (
        wallet_financial_environment()
        and getattr(settings, "WALLET2_ENABLED", False) is True
        and getattr(settings, "WALLET3_RESTRICTIONS_ENABLED", False) is True
        and connection.vendor == "postgresql"
    )


@sensitive_variables("current_password", "password_hash")
def apply_restriction(
    *,
    wallet_id: UUID,
    actor_id: UUID,
    action: str,
    revision: int,
    reason: str,
    current_password: str,
    key: str,
) -> WalletRestrictionEvent:
    if not wallet_restrictions_enabled() or action not in WalletRestrictionEvent.Kind.values:
        raise WalletUnavailable("Wallet restrictions are disabled.")
    if (
        not isinstance(key, str)
        or _KEY.fullmatch(key) is None
        or type(revision) is not int
        or not 0 <= revision < 2**63 - 1
        or not isinstance(reason, str)
        or not 8 <= len(reason.strip()) <= 300
        or not isinstance(current_password, str)
        or not 1 <= len(current_password) <= 128
    ):
        raise WalletUnavailable("An explicit, current wallet operation is required.")
    capability = Capability.WALLET_RELEASE if action == "release" else Capability.WALLET_RESTRICT
    actor = User.objects.filter(id=actor_id, is_active=True, status=User.Status.ACTIVE).first()
    if actor is None or not has_operational_capability(actor, capability):
        raise WalletUnavailable("Financial permission required.")
    if not actor.check_password(current_password):
        raise WalletUnavailable("Password confirmation required.")
    password_hash = actor.password
    return _apply_locked(
        wallet_id=wallet_id,
        actor_id=actor_id,
        capability=capability,
        password_hash=password_hash,
        action=action,
        revision=revision,
        reason=reason.strip(),
        key=key,
    )


@sensitive_variables("password_hash")
@transaction.atomic
def _apply_locked(
    *,
    wallet_id: UUID,
    actor_id: UUID,
    capability: str,
    password_hash: str,
    action: str,
    revision: int,
    reason: str,
    key: str,
) -> WalletRestrictionEvent:
    actor = (
        User.objects.select_for_update()
        .filter(
            pk=actor_id,
            is_active=True,
            status=User.Status.ACTIVE,
            password=password_hash,
        )
        .first()
    )
    if actor is None or not has_operational_capability(actor, capability):
        raise WalletUnavailable("Financial permission required.")
    account_id = Wallet.objects.values_list("account_id", flat=True).get(pk=wallet_id)
    account = SubscriptionAccount.objects.select_for_update().get(pk=account_id)
    if account.primary_user_id == actor_id:
        raise WalletUnavailable("An operator cannot restrict their own wallet.")
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT * FROM public.wallet3_restrict(%s, %s, %s, %s, %s, %s)",
                [wallet_id, actor_id, action, revision, reason, key],
            )
            event_id, created = cursor.fetchone()
    except DatabaseError as error:
        if getattr(error.__cause__, "sqlstate", None) != "P0001":
            raise
        raise WalletUnavailable("Restriction changed. Refresh the current status.") from None
    event = WalletRestrictionEvent.objects.get(pk=event_id)
    if created:
        AuditRecord.objects.create(
            actor=actor,
            action=f"wallet3.wallet_{action}",
            domain="wallet2",
            target_type="wallet",
            target_id=str(wallet_id),
            reason=reason,
            source="wallet_restrictions",
            new_state={"revision": event.revision, "status": action},
        )
        if action == "freeze":
            notify_wallet(account.primary_user_id, "wallet_frozen", event.pk)
        elif action == "release":
            notify_wallet(account.primary_user_id, "wallet_unfrozen", event.pk)
    return event
