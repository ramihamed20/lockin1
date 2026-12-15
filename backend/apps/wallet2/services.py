"""Isolated service. No routes, issuance, external transfer or checkout integration."""

import hashlib
import hmac
import re
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.subscriptions.models import SubscriptionAccount
from platform_core.wallet_environment import (
    wallet_financial_environment,
    wallet_pilot_environment,
    wallet_production_environment,
)

from .accounting import accounting_enabled, post_event
from .ledger import assert_wallet_reconciled
from .models import JournalEntry, PrepaidCode, VoucherFunding, Wallet, WalletEntry
from .notifications import notify_wallet

_CODE = re.compile(r"LK-[A-Z2-7]{26}", re.ASCII)
_KEY_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,23}", re.ASCII)
MAX_AMOUNT = 9_223_372_036_854_775_807


class WalletUnavailable(ValueError):
    pass


class InvalidCode(ValueError):
    pass


def voucher_key_id() -> str:
    return getattr(settings, "WALLET3_VOUCHER_PRIMARY_KEY_ID", "legacy")


def voucher_keyring() -> dict[str, bytes]:
    configured = getattr(settings, "WALLET3_VOUCHER_HMAC_KEYS", {})
    legacy = getattr(settings, "WALLET2_CODE_HMAC_KEY", "")
    if not isinstance(configured, dict) or "legacy" in configured or len(configured) > 4:
        raise WalletUnavailable("Invalid voucher key configuration.")
    keys = dict(configured)
    if legacy:
        keys["legacy"] = legacy
    primary = voucher_key_id()
    if (
        not isinstance(primary, str)
        or primary not in keys
        or any(
            not isinstance(key, str)
            or not _KEY_ID.fullmatch(key)
            or not isinstance(secret, str)
            or len(secret.encode("utf-8")) < 32
            for key, secret in keys.items()
        )
    ):
        raise WalletUnavailable("Voucher secret not configured.")
    return {key: secret.encode("utf-8") for key, secret in keys.items()}


def _code_bytes(code: str) -> bytes:
    if isinstance(code, str) and (
        wallet_pilot_environment()
        and getattr(settings, "WALLET2_LIBYANA_DEMO_CARDS_ENABLED", False)
        and re.fullmatch(r"[0-9]{13}", code)
    ):
        return b"libyana-demo:" + code.encode("ascii")
    if not isinstance(code, str) or not _CODE.fullmatch(code):
        raise InvalidCode("Invalid or unavailable code.")
    return code.encode("ascii")


def code_digest(code: str) -> str:
    """Sign new codes using the configured primary key."""
    return hmac.new(
        voucher_keyring()[voucher_key_id()], _code_bytes(code), hashlib.sha256
    ).hexdigest()


def next_balance(current: int, amount: int, direction: str) -> int:
    if type(current) is not int or not 0 <= current <= MAX_AMOUNT:
        raise ValueError("Invalid current balance.")
    if type(amount) is not int or not 0 < amount <= MAX_AMOUNT:
        raise ValueError("Invalid amount.")
    if direction not in ("credit", "debit"):
        raise ValueError("Invalid direction.")
    result = current + amount if direction == "credit" else current - amount
    if not 0 <= result <= MAX_AMOUNT:
        raise ValueError("Insufficient funds or balance overflow.")
    return result


@transaction.atomic
def redeem_prepaid_code(
    *, account_id: UUID | str, authenticated_user_id: UUID | None, code: str
) -> WalletEntry:
    """Internal pilot only; replay by same owner returns the original entry.

    The test API imposes throttling and account authorization. The flag defaults to disabled.
    """
    if (
        not wallet_financial_environment()
        or getattr(settings, "WALLET2_ENABLED", False) is not True
    ):
        raise WalletUnavailable("Wallet is disabled.")
    if authenticated_user_id is None:
        raise WalletUnavailable("Wallet unavailable.")
    account = (
        SubscriptionAccount.objects.select_for_update()
        .filter(
            pk=account_id,
            primary_user_id=authenticated_user_id,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            status=SubscriptionAccount.Status.ACTIVE,
        )
        .first()
    )
    if account is None:
        raise WalletUnavailable("Wallet unavailable.")
    raw = _code_bytes(code)
    candidates = Q()
    for key_id, secret in voucher_keyring().items():
        candidates |= Q(
            hmac_key_id=key_id, digest=hmac.new(secret, raw, hashlib.sha256).hexdigest()
        )
    vouchers = list(PrepaidCode.objects.select_for_update().filter(candidates).order_by("pk")[:2])
    if len(vouchers) != 1:
        raise InvalidCode("Invalid or unavailable code.")
    voucher = vouchers[0]
    funding = (
        VoucherFunding.objects.filter(
            voucher=voucher,
            approved_at__isnull=False,
            approved_by__isnull=False,
            reference=voucher.funding_reference,
            amount_millimes=voucher.amount_millimes,
        )
        .only("batch_id")
        .first()
    )
    if funding is None or (wallet_production_environment() and funding.batch_id is None):
        raise InvalidCode("Invalid or unavailable code.")
    if voucher.redeemed_entry_id is not None:
        existing = voucher.redeemed_entry
        if existing is None or existing.wallet.account_id != account.id:
            raise InvalidCode("Invalid or unavailable code.")
        return existing
    if funding.batch_id is not None and not accounting_enabled():
        raise WalletUnavailable("Batch vouchers require journal accounting.")
    if voucher.revoked_at is not None or (
        voucher.expires_at is not None and voucher.expires_at <= timezone.now()
    ):
        raise InvalidCode("Invalid or unavailable code.")
    wallet, _ = Wallet.objects.get_or_create(account=account)
    wallet = Wallet.objects.select_for_update().get(pk=wallet.pk)
    if wallet.frozen:
        raise WalletUnavailable("Wallet unavailable.")
    balance = next_balance(assert_wallet_reconciled(wallet), voucher.amount_millimes, "credit")
    entry = WalletEntry.objects.create(
        wallet=wallet,
        direction=WalletEntry.Direction.CREDIT,
        source=WalletEntry.Source.CODE,
        source_reference=str(voucher.pk),
        amount_millimes=voucher.amount_millimes,
        balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    voucher.redeemed_entry = entry
    voucher.save(update_fields=("redeemed_entry",))
    post_event(JournalEntry.Kind.VOUCHER_REDEEM, voucher.pk)
    notify_wallet(authenticated_user_id, "voucher_redeemed", voucher.pk)
    method = "Lock-in Code" if code.startswith("LK-") else "Libyana demo card"
    amount = entry.amount_millimes

    def notify_redeemed() -> None:
        from apps.payments.telegram import notify_wallet_financial_event

        notify_wallet_financial_event(
            text=(
                f"✅ تم استخدام {method}\n"
                f"المبلغ: {amount // 1000}.{amount % 1000:03d} LYD\n"
                f"العملية: {entry.pk}"
            )
        )

    transaction.on_commit(notify_redeemed, robust=True)
    return entry
