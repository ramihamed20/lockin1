# Lock-in — Libyana Hybrid AutoPay 1.0: Staging Deployment & Real-Device Validation Guide

> **Safety status:** Branch `0.1.6`. Automatic financial credit is **LOCKED OFF** (`LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = False` in `config/settings/staging.py` and `wallet.libyana_autopay_enabled = False` in `system_configuration`). Manual payment workflows remain 100% preserved. Do **not** merge into `main` or deploy to Production until real-device validation, independent settlement verification, and owner sign-off are complete.

---

## 1. Verified Testing APK Artifact

| Property | Value |
| --- | --- |
| **Artifact File** | `lockin-libyana-gateway-1.0.0-staging.apk` |
| **Package ID** | `com.lockin.gateway` |
| **Version** | `1.0.0-staging` (`versionCode: 4`) |
| **SDK Targets** | `minSdkVersion: 26` (Android 8.0+), `targetSdkVersion: 35` (Android 15) |
| **Size** | `33,195 bytes` (~33 KB) |
| **SHA-256** | `2f594f3c746b8cf7b32f4183dfa046690dec8e2516be4ed06f072e43542052b8` |
| **APK Signature** | Verified — APK Signature Scheme **v2** (`true`) & **v3** (`true`) |
| **Signer DN** | `CN=Lock-in Staging Debug, O=Lock-in, C=LY` |
| **Signer Cert SHA-256** | `0f054c84977d9953264ba838ffa974971dafc8eec9c2b78cdbe5bfe5bbdd8573` |
| **Compiled Endpoint** | `https://staging.lockin.ly/api/v1/wallet-gateway-pilot/events` (HTTPS only, `usesCleartextTraffic=false`) |
| **Protocol Framing** | `lockin-gateway/v1` (ECDSA P-256 / SHA-256) |

**Authorized Staging Endpoint Verification (`deploy/staging/nginx.conf`):**
- `server_name staging.lockin.ly;`
- `location = /api/v1/wallet-gateway-pilot/events`: `auth_basic off;` (signed device authentication in Django), `limit_except POST { deny all; }`, `client_max_body_size 768;`, `limit_req zone=lockin_gateway_probes burst=12 nodelay;`.

---

## 2. Staging Deployment & Configuration (`0.1.6`)

### 2.1 `.env.staging` Configuration
Add or verify these variables in `.env.staging` on the isolated Staging host (generate a fresh 32+ byte secret with `openssl rand -hex 32`):

```env
LIBYANA_STAGING_GATEWAY_PROBES_ENABLED=true
LIBYANA_STAGING_GATEWAY_TRANSFERS_ENABLED=true
LIBYANA_STAGING_GATEWAY_PRIVACY_KEY=<64-hex-char-random-staging-secret>

# Shared Production bot — notification-only mode on Staging (keeps Production webhook untouched)
LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED=true
TELEGRAM_BOT_TOKEN=<existing-production-bot-token>
TELEGRAM_PAYMENT_CHAT_ID=<existing-telegram-chat-id>
# Do NOT set TELEGRAM_WEBHOOK_SECRET_TOKEN on Staging (enforced by validate.py & wallet_environment.py)
```

- `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED` is hard-coded `False` in `backend/config/settings/staging.py` and cannot be bypassed by an env var.
- `LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED` is hard-coded `False` in `backend/config/settings/staging.py`.
- `compose.staging.yaml` forwards all `LIBYANA_STAGING_GATEWAY_*` and `LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED` variables into `release`, `preflight`, `backend`, and worker services.

### 2.2 Deploy Staging Build & Run Migrations
After GitHub Actions (`.github/workflows/staging-images.yml`) builds the immutable `staging-<40-char-sha>` images for `0.1.6`:

