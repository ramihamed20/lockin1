# Lock-in Wallet 2.0 — foundation only

Status: isolated Django app, registered only in explicit test settings, not tested on PostgreSQL, not active.
Base: production main e868fba39f68def71a110c054f0399d708950142; separate from the Libyana Android pilot.

## Product policy
Restricted-use prepaid LYD balance, spent only on Lock-in subscriptions/services. No peer-to-peer transfers, withdrawals, credit or overdrafts. Keep paid funds distinct from any future promotional credits. Do not use expiry for paid wallet balances. Refunds and lawful consumer rights must be designed separately. Confirm local legal, accounting and carrier requirements before launch.
Primary top-up options: confirmed transfer, prepaid Lock-in voucher. Legacy telecom recharge cards stay available until replacement methods are verified and pending requests reconciled; hide via reversible flag only, never delete historic financial records. Never convert old successful subscription payments into wallet credits.

## Implemented
Unregistered app with Wallet, WalletEntry and PrepaidCode models, integer millimes, source uniqueness, row-locked atomic redemption, owner check, code digest, freeze check and arithmetic tests. Initial migration drafted; test settings and redemption database tests added. Random voucher format helper added, but no funded issuance, real settlement, debit endpoint, integration, frontend or production settings.
The source-reference model is a provisional subledger, not full accounting; DB immutability, sequence and reconciliation controls remain open.

## Next gates
1. Review schema, register only in isolated development settings, create migrations with correct dependency graph. Add DB append-only guards, per-wallet sequencing, reconciliation checks, maximum balance and top-up limits. Run PostgreSQL concurrency, deadlock and crash/retry tests.
2. Code issuance: high-entropy random vouchers, funded batches with auditable provenance and approval, one-time secure delivery, rate-limited redemption, no plaintext logs, key rotation strategy. Separate paid vouchers from promo credits. Ensure repeated redemption cannot create another posting.
3. Transfers: intents, verified ownership, provider settlement, globally unique evidence, duplicate/ambiguous review, no SMS-only credit. Android gateway is merely an evidence source. Unavailable gateway must not stop spending existing funds. Require confirmed commercial permission and settlement economics for carrier transfers.
4. Checkout: lock account and wallet in consistent order; use existing server price and policy, atomic debit + payment + entitlement transition, durable idempotency and invoice linkage. Handle installments, renewals, refunds and legacy provisional payments; no duplicate grant and no partial success. No change to old payments before migration audit.
5. Student UI: balance, pending deposits, payment methods, transaction history, checkout with insufficient-funds handling. Admin UI: balances, liabilities versus revenue, vouchers, transfer reconciliation, dual-control corrections, audit/export.
6. Feature flags disabled by default, staged rollout, old-card fallback until owner signs off. No production merge, migration or activation without explicit approval.

In a disposable local environment with the existing backend dependencies and an isolated PostgreSQL service, run from backend:

```sh
python manage.py makemigrations wallet2 --check --dry-run --settings=config.settings.wallet2_test
python manage.py test apps.wallet2 --settings=config.settings.wallet2_test
```

Never point test settings to production. The existing test runner creates a separate test database; verify the configured target first. These tests and migration are written, not executed here. PostgreSQL concurrent redemption tests, ledger immutability and issuance funding controls remain required. No APK changes in this branch.


## P2 incremental update — paid voucher funding workflow

Implemented internal-only request / independent approval / one-time issue services in issuance.py. Both wallet and issuance flags must be explicitly enabled. Only active users with the existing payments.manage operational capability may use the services. Dedicated issuance permission and real HTTP authorization are pending. Requester cannot approve the same funding. External funding reference is unique, amounts limited to proposed denominations 5/10/20/25/50/100 LYD; same request replay returns the existing record, conflicting replay is rejected. No paid code expiry is set by issuance. A second issuance for the same record is refused. The secret is returned once, only its HMAC stored, and the repr hides it. Audit records omit the code. Redemption rejects vouchers without matching reviewed funding.

