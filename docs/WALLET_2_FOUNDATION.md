# Lock-in Wallet 2.0 — foundation only

This document records the original pilot milestones. The [Financial System 3.0 implementation report](../LOCKIN_FINANCIAL_SYSTEM_3_FINAL_REPORT.md) records later PostgreSQL, browser and recovery evidence and the current release blockers.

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


## P7.3 incremental update — duration renewal and eligible prices (partial)

Extended internal test-only checkout with explicit renewal_subscription_id and expected_revision, independently gated by WALLET2_RENEWALS_ENABLED (default false). Only same plan version, non-fixed duration, verified ACTIVE/GRACE subscription with an existing valid period, no scheduled cancellation, provisional payment, active installment agreement, pending payment or unresolved refund/claim. Existing seven-day early renewal policy and grace rule are reused. Account and subscription row locks and revision-bound quote prevent another debit against a stale period, even with a different request key. The original period start is retained; payment snapshot and the renewal invoice carry the newly purchased segment only. Same-key replay validates mode, revision and quote. An invoice error rolls back debit and extension. No automatic renewals. No student API/UI for renewal yet.

New-purchase service now permits server-selected eligible LOYALTY_2026 prices and first-purchase offers for accounts without any successful, partially refunded or refunded payment. This last rule is deliberately conservative in the pilot and may exclude an otherwise eligible reader with earlier partial collection; reconcile with existing first-offer policy before rollout. Policy effective date guard now matches the manual checkout. Other restricted prices (questions upgrades and four-month upgrades), active trial conversion, fixed-term changes, installments (new and subsequent) are not implemented in the wallet checkout; the old routes are untouched.

The existing refund claim approval path now refuses to alter access for multi-payment subscriptions containing wallet payments or wallet installment claims until segment-aware reversal exists; the original claim and received time remain recorded. This is a test-branch guard, not a supported refund resolution. Dedicated segment-aware refunds, upgrade entitlements, installment settlement and mixed-payment rights are hard launch blockers. No changes to actual prices, renewal window or existing paid subscription records.

Six new integration test methods are written for renewal replay, stale revision, early window, invoice rollback, disabled flag and preserved refund claim. None run. Container check confirms Django, DRF, psycopg and PostgreSQL executable unavailable. No CI dispatch, main merge, deployment, production migration or disabling existing cards. P7.3 remains partial.


## Consolidated implementation batch — P7.3 expanded / P7.4 readiness

Added independently disabled, test-only questions-to-full same-term upgrade, new installment purchase and subsequent installment payment for wallet-only agreements. Upgrades reuse existing verified eligibility and preserve the term end; later installments use the existing installment schedule and access convergence without extending the term. The complete installment schedule is displayed and compared at purchase, not just the first debit. Explicit expected subscription revision or installment number, server prices, account/row locks, idempotency and atomic posting remain mandatory. Existing manual agreements and mixed payment schedules are intentionally not migrated. Test flags remain off.

Student API now returns bounded server-selected candidate quotes for new purchase, renewal, upgrade, installment purchase and next installment; final execution always revalidates. React pilot now uses these quotes, displays operation type and total installment commitment, and sends the complete quote fields. Approved single-payment refund consent and independent completion are exposed in the student and financial pilot panels; claims are still created and initially reviewed using existing claim workflows. No forced conversion to wallet credit. No real recipient or provider details are displayed.

Six additional written test methods cover new installment lifecycle/replay, schedule change, flag-off, unqualified upgrade, missing quote fields and refund consent. No claim that a valid upgrade or any database/UI scenario has executed successfully. Positive upgrade, concurrency, overdue installment restoration, mixed-payment lifecycle, real permission and API/browser tests remain necessary. Quote generation is advisory, bounded and not a promise that checkout can succeed. Need audit performance and failure handling. Admin financial center remains on the original Creator Studio branch layout; Arabic admin localization and integration with Admin 3.0 are still required.

### Consolidated verification and cutover requirements (not completed)

