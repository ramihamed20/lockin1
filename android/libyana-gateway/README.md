# Lock-in Libyana gateway pilot

This application combines the local observation app from `feat/libyana-autopay-pilot` with a separate Android device transport for isolated tests. The public SMS receiver keeps the existing narrow template filter and masked local history. The HTTPS job sends signed heartbeats and synthetic observations without a sender or SMS content. These observations appear separately in Creator Studio and have no settlement path.

## Build and enroll

Install JDK 17, Gradle 8.9 and Android SDK Platform 35. The existing Gradle project has no wrapper. Build the optional transport from this directory by supplying the isolated Django pilot origin with a valid certificate. [Android Gradle Plugin 8.7 compatibility](https://developer.android.com/build/releases/agp-8-7-0-release-notes)

```shell
gradle assembleDebug -PlockinGatewayEndpoint=https://wallet-test.example/api/v1/wallet-gateway-pilot/events
```

Configure Django with `WALLET2_ENABLED`, `WALLET3_GATEWAY_ENABLED` and `WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED` explicitly set to `True` under isolated settings. Configure a test-only gateway privacy key. For this Android job, a test monitor can set `WALLET3_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS=2700` to account for the OS's background schedule. Five minutes remains the server default. The `JobScheduler` interval is a minimum scheduling window. Sleep, device restrictions and lost connectivity can delay delivery.

1. Open the Android app and show its public enrollment point. The app stores the signing key and queue encryption key in Android Keystore.
2. Have the isolated server operator run `python manage.py enroll_wallet_gateway --label "Android lab" --public-key <public-point>` and enter the configured synthetic recipient at the prompt. Paste the returned device UUID into the app and start the connection.
3. Verify the heartbeat in Creator Studio and select **إرسال رصد اصطناعي**. Its queue entry keeps the event body and ID through a restart. A retry signs the same body with a fresh timestamp. Successful acknowledgements remove the queued ciphertext. Queue access discards events at seven days. The queue holds at most 200 probes.
4. Test loss of connectivity, then restore it and verify that a retry delivers the event once. Use `python manage.py revoke_wallet_gateway --device <uuid> --reason "Isolated test device retired"` and verify that later signatures from the device are refused.

The release variant and a debug build without `lockinGatewayEndpoint` use the existing local capture only. Keep commercial SMS forwarding disabled until the carrier approves the use, the receiving SIM can be independently tied to the registered recipient, and an independent settlement source supports the merchant arrangement. The public SMS broadcast documents the message PDUs, yet does not guarantee a receiving subscription ID for this observer. [Android SMS broadcast reference](https://developer.android.com/reference/android/provider/Telephony.Sms.Intents#SMS_RECEIVED_ACTION)

## Protocol checks with a JDK

Run these checks in this directory before building and installing an APK.

```shell
javac -d build/protocol-check app/src/main/java/com/lockin/gateway/GatewayProtocol.java verify/GatewayProtocolSelfTest.java
java -cp build/protocol-check com.lockin.gateway.GatewayProtocolSelfTest
```

Validate the APK on an isolated Android handset before relying on key generation, encrypted storage or scheduled delivery. [Android Keystore parameters](https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec) · [Android background jobs](https://developer.android.com/reference/android/app/job/JobInfo.Builder)
