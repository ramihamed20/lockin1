# Libyana AutoPay readiness on 0.1.6

The Staging pilot keeps its existing Android gateway, Django payment workflow, PostgreSQL wallet ledger, and finance review controls. The scoped SMS pilot still uses its explicitly configured test account and device, 1 LYD credit, and ten-credit lifetime limit. Real automatic credit requires an independent provider settlement, the default-off server gate, and an enabled emergency switch. Activation also requires explicit owner approval.

## Payment behavior

- Automatic matching requires the normalized sender and exact millime amount. Requests must already exist when the gateway receives the SMS, and the event must fall within the automatic window. Underpayments, overpayments, external transfers without a request, and ambiguous matches stay out of automatic settlement. The gateway has one-second timestamp precision.
- An expired automatic window leaves the existing manual review workflow available. The student page hides the transfer instructions once the request is outside that window, the gateway check-in is stale, or the latest wallet status cannot be loaded.
- A retry with the same request key must keep the same sender, channel, and amount. Existing gateway deduplication and settlement uniqueness still apply. The automatic paths lock the emergency switch in the settlement transaction and reuse the existing account, top-up, and wallet lock order. [PostgreSQL row locking](https://www.postgresql.org/docs/current/sql-select.htm#SQL-FOR-UPDATE-SHARE)
- The finance console accepts valid Libyana receiving numbers and still requires the existing capability, attestation, and configuration version. Telegram stays configurable and best-effort after commit. Missing credentials leave the payment workflow available.
- The wallet refreshes pending Libyana requests in the foreground and shows committed status and balance. The Motion 6 celebration runs when a tracked request is confirmed as credited. It remembers the payment ID in the current browser and respects reduced motion. Subscription checkout keeps wallet, cards and codes, and split payment. Libyana transfer opens the wallet top-up, then returns the student to the selected quote for a separate, explicit subscription purchase.

## Verification

- The Chromium and WebKit suites passed six cases each on the Staging-mode E2E bundle. They cover the checkout layouts, English and Arabic payment flows, live balance and state updates, gateway status and read failure, cancellation, one-time celebration, reduced motion, and returning to subscription checkout. The browsers use mocked API responses.
- The focused PostgreSQL 18.4 suite passed all 45 tests covering the signed gateway, Libyana matching and settlement, the student wallet API, and wallet checkout. Run `pytest --create-db --ds=config.settings.wallet2_test --no-cov apps/wallet2/test_libyana_autopay.py apps/wallet2/test_gateway.py apps/wallet2/test_checkout.py apps/wallet2/test_student_api.py` from `backend` with a disposable PostgreSQL target. The suite needs a fresh database because its transaction tests flush migration-seeded ledger accounts.
- The E2E build, ESLint for the affected frontend files, and Python import and name checks passed. Broad Ruff style checks report existing import and line-length findings in the wallet modules.

## Remaining operational checks

- This pass used local PostgreSQL, signed synthetic gateway requests, and browser fixtures. The previously reported Staging transfer was not repeated. Live gateway connectivity, an actual handset haptic, and Telegram delivery with real credentials still need operational validation.
- Foreground polling follows recent pending requests for 24 hours. Opening the wallet, returning to the tab, or refreshing the wallet fetches the latest state for older requests. Celebration history is browser-local and a payment already credited when first loaded appears in the normal wallet history.
- For an emergency stop, disable AutoPay in the finance console. The setting is checked where credit is posted. The Staging SMS pilot also has its separate default-off server flag and device revocation controls. Follow the [Staging SMS pilot runbook](LIBYANA_STAGING_SMS_TEST_AUTOPAY.md) for server configuration and scope.
