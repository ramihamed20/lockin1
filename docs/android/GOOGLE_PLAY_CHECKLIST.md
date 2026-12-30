# قائمة امتثال Google Play — Lock-in Android Student App (`ly.lockin.app`)

> التصنيف الصريح لكل بند: **جاهز (Ready)** | **جاهز جزئياً (Partially Ready)** | **إجراء مالك مطلوب (Owner Action)** | **يتطلب جهازاً حقيقياً (Physical Device)**.

---

## 1. المتطلبات التقنية لـ Android و Google Play

| المتطلب | الحالة | التحقق الفعلي والدليل |
|---|---|---|
| **فصل بيئتي Staging و Production** | **Ready** | `ly.lockin.app.staging` (`Lock-in Staging`) منفصلة كلياً عن `ly.lockin.app` (`Lock-in`) في التطبيق والبيانات والـ Keystore والـ App Links و Firebase والتوقيع. |
| **Target SDK = 36 (Android 16)** | **Ready** | مُتحقَّق عبر `aapt2 dump badging`: `targetSdkVersion:'36'`, `compileSdkVersion:'36'`. |
| **Minimum SDK = 26 (Android 8.0)** | **Ready** | مُتحقَّق عبر `aapt2 dump badging`: `minSdkVersion:'26'`. |
| **Android App Bundle (AAB) + R8** | **Ready** | `app-production-release.aab` مبنية مع `minifyEnabled = true` و `shrinkResources = true`. |
| **ARM64 + 16 KB Memory Page Size** | **Ready** | `useLegacyPackaging = false` + AGP 8.13.0؛ مُتحقَّق بـ `zipalign -c -P 16 -v 4` (نجاح) و `readelf -lW` (`0x4000` على `arm64-v8a/libdatastore_shared_counter.so`). |
| **Edge-to-Edge & Predictive Back** | **Ready (بانتظار فحص الجهاز)** | `enableEdgeToEdge()`, `LockinInsetsPlugin.kt`, `enableOnBackInvokedCallback="true"`, و `backStack.js`. |
| **الشاشات الكبيرة والتابلت** | **Ready (بانتظار فحص الجهاز)** | `resizeableActivity="true"`, `configChanges` شاملة `density`, بدون قفل اتجاه. |
| **الصلاحيات الدنيا (صفر SMS)** | **Ready** | فقط `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` + صلاحيات AndroidX/Play المدمجة. **صفر صلاحيات SMS أو موقع أو جهات اتصال.** |
| **حماية البيانات والنسخ الاحتياطي** | **Ready** | `allowBackup="false"` + `data_extraction_rules.xml` تستثني `ly.lockin.app.secure_tokens_v1.xml` و `ly.lockin.app.staging.secure_tokens_v1.xml` + `cleartextTrafficPermitted="false"`. |
| **توقيع الإصدار و Play App Signing** | **Owner Action** | إنشاء Upload Keystore وإضافة أسرار `ANDROID_KEYSTORE_*` في GitHub Actions وتفعيل Play App Signing على `ly.lockin.app`. |

---

## 2. السياسات القانونية، الخصوصية، والمدفوعات

