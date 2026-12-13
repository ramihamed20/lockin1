# Libyana SMS automatic credit — isolated Staging test only

This pilot is synthetic accounting, not independently verified Libyana settlement.
Never migrate the resulting test balances or funding references into Production.
Do not use real funds to test this pilot.

The real financial gate remains disabled. New signed, timely, unambiguous
observations can trigger 1 LYD test credits only for a designated staging
SubscriptionAccount UUID and enrolled GatewayDevice UUID. The automatic pilot
stops after ten such credited requests (including prior explicit test replay).
A duplicate signed event cannot credit twice. Expired, unmatched, frozen,
ambiguous or out-of-scope requests remain subject to normal review.

Default-off environment variables in .env.staging:

    LIBYANA_STAGING_SMS_TEST_AUTOPAY_ENABLED=false
    LIBYANA_STAGING_SMS_TEST_ACCOUNT_ID=
    LIBYANA_STAGING_SMS_TEST_DEVICE_ID=

Use only a designated test account. Populate the two UUIDs, set the flag true,
and recreate the isolated staging services through scripts/staging/control.sh.
Enable the existing emergency switch in the Staging finance panel only after
running the focused PostgreSQL tests on a disposable database. Disable the
switch to stop new test credits; for a server-level stop set the flag false
and recreate the staging backend. Previously credited test balances are not
reversed by disabling the switch.

Telegram notification-only delivery additionally requires the existing staging
Telegram opt-in, bot token and chat ID. Keep staging callback/webhook disabled.
Test messages explicitly state that there is no independent provider settlement.

Never change the ProviderSettlement table grants to enable this pilot.
