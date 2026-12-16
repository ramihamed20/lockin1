# Libyana SMS AutoPay (explicit merchant risk mode)

This optional profile credits a unique signed Android observation, not an independently
verified provider statement. SMS sender identification can be spoofed and a compromised
phone can sign false observations. Merchant accepts this residual risk. No ProviderSettlement
is created. Credits carry a libyana:sms: reference and the immutable SMS intent flag.

Prerequisites: verify PR tests, install replay-protected non-debug APK signed by the owner,
enroll its new device key, disable/revoke previous device, configure the receiving SIM,
reconcile ledger and historical payments, back up Production. Never use test events.
The updated APK uses the carrier SMS timestamp and a stable PDU-derived version-3 UUID.
Older APK events remain observation-only; they cannot credit.

Use existing secrets unchanged. Production environment profile:
```env
WALLET_PRODUCTION_SCHEMA_ENABLED=true
WALLET_PRODUCTION_READ_ENABLED=true
WALLET_PRODUCTION_WRITES_ENABLED=true
WALLET_PRODUCTION_BANK_FUNDING_ENABLED=false
WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=true
WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED=false
WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED=true
WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED=true
WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID=<new enrolled UUID>
WALLET_PRODUCTION_LIBYANA_AUTO_CREDIT_ENABLED=true
```

Run normal release and preflight, then explicitly enable the existing AutoPay emergency switch.
Test first with a real 1 LYD request created before transferring, then wrong sender/amount,
unrequested transfer, and replay. Confirm exactly one wallet entry and sealed journal.
Disable the emergency switch immediately if unexpected credit appears. No fake provider evidence
or legacy staging credits. Independently verified mode is unchanged. Ambiguous or expired
SMS requests remain pending for investigation; legacy recharge checkout remains available.
This does not add real card redemption or an SMS-only manual financial approval path.
