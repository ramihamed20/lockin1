# Libyana Hybrid AutoPay 1.0 — Readiness Report & Staging Runbook

## 1. Status at Handoff

Branch `0.1.6` now contains the complete **Libyana Hybrid AutoPay 1.0** implementation across the Django/PostgreSQL wallet backend, Telegram webhook integration, Android Gateway personal-device app, and Admin Panel 3.0 finance dashboard.

- **Automatic financial credit remains DISABLED by default** (`LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = False` in server settings AND `wallet.libyana_autopay_enabled = False` in `system_configuration`).
- **No deployment to Production and no merge into `main`** has been performed.
- **No simulated or bypassed financial settlement** is permitted: SMS observations alone never credit a wallet, even if both auto-credit flags are enabled.

## 2. Carrier Authorization & Independent Settlement Verification Gate

The owner confirmed that:
- An Android phone and Libyana SIM are available for real-device transfer testing.
- Genuine Libyana incoming balance-transfer SMS examples were supplied:
  - `تم تحويل 50.000 دينار من الرقم 94XXXXXXX إلى رصيدك بنجاح.`
  - `تم تحويل 10.000 دينار من الرقم 94XXXXXXX إلى رصيدك بنجاح.`
  - Origin: `Libyana`.
- Libyana approval has been obtained according to the owner.

**Mandatory Pre-Live Gate (must be confirmed before enabling `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=True`):**
1. **Confirm carrier authorization scope**: document the exact scope of Libyana's written/commercial authorization (balance-transfer reconciliation vs. direct carrier billing / merchant settlement API).
2. **Confirm independent settlement verification mechanism**: the genuine Libyana balance-transfer SMS messages contain **no unique carrier transaction reference**. Therefore, sender number, amount, timestamp, and local SMS fingerprint alone are **never** treated as authoritative proof of settlement. Automatic wallet credit in `apps.wallet2.libyana_autopay.verify_independent_libyana_settlement` strictly requires a unique, unclaimed, independently verified `ProviderSettlement` record (`provider="libyana"`, `purpose="topup"`) matching the payment intent or carrier transaction reference.

## 3. Implemented Architecture (Reusing Existing Infrastructure)

### Hybrid Payment System & Financial Safety (`apps/wallet2/`)
- **Shared atomic settlement service** (`settle_topup_credit` in `apps/wallet2/transfers.py`): manual Admin Panel approval, manual Telegram operator approval, and verified automatic approval all acquire PostgreSQL row locks in the same canonical order (`SubscriptionAccount -> TransferTopup -> Wallet`) inside `transaction.atomic()`. **First valid approval wins**; wallet credit and double-entry `JournalEntry` posting execute **exactly once**.
- **30-minute automatic matching window**: every Libyana `TransferTopup` sets `auto_verify_expires_at = created_at + 30 minutes`. Automatic verification operates only within that 30-minute window; afterward, the request remains pending and available for manual approval.
- **Real Libyana SMS parser** (`apps/wallet2/libyana_sms.py` & `LibyanaParser.java`):
  - Exact `Decimal` / integer millimes arithmetic (`1.000`–`50.000` LYD).
  - Supports ASCII, Arabic-Indic (`٠-٩`), and Eastern Arabic (`۰-۹`) digits, Arabic decimal mark (`٫`), invisible bidi marks, `الى`/`إلى`, optional trailing period, and sender normalization (`94...`, `094...`, `+21894...`, `0021894...`, `21894...` -> `09[24]XXXXXXX`).
  - Extracts optional carrier reference if present; otherwise `None`.
  - Strictly ignores unrelated personal SMS, promotional messages, OTPs, account suspension notices, outgoing transfers, and wrong origins.
- **Ambiguity & replay protection**: duplicate `transfer_digest` observations are marked `duplicate`; multiple pending top-ups matching the same sender/amount are marked `review` and left pending for manual review; wrong amounts remain `unmatched`.

### Telegram Integration (`apps/payments/telegram.py`, `telegram_actions.py`)
- Existing `ManualRechargeSubmission` (`p1:`) notifications and buttons are completely preserved.
- Every Libyana `TransferTopup` sends a Telegram notification with signed manual Approve/Reject buttons (`t1:`) via `transaction.on_commit` and stores `telegram_chat_id` + `telegram_message_id`.
- **Automatic approval**: edits the original Telegram message in place to display `✅ تمت الموافقة التلقائية (Auto-approved)` and clears the inline keyboard (`reply_markup: {"inline_keyboard": []}`).
- **Manual approval** (Telegram or Admin Panel): settles through the shared atomic service, prevents any later automatic credit, marks matching `GatewayObservation` rows `manual_approved` (synchronizing status to Android Gateway), and removes obsolete Telegram buttons.
- All Telegram calls are isolated and best-effort: Telegram outages never interrupt or roll back payment settlement.

### Android Gateway (`android/libyana-gateway/`)
- Designed for the owner's **personal Android phone**:
  - Lightweight `JobScheduler` background work (no battery-draining foreground service).
  - Automatic recovery after reboot or update via `BootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`) + persisted jobs.
  - Encrypted offline queue (`GatewayQueue`, Android Keystore AES-256-GCM + AAD) with automatic exponential backoff retry on reconnect.
  - ECDSA P-256 hardware/Keystore signing (`lockin-gateway/v1\n<device>\n<issued>\n<body>`).
  - Strict privacy filter in `TransferReceiver`: non-Libyana or non-transfer personal SMS are dropped immediately in memory and never stored or transmitted.
  - Clear Arabic permission (`RECEIVE_SMS`) and battery optimization exemption UI + direct shortcut to Android Battery Optimization Settings.
  - Synchronizes server auto-credit state (`X-Wallet-Gateway-Auto-Credit`) and latest observation state on heartbeat and delivery.

