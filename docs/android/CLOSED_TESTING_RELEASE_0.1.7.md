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
| **Target SDK & 16 KB Page Size** | **Ready** | `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, `useLegacyPackaging = false`, verified with `aapt2` and `zipalign -c -P 16 -v 4`. |
| **Minimal Permissions (Zero SMS)** | **Ready** | Only `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`. Zero SMS, call-log, location, or broad storage permissions. |
| **Data Safety & Privacy Policy** | **Ready** | Public `/privacy/` and `/en/privacy/` pages; zero ad/tracking SDKs; `allowBackup="false"` with Keystore token exclusion in `data_extraction_rules.xml`. |
| **Account Deletion** | **Ready** | In-app deletion (*Settings → Privacy → Delete Account*) plus public web deletion flow (`/delete-account/`, `/en/delete-account/`). |
| **Payments Policy (`standard` vs `consumption_only`)** | **Owner Decision Required (Production)** | Demo accounts are strictly blocked at the backend (`403 demo_financial_blocked`) from real payments/wallet mutations. Before public Production release, the owner must confirm Google Play Billing / `consumption_only` strategy for `ly.lockin.app`. |
| **Upload Keystore Signing** | **Owner Action Required** | Signing keystores are never stored in the repository or sandbox VM. Run `.github/workflows/android-student-release.yml` (or sign locally with the established upload keystore) to produce the signed AAB for Play Console upload. Do **not** generate a replacement key if an upload key is already enrolled in Play App Signing. |

---

## 4. Remaining Play Console Checklist (Owner Actions)

- [ ] Sign the Staging/Closed Testing Release AAB using the established upload keystore via GitHub Actions (`android-student-release.yml`) with `ANDROID_STAGING_KEYSTORE_*` / `ANDROID_KEYSTORE_*` secrets.
- [ ] Run `python manage.py migrate && python manage.py seed_lockin_demo` on the Staging backend (`https://staging.lockin.ly`) after deploying this branch so `/api/v1/auth/demo/status` returns `{"enabled": true}` and all 4 demo subjects / 8 PDFs / 96 questions / 4 final exams / 4 written exams are live.
- [ ] Paste the **App Access** instructions from Section 1 into **Play Console → App content → App access**.
- [ ] Upload the signed AAB to **Play Console → Testing → Closed testing** (do not publish to Production).
- [ ] Complete **Data Safety**, **Content Rating (IARC)**, and **AI-Generated Content / AI Grading** declarations in Play Console.
- [ ] Add Closed Testing testers (minimum 12 opted-in testers for 14 continuous days if using a personal Play developer account).
- [ ] Verify `/.well-known/assetlinks.json` on Staging with the SHA-256 certificate fingerprint of the Play App Signing key.
