# خارطة الطريق المستقبلية لتطبيق iOS — Lock-in (Single Codebase)

تم تصميم معمارية تطبيق Android في `mobile/` و`frontend/src/platform/mobile/` منذ اليوم الأول لدعم **تطبيق iOS** مستقبلاً من **نفس قاعدة الكود الواحدة** (Web + Android + iOS) بأقل كلفة تطوير وصيانة.

---

## 1. ما هو جاهز بالفعل لـ iOS دون أي إعادة كتابة؟

| الطبقة | الجاهزية لـ iOS | التفاصيل |
|---|---|---|
| **الواجهة المشتركة (`frontend/`)** | **جاهزة بالكامل** | React/Vite + Focus Workspace + PDF.js + Apple Pencil / iPad touch gestures + Safe Areas (`--safe-*`). |
| **طبقة الجسر المعزولة (`frontend/src/platform/mobile/`)** | **جاهزة معمارياً** | تتحقق من `getMobilePlatform()` (`android` / `ios` / `web`) وتتحدث مع نفس عقود الإضافات البرمجية (`LockinSecureStorage`, `LockinAuth`, `LockinInsets`, `LockinDeviceInfo`, `LockinAppUpdate`). |
| **المصادقة والـ Backend (`backend/apps/accounts/mobile_*`)** | **جاهزة بالكامل** | `MobileSessionToken` و`MobileBearerTokenAuthentication` يقبلان `platform: "ios"` ويعملان بنفس دورة التوكن المرتبطة بـ `AccountSession`. |
| **الإشعارات (`backend/apps/notifications/mobile_push.py`)** | **جاهزة بالكامل** | `MobilePushDevice` يدعم `platform="ios"` وFCM HTTP v1 يرسل إلى أجهزة iOS عبر ربط APNs Auth Key في Firebase. |
| **التخزين المحلي المعزول (`offlineFiles.js`)** | **جاهز بالكامل** | `@capacitor/filesystem` مع `Directory.Data` يكتب تلقائياً داخل `Library/NoCloud` أو `Documents` المعزول في iOS. |
| **وحدة المدفوعات المعزولة (`paymentsModule.js`)** | **جاهزة بالكامل** | تتيح ضبط سياسة العرض (`standard` / `consumption_only`) وقت البناء بشكل شفاف لمتطلبات App Store Review Guidelines (3.1.1 / 3.1.3 Reader App). |

---

## 2. الخطوات المطلوبة عند بدء مرحلة iOS (تقدير: 2–3 أسابيع)

1. **تجهيز بيئة macOS + Xcode + Apple Developer Account (\$99/سنة):**
   - تشغيل `pnpm --dir mobile add @capacitor/ios@^8 && pnpm --dir mobile exec cap add ios`.
   - تثبيت CocoaPods / Swift Package Manager.
2. **كتابة 4 إضافات Swift خفيفة بنفس أسماء وطرق إضافات Kotlin:**
   - `LockinSecureStoragePlugin.swift`: تخزين التوكنات داخل **iOS Keychain** (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`).
   - `LockinAuthPlugin.swift`: **Sign in with Apple** (إلزامي عند تقديم Google Sign-In على iOS وفق Guideline 4.8) + **ASAuthorizationController** للـ Passkeys + Google Sign-In iOS SDK.
   - `LockinDeviceInfoPlugin.swift`: `ProcessInfo.processInfo.physicalMemory`، `CFBundleShortVersionString`، `CFBundleVersion`.
   - `LockinInsetsPlugin.swift`: تمرير `safeAreaInsets` وارتفاع لوحة المفاتيح (`UIResponder.keyboardWillChangeFrameNotification`) إلى نفس متغيرات CSS.
3. **إضافة Apple App Site Association (`/.well-known/apple-app-site-association`):**
   - إضافة View صغير بجانب `assetlinks_json` في `backend/apps/public_site/mobile_views.py` وتمريره في Nginx لدعم Universal Links وPasskeys على iOS.
4. **إعداد Sign in with Apple في Django (`backend/apps/accounts/`):**
   - نقطة `/api/v1/auth/mobile/apple` للتحقق من `identityToken` الموقع من Apple JWKS وإنشاء/ربط الحساب وإصدار `MobileSessionToken`.
5. **الامتثال لسياسات Apple App Store قبل الإرسال العام:**
   - **Guideline 4.8:** تفعيل Sign in with Apple بجانب Google Sign-In.
   - **Guideline 5.1.1(v):** حذف الحساب داخل التطبيق (متوفر بالفعل في Settings) + رابط الحذف العام.
   - **Guideline 3.1.1 / 3.1.3:** مراجعة قرار المدفوعات مع المالك قبل النشر العام (النظام الحالي للـ Staging/TestFlight الداخلي، أو وضع القراءة فقط / Reader App / IAP لنسخة App Store العامة).
6. **بناء CI/CD عبر GitHub Actions (`macos-latest`):**
   - بناء وأرشفة `.ipa` موقّع ورفعه تلقائياً إلى **TestFlight** مع بوابة اعتماد يدوية من المالك قبل App Store Production.