| المتطلب | الحالة | التفاصيل |
|---|---|---|
| **سياسة الخصوصية العامة (`/privacy/`, `/en/privacy/`)** | **Ready (بانتظار نشر Backend)** | صفحات HTML مباشرة من Django ومسموح بها في Nginx و `robots.txt`. |
| **شروط الاستخدام العامة (`/terms/`, `/en/terms/`)** | **Ready (بانتظار نشر Backend)** | صفحات HTML مباشرة من Django. |
| **حذف الحساب داخل التطبيق وعلى الويب** | **Ready (بانتظار نشر Backend)** | داخل التطبيق (*الإعدادات ← الخصوصية ← حذف الحساب*) + صفحة ويب عامة `/delete-account/` و `/en/delete-account/` مع حماية rate-limit ومنع كشف الحسابات. |
| **Digital Asset Links (`/.well-known/assetlinks.json`)** | **Partially Ready** | المسار جاهز في Django/Nginx؛ يحتاج ضبط `ANDROID_APP_SHA256_CERT_FINGERPRINTS` ببصمة شهادة Play App Signing (ولـ Staging ببصمة شهادة Staging). |
| **امتثال المدفوعات (Google Play Payments)** | **Owner Action** | يعتمد التطبيق حالياً وضع **`standard`** بقرار المالك (مع إبقاء `consumption_only` متاحاً وقت البناء دون أي سلوك خفي للمراجعين). **مخاطرة موثقة بشفافية:** سياسة Google Play Payments تلزم عموماً بـ Play Billing أو وضع الاستهلاك فقط للمحتوى الرقمي؛ لا يُفترض إعفاء عام بسبب تطبيقات ليبية أخرى، ويلزم قرار صريح من المالك قبل الرفع العام إلى Production. |
| **سياسة الذكاء الاصطناعي (AI Grading / Intelligence)** | **Ready** | يوجد إقرار وموافقة صريحة قبل إرسال إجابات الامتحان التحريري لـ Cloudflare Workers AI (`WrittenExamPlayer.jsx`)؛ يُعلَن ذلك في استبيان Play Console. |

---

## 3. مراجعة Data Safety الفعلية وحزم الطرف الثالث (Third-Party SDK Audit)

تمت مراجعة الحزم الفعلية المدمجة في التطبيق (`mobile/android/app/build.gradle` و `mobile/package.json`):
- **حزم Capacitor 8 الرسمية فقط:** `app`, `browser`, `filesystem`, `keyboard`, `network`, `push-notifications`, `share`, `splash-screen`, `status-bar` (بدون أي SDKs إعلانية أو تتبع أو تحليلات طرف ثالث).
- **حزم AndroidX & Google Play الرسمية فقط:** `androidx.credentials`, `googleid` (لتسجيل الدخول عند اختيار المستخدم فقط)، `com.google.android.play:app-update-ktx`، واختيارياً `firebase-messaging` فقط عند تزويد `google-services.json`.
- **الإبلاغ عن أخطاء الواجهة (`clientErrorReporting.js`):** يُرسل `{ event_type, error_type, route, release }` فقط لخادم Lock-in، مع تجريد معرّفات UUID والأرقام والـ query strings — **لا يُرسل أي توكنات أو بيانات شخصية أو stack traces خام**.
- **لا يوجد Advertising ID (AD_ID)** ولا مشاركة بيانات لأغراض إعلانية.

---

## 4. إجراءات المالك في Google Play Console قبل الإطلاق العام

- [ ] تأكيد معرّف الحزمة النهائي `ly.lockin.app` وإنشاء سجل التطبيق في Play Console.
- [ ] إعداد Upload Keystore وأسرار GitHub Actions (`ANDROID_KEYSTORE_*`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`).
- [ ] إعداد Firebase (`google-services.json` الإنتاجي و Staging منفصلَين) إذا تقرر تفعيل الإشعارات الفورية في الإطلاق الأول.
- [ ] تجهيز أصول المتجر: Feature Graphic (`1024×500`) + لقطات شاشة حقيقية (هاتف + تابلت 7" و 10" بالعربي والإنجليزي). الأيقونة `512×512` جاهزة في `frontend/public/icons/lockin-midnight-512-v3.png`.
- [ ] إنشاء حساب طالب تجريبي مستقر لإدخاله في قسم **App Access** لمراجعي Google Play.
- [ ] إكمال استبيانات **Data Safety** و **Content Rating (IARC)** و **AI Policy**.
- [ ] إكمال **Internal Testing** ثم **Closed Testing** (12 مختبراً / 14 يوماً متواصلة إن كان حساب المطور شخصياً).
- [ ] إصدار موافقة المالك الصريحة قبل أي رفع عام إلى Google Play Production.
