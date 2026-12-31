# Lock-in 0.1.7 — Google Play Closed Testing Release & App Access Guide

> **Target environment**: Staging (`https://staging.lockin.ly`)  
> **Application ID (Staging Closed Testing)**: `ly.lockin.app.staging`  
> **Production Application ID (reserved, not modified)**: `ly.lockin.app`  
> **Release Version**: `0.1.7-staging` (`versionCode: 10010`)

---

## 1. Google Play Console → App Content → App Access (Reviewer Instructions)

Copy and paste the following English instructions into **Play Console → Policy → App content → App access**:

```text
All core features of Lock-in are immediately accessible for review without registration, OTP, payment, manual approval, or regional restrictions using the built-in Demo Account flow:

1. Open the Lock-in app.
2. On the login screen, tap "Use Demo Account" (or "استخدام حساب تجريبي" in Arabic).
3. Wait 1–2 seconds while an independent, isolated demo student account is automatically provisioned and assigned to the "Lock-in Demo" educational track.
4. You are redirected directly to the Dashboard with full free access to all demo educational content:
   - Materials: 4 medical & dental subjects with 8 original multi-page PDF study sheets.
   - PDF Reader, Focus Workspace & Paper Workspace: pen, highlighter, eraser, annotations, note cards, and text notes.
   - Questions & Exams: 96 MCQ and True/False questions (Easy, Medium, Hard), Active Study checkpoints, 4 timed Final Exams, and 4 Written Assessments with reference answers.
   - Study Plan, Review, Search, Bookmarks, Rank & Points, Notifications, Profile & Settings, and the Reward Store (using 1,500 simulated non-monetary demo Lock Coins).
5. Closing and reopening the app automatically restores the same reviewer's session and progress via Android Keystore-backed secure token storage.

Note on financial actions: Real payments, wallet deposits, and money transfers are strictly disabled on demo accounts at the backend authorization layer. The Store uses clearly labeled simulated demo points only.
```

---

## 2. Google Play Closed Testing Release Notes

### English (`en-US`)
```text
Lock-in 0.1.7 (Closed Testing)
- Added one-tap "Use Demo Account" access on the login screen with isolated per-tester accounts.
- Added the Lock-in Demo track: 4 medical and dental subjects, 8 multi-page study PDFs, Active Study checkpoints, MCQ/True-False question banks (Easy, Medium, Hard), Final Exams, and Written Assessments.
- Persistent secure sign-in backed by Android Keystore AES-256-GCM storage.
- Full support for Arabic RTL, English LTR, light and dark themes, phone and tablet layouts, edge-to-edge display, and Predictive Back.
```

### Arabic (`ar`)
```text
Lock-in 0.1.7 (الاختبار المغلق)
- إضافة زر «استخدام حساب تجريبي» في شاشة الدخول بإنشاء حساب تجريبي مستقل لكل مختبِر.
- إضافة مسار Lock-in Demo التعليمي: 4 مواد طبية وطب أسنان، 8 شيتات PDF تعليمية، المذاكرة النشطة، أسئلة اختيار من متعدد وصح/خطأ بجميع المستويات، امتحانات نهائية، وامتحانات تحريرية بإجابات نموذجية.
- حفظ آمن ومستمر للجلسة عبر Android Keystore.
- دعم كامل للغة العربية RTL والإنجليزية، الوضع الليلي والنهاري، الهواتف والأجهزة اللوحية، والإيماءات الحديثة في أندرويد.
```

---

## 3. Google Play Policy Compliance & Transparency Audit

| Policy Area | Status | Evidence / Notes |
|---|---|---|
| **App Access (No login wall blocker)** | **Ready** | One-tap `Use Demo Account` provisions an isolated account immediately with no OTP, email, phone, payment, or approval required. |
| **Target SDK & 16 KB Page Size** | **Ready** | `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, `useLegacyPackaging = false`, verified with `aapt2`, `zipalign -c -P 16 -v 4`, and `readelf -lW` (`0x4000` on `arm64-v8a`). |
| **Minimal Permissions (Zero SMS)** | **Ready** | Only `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` (+ AndroidX biometric/FCM receiver permissions). Zero SMS, call-log, location, or broad storage permissions. |
| **Data Safety & Privacy Policy** | **BLOCKED (Production 404)** | Staging `/privacy/` and `/en/privacy/` return `200 OK`; **Production `https://lockin.ly/privacy/` and `https://lockin.ly/en/privacy/` currently return `404`** (blocker for any Play Console listing pointing to Production URLs until Production is deployed by owner). Zero ad/tracking SDKs; `allowBackup="false"` with Keystore token exclusion in `data_extraction_rules.xml`. |
| **Account Deletion** | **Request ready; reviewed erasure and public URL pending** | In-app deletion (*Settings → Privacy → Delete Account*) immediately revokes demo account access and confirms an erasure request without a password. Server-side erasure must be completed via the existing reviewed deletion workflow; do not claim erasure until it completes. Regular accounts retain password/Google + email confirmation. Staging `/delete-account/` returns `200 OK`; **Production `https://lockin.ly/delete-account/` currently returns `404`**. |
| **Registered Application ID** | **Closed-testing candidate** | The `closedTesting` flavor uses the permanent `ly.lockin.app` package with the Staging API and WebView origin. The regular `staging` flavor retains `ly.lockin.app.staging`. Confirm the Play Console listing before first upload; a closed test must use the same package ID as future production releases. |
| **Payments Policy (`standard` vs `consumption_only`)** | **Owner Decision Required (Production)** | Demo accounts are strictly blocked at the backend (`403 demo_financial_blocked`) from real payments/wallet mutations (`/api/v1/payments/intents`, `/api/v1/payments/manual-libyana`, `wallet2`, `refunds`). Payment features are NOT concealed. Before public Production release, the owner must confirm Google Play Billing / `consumption_only` strategy for `ly.lockin.app`. |
| **Upload Keystore Signing** | **Owner Action Required (Blocker for Upload)** | Signing keystores are never stored in the repository or sandbox VM. Local `app-staging-release.aab` is **unsigned** and must NOT be uploaded directly. Run `.github/workflows/android-student-release.yml` (or sign locally with the existing authorized upload keystore) to produce the signed AAB. Do **not** generate a replacement key. |

