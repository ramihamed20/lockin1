#!/usr/bin/env bash
# Deterministic Android SDK build script for Lock-in Libyana Gateway testing APK.
# Uses only Android SDK Platform 35 and Build Tools 35.0.0 (no external Maven downloads).
set -euo pipefail

ENDPOINT="${1:-https://staging.lockin.ly/api/v1/wallet-gateway-pilot/events}"
if [[ ! "$ENDPOINT" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/api/v1/wallet-gateway-pilot/events$ ]]; then
  echo "Error: endpoint must be an HTTPS pilot events URL" >&2
  exit 1
fi

SDK_ROOT="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK_ROOT/build-tools/35.0.0"
PLATFORM="$SDK_ROOT/platforms/android-35/android.jar"
OUT="app/build/outputs/apk/debug"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/gen/com/lockin/gateway" "$WORK/classes" "$WORK/dex" "$OUT"

cat > "$WORK/AndroidManifest.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.lockin.gateway"
    android:versionCode="4"
    android:versionName="1.0.0-staging">
    <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
    <uses-feature android:name="android.hardware.telephony" android:required="true"/>
    <uses-permission android:name="android.permission.RECEIVE_SMS"/>
    <uses-permission android:name="android.permission.INTERNET"/>
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>
    <application android:label="Lock-in Gateway" android:allowBackup="false"
        android:usesCleartextTraffic="false" android:supportsRtl="true"
        android:debuggable="true"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
        <receiver android:name=".TransferReceiver" android:exported="true"
            android:permission="android.permission.BROADCAST_SMS">
            <intent-filter>
                <action android:name="android.provider.Telephony.SMS_RECEIVED"/>
            </intent-filter>
        </receiver>
        <receiver android:name=".BootReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED"/>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED"/>
            </intent-filter>
        </receiver>
        <service android:name=".GatewayJobs" android:exported="true"
            android:permission="android.permission.BIND_JOB_SERVICE"/>
    </application>
</manifest>
EOF

cat > "$WORK/gen/com/lockin/gateway/BuildConfig.java" <<EOF
package com.lockin.gateway;
public final class BuildConfig {
    public static final boolean DEBUG = true;
    public static final String APPLICATION_ID = "com.lockin.gateway";
    public static final String BUILD_TYPE = "debug";
    public static final int VERSION_CODE = 4;
    public static final String VERSION_NAME = "1.0.0-staging";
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

KEYSTORE="$WORK/debug.keystore"
keytool -genkeypair -v -keystore "$KEYSTORE" -storepass android -alias androiddebugkey \
    -keypass android -keyalg RSA -keysize 2048 -validity 3650 \
    -dname "CN=Lock-in Staging Debug,O=Lock-in,C=LY" >/dev/null 2>&1

"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
    --out "$OUT/app-debug.apk" "$WORK/aligned.apk"
"$BT/apksigner" verify "$OUT/app-debug.apk"
echo "Built signed testing APK: $OUT/app-debug.apk"
