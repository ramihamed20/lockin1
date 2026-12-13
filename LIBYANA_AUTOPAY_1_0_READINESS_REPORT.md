# Libyana Autopay 1.0 readiness report

## Status at handoff

This is a partial implementation for branch `0.1.6`. Synthetic gateway transport can be opted into on isolated staging. Automatic financial credit remains disabled. No deployment or real monetary transaction was performed.

## Pilot audit

At initial checkout, `feat/libyana-autopay-pilot` at `6054097c` had 13 branch-only commits and `0.1.6` had 974 commits beyond the common ancestor. The pilot added a pure shadow matcher, an Arabic recipient-SMS parser and synthetic tests, a deployment-gate document, and Android capture and masked history. The newer branch already carried the Android parser and receiver plus Android Keystore credentials, a durable encrypted synthetic outbox, signed HTTPS ingress and gateway telemetry. The pilot was audited without merging it.

The team reported genuine recipient messages for 10 and 50 LYD on December 3, 2026. The pilot fixtures preserve the reported template with synthetic numbers. The original redacted messages were unavailable in this checkout for direct inspection. Libyana's public material describes balance-transfer confirmation and direct carrier billing. An authorized settlement API or sandbox has yet to be supplied. [Balance-transfer FAQ](https://libyana.ly/faq-genre/balance-transfer/) · [Direct carrier billing](https://libyana.ly/en/payment-services-via/)

## Implemented

- Android labels this build `1.0.0-staging`. It retains the narrow SMS origin and template filter and keeps SMS capture local. History encrypts amounts and masked phone fragments with an Android Keystore AES-GCM key. Storage keeps a local PDU fingerprint and reception timestamp for deduplication and bounded retention. The upgrade migrates up to 2,000 recent rows from the previous local schema and drops the plaintext table.
- Existing signed heartbeats and synthetic probes now have an opt-in staging route. The Android queue persists probe IDs and ciphertext for retry. Staging accepts heartbeats and synthetic probes without sender details. Device rotation atomically revokes the previous enrollment, creates a new device ID and records the action in the existing audit domain.
- The staging edge limits requests for the dedicated signed endpoint. The application also uses the existing PostgreSQL attempt budget. Gateway verdicts are observations, and individually authenticated events are idempotent by device and event ID. Replaying an old heartbeat does not advance its timestamp.
- The existing finance console shows authorized operators device status and last heartbeat, searchable observation IDs, state filters, and seven-day counts. Manual Libyana, existing Wallet paths and Lock-in codes continue to use the original checkout paths.

## Open work

The persisted shadow matcher, shadow payment requests, operator reconciliation actions, and the private evidence-directory setup are unfinished. The complete student Autopay checkout, live states and confirmations, verified settlement, refunds and Telegram integration are also unfinished. Carrier authorization, redacted source-message review on a dedicated device, independently verifiable transaction identity, and real-device offline, restart and enrollment validation remain outstanding. No pathway from this change grants a subscription, credits a wallet or issues a financial invoice.

## Staging configuration and rollback

Set `LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=true` and `LIBYANA_STAGING_GATEWAY_PRIVACY_KEY` to a stable random staging secret of at least 32 bytes in the private staging environment. The probe switch defaults to false. Production does not expose the probe routes. Use the existing Capabilities assignment for `payments.view` to access the monitor. Setting the flag back to false and recreating the staging backend stops intake. Revoke individual devices with `python manage.py revoke_wallet_gateway --device <uuid> --reason '<operational reason>'`. To roll back code, revert this change on `0.1.6`; no new Django migrations are required. The Android local schema upgrade is forward-only. Audit and observation rows use existing wallet migrations, including the PostgreSQL observation write guards.

## Android installation and enrollment

Use JDK 17, Gradle 8.9 and Android SDK Platform 35 to build from `android/libyana-gateway`.

```shell
gradle assembleDebug -PlockinGatewayEndpoint=https://staging.lockin.ly/api/v1/wallet-gateway-pilot/events
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

On the dedicated test phone, display the public enrollment point. An authorized staging operator runs `python manage.py enroll_wallet_gateway --label '<operational label>' --public-key <point>` and returns only the device UUID. Enter it in the gateway setup and use the synthetic probe button. To rotate, prepare a fresh public point on a replacement test installation and run `python manage.py rotate_wallet_gateway --device <old-uuid> --public-key <new-point> --reason '<operational reason>'`. Configure the replacement installation with the new device UUID. The private signing key remains on the handset.

For a future local evidence import, redact subscriber numbers and identifiers before copying any sample. Preserve the carrier-origin label, wording, punctuation, time zone and units. Use an access-restricted local folder excluded from Git and synchronization. Keep OTPs, recharge codes, screenshots with unrelated messages, and original subscriber identifiers out of the checkout and staging services.

## Verification and readiness

- The original pilot's 19 shadow matching and parser tests passed with synthetic inputs. Reproduce by extracting the four pilot modules `libyana_pilot.py`, `libyana_sms.py`, `test_libyana_pilot.py` and `test_libyana_sms.py`, then running `python -m unittest apps.payments.test_libyana_pilot apps.payments.test_libyana_sms` from the extracted backend directory.
- Standalone Android Java signing, acknowledgement and synthetic recipient-template checks passed with JDK 17. Compile `GatewayProtocol.java`, `LibyanaParser.java` and `verify/GatewayProtocolSelfTest.java` together and run `com.lockin.gateway.GatewayProtocolSelfTest`.
- PostgreSQL 18.4 startup and server version were verified locally. At handoff the database regression run and installable APK build had yet to produce verified results. Chromium, WebKit, PWA and handset checks did not reach verification.

The current handoff supports further isolated synthetic testing. Automatic Libyana settlement is not ready for staging or production.