Funding is an administrator attestation, NOT a verified bank/provider event. Before real use, require canonical provider references and independently reconciled external settlements, evidence retention and fraud review, key rotation, secure one-time delivery and an audited lost-code replacement/revocation policy. If issuance commits but delivery fails, do not reissue automatically. No admin/student endpoint, funds collection, actual vouchers, checkout or deployment performed.

Added migration 0002 and tests for funding, replay, authorization and redemption. Permission test mocks the permission helper; production role assignments and actual PostgreSQL concurrency are not yet validated. Migrations and all Django tests remain unexecuted. Do not activate either flag outside isolated test environments.


## P3 incremental update — test-only checkout

Implemented checkout.py for a new individual subscription at the server-selected general LYD price. Requires ENVIRONMENT=testing, WALLET2_ENABLED=True and WALLET2_CHECKOUT_ENABLED=True. Both flags remain off by default; no URL, student-facing API or UI. Requires an active verified account, accepted policy, exact quoted price/amount, valid cohort, no free access, no active/trial/grace/suspended/pending subscription, no pending payments or installments. Restricted offers and first-subscription promotions are rejected for this pilot. Full payment only. Existing subscriptions, renewals, upgrades and installments remain on the existing payment path.

Within one atomic transaction: lock account and wallet, check balance, create pending subscription and payment, post the single debit keyed by payment ID, settle as wallet method, transition subscription and converge entitlements via existing service, issue the paid invoice, then publish success after commit. Retry with the same key and matching quote returns the existing result; mismatches reject. Exact integer currency conversion refuses rounding. New Payment.Method.WALLET and draft payments migration 0009; generic commerce success subscriber skips wallet so it cannot recalculate the period or invoice. Other subscribers are unchanged; billing payment-specific notification is not yet added for wallet.

Added nine written checkout tests (3 conversion, 6 database cases including invoice failure rollback). Django/DRF/PostgreSQL are not installed in the execution environment; none of these tests or migrations have run. Verify migration leaves against the integrated branch and run isolated PostgreSQL tests, including actual concurrent same-key/different-key purchases, deadlock handling, entitlement failure, post-commit event behavior, invoice content, price policy and coexistence with manual payment. The current integration fixture uses a synthetic credit and mocks the free-access selector; it is not evidence of verified settlement or the full pricing policy. Before any deployment, implement wallet-specific refund routing and reversal, reconcile legacy and new accounting, DB ledger immutability and account deletion treatment, add API authentication/throttling and review real user policy enforcement. Do not make real payments or expose checkout until these gaps are closed and owner approves. No production change.


## P4 incremental update — reviewed transfer deposits

Added TransferTopup and FundingReference with migration 0003 (including reservation of preexisting voucher funding references). Internal test-only services require ENVIRONMENT=testing and wallet + transfer flags, both disabled by default. Libyana and bank channels are modeled; no bank, carrier or Android integration is connected. Proposed test ranges 1–50 LYD carrier and 1–100 LYD bank, not verified provider limits. Requests are idempotent per account, validate active verified owner and accepted policy, and create no balance. Pending requests can be cancelled. A financial operator registers an independently checked, canonical external reference and exact amount, then a different operator approves and posts the credit under account and wallet locks. Same approver retry returns the original entry; frozen wallets, self-approval, mismatches and duplicate references are rejected. Existing payments.manage permission is reused pending dedicated role design. Operator audit records are created in the posting transaction. A shared exact-reference registry reserves references across voucher funding and transfers; canonical reference generation from trusted provider data is still required, and different strings identifying the same transfer are not automatically detected. Existing noncanonical references need reconciliation before activation.

The two reviews are operator attestations, not cryptographic proof of settlement. Do not use an SMS or screenshot alone as settlement evidence. The Android pilot remains separate and local-only; its integration, signed transport, trusted settlement, sender ownership binding, transfer timestamps, recipient identity and evidence storage are not implemented. No automatic credit. Reviewed deposits cannot be cancelled by the student; rejection, disputes, refunds and release/correction of mistaken reservations require a separate audited workflow. No routes, UI, actual transfers, real credits or production changes. No real carrier or bank limits or permissions asserted.

