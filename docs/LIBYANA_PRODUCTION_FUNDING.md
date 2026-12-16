# Libyana production funding candidate

This extends the already deployed observation-only gateway, and uses the existing
wallet checkout, installments, accounting, student UI, and Telegram infrastructure.
The production carrier mode is independent of bank funding. It is disabled by
default. The staging SMS-only replay and synthetic transfers are never enabled
in production.

## Before opening real balances

Complete the restored-database rehearsal, reconcile historical collections and
pending refunds, verify actual carrier authorization and the original settlement
source, and designate two independent financial operators. Keep the existing
production Telegram webhook. A device signature authenticates the phone; it
does not authenticate a carrier transaction. A signed independent settlement
must be issued only after the verifier inspects the real provider record.
No carrier feed/merchant credential is bundled or simulated in this release.

## Activation profile

For Libyana-only mode, the VPS configuration is:

    WALLET_PRODUCTION_SCHEMA_ENABLED=true
    WALLET_PRODUCTION_READ_ENABLED=true
    WALLET_PRODUCTION_WRITES_ENABLED=true
    WALLET_PRODUCTION_BANK_FUNDING_ENABLED=false
    WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=true
    WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED=true
    WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED=true
    WALLET_PRODUCTION_LIBYANA_AUTO_CREDIT_ENABLED=true

Use the existing dedicated HMAC secret. Keep the production gateway privacy
secret stable and separate from staging. Configure the Libyana signer ID,
recipient alias and Ed25519 public key using the actual independent verifier's
credentials. The signing private key must stay off the application server.
Bank signer credentials are not required in this carrier-only profile.

Deploy immutable images using the normal backup/release/preflight procedures.
The published production edge bundles the live wallet UI; legacy checkout
remains available when server capability is disabled or not verified.
Register a separately signed production Android APK, enroll its public key,
and configure the receiving SIM number in Financial center / Libyana gateway.
Do not copy staging device UUIDs or balances. The existing auto-pay emergency
switch in the live admin gateway must be explicitly enabled.

## Settlement intake

The existing import_wallet_statement command accepts provider=libyana, a
detached Ed25519 signature and statement JSON. Each credit must contain a unique
real provider reference, exact top-up intent UUID, LYD amount in millimes,
original transaction timestamp, currency LYD, and direction credit. The
independent verifier must bind the actual sender and recipient to the intent
before signing. Use only a dedicated evidence-insert database role with SELECT
on top-ups and SELECT/INSERT on provider settlement records, without any
runtime wallet or journal mutation privileges. Never grant evidence insertion
to the application runtime. Do not sign or import an SMS alone as a provider
record.

A signed receipt and a unique recent matching SMS permit automatic journaled
credit. The operations scheduler rechecks recent matched observations when
verified evidence arrives after the SMS. If the automatic window expires, the
finance center supports independent review and a distinct second approval,
including a signed Telegram approval button only after review. A wrong sender,
wrong amount, wrong receiving device, external transfer, missing or conflicting
receipt, duplicate observation, or frozen wallet must never auto-credit.

If no independently verifiable carrier feed exists, automatic end-to-end
settlement is not operational. Manual verification of original carrier records
and signing is the fallback; without such records keep wallet credit disabled.
Existing legacy payment routes remain unchanged. No real carrier card redemption
or synthetic card balance is enabled by this release.

## Emergency stop

Disable the runtime auto-pay switch to stop new automatic credits while retaining
manual verified review. To close all live financial operations, turn off the
funding/auto-credit and wallet write flags together and run the normal release
and preflight. Preserve the ledger, existing obligations and verified evidence.