1. Reconcile branch with intended integration baseline, inspect actual migration graph and compile/import all changed modules. Use a fresh, explicitly disposable PostgreSQL database and synthetic data ONLY. Do not use production credentials, data, existing student accounts or any provider secret. Test settings inherit base DB config, so independently verify host/name/user before any command.
2. From backend with project dependencies installed, run `python manage.py check --settings=config.settings.wallet2_test`, `python manage.py makemigrations --check --dry-run --settings=config.settings.wallet2_test`, `python manage.py test apps.wallet2 --settings=config.settings.wallet2_test`, then payment/refund/subscription regression suites. Run reconciliation against a migrated disposable database. Test database concurrency and rollback under PostgreSQL, not just SQLite. Verify immutable ledger and least-privilege role, backup/restore and opening balance provenance.
3. Build frontend with project lockfile and run targeted automated/browser tests in both languages, mobile and desktop, authenticating as student, financial reader and independent financial reviewer. Verify no real secrets in cache or logs. Review unknown-result recovery after refresh and reload. Confirm PWA never caches private financial responses.
4. Implement and validate segment-aware renewal and upgrade refunds, installment/mixed-payment refunds, payment-error claims, alternative payout and consent withdrawal, and transfer dispute/rejection/reconciliation. These are release blockers; do not take away access before a supported resolution. Do not alter the existing claim clock. Verify financial/legal and accounting obligations for closed-loop prepaid value and carrier use.
5. Automatic Libyana funding is NOT connected. Require approved commercial terms and reliable independent settlement identity/evidence. A local SMS receiver or screenshot alone does not prove settlement. Bank and carrier funding remain manual test attestations. Never mint real credits until verified.
6. P8: keep legacy recharge cards and existing payment routes active until owner explicitly authorizes cutover after all gates pass. Reconcile existing pending/approved/rejected claims and requests; keep historical records unchanged. Plan reversible feature-gated closure of NEW card submissions only, while preserving review, reconciliation, refunds and existing entitlements. No bulk migration of past subscription payments into wallet funds. No production feature flag activation, deployment or main merge here.

Environment check: direct git clone is blocked by DNS, and Django, DRF, psycopg, PostgreSQL binaries are unavailable. All new tests remain unexecuted; frontend build not performed. No CI dispatched. This batch is a broadened pilot, NOT a release candidate or launch approval.
## Signed bank statement intake

The isolated pilot can require a signed bank credit for each bank top-up. The top-up ID doubles as the transfer reference. The importer records evidence only. A reviewer confirms a unique exact match, and a different operator approves the wallet credit. Approval and the sealed journal post commit together. A receipt screenshot, manually typed settlement reference, or Libyana gateway observation cannot supply evidence for this path.

Enable `WALLET3_BANK_STATEMENTS_ENABLED` only in isolated wallet settings. Use a separately controlled statement signer whose operator verifies the underlying bank statement and preserves that original in restricted storage. Configure `WALLET3_BANK_STATEMENT_KEYS` with key IDs mapped to `(recipient_alias, ed25519_public_key_hex)`. Keep private signing keys outside the web process and the import account. Removing a key prevents future imports authenticated by that key. Existing evidence remains in the ledger's audit trail.

Use an isolated PostgreSQL login with `CONNECT` on the test database, `USAGE` on `public`, and only `SELECT, INSERT` on `public.wallet2_providersettlement`. Grant these to a separate role with no table ownership and no membership in the application or migration roles. Reapply the runtime grants after migration so the HTTP application has read-only access to provider evidence. Keep the import role's DSN with the import operator. Before importing, verify the database endpoint, role and test data.

The normalized v1 manifest is UTF-8 JSON with `recipient` and `credits`. Each of the 1–100 credit rows has the following fields.

```json
{
  "recipient": "synthetic-bank",
  "credits": [
    {
      "reference": "test-credit-001",
      "intent_reference": "c45582c9-d40d-4c60-9e2a-3149851b4837",
      "amount_millimes": 25000,
      "occurred_at": 1796383852,
      "currency": "LYD",
      "direction": "credit"
    }
  ]
}
```