```shell
# 1. Update LOCKIN_BACKEND_IMAGE / LOCKIN_EDGE_IMAGE tags in .env.staging to the new 0.1.6 commit SHA
# 2. Start Staging (runs `release` including `manage.py migrate` for wallet2/0020_libyana_hybrid_autopay, then `preflight`, then `backend` + `edge`)
sudo sh scripts/staging/control.sh start

# 3. Verify health & connect Cloudflare Tunnel
sudo sh scripts/staging/control.sh status
sudo sh scripts/staging/control.sh connect

# 4. Confirm migration 0020_libyana_hybrid_autopay is applied
sudo docker --context default compose -p lockin-staging --env-file .env.staging \
  -f compose.production.yaml -f compose.staging.yaml \
  exec backend python manage.py showmigrations wallet2
```

> **Shared Telegram Bot Architecture & Callback Isolation:** Because Telegram allows only **one** active webhook per bot (and the Production webhook must not be changed or replaced), Staging runs in **notification-only mode**:
> - Every Staging message is prefixed with `🧪 [STAGING TEST]` and carries **no** inline Approve/Reject buttons (preventing accidental clicks from hitting the Production webhook).
> - Manual approvals on Staging are performed safely in **Staging Admin Panel 3.0 -> Finance Center**, which edits the `🧪 [STAGING TEST]` Telegram message in place on approval.
> - Production and Staging callbacks are also cryptographically and structurally isolated (`p1:`/`t1:` vs `sp1:`/`st1:` + environment-domain-separated HMAC keys + pre-DB `wrong_environment` refusal).

---

## 3. Exact Device Enrollment, Rotation & Revocation Commands

Run these on the Staging host after copying the uncompressed P-256 public key hex (`04...`, 130 hex chars) from the Android app:

```shell
# Enroll the owner's Android phone (prints the new Device UUID)
sudo docker --context default compose -p lockin-staging --env-file .env.staging \
  -f compose.production.yaml -f compose.staging.yaml \
  exec backend python manage.py enroll_wallet_gateway \
  --label "Owner Personal Android" \
  --public-key "<130-char-04...-public-key-hex>"

# Rotate key atomically (revokes old device, preserves observation history, prints new UUID)
sudo docker --context default compose -p lockin-staging --env-file .env.staging \
  -f compose.production.yaml -f compose.staging.yaml \
  exec backend python manage.py rotate_wallet_gateway \
  --device "<old-device-uuid>" \
  --public-key "<new-130-char-04...-public-key-hex>" \
  --reason "Personal handset key rotation"

# Revoke device immediately (blocks all future signed heartbeats/events)
sudo docker --context default compose -p lockin-staging --env-file .env.staging \
  -f compose.production.yaml -f compose.staging.yaml \
  exec backend python manage.py revoke_wallet_gateway \
  --device "<device-uuid>" \
  --reason "Testing completed or device retired"
```

---

## 4. تعليمات الإعداد والتشغيل على الهاتف الشخصي (Arabic Owner Guide)

### أولاً: تثبيت تطبيق البوابة (APK)
- **عبر الكابل (ADB):**
  ```shell
  adb install -r lockin-libyana-gateway-1.0.0-staging.apk
  ```
- **أو مباشرة على الهاتف:**
  1. انقل الملف `lockin-libyana-gateway-1.0.0-staging.apk` إلى الهاتف.
  2. افتح الملف من مدير الملفات، واسمح بـ **"التثبيت من مصادر غير معروفة"** عند الطلب، ثم اضغط **تثبيت (Install)**.

### ثانياً: منح صلاحية استقبال الرسائل القصيرة (SMS)
1. افتح تطبيق **Lock-in Gateway**.
2. اضغط على زر **"تفعيل الالتقاط"**.
3. اختر **"سماح" (Allow)** لصلاحية استقبال الرسائل (`RECEIVE_SMS`).
4. ملاحظة للخصوصية: التطبيق يفحص فقط رسائل التحويل الواردة من المرسل `Libyana`، ويتجاهل فورًا جميع الرسائل الشخصية والرموز (OTP) والإعلانات ولا يحفظها ولا يرسلها أبدًا.

