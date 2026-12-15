"""Read-only reconciliation and posting precondition."""

from django.db.models import Sum

from .models import Wallet, WalletEntry


class LedgerMismatch(ValueError):
    pass


def reconcile_amount(balance: int, credits: int, debits: int) -> int:
    if any(type(v) is not int or v < 0 for v in (balance, credits, debits)):
        raise LedgerMismatch("Invalid ledger amounts.")
    difference = balance - (credits - debits)
    if difference or credits < debits:
        raise LedgerMismatch("Wallet balance does not match journal.")
    return balance


def assert_wallet_reconciled(wallet: Wallet) -> int:
    """Caller must hold the wallet row lock for the entire posting transaction."""
    totals = dict(
        WalletEntry.objects.filter(wallet=wallet)
        .order_by()
        .values_list("direction")
        .annotate(total=Sum("amount_millimes"))
    )
    return reconcile_amount(
        wallet.balance_millimes, int(totals.get("credit", 0)), int(totals.get("debit", 0))
    )
