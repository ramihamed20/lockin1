# Payments, subscriptions and wallets

Source evidence in backend/apps/payments includes atomic service operations, row locking in a payment transition, provider event identifiers, account-scoped payment idempotency uniqueness and positive minor-unit amounts. These observations do not establish complete wallet integrity or callback authenticity.

| Isolated PostgreSQL fixture | Acceptance condition |
|---|---|
| Same account and request key twice | One operation, conflicting payload rejected |
| Two concurrent spends with funds for one | One committed debit, no negative balance, no orphan grant |
| Duplicate verified event or refund | One transition, one corresponding ledger effect |
| Invalid signature or mismatched price, user or currency | No balance, subscription or invoice mutation |
| Last available code redemption in two transactions | Committed count respects cap, duration computed on server |
| Student viewing another ledger or changing a grant | Denied with no private fields or state change |
| Staff adjustment | Fresh MFA, scoped capability, immutable actor, reason and linked compensating entry |

Use independent connections and synthetic accounts. Reconcile opening balance plus signed entries against closing balance, payment state, refunds and grants. Pause settlement on mismatches and retain restricted evidence. No schema or financial records changed. Append-only enforcement, migration correctness, reconciliation and these tests remain unverified.

## Phase II

create_payment now uses get_or_create on the account and idempotency key inside the existing atomic transaction. Only the creator emits the initial transition and event. The two-connection PostgreSQL test checks the stored amount, single row and transition. Execution is blocked. This does not establish wallet double-spend protection or conflicting-payload rejection.

## Phase III

The disposable test image copies the payment concurrency fixture into the Django test tree. The local runner requires PostgreSQL 18.4 and runs the focused cases before the full suite. No database was available here. No new financial guarantee or live record mutation.

## Phase IV

Implemented and Verified for the tested cases on local PostgreSQL 19.0. The payment intent now rejects changed price, amount, currency, exponent, subscription or payment channel on replay before requesting the provider session. Keys must fit the prefixed 180-character subscription transition field, so the maximum raw length is 167. No migration or live data change. The test provider is synthetic.

Five focused PostgreSQL cases passed with wallet test settings. They cover simultaneous manual approval with matching and distinct keys, activation replay, provider retry and account isolation, and two readers competing for the final 50% discount. The latter proved a second connection waited on the row lock and only one payment and redemption persisted.

The default settings skipped the wallet application. Reuse after a transaction flush caused missing seed records. A fresh database with config.settings.wallet2_test passed all 131 wallet cases plus 12 subtests, including competing purchases, balance constraints and concurrent debits. Use the new wallet-postgres step for independent confirmation on the pinned container. Live reconciliation, third-party settlement and production audit coverage remain pending.