Ten additional database tests are written but unexecuted; they mock the permission helper, not the provider. The local execution environment has no Django, DRF or psycopg. Run migration graph, PostgreSQL concurrency (same transfer and cross-voucher collisions), rollback, authorization and settlement reconciliation tests before further activation. All previous launch gates remain in force.


## P5 incremental update — student wallet pilot

Added a responsive Arabic/English RTL-compatible React page at /#/wallet, lazy loaded only when VITE_WALLET_PILOT=true, with a link from Subscription. Balance, latest 50 entries and requests, code redemption, transfer request/cancellation, and full-price eligible new subscription checkout with explicit confirmation. Amount display and entry parsing use integer millimes; no fake balances, recipient banking details or production instructions. Network failures display uncertainty and refresh history. No offline financial writes. Retry keys are retained in memory during the page session only; reload-safe retry recovery and comprehensive frontend validation/QA remain launch gates.

The new /api/v1/wallet-pilot endpoint is registered only in config.urls_wallet2_test through config.settings.wallet2_test. It requires ENVIRONMENT=testing, WALLET2_ENABLED and WALLET2_STUDENT_API_ENABLED plus authenticated active verified user and current accepted policy. Reads are scoped to the user's individual account; writes use existing services, account/IP attempt budgets and generic errors without voucher echo. Transfer and checkout have their own flags. No normal production URL change. Default flags remain off. This is a disposable synthetic-data preview only; do not point these settings to a production database.

For local preview, use a dedicated test database and explicit local-only overrides in an untracked settings module inheriting config.settings.wallet2_test; enable WALLET2_ENABLED, WALLET2_STUDENT_API_ENABLED and desired test feature flags with synthetic fixtures and a test HMAC key. Frontend VITE_WALLET_PILOT=true; use existing local API proxy. Never enable on the live server or use real payments. No deployment performed. Six API tests added, not run. Frontend compilation, browser/device rendering, actual authenticated CSRF/session tests, PostgreSQL migration and integration tests, offline/PWA behavior, persistent retry recovery, pagination, receipt navigation and all earlier financial gates remain unverified. No Admin 3.0 UI yet.


## P6 incremental update — financial center pilot

Added test-only /api/v1/wallet-admin-pilot and Creator Studio /#/operations/admin/wallet-finance. The base branch contains Creator Studio, not the separate Admin 3.0 rebuild; integration into that branch remains pending. Both frontend VITE_WALLET_PILOT=true and isolated wallet settings with WALLET2_ENABLED and WALLET2_ADMIN_API_ENABLED are required. Existing payments.view and payments.manage capabilities gate reads and mutations separately; audit.view gates the audit listing. Existing services enforce independent review, exact amounts and unique funding references. Every mutation requires explicit attestation and a bounded attempt budget. No direct balance mutation endpoint. One-time synthetic voucher disclosure uses a no-store response and in-memory UI only; a lost response requires reconciliation, never automatic reissuance. No real funding is verified.

The panel includes diagnostic wallet balances, outstanding unredeemed/unrevoked voucher face value (not net revenue; expiry and funding reconciliation require separate accounting), gross purchase debits, pending requests and frozen-wallet counts. Lists are bounded to 50 records; wallet name/email search is server-side. It supports review/approval of transfers, voucher funding registration/approval/issue, and read-only wallets, entries and permitted audit records. No financial export, refund, freeze/unfreeze or direct credit UI is included. Dedicated operator roles, evidence retention, settlement, full paging, consistent financial snapshots and audited statements remain launch gates. UI currently English, matching existing Creator Studio; Arabic localization is outstanding. Fixed frontend authz to allow the gated student wallet route and require payments.view for the finance route.

Seven additional API tests are written, not executed; role helper mocked, not an end-to-end role/CSRF proof. Frontend build and browser verification remain unexecuted. Do not enable in production. No production, main or old card flow changes performed in P6.


## P7 incremental update — financial hardening, not release approval

