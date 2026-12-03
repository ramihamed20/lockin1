# Lock-in Libyana AutoPay — pilot (not enabled)

This branch implements only a pure shadow matching core and synthetic tests. No payment state, subscription, wallet, routes, settings, migrations, or deployment changes are made.

## Run locally
From backend, with the repository Python runtime:
```sh
python -m unittest apps.payments.test_libyana_pilot
```

## Before building the gateway
- Confirm commercial-use permission, settlement economics and recipient limits with Libyana.
- Use a dedicated merchant-owned Android device/SIM, not a personal phone. Verify SMS permission is available on the chosen device and installer.
- Obtain a redacted genuine recipient transfer SMS (not the sender confirmation), carrier originating address, language, timestamp format, units and any transaction reference; preserve the phone prefix and punctuation. Never upload OTPs or recharge PINs.
- Confirm whether direct subscription settlement or a dedicated restricted-use wallet is intended. The existing Payment model references a subscription and price.

## Next implementation gates
1. Device enrollment and revocation, signed requests over TLS, scoped credentials, nonce replay protection, durable local queue, minimal message capture only.
2. Exact fail-closed parsing of verified recipient templates, server-side canonicalization, database-enforced unique event identity, immutable audit records, ownership verification and single open intent per matching tuple.
3. Shadow operation only; compare to independently reconciled carrier records or operator-approved balance evidence. SMS origin and gateway authentication alone do not prove settlement. Ambiguous, late, mismatched and unverified events go to review.
4. Once trusted settlement evidence is available, integrate a transactional, idempotent credit/settlement service with database locks and unique posting constraints. Never allow a device or customer to credit a payment directly.
5. Test concurrent/replayed delivery, spoofed messages, collisions, crash/retry, expired intent, currency precision, refunds, outage, reconciliation, and feature flag rollback. Retain manual payment.
6. Owner approval before any real-credit activation or main/production merge.

Defaults for shadow matching: 1–50 LYD (1000–50000 millimes), 30-minute maximum intent duration, 10-minute ingestion delay. These timing thresholds are provisional. No assumption is made about the actual SMS format or commercial eligibility.