`reference` is a stable, lowercase provider credit identifier unique for the recipient. `intent_reference` is a lowercase request UUID or `null` for an unmatched credit. The alias represents the enrolled destination and carries no account number. Use the bank's settlement timestamp as UTC Unix seconds and integer LYD millimes. Exclude payer names, phone numbers, bank account numbers, and free-form transaction text. The original bytes, up to 65,536 bytes, follow the ASCII prefix `lockin-settlement/bank/v1\n{key_id}\n` in the Ed25519 signing input. Save the detached signature as lowercase hex, optionally followed by a newline.

```shell
python manage.py import_wallet_statement --settings=lockin_wallet_local \
  --provider bank --key-id synthetic-key --statement signed-credits.json --signature signed-credits.sig
```

Supply isolated settings derived from `wallet2_test` with the flags and public keys configured. A replay of a recorded credit returns the same evidence without creating a second credit. A conflicting reference rejects the whole import. A transfer is eligible for matching from the second the top-up was requested until 72 hours after its creation. Missing, late, incorrect and ambiguous matches remain visible to financial operators for reconciliation. The 72-hour window controls automatic matching in the pilot and leaves unmatched evidence intact. No real bank adapter or signer is enrolled by this repository.

## Convert a free trial to a paid plan

With `WALLET2_TRIAL_CONVERSION_ENABLED` enabled in isolated settings, checkout quotes can offer full payment or installments for a trial. Each quote binds the account's trial ID, its revision, the current eligible price and the exact charge. Installment quotes also bind the schedule. Checkout uses the existing catalog, first-offer eligibility and paid-period rules. If an unexpired trial is converted, the paid invoice begins when the trial ends. A lapsed trial begins paid access at payment. Existing term dates and installment rules still apply.

The remaining trial grants preserve the original plan's scope through the original end date, including when the new plan covers only questions. Paid grants start at the paid period, and the lifecycle selector checks both grant types. A supported reversal before the trial's original end restores its prior plan and expiry; a reversal after that date cannot restart the trial. Use the flag to stop new conversions during rollback. Retain the migrations and the lifecycle logic for previously converted trials.

## Issue a funded batch of paid codes

For an isolated test, use the signed bank statement format above and put `"purpose": "voucher_batch"` and `"intent_reference": null` on an incoming credit dedicated to the batch. The signer verifies that purpose against the source evidence. A credit without that explicit purpose continues through the wallet deposit workflow. Use the stable provider credit ID. The receipt must cover the full batch in integer LYD millimes.

Enable `WALLET3_VOUCHER_BATCHES_ENABLED` alongside wallet issuance and journal accounting. In **Code batches**, select the signed funding receipt and register 1–50 codes at one of the 5, 10, 20, 25, 50 or 100 LYD denominations. A different operator approves the funding and may issue the batch. The transaction writes the batch order, individual funding items and one sealed journal per code. The receipt can fund one batch, and a batch can issue one set of codes. Issued batch code terms are preserved in PostgreSQL. Redemption moves the liability from vouchers to the student's wallet. The pilot uses the existing `payments.view` and `payments.manage` capabilities. The Creator Studio session also needs its existing `overview.view` capability.

The issuance response displays the codes once. Subsequent requests return the same batch status and an empty code list. After a lost response, use the batch list and audit trail to establish issuance before arranging any customer or distributor remediation. The screen provides no automatic replacement. Copy the disclosed codes to a secure distribution channel before closing the list. The batch history retains references, issuance time and redemption counts. Keep the batch and signed credit migrations applied when disabling new issuance.

## Android device transport in the isolated pilot

The Android project can enroll its public key, sign a heartbeat or synthetic device observation and submit it over HTTPS. The separate encrypted queue retains an event's ID and bytes across retries. Locally parsed SMS remains on the handset in the masked history. An isolated server must explicitly enable `WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED` before it will accept `test_transfer`. Creator Studio lists those events separately from transfer observations. Device revocation preserves existing observations and prevents new submissions. [Android build and enrollment](../android/libyana-gateway/README.md)