### Admin Panel 3.0 (`apps/wallet2/admin_views.py`, `WalletFinanceReports.jsx`)
- Integrated into the existing Finance Center (`Libyana gateway` tab):
  - Gateway online/offline/revoked status, last heartbeat, and last device error.
  - Pending Libyana payments (with 30-min auto-verify window status).
  - Automatically approved payments and manually approved payments.
  - Unmatched, matched, review-required, and duplicate transfer observations with UUID search and state filters.
  - Gateway errors and financial audit history (`audit.view` gated).
  - **Emergency Switch** (`POST /api/v1/wallet-admin-pilot/gateway`, requires `payments.manage` + 8-char reason): disables/enables `wallet.libyana_autopay_enabled` immediately without disabling manual Telegram or Admin Panel payments.

## 4. Staging Configuration & Rollback

Apply on **isolated Staging only** (`config.settings.staging`):

```env
LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=true
LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=true
LIBYANA_STAGING_GATEWAY_PRIVACY_KEY=<32+-byte-random-staging-secret>
```

- `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED` is hard-locked to `False` in `config/settings/staging.py` until real-device testing, independent settlement verification, and owner sign-off are complete.
- Run migrations on Staging:
  ```shell
  python manage.py migrate wallet2
  ```
- **Emergency disable**: toggle the Emergency Switch OFF in Admin Panel 3.0 -> Finance Center -> Libyana gateway (manual payments keep working), or set `LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=false` and restart Staging.

## 5. Testing APK Build, Installation & Device Enrollment

### Build the Testing APK
Option A — Deterministic offline-safe SDK build (JDK 17 + Android SDK Platform 35 / Build Tools 35.0.0):
```shell
cd android/libyana-gateway
./build-apk.sh https://staging.lockin.ly/api/v1/wallet-gateway-pilot/events
```
Option B — Gradle build:
```shell
cd android/libyana-gateway
gradle assembleDebug -PlockinGatewayEndpoint=https://staging.lockin.ly/api/v1/wallet-gateway-pilot/events
```
Output APK: `android/libyana-gateway/app/build/outputs/apk/debug/app-debug.apk` (APK Signature Scheme v2 & v3 verified).

### Install & Configure on Owner's Android Phone
```shell
adb install -r android/libyana-gateway/app/build/outputs/apk/debug/app-debug.apk
```
1. Open **Lock-in Gateway** on the phone.
2. Tap **تفعيل الالتقاط** and grant `RECEIVE_SMS` permission.
3. Tap **إعدادات تحسين البطارية** and set **Lock-in Gateway** to **Unrestricted / Don't optimize** so background delivery survives Doze and device restarts.
4. Tap **عرض مفتاح التسجيل العام** and copy the uncompressed P-256 public key hex (`04...`).

### Enrollment, Rotation & Revocation Commands (Staging Backend)
```shell
# Enroll device (returns device UUID)
python manage.py enroll_wallet_gateway --label "Owner Personal Android" --public-key <04...-hex>

# Rotate signing key atomically (revokes old device, preserves observation history)
python manage.py rotate_wallet_gateway --device <old-uuid> --public-key <new-04...-hex> --reason "Device key rotation"

# Revoke device immediately
python manage.py revoke_wallet_gateway --device <uuid> --reason "Device retired or lost"
```
Enter the returned device UUID in the Android app and tap **حفظ المعرّف وتشغيل الاتصال**.

## 6. Real-Device Staging Test Checklist

Complete all items on isolated Staging before requesting owner sign-off:

- [ ] **APK & Permissions**: Install `app-debug.apk`, grant `RECEIVE_SMS`, exempt from battery optimization, verify status shows `البطارية: مستثنى من التقييد ✓`.
- [ ] **Enrollment & Heartbeat**: Enroll device via `enroll_wallet_gateway`, save UUID in app, confirm Admin Panel 3.0 shows device `Online` with fresh `Last heartbeat` and `Server-level automatic credit is locked OFF`.
- [ ] **Privacy Filter**: Send unrelated personal SMS, promo SMS, OTP SMS, and an outgoing Libyana transfer to/from the phone — confirm **zero** rows appear in local history or Staging `GatewayObservation`.
- [ ] **Offline & Restart Recovery**: Put phone in Airplane Mode, trigger a synthetic probe (or genuine test Libyana transfer), confirm encrypted queue count increments, reboot phone, disable Airplane Mode — confirm `BootReceiver` + `JobScheduler` automatically delivers queued events on reconnect.
- [ ] **Real Libyana Transfer (10 / 50 LYD)**:
  - Create a pending Libyana top-up on Staging with the sender's Libyana number.
  - Verify Telegram notification arrives with `☑ Approve` / `❌ Reject` buttons.
  - Perform a genuine Libyana transfer to the owner's SIM.
  - Confirm Android Gateway captures SMS, signs and delivers observation, and Staging records `state="matched"` while keeping wallet balance `0` (since auto-credit is disabled and independent settlement is required).
- [ ] **Manual Telegram Approval & Gateway Sync**: Click `☑ Approve` in Telegram — confirm wallet credits once, Telegram message edits in place with buttons removed, and Admin Panel 3.0 shows the payment under **Manually approved payments**.
- [ ] **Emergency Switch**: Toggle the Admin Panel 3.0 Emergency Switch ON/OFF with an operational reason — confirm audit record appears in **Financial audit history** and manual payments continue working while switch is OFF.
- [ ] **Carrier Authorization & Settlement Verification Sign-Off**: Document carrier authorization scope and independent settlement verification mechanism (`ProviderSettlement` feed) before any decision to enable `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED`.
