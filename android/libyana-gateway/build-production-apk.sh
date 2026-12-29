#!/usr/bin/env bash
# Non-debug Production observation APK; no staging credentials or endpoint override.
# Uses only Android SDK Platform 35 and Build Tools 35.0.0 (no external Maven downloads).
set -euo pipefail

ENDPOINT="https://lockin.ly/api/v1/wallet-gateway-live/events"

SDK_ROOT="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK_ROOT/build-tools/35.0.0"
PLATFORM="$SDK_ROOT/platforms/android-35/android.jar"
OUT="app/build/outputs/apk/production"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/gen/com/lockin/gateway" "$WORK/classes" "$WORK/dex" "$OUT"

cat > "$WORK/AndroidManifest.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.lockin.gateway.production"
    android:versionCode="5"
    android:versionName="1.0.1-production">
    <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
    <uses-feature android:name="android.hardware.telephony" android:required="true"/>
    <uses-permission android:name="android.permission.RECEIVE_SMS"/>
    <uses-permission android:name="android.permission.INTERNET"/>
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>
    <application android:label="Lock-in Gateway Production" android:allowBackup="false"
        android:usesCleartextTraffic="false" android:supportsRtl="true"
        android:debuggable="false"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity android:name="com.lockin.gateway.MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
        <receiver android:name="com.lockin.gateway.TransferReceiver" android:exported="true"
            android:permission="android.permission.BROADCAST_SMS">
            <intent-filter>
                <action android:name="android.provider.Telephony.SMS_RECEIVED"/>
            </intent-filter>
        </receiver>
        <receiver android:name="com.lockin.gateway.BootReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED"/>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED"/>
            </intent-filter>
        </receiver>
        <service android:name="com.lockin.gateway.GatewayJobs" android:exported="true"
            android:permission="android.permission.BIND_JOB_SERVICE"/>
    </application>
</manifest>
EOF

cat > "$WORK/gen/com/lockin/gateway/BuildConfig.java" <<EOF
package com.lockin.gateway;
public final class BuildConfig {
    public static final boolean DEBUG = false;
    public static final String APPLICATION_ID = "com.lockin.gateway.production";
    public static final String BUILD_TYPE = "release";
    public static final int VERSION_CODE = 5;
    public static final String VERSION_NAME = "1.0.1-production";
    public static final String GATEWAY_ENDPOINT = "$ENDPOINT";
}
EOF

javac --release 17 -cp "$PLATFORM" -d "$WORK/classes" \
    "$WORK/gen/com/lockin/gateway/BuildConfig.java" \
    app/src/main/java/com/lockin/gateway/*.java

"$BT/d8" --lib "$PLATFORM" --min-api 26 --output "$WORK/dex" $(find "$WORK/classes" -name '*.class')
"$BT/aapt2" link -I "$PLATFORM" --manifest "$WORK/AndroidManifest.xml" -o "$WORK/unsigned.apk"
(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"

# Prefer the owner's release signing identity. Without it, create an isolated
# one-time signer for observation testing only; do not publish its private key.
KEYSTORE="$WORK/release.p12"
if [[ -n "${LOCKIN_APK_KEYSTORE_BASE64:-}" ]]; then
  printf '%s' "$LOCKIN_APK_KEYSTORE_BASE64" | base64 -d > "$KEYSTORE"
  : "${LOCKIN_APK_STORE_PASSWORD:?Missing signing password}"
  : "${LOCKIN_APK_KEY_PASSWORD:?Missing key password}"
  : "${LOCKIN_APK_KEY_ALIAS:?Missing key alias}"
  SIGNING_MODE=owner
else
  export LOCKIN_APK_STORE_PASSWORD="$(openssl rand -hex 32)"
  export LOCKIN_APK_KEY_PASSWORD="$LOCKIN_APK_STORE_PASSWORD"
  export LOCKIN_APK_KEY_ALIAS=lockin-observation
  keytool -genkeypair -storetype PKCS12 -keystore "$KEYSTORE" \
    -storepass:env LOCKIN_APK_STORE_PASSWORD -alias "$LOCKIN_APK_KEY_ALIAS" \
    -keyalg RSA -keysize 3072 -validity 3650 \
    -dname "CN=Lock-in Production Observation Test,O=Lock-in" >/dev/null 2>&1
  SIGNING_MODE=one-time-observation
fi

APK="$OUT/lockin-libyana-gateway-production.apk"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-key-alias "$LOCKIN_APK_KEY_ALIAS" \
  --ks-pass env:LOCKIN_APK_STORE_PASSWORD --key-pass env:LOCKIN_APK_KEY_PASSWORD \
  --out "$APK" "$WORK/aligned.apk"
"$BT/apksigner" verify --verbose --print-certs "$APK"
"$BT/aapt2" dump badging "$APK" > "$OUT/badging.txt"
grep -F "package: name='com.lockin.gateway.production'" "$OUT/badging.txt"
if grep -q 'application-debuggable' "$OUT/badging.txt"; then
  echo "Unexpected debuggable APK" >&2; exit 1
fi
printf '%s\n' "$SIGNING_MODE" > "$OUT/signing-mode.txt"
(cd "$OUT" && sha256sum lockin-libyana-gateway-production.apk > SHA256SUMS)
echo "Built signed Production observation APK (signing: $SIGNING_MODE)."