## Freeze and release a wallet

Apply migrations `0015` and `0016` and reapply the non-owner database runtime grants. An isolated deployment can enable `WALLET3_RESTRICTIONS_ENABLED` to use the restriction controls in **Student wallets**. Grant `wallet.restrict` to operators who may freeze or request release, and `wallet.release` to independent release approvers. Creator Studio also uses the existing `overview.view` and `payments.view` capabilities. The operation requires an explanatory reason, a current password, the latest wallet revision and an idempotency key. The wallet owner cannot perform these actions on their own wallet.

Freezing pauses wallet postings and new top-up requests. Existing balance, transactions, paid access and approved refund claims remain on record. A student can cancel a pending top-up or withdraw consent to a wallet refund. Wallet settlement stays paused during the freeze. A different operator must approve a release request. For a wallet frozen by the legacy flag, start with **Record existing freeze** to bring it into the audited workflow. If an operator action loses its response, use the current revision and audit event to reconcile the result.

Set the switch to false to pause changes to restrictions while preserving the current freezes. Keep the migrations applied. The runtime role can invoke the guarded transition and read the audit history. Table writes to restriction events are removed from that role, and PostgreSQL rejects unaudited flag changes and wallet entries posted during a freeze. The application checks the operator's capabilities and password before invoking the database function.

## Reconcile a settled bank refund in the pilot

Apply wallet migrations `0017` and `0018`. Reapply the segregated PostgreSQL runtime grants. Use isolated settings with PostgreSQL, wallet refunds, journal accounting and `WALLET3_BANK_REFUNDS_ENABLED` enabled. Set `WALLET3_BANK_REFUND_KEYS` to a mapping of trusted test key IDs to lowercase Ed25519 public keys. Keep the signing key outside the application and use different credentials from the incoming-credit signer.

1. A financial reviewer approves an eligible wallet-origin claim through the existing review process. This reserves each refundable allocation.
2. The student chooses a test bank destination for the exact approved amount. The reference is an opaque UUID v4. Use the reference issued outside Lock-in for the tested destination. Keep bank account numbers and names out of the application and statement. The bank designation prevents settlement into the wallet. An active wallet designation must be withdrawn first.
3. Import an independently signed record for each outgoing debit. The import supports `LYD`, `direction: "debit"` and `status: "settled"`. The exact JSON fields are `claim_id`, `refund_id`, `destination`, `reference`, `amount_millimes`, `occurred_at`, `currency`, `direction` and `status`. The provider reference must be stable and unique. The debit must match the reservation, amount and destination and occur after approval and designation. `occurred_at` is UTC Unix seconds. Sign the exact original JSON bytes after the ASCII prefix `lockin-settlement/bank-refund/v1\n{key_id}\n` and write the detached Ed25519 signature as lowercase hex.
4. In **Refunds**, an operator with `payments.view` and `payments.manage` who differs from both the requester and approving reviewer checks the evidence and confirms with their current password. The payment, invoice, access and ledger update atomically. The reversal debits deferred subscription and credits bank clearing, with no wallet credit. If application completion fails, retain the existing evidence and retry the same claim after resolving the error. The workflow never instructs the bank to pay or resend a payment.

```shell
python manage.py import_wallet_statement --settings=lockin_wallet_local \
  --provider bank-refund --key-id synthetic-refunds --statement debit.json --signature debit.sig
```

The test flag defaults to disabled, and the URLs are only in the pilot URL configuration. An external designation is immutable in this pilot. Changing a pending destination safely requires a provider cancellation and evidence reconciliation workflow. Leave real payouts disabled until the owner approves the refund policy and a commercial integration supplies independently verifiable debit records and beneficiary references. Mixed funding, disputes and unsupported entitlement histories remain subject to separate review. Disable the flag to pause processing and retain the migrations, signed evidence digests and sealed journals.
