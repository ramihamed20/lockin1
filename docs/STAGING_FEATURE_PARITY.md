# Staging feature parity (0.1.6)

The immutable Staging edge image and the optional dev frontend enable
`VITE_WALLET_PILOT=true`. The ordinary production build defaults to false.
The existing subscription page selects SubscriptionWalletCheckout with that flag.

All Staging backend services, including release and preflight, use
`config.settings.staging`. It inherits production security and preserves
the production-mode checks; preflight reports deployment environment staging.
The wallet profile refuses non-staging hosts, database names, roles, storage,
SMTP and external payment integrations. Existing staging secrets are reused
only through a domain-separated voucher HMAC derivation; keep the staging
Django key stable for existing vouchers. Do not copy production secrets or data.

Only synthetic balances, test cards, reviewed top-up references and test
accounts are permitted. No real payments, provider callbacks, automatic
Libyana gateway, signed bank statements or bank refund routes are enabled.
Manual review still requires independent operators and ledger posting.
Voucher batches requiring bank-funded evidence remain disabled.
Existing wallet migrations, including 0019, run through the release owner;
the runtime role receives narrowly scoped posting-function grants, not
permission to write ledger or journal tables directly.

Parity audit: Free Access, Study Plan v2/v3, Knowledge and the local preview's
P1 Intelligence flags are enabled in the staging profile. Written exams and
the written AI worker retain their existing explicitly configured opt-in;
other scheduler jobs, Intelligence P2, and external AI integrations are not
automatically enabled. The laptop preview starts additional workers; validate
worker capacity and configuration separately before claiming complete parity.

Validation: staging guard tests run in the existing image build. The release
step must complete migrations and runtime grants, and preflight verifies the
wallet profile, routes, function grants and protected journal permissions.
Run a student and two-operator synthetic top-up, voucher redemption, wallet
checkout, renewal/upgrade, peer transfer and trial balance reconciliation
before considering any production activation. This commit does not deploy
or migrate a VPS directly.