---

## 4. Safe Staging Deployment Runbook (Owner / Operator)

> **Scope**: Staging (`https://staging.lockin.ly`) **ONLY**. Do **NOT** run `seed_lockin_demo` in Production (it fails closed when `ENVIRONMENT=production` or `DEMO_ACCOUNTS_ENABLED=False`).

1. **Deploy the PR #261 image / commit to Staging** (using the normal Staging compose/image workflow; never mutate Production).
2. **Verify migration state & apply migrations** on the Staging backend container:
   ```bash
   python manage.py makemigrations --check --dry-run
   python manage.py migrate --noinput
   ```
3. **Seed the Lock-in Demo catalog (idempotent)** and validate:
   ```bash
   python manage.py seed_lockin_demo
   python manage.py seed_lockin_demo --validate-only
   ```
   Expected output: `Lock-in Demo catalog validated: 4 subjects, 8 PDF sheets, 96 questions (MCQ=64, T/F=32; Easy=32, Medium=32, Hard=32), 4 final exams, 40 written questions, 4 written exams, 8 Active Study sheets (24 difficulty banks).`
4. **Verify Staging smoke endpoints**:
   ```bash
   curl -fsS https://staging.lockin.ly/api/v1/auth/demo/status
   # Expected: {"enabled":true}
   curl -fsS -o /dev/null -w "%{http_code}\n" https://staging.lockin.ly/privacy/
   curl -fsS -o /dev/null -w "%{http_code}\n" https://staging.lockin.ly/delete-account/
   # Expected: 200
   ```
5. **Confirm Production remains fail-closed**:
   - Do not enable `DEMO_ACCOUNTS_ENABLED` in Production.
   - `GET /api/v1/auth/demo/status` on Production must return `{"enabled":false}`.

---

## 5. Remaining Play Console Checklist (Owner Actions)

- [ ] Confirm the registered Play Console package ID (`ly.lockin.app` vs `ly.lockin.app.staging`) before uploading.
- [ ] Sign the `closedTestingRelease` AAB using the authorized `ANDROID_KEYSTORE_*` upload credentials (not the separate `ANDROID_STAGING_KEYSTORE_*` credentials). If no key exists, arrange secure first-key creation and owner backup before upload.
- [ ] Run the Staging Deployment Runbook (Section 4) on `https://staging.lockin.ly`.
- [ ] Configure the approved retention/erasure workflow and verify completed demo erasure after access revocation; a confirmed request is not completed deletion.
- [ ] Resolve Production `404` on `https://lockin.ly/privacy/` and `https://lockin.ly/delete-account/` before referencing Production URLs in Play Console (or temporarily point Closed Testing listing to Staging URLs if permitted by owner).
- [ ] Paste the **App Access** instructions from Section 1 into **Play Console → App content → App access**.
- [ ] Upload the **signed** AAB to **Play Console → Testing → Closed testing** (do not publish to Production).
- [ ] Complete **Data Safety**, **Content Rating (IARC)**, and **AI-Generated Content / AI Grading** declarations in Play Console.
- [ ] Verify physical Android device checklist (Predictive Back, hardware rotation, edge-to-edge/safe areas, Android Keystore persistence across force-stop and update).
- [ ] Add Closed Testing testers (minimum 12 opted-in testers for 14 continuous days if using a personal Play developer account).
- [ ] Verify `/.well-known/assetlinks.json` on Staging with the SHA-256 certificate fingerprint of the Play App Signing key.


## 6. Permanent package, isolated closed-testing candidate

The Android workflow now supports the explicit `closedTesting` flavor. It builds
from the shared frontend, uses `ly.lockin.app`, targets `https://staging.lockin.ly`
with the `staging-app.lockin.ly` WebView origin, and disables release WebView
debugging. The candidate uses `consumption_only` for Play testing; the existing
web, regular Staging, and Production payment modes are unchanged. The earned
Lock Coin store remains available. Owner review of the payment strategy is
required before any Play submission.

Run **Android Student App CI & Release** with `environment=closedTesting` on the
reviewed 0.1.7 code. The dedicated closed-testing PR automatically builds both
APK and AAB without deployment or a Play upload. Version codes share the existing
monotonic workflow sequence; the prior `.staging` package is a separate app.
`SIGNED_UPLOAD_AAB=true` and the public certificate fingerprint are required for
Play submission. The workflow does not create, print, or publish private signing
keys. The regular debug APK is for direct device QA, not a Play upload.

Artifacts: `mobile/android/app/build/outputs/apk/closedTesting/debug/app-closedTesting-debug.apk`
and `mobile/android/app/build/outputs/bundle/closedTestingRelease/app-closedTesting-release.aab`.
