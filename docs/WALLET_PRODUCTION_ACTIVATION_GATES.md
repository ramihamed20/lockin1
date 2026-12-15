# Wallet production activation — first gate

This change adds a **read-only** inventory command, not a live-money release.
Run from the running production backend after installing an image containing it:

```sh
python manage.py wallet_production_audit
```

The transaction is PostgreSQL repeatable-read/read-only. Output contains aggregate
counts and amounts grouped by currency/exponent/method/status, not customer IDs,
payment codes or credentials. Treat the financial report as private. The command
does not create wallets, migrate balances, issue credit or change the old flows.
Never sum different currency/exponent groups without explicit conversion.

## Blocking gates before opening the real wallet

- Reconcile existing pending manual recharge submissions, historical collections,
  refunds, installment obligations and old Lock-in code redemptions against
  original settlement evidence. Paid subscription purchases are NOT stored
  wallet balances and must not be credited again.
- Test wallet migrations and grants on an isolated restored copy using the
  release owner/runtime separation, then verify immutable ledger, journal
  permissions, recovery and rollback. Do not copy staging wallet rows.
- Define a separate production eligibility boundary and production API contract.
  Keep synthetic gateway, demo card and staging routes isolated; never broaden
  wallet_pilot_environment to include production.
- Establish actual settlement evidence and independent operator approval,
  duplicate protection and sender/amount/recipient matching. SMS alone is not
  proof of financial settlement. Keep automatic credit off until verified.
- Connect production student and administrator UI only after server capability,
  privacy, policy, refund rights, reconciliation and concurrency gates pass.
  Preserve existing payment routes and legacy checkout throughout rollout.
- Approve a limited production pilot separately, monitor liabilities against
  settlement and stop new writes if reconciliation fails. Never fabricate
  funding to test a real account.

This inventory is only the first gate. It is not a proof of settlement,
a migration plan for any particular existing account, or a launch approval.


## Read-only schema and student view (phase two)

Both `WALLET_PRODUCTION_SCHEMA_ENABLED` and
`WALLET_PRODUCTION_READ_ENABLED` default to false. Enable the schema only
after inventory and an isolated restore rehearsal. Run the normal release
and preflight with the migration-owner/runtime roles unchanged.
The release revokes wallet-table writes and security-definer posting
functions from the runtime role for this phase. Preflight checks that
these rights remain unavailable. Keep the schema flag on after migrating;
disable the read flag to hide the wallet summary without reversing migrations.

The separate GET `/api/v1/wallet/summary` exposes only a reconciled balance
and recent ledger entries owned by the authenticated, verified individual
account with the current policy accepted. Missing wallets do not acquire
a fabricated zero balance or a new record. No POST, pilot routes, voucher
issuance or settlement are enabled. The legacy subscription page displays
the summary only after the server enables it, and retains the existing
checkout, discounts, recharge requests and refunds.

Funding and checkout with real wallet credit remain blocked pending verified
settlement evidence, accounting reconciliation, policy and operator approval.
