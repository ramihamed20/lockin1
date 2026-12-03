"""Isolated service. No routes, issuance, external transfer or checkout integration."""
import hashlib
import hmac
import re

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.subscriptions.models import SubscriptionAccount
from .ledger import assert_wallet_reconciled
from .models import PrepaidCode, VoucherFunding, Wallet, WalletEntry

_CODE = re.compile(r"LK-[A-Z2-7]{26}", re.ASCII)
MAX_AMOUNT = 9_223_372_036_854_775_807


class WalletUnavailable(ValueError):
    pass


class InvalidCode(ValueError):
    pass


def code_digest(code: str) -> str:
    """Use a dedicated stable secret; never log the raw code."""
    secret = getattr(settings, "WALLET2_CODE_HMAC_KEY", "")
    if not isinstance(secret, str) or len(secret.encode("utf-8")) < 32:
        raise WalletUnavailable("Voucher secret not configured.")
    if not isinstance(code, str) or not _CODE.fullmatch(code):
        raise InvalidCode("Invalid or unavailable code.")
    return hmac.new(secret.encode("utf-8"), code.encode("ascii"), hashlib.sha256).hexdigest()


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
def redeem_prepaid_code(*, account_id, authenticated_user_id, code: str) -> WalletEntry:
    """Internal pilot only; replay by same owner returns the original entry.

    The test API imposes throttling and account authorization. The flag defaults to disabled.
    """
    if (getattr(settings, "ENVIRONMENT", "") != "testing"
            or getattr(settings, "WALLET2_ENABLED", False) is not True):
        raise WalletUnavailable("Wallet is disabled.")
    if authenticated_user_id is None:
        raise WalletUnavailable("Wallet unavailable.")
    account = SubscriptionAccount.objects.select_for_update().filter(
        pk=account_id, primary_user_id=authenticated_user_id,
        kind=SubscriptionAccount.Kind.INDIVIDUAL,
        status=SubscriptionAccount.Status.ACTIVE,
    ).first()
    if account is None:
        raise WalletUnavailable("Wallet unavailable.")
    digest = code_digest(code)
    voucher = PrepaidCode.objects.select_for_update().filter(digest=digest).first()
    if voucher is None:
        raise InvalidCode("Invalid or unavailable code.")
    if not VoucherFunding.objects.filter(
        voucher=voucher, approved_at__isnull=False, approved_by__isnull=False,
        reference=voucher.funding_reference, amount_millimes=voucher.amount_millimes,
    ).exists():
        raise InvalidCode("Invalid or unavailable code.")
    if voucher.redeemed_entry_id is not None:
        existing = voucher.redeemed_entry
        if existing.wallet.account_id != account.id:
            raise InvalidCode("Invalid or unavailable code.")
        return existing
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
        wallet=wallet, direction=WalletEntry.Direction.CREDIT,
        source=WalletEntry.Source.CODE, source_reference=str(voucher.pk),
        amount_millimes=voucher.amount_millimes, balance_after_millimes=balance,
    )
    wallet.balance_millimes = balance
    wallet.save(update_fields=("balance_millimes",))
    voucher.redeemed_entry = entry
    voucher.save(update_fields=("redeemed_entry",))
    return entry