Added PostgreSQL migration 0004_ledger_guards: reject UPDATE/DELETE on wallet entries, serialize inserts against their wallet row, and defer journal-sum versus cached-balance validation until transaction commit. Migration refuses an existing mismatched ledger before installing triggers. SQLite intentionally skips these triggers and cannot verify financial locking. All three posting services check journal totals while holding the wallet lock. A test-only read-only reconciliation command reports mismatched wallet IDs and exits unsuccessfully without repairing data. Aggregate checks are not proof of settlement, provenance, every intermediate balance_after value, or double-entry accounting. They do not prevent privileged DDL/TRUNCATE or a compromised DB role from fabricating matching entries and balances. Least-privilege runtime role, per-entry sequence, provenance/reversal validation, tested backups and performance measurements remain necessary.

Wallet payment method is now excluded from generic provider checkout, provider settlement, admin status corrections, and provider refund execution/state application and legacy successful-refund posting. This is a fail-closed guard, NOT implementation of wallet refunds. Existing refund claim rights must be preserved; dedicated wallet reversal/refund approval, correct partial/full entitlement and invoice handling, and reconciliation must be built before release. Student and admin responses are no-store/private; redemption and issuance require testing environment as well as their feature flags.

Written seven new ledger tests (three arithmetic and four PostgreSQL TransactionTestCase cases), and one extra checkout integration test for legacy path isolation. Updated synthetic student API fixture to include its opening ledger entry. Locally executed five pure reconciliation tests against AST-extracted arithmetic from a byte-for-byte Git blob verified as c9dd21cb148f34b52ae4d91ffcf1b4aaa93d3945: five passed. These checks do not import Django or test ORM/database behavior. Django, DRF, psycopg and PostgreSQL server are unavailable in the execution environment; no migration, PostgreSQL concurrency test, API suite, frontend build or browser test has been executed.

In a disposable PostgreSQL database, with project dependencies installed and confirmed test-only DB credentials, run:
```sh
cd backend
python manage.py makemigrations --check --dry-run --settings=config.settings.wallet2_test
python manage.py test apps.wallet2 --settings=config.settings.wallet2_test
python manage.py reconcile_wallet2 --settings=config.settings.wallet2_test
```
The reconciliation command requires the wallet migrations to have been applied to that disposable database; the test runner uses its own temporary database. Do not run against production. Also run existing payment/refund regression suites and targeted frontend checks. No CI dispatch, deployment, main merge or production migration. P7 remains incomplete and P8 must not disable legacy cards yet.


## P7.2 incremental update — refund-to-wallet pilot

Added WalletRefundConsent and migration 0005 with explicit consent to the approved amount by the authenticated claim owner. Reuses existing RefundClaim approval, original receipt time, allocation and refund reservation policy, rather than creating a second eligibility policy. A distinct financial approver completes a single-payment voluntary/platform-error claim after access has been cancelled under the existing workflow. Completion locks account, subscription, claim, payment, refund and wallet, verifies original debit, consent, amount/currency, invoice and previous refund totals, then posts a unique reversal credit and updates payment, invoice, refund, claim and audit atomically. Retry checks the existing reversal; legacy airtime completion rejects wallet claims. No provider transfer is made. No automatic cash withdrawal.

Test-only consent and completion POST endpoints under the existing wallet-pilot URLs require authentication, appropriate student/admin pilot gates, separate WALLET2_REFUNDS_ENABLED (default false), rate limits and explicit confirmation. No production registration. No UI integration yet. The initial scope excludes payment-error claims, installments, multiple payments on the same subscription, frozen wallet settlement, withdrawals and alternative external payouts; those claims must not be silently rejected or lose their original receipt time. Consent withdrawal, alternative payout routing, completion notifications, partial-refund cases, real roles and concurrent settlement tests remain needed. Existing approval may cancel access before settlement; a failed completion rolls back credit and financial updates but does not undo that already approved cancellation. This is a pilot only.

Four additional integration test methods are written, covering completion/replay, consent and dual control, invoice failure rollback and disabled flag. None has run. PostgreSQL migration, full Django suite, API integration, UI and release gates remain unverified. Do not enable real wallets or disable old cards. No CI dispatch, production migration, deployment or main merge.
