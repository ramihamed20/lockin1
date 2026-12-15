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


## Journal-backed live operations (phase three candidate)

An additional explicit `WALLET_PRODUCTION_WRITES_ENABLED=false` default
keeps all financial writes off. The new production profile requires schema
and read flags, a dedicated HMAC secret, and independent bank statement
signer ID, recipient alias and Ed25519 public key. Do not reuse staging
secrets, sign invented settlements, or copy any staging balance.
The independent signer verifies original provider records and keeps the
private key off the application server. The existing statement import
command must use a dedicated evidence-only PostgreSQL role. Runtime
must not have write privileges on provider settlement evidence.

Production routes are separate from the pilot. Wallet checkout and refunds
reuse the existing journal-backed services. Paid voucher batches require
a signed, exact funding receipt, independent operator approval and
single disclosure. Bank deposits require a uniquely matched signed
statement and independent review and approval. Peer transfers have a
separate opt-in, pending the business/compliance decision.
Individual manually attested vouchers, demo card codes, split demo
checkout, direct Telegram credits, carrier top-ups and synthetic gateway
events stay blocked in the live profile. Existing Libyana subscription
payments and Lock-in discount/free-access codes remain unchanged.

Before enabling writes, test the release on an isolated restored copy,
configure at least two authorized financial operators, arrange real
settlement/signing and reconciliation, verify policy/refund rights and
complete the PostgreSQL and browser gates. Real carrier settlement intake,
production device enrollment and live SMS matching are not delivered in
this candidate. Do not claim automatic Libyana funding is available.
