# Lock-in Wallet 2.0 — foundation only

Status: isolated, unregistered Django app, not tested on PostgreSQL, not active.
Base: production main e868fba39f68def71a110c054f0399d708950142; separate from the Libyana Android pilot.

## Product policy
Restricted-use prepaid LYD balance, spent only on Lock-in subscriptions/services. No peer-to-peer transfers, withdrawals, credit or overdrafts. Keep paid funds distinct from any future promotional credits. Do not use expiry for paid wallet balances. Refunds and lawful consumer rights must be designed separately. Confirm local legal, accounting and carrier requirements before launch.
Primary top-up options: confirmed transfer, prepaid Lock-in voucher. Legacy telecom recharge cards stay available until replacement methods are verified and pending requests reconciled; hide via reversible flag only, never delete historic financial records. Never convert old successful subscription payments into wallet credits.

## Implemented
Unregistered app with Wallet, WalletEntry and PrepaidCode models, integer millimes, source uniqueness, row-locked atomic redemption, owner check, code digest, freeze check and arithmetic tests. No issuance, real settlement, debit endpoint, migrations, integration, frontend or production settings.
The source-reference model is a provisional subledger, not full accounting; DB immutability, sequence and reconciliation controls remain open.

## Next gates
1. Review schema, register only in isolated development settings, create migrations with correct dependency graph. Add DB append-only guards, per-wallet sequencing, reconciliation checks, maximum balance and top-up limits. Run PostgreSQL concurrency, deadlock and crash/retry tests.
2. Code issuance: high-entropy random vouchers, funded batches with auditable provenance and approval, one-time secure delivery, rate-limited redemption, no plaintext logs, key rotation strategy. Separate paid vouchers from promo credits. Ensure repeated redemption cannot create another posting.
3. Transfers: intents, verified ownership, provider settlement, globally unique evidence, duplicate/ambiguous review, no SMS-only credit. Android gateway is merely an evidence source. Unavailable gateway must not stop spending existing funds. Require confirmed commercial permission and settlement economics for carrier transfers.
4. Checkout: lock account and wallet in consistent order; use existing server price and policy, atomic debit + payment + entitlement transition, durable idempotency and invoice linkage. Handle installments, renewals, refunds and legacy provisional payments; no duplicate grant and no partial success. No change to old payments before migration audit.
5. Student UI: balance, pending deposits, payment methods, transaction history, checkout with insufficient-funds handling. Admin UI: balances, liabilities versus revenue, vouchers, transfer reconciliation, dual-control corrections, audit/export.
6. Feature flags disabled by default, staged rollout, old-card fallback until owner signs off. No production merge, migration or activation without explicit approval.

Run pure service tests only after registering the app in a disposable test settings environment. Tests are written, not executed. No APK changes in this branch.
