# Production Libyana device connection (observation only)

This default-off rollout reuses the existing signed Android transport and SMS parser.
It allows enrollment, authenticated heartbeat, durable real SMS observation and
best-effort notification to the existing production Telegram chat. It never grants
financial credit, creates top-up requests, or treats a device signature as settlement.
Synthetic events remain rejected. Staging keys, UUIDs and balances must not be reused.

## Prepare the release

Run the complete PostgreSQL, release-grant and browser gates on an isolated restored
copy first. Build and verify the non-debug Android release on an Android build host:

    cd android/libyana-gateway
    gradle assembleRelease -PlockinGatewayEndpoint=https://lockin.ly/api/v1/wallet-gateway-live/events

Sign the release APK with an owner-controlled release signing key using the Android
SDK signing tools. Never use the ephemeral staging debug key. Verify its signature
and install the separate production application ID on the device. Disable SMS
forwarding from the staging app before enabling production forwarding.

## Connect the device after the release is published

Keep the already-active schema and read flags true and wallet financial writes false.
Generate a separate high-entropy production privacy key on the deployment host
without printing it or committing it. Set these two variables in the host-only
production environment file:

    WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=true
    WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY=<production-only secret>

Use the normal immutable image pull, database backup, release, preflight and
container switch procedure. The release grants INSERT on the two observation tables
and only heartbeat, error and revocation column updates on the device table.
Preflight verifies no financial wallet writes or posting functions are available.

From the production Android app obtain its new uncompressed P-256 **public** key.
On the VPS, enroll it using the running backend:

    sudo docker exec -it lockin-production-backend-1 python manage.py enroll_wallet_gateway --label libyana-production --public-key PUBLIC_KEY

Enter the actual receiving Libyana number in the hidden prompt. Enter the returned
device UUID into the production app. Send a heartbeat and inspect only non-sensitive
device status and observation counts. An SMS received from the enrolled phone is
recorded in review (or duplicate); it must not change any wallet balance.
The production Telegram bot's existing webhook must not be replaced.

## Disable

Set WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED=false and run the normal release,
preflight and recreate procedures. They remove observation write grants and the
production observation route. Revoke lost devices using the existing audited
revoke command before disabling the transport where practical.

## Financial activation is separate

The existing production evidence signer and real wallet reconciliation, receipt
binding, independently reviewed funding, student request/checkout and approval
gates still apply. No automatic or manual live-wallet funding is unlocked by this
transport. Historical SMS observations are not creditable balances. Do not set
WALLET_PRODUCTION_WRITES_ENABLED=true for this observation-only profile.
