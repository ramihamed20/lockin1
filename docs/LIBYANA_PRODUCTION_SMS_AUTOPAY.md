# Libyana SMS AutoPay (explicit merchant risk mode)

This optional profile credits a unique signed Android observation, not an independently
verified provider statement. SMS sender identification can be spoofed and a compromised
phone can sign false observations. Merchant accepts this residual risk. No ProviderSettlement
is created. Credits carry a libyana:sms: reference and the immutable SMS intent flag.

Prerequisites: verify PR tests, use the existing enrolled non-debug Production APK,
configure the receiving SIM, reconcile ledger and historical payments, back up Production.
Never use test events. A rebuilt APK with stable PDU-derived UUIDs is recommended but
not required. Existing version-4 UUID events can credit; a same-sender/same-amount
repeat within 24 hours is held when a reference is missing or repeated. This may
defer legitimate repeat transfers. Older replays or spoofed SMS remain possible;
this is not a guarantee against duplicate or fraudulent credits.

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
WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID=<existing enrolled UUID>
WALLET_PRODUCTION_LIBYANA_AUTO_CREDIT_ENABLED=true
```

Run normal release and preflight, then explicitly enable the existing AutoPay emergency switch.
Test first with a real 1 LYD request created before transferring, then wrong sender/amount,
unrequested transfer, and replay. Confirm exactly one wallet entry and sealed journal.
Disable the emergency switch immediately if unexpected credit appears. No fake provider evidence
or legacy staging credits. Independently verified mode is unchanged. Ambiguous or expired
SMS requests remain pending for investigation; legacy recharge checkout remains available.
Manual Libyana card top-ups are also available in this profile. The card is encrypted
and its digest is reserved across wallet and legacy checkout. Telegram sends the
request and confirmation buttons, not the raw code. An authorized operator reveals
the card in the finance panel, redeems it on the SIM, checks the actual face value,
then confirms on Telegram. This is manual operator attestation, not independent
provider evidence or automatic carrier redemption. Repeated confirmation is
idempotent. Do not approve unsuccessful or incorrect-value cards. SMS transfers
without an eligible match are not manually credited by this card workflow.