### ثالثاً: ضبط العمل الخفيف في الخلفية والبطارية
1. داخل التطبيق، اضغط على زر **"إعدادات تحسين البطارية (موصى به للهاتف الشخصي)"**.
2. ابحث عن **Lock-in Gateway** واختر **"غير مقيّد" (Unrestricted)** أو **"عدم التحسين" (Don't optimize)**.
3. عُد إلى التطبيق وتأكد من ظهور السطر: `البطارية: مستثنى من التقييد ✓`.
4. يضمن ذلك استمرار إرسال النبضات والرسائل تلقائيًا حتى في وضع السكون أو بعد إعادة تشغيل الهاتف دون استهلاك ملحوظ للبطارية.

### رابعاً: تسجيل الهاتف في خادم الاختبار (Staging)
1. في أسفل شاشة التطبيق (قسم **الاتصال التجريبي بالخادم**)، اضغط **"عرض مفتاح التسجيل العام"**.
2. انسخ المفتاح الظاهر (يبدأ بـ `04` وطوله 130 حرفًا) وأرسله لمشغّل الخادم لتنفيذ أمر `enroll_wallet_gateway`.
3. استلم **معرّف الجهاز (Device UUID)** وألصقه في خانة **"معرّف الجهاز من مشغّل الاختبار"**.
4. اضغط **"حفظ المعرّف وتشغيل الاتصال"**.

### خامساً: التحقق من الاتصال بالخادم
1. اضغط **"إرسال رصد اصطناعي"** لاختبار الاتصال الموقّع.
2. تأكد أن حالة التطبيق تظهر:
   - `استجاب الخادم`
   - `الاعتماد التلقائي في الخادم: متوقف (يدوي فقط)`
   - `أحداث معلّقة 0`
3. افتح **لوحة التحكم (Admin Panel 3.0) ← المركز المالي ← بوابة ليبيانا** وتأكد أن الجهاز يظهر بحالة **متصل (Online)** مع توقيت **آخر إشارة اتصال (Last heartbeat)** ورصد اختباري واحد (`test`).

---

## 5. Real-Device Testing Scenarios (Staging Validation)

Run these 9 scenarios on isolated Staging in order and record Pass/Fail:

| # | Scenario | Steps | Expected Result |
| --- | --- | --- | --- |
| **1** | **Libyana 10 & 50 LYD transfers** | Create pending Libyana top-up requests for `10.000 LYD` and `50.000 LYD` with the sender's `094...` number; send real 10 LYD and 50 LYD balance transfers to the owner's SIM. | Android captures both SMS (`10.000 LYD`, `50.000 LYD`), masks sender in local UI, signs & delivers to Staging; Admin Panel shows both observations with exact millimes (`10000`, `50000`). |
| **2** | **Manual approval (Telegram / Admin Panel)** | Approve one pending request manually via Admin Panel (or Telegram `☑ Approve` in test/isolated bot). | Wallet credited **once**; `JournalEntry` posted; observation transitions to `manual_approved`; request moves to **Manually approved payments**; Telegram buttons cleared (when Telegram active). |
| **3** | **Automatic matching without financial credit** | With `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=False`, send a matching transfer for a pending request within 30 minutes. | Observation recorded as `state="matched"`; **wallet balance remains `0`**; top-up remains `pending` awaiting manual approval or independent settlement verification. |
| **4** | **Duplicate SMS** | Resend/replay an observation with the same sender, amount, and timestamp (`transfer_digest`) under a new `event_id`. | Server marks observation `state="duplicate"`; no wallet credit; visible under **Unmatched, matched & duplicate transfers** in Admin Panel 3.0. |
| **5** | **Incorrect amount** | Create a pending request for `50.000 LYD`, then transfer `10.000 LYD` from the same sender. | Server marks observation `state="unmatched"`; the `50.000 LYD` request stays `pending` for manual review; zero automatic credit. |
| **6** | **Concurrent manual & automatic approval** | Verified in PostgreSQL 18.4 concurrency suite (`LibyanaHybridConcurrencyTests`) with `Barrier(2)` racing Telegram manual approval against verified automatic settlement on the same top-up. | Exactly **one** approval wins; wallet credited **exactly once**; exactly 1 `WalletEntry` and 1 `JournalEntry`. |
| **7** | **Internet disconnection & reconnection** | Enable Airplane Mode on the phone; trigger a synthetic probe (and/or receive a transfer SMS); verify `أحداث معلّقة >= 1`; disable Airplane Mode. | Events persist encrypted (AES-256-GCM) in `GatewayQueue`; `JobScheduler` automatically flushes queue with exponential backoff on reconnect; `أحداث معلّقة` returns to `0`. |
| **8** | **Android restart** | Put phone in Airplane Mode, queue a synthetic probe, **reboot the Android phone**, then restore internet without opening the app. | `BootReceiver` (`BOOT_COMPLETED`) re-arms `GatewayJobs`; queued probe and heartbeat deliver automatically; Admin Panel updates `Last heartbeat`. |
| **9** | **Emergency disable switch** | In Admin Panel 3.0 -> **Libyana gateway**, enter an 8+ char reason and toggle the Emergency Switch ON then OFF. | Switch toggles `wallet.libyana_autopay_enabled`, records `wallet3.libyana_autopay_switch_updated` in **Financial audit history**, and manual payments continue working uninterrupted while OFF. |

---

## 6. Exact Remaining Requirements for Independent Libyana Settlement Verification

Because genuine Libyana balance-transfer SMS messages (`تم تحويل 50.000 دينار من الرقم 94XXXXXXX إلى رصيدك بنجاح.`) **contain no unique carrier transaction ID**, SMS capture alone can be spoofed, replayed, or delayed and **must never** trigger automatic financial credit.

Before `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED` can be enabled in Staging or Production, the following **four concrete requirements** must be satisfied:

1. **Written Scope of Libyana Carrier Authorization**
   - Document whether Libyana authorized:
     - **(A)** Official **Merchant / Direct Carrier Billing (DCB) API** with server-to-server transaction verification, OR
     - **(B)** **Periodic / real-time signed balance-transfer settlement statements** from Libyana's merchant portal/API, OR
     - **(C)** Informal permission to receive P2P balance transfers on a SIM (note: P2P SIM balance alone without an independent carrier ledger/API cannot safely authorize automatic financial credit).
2. **Authoritative Independent Settlement Feed (`ProviderSettlement`)**
   - `apps/wallet2/libyana_autopay.py` (`verify_independent_libyana_settlement`) already enforces that automatic credit requires a unique, unclaimed `ProviderSettlement` row with:
     - `provider = "libyana"`
     - `purpose = "topup"`
     - `amount_millimes == topup.amount_millimes`
     - `occurred_at` within `[topup.created_at - 60s, topup.auto_verify_expires_at]`
     - Either a matching `reference = "libyana:carrier:<carrier_tx_id>"` (if Libyana adds a transaction ID to both SMS and settlement feed) **OR** a bound `intent_reference = topup.pk`.
   - **What is still needed:** Implement a `LibyanaStatementAdapter` (mirroring `BankStatementAdapter` in `apps/wallet2/settlements.py`) or official Libyana API verifier once Libyana provides their API/statement schema and signing/auth credentials.
3. **Key Management & Importer Operations**
   - Provision dedicated Libyana settlement verification credentials/public keys (separate from Android Gateway device keys and separate between Staging and Production).
4. **Owner Final Sign-Off**
   - Complete all 9 real-device Staging scenarios above, verify end-to-end reconciliation (`manage.py reconcile_wallet3`), and record explicit owner approval before changing `LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED` from `False` to `True`.
