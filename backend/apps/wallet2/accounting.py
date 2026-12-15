"""Post and inspect the isolated LYD general ledger."""

from dataclasses import dataclass
from uuid import UUID

from django.conf import settings
from django.db import connection

from platform_core.wallet_environment import wallet_financial_environment

from .ledger import LedgerMismatch
from .models import JournalEntry


def accounting_enabled() -> bool:
    return (
        wallet_financial_environment()
        and getattr(settings, "WALLET2_ENABLED", False) is True
        and getattr(settings, "WALLET3_LEDGER_ENABLED", False) is True
    )


def post_event(kind: JournalEntry.Kind, source_id: UUID) -> None:
    if not accounting_enabled():
        if getattr(settings, "WALLET_PRODUCTION_WRITES_ENABLED", False):
            raise LedgerMismatch("Production wallet posting requires active journal accounting.")
        return
    if connection.vendor != "postgresql" or not connection.in_atomic_block:
        raise LedgerMismatch("Accounting requires a PostgreSQL posting transaction.")
    with connection.cursor() as cursor:
        cursor.execute("SELECT public.wallet3_post(%s, %s)", [kind.value, source_id])


@dataclass(frozen=True, slots=True)
class TrialBalanceRow:
    code: str
    debit_millimes: int
    credit_millimes: int


@dataclass(frozen=True, slots=True)
class AccountingSnapshot:
    trial_balance: list[TrialBalanceRow]
    unaccounted_wallet_entries: int
    unaccounted_issued_vouchers: int
    wallet_difference_millimes: int
    voucher_difference_millimes: int

    @property
    def reconciled(self) -> bool:
        return (
            not self.unaccounted_wallet_entries
            and not self.unaccounted_issued_vouchers
            and not self.wallet_difference_millimes
            and not self.voucher_difference_millimes
            and sum(row.debit_millimes - row.credit_millimes for row in self.trial_balance) == 0
        )


def accounting_snapshot() -> AccountingSnapshot:
    if not accounting_enabled() or connection.vendor != "postgresql":
        raise LedgerMismatch("The accounting ledger is unavailable.")
    # One statement gives all totals the same snapshot under READ COMMITTED.
    with connection.cursor() as cursor:
        cursor.execute("""
            WITH totals AS (
                SELECT l.account_id,
                       SUM(l.amount_millimes) FILTER (WHERE l.side = 'D') AS debit,
                       SUM(l.amount_millimes) FILTER (WHERE l.side = 'C') AS credit
                  FROM wallet2_journalline l
                  JOIN wallet2_journalentry j ON j.id = l.entry_id AND j.sealed
                 GROUP BY l.account_id
            ), coverage AS (
                SELECT
                  (SELECT COUNT(*) FROM wallet2_walletentry e WHERE NOT EXISTS (
                       SELECT 1 FROM wallet2_journalentry j WHERE j.wallet_entry_id = e.id
                  )) AS missing_entries,
                  (SELECT COUNT(*) FROM wallet2_voucherfunding f
                    WHERE f.voucher_id IS NOT NULL AND NOT EXISTS (
                       SELECT 1 FROM wallet2_journalentry j
                        WHERE j.kind = 'voucher_issue' AND j.source_id = f.voucher_id
                  )) AS missing_vouchers,
                  (SELECT COALESCE(SUM(balance_millimes), 0) FROM wallet2_wallet) AS wallet_balance,
                  (SELECT COALESCE(SUM(v.amount_millimes), 0) FROM wallet2_prepaidcode v
                    JOIN wallet2_voucherfunding f ON f.voucher_id = v.id
                   WHERE v.redeemed_entry_id IS NULL) AS open_voucher_value
            )
            SELECT a.code, COALESCE(t.debit, 0), COALESCE(t.credit, 0),
                   c.missing_entries, c.missing_vouchers, c.wallet_balance, c.open_voucher_value
              FROM wallet2_ledgeraccount a LEFT JOIN totals t ON t.account_id = a.code
              CROSS JOIN coverage c ORDER BY a.code
        """)
        rows = cursor.fetchall()
    trial = [TrialBalanceRow(code, int(debit), int(credit)) for code, debit, credit, *_ in rows]
    net_credit = {row.code: row.credit_millimes - row.debit_millimes for row in trial}
    if "paid_wallet" not in net_credit or "vouchers" not in net_credit:
        raise LedgerMismatch("The chart of accounts is incomplete.")
    _, _, _, missing_entries, missing_vouchers, wallet_balance, voucher_balance = rows[0]
    return AccountingSnapshot(
        trial,
        int(missing_entries),
        int(missing_vouchers),
        int(wallet_balance) - net_credit["paid_wallet"],
        int(voucher_balance) - net_credit["vouchers"],
    )
