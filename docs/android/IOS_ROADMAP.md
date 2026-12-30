# خارطة الطريق والجاهزية المستقبلية لتطبيق iOS و iPadOS — Lock-in

> **مبدأ الشفافية:** يميّز هذا المستند بوضوح بين **(أ) ما هو جاهز معمارياً في الكود المشترك اليوم** و **(ب) ما لم يُنفَّذ أو يُختبر بعد على iOS/iPadOS** ويتطلب بيئة macOS/Xcode وأجهزة Apple حقيقية.

---

## 1. مصفوفة الجاهزية الصريحة (Architectural Readiness vs Implemented & Tested)

| المجال | جاهز معمارياً في الكود المشترك؟ | مُنفَّذ ومُختبَر على iOS؟ | التفاصيل الفنية |
|---|---|---|---|
| **الغلاف المشترك (`mobile/` Capacitor 8)** | **نعم** | **لا** | `capacitor.config.ts` يضبط `iosScheme: "https"` ونفس `webDir: "../frontend/dist"`؛ لم يُضَف `@capacitor/ios` أو مشروع Xcode بعد. |
| **طبقة الجسر المعزولة (`frontend/src/platform/mobile/`)** | **نعم (مختبَرة بالوحدة)** | **لا (على iOS)** | تفصل بين `isAndroidApp()` و `isIosApp()` و `isNativeApp()`. الكود الخاص بـ Android (مثل `LockinAppUpdate` و `installAndroidBackListener` و `installNativeInsetsBridge`) محمي بشروط صريحة ولا يعمل على iOS أو Web. |
| **الخلفية والمصادقة (`MobileSessionToken`)** | **نعم (مُنفَّذة ومُختبَرة في Django)** | **نعم على مستوى API فقط** | يدعم `platform="ios"` و `MobileBearerTokenAuthentication` وتسمية الجهاز `Lock-in iOS · <model>`. |
| **تخزين التوكنات الآمن (iOS Keychain)** | **نعم (العقد جاهز)** | **لا** | نفس واجهة `LockinSecureStorage` (`get/set/remove`) تُنفَّذ بـ Swift باستخدام **iOS Keychain** (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` + `kSecAttrSynchronizable = false`). |
| **Sign in with Apple** | **جزئي (بانتظار نقطة API)** | **لا** | **إلزامي على App Store** وفق Guideline 4.8 عند تقديم Google Sign-In. يتطلب إضافة `POST /api/v1/auth/mobile/apple` في Django للتحقق من Apple Identity Token (JWKS) + إضافة `LockinAuthPlugin.swift` (`ASAuthorizationAppleIDProvider`). |
| **Google Sign-In & Passkeys** | **نعم (عقد JS جاهز)** | **لا** | يتطلب Google Sign-In iOS SDK + `ASAuthorizationController` للـ Passkeys + تفعيل Associated Domains (`webcredentials:lockin.ly`). |
| **Apple App Site Association (AASA)** | **لا (يحتاج إضافة صغيرة)** | **لا** | إضافة مسار `/.well-known/apple-app-site-association` في `backend/apps/public_site/mobile_views.py` وتمريره في Nginx (بنفس نمط `assetlinks.json`). |
| **إشعارات APNs + Firebase (FCM HTTP v1)** | **نعم في Backend** | **لا** | `MobilePushDevice` يدعم `platform="ios"` و FCM HTTP v1 يرسل إلى iOS فور ربط **APNs Auth Key (.p8)** في Firebase Console دون تغيير كود Django. |
| **Apple Pencil و iPad Multitasking** | **نعم في Focus Workspace** | **غير مُختبَر داخل WKWebView** | Focus Workspace يدعم بالفعل `pointerType === "pen"` و palm rejection و split-view في Safari؛ يحتاج اختباراً حقيقياً داخل **WKWebView** على iPadOS (Stage Manager / Split View / Scribble). |
| **توافق WKWebView و PDF.js** | **نعم معمارياً** | **غير مُختبَر داخل WKWebView** | لا توجد اعتمادات على Service Worker في النسخة الأصلية؛ يجب اختبار استهلاك الذاكرة (Jetsam limit) في WKWebView عند فتح ملفات PDF كبيرة على أجهزة iPad/iPhone اقتصادية. |
| **التخزين المحلي واستثناء النسخ الاحتياطي (iCloud)** | **نعم معمارياً** | **لا** | `@capacitor/filesystem` مع `Directory.Data` (يُقابله `Library/NoCloud` أو إضافة `URLResourceValues.isExcludedFromBackup = true` في Swift) لمنع تضخم iCloud Backup بملفات PDF المحمّلة (مطلب إلزامي في App Store Guideline 2.23). |
| **App Store Privacy Manifests (`PrivacyInfo.xcprivacy`)** | **لا (يُنشأ مع مشروع Xcode)** | **لا** | إلزامي من Apple لإعلان **Required Reason APIs** (مثل `NSPrivacyAccessedAPICategoryUserDefaults`, `FileTimestamp`, `DiskSpace`) وبيانات التتبع (`NSPrivacyTracking = false`). |
| **سياسة المدفوعات على App Store (3.1.1 / 3.1.3)** | **نعم (وحدة `paymentsModule.js`)** | **قرار مالك مطلوب** | نفس الوحدة الشفافة تدعم `VITE_PAYMENT_DISTRIBUTION_MODE=consumption_only` (متوافق مع Reader App / Consumption-Only) أو `standard` للاختبار الداخلي فقط. |
| **مسارات التوقيع و TestFlight CI/CD** | **لا (تُضاف عند بدء iOS)** | **لا** | GitHub Actions على `macos-latest` مع شهادات Apple Distribution و Provisioning Profiles و App Store Connect API Key للنشر إلى TestFlight ثم اعتماد المالك قبل App Store. |

---

## 2. التحقق من عدم كسر كود Android للويب أو iOS

- **حماية وقت التشغيل (`bridge.js`):**
  - `isAndroidApp()` يُرجع `false` على Web و iOS.
  - `isIosApp()` يُرجع `true` فقط داخل Capacitor iOS.
  - جميع استدعاءات الإضافات (`getPlugin(...)`) تتحقق من وجود الإضافة والدالة قبل الاستدعاء مع fallback آمن.
- **حماية الأنماط (`mobile.css`):** جميع قواعد Android مقيدة بالصنف `.lockin-native-android` الذي لا يُضاف إلا عندما يكون `isAndroidApp() === true`.
- **تبعيات معزولة:** `frontend/package.json` خالٍ تماماً من أي حزم Capacitor أو Android.

---

## 3. خطة التنفيذ المقترحة عند قرار المالك ببدء iOS (2–3 أسابيع)

1. **الأسبوع 1 (التأسيس والمصادقة):**
   - `pnpm --dir mobile add @capacitor/ios@^8 && pnpm --dir mobile exec cap add ios`.
   - إنشاء `LockinSecureStoragePlugin.swift` (Keychain)، `LockinDeviceInfoPlugin.swift`، `LockinInsetsPlugin.swift`، وتفعيل `isExcludedFromBackup` لملفات PDF.
   - إضافة `/.well-known/apple-app-site-association` و `/api/v1/auth/mobile/apple` في Django + `LockinAuthPlugin.swift` (Sign in with Apple + Google + Passkeys).
2. **الأسبوع 2 (iPadOS / Apple Pencil / Privacy / APNs):**
   - إضافة `PrivacyInfo.xcprivacy` وربط APNs Auth Key في Firebase.
   - اختبار Focus Workspace و Apple Pencil و WKWebView memory (Jetsam) و Split View على iPhone و iPad حقيقيين.
3. **الأسبوع 3 (TestFlight و App Store Review):**
   - إضافة `.github/workflows/ios-student-release.yml` على `macos-latest`.
   - تأكيد قرار المدفوعات مع المالك لـ App Store، تجهيز حساب المراجع ولقطات iPhone/iPad، ثم الإطلاق عبر TestFlight.
