# قائمة امتثال Google Play — Lock-in Android Student App

> تصنيف كل متطلب بدقة وشفافية: **جاهز (Ready)** | **جاهز جزئياً (Partially Ready)** | **يتطلب إجراء/اعتماد المالك (Owner Action)** | **يتطلب جهازاً حقيقياً (Physical Device)**.

---

## 1. المتطلبات التقنية لـ Android و Google Play

| المتطلب | الحالة | التفاصيل والأدلة في المستودع |
|---|---|---|
| **Target SDK = 36 (Android 16)** | **Ready** | مضبوط في `mobile/android/variables.gradle` (`compileSdkVersion = 36`, `targetSdkVersion = 36`) ومُتحقَّق منه عبر `aapt2`. |
| **Minimum SDK = 26 (Android 8.0)** | **Ready** | مضبوط في `mobile/android/variables.gradle` (`minSdkVersion = 26`). |
| **Android App Bundle (AAB)** | **Ready** | يُبنى عبر `./gradlew bundleRelease` مع R8 minification & resource shrinking. |
| **دعم 16 KB Memory Page Size & ARM64** | **Ready** | `packaging.jniLibs.useLegacyPackaging = false` + AGP 8.13.0؛ التطبيق مبني بـ Kotlin/JVM بدون مكتبات C/C++ غير محاذاة. |
| **Edge-to-Edge (Android 15/16)** | **Ready (بانتظار فحص الجهاز)** | `enableEdgeToEdge()` في `MainActivity.kt` + `LockinInsetsPlugin.kt` يضخ `--safe-*` و `--keyboard-inset`. |
| **Predictive Back & زر الرجوع** | **Ready (بانتظار فحص الجهاز)** | `android:enableOnBackInvokedCallback="true"` + `backStack.js` + حماية الامتحان التحريري والنوافذ المنبثقة. |
| **دعم الشاشات الكبيرة والتابلت (Large Screens)** | **Ready (بانتظار فحص الجهاز)** | `android:resizeableActivity="true"` + `configChanges` شاملة `density` و `screenSize` + عدم قفل الاتجاه. |
| **الصلاحيات الدنيا (Minimal Permissions)** | **Ready** | فقط `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`. **صفر صلاحيات SMS أو جهات اتصال أو موقع أو تخزين واسع.** |
| **تعطيل النسخ الاحتياطي غير المشفّر** | **Ready** | `android:allowBackup="false"` + `network_security_config.xml` بـ `cleartextTrafficPermitted="false"`. |
| **حفظ التوكنات بأمان (Android Keystore)** | **Ready** | `LockinSecureStoragePlugin.kt` بـ AES-256-GCM؛ لا تُكتب أي توكنات في `localStorage`. |
| **Play App Signing & Upload Keystore** | **Owner Action** | إنشاء Upload Keystore وإضافة أسرار GitHub Actions (`ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) وتفعيل Play App Signing في Play Console. |
| **تأكيد معرّف الحزمة `ly.lockin.app`** | **Owner Action** | تأكيد المالك قبل التسجيل الدائم في Google Play Console (لا يمكن تغييره بعد النشر). |

---

## 2. السياسات القانونية والخصوصية والحساب

| المتطلب | الحالة | التفاصيل |
|---|---|---|
| **رابط سياسة الخصوصية العام القابل للفهرسة** | **Ready (بانتظار نشر Backend)** | صفحات HTML مباشرة من Django على `/privacy/` و `/en/privacy/` ومصرّح بها في Nginx و `robots.txt`. |
| **رابط شروط الاستخدام العام** | **Ready (بانتظار نشر Backend)** | `/terms/` و `/en/terms/`. |
| **حذف الحساب داخل التطبيق** | **Ready** | موجودة في الإعدادات (`Settings → Privacy → Delete Account`) ومربوطة بـ `accounts/personal_data.py`. |
| **صفحة حذف الحساب العامة على الويب** | **Ready (بانتظار نشر Backend)** | `/delete-account/` و `/en/delete-account/` تعمل دون تثبيت التطبيق مع حماية rate-limit ومنع كشف وجود الحسابات. |
| **Digital Asset Links (`assetlinks.json`)** | **Partially Ready** | المسار `/.well-known/assetlinks.json` جاهز في Django و Nginx؛ يحتاج ضبط `ANDROID_APP_SHA256_CERT_FINGERPRINTS` ببصمة شهادة Play App Signing. |
| **امتثال المدفوعات والمحفظة** | **Owner Action** | انظر التقييم الشفاف في `docs/android/IMPLEMENTATION.md` §3؛ يلزم قرار المالك قبل الإرسال العام. |
| **سياسة الذكاء الاصطناعي (AI Grading / Intelligence)** | **Ready** | التطبيق يتضمن موافقة صريحة للمستخدم قبل استخدام AI في التصحيح التحريري (`WrittenExamPlayer.jsx`) ولا يُنتج محتوى عاماً غير خاضع للإشراف؛ يُفضَّل توثيق ذلك في إقرار المحتوى المُولّد بالذكاء الاصطناعي في Play Console. |

---

## 3. جرد نموذج أمان البيانات (Data Safety Inventory)

| فئة البيانات | تُجمع؟ | تُشارك مع طرف ثالث؟ | الغرض | مشفّرة أثناء النقل؟ | قابلة للحذف؟ |
|---|---|---|---|---|---|
| الاسم، البريد الإلكتروني، اسم المستخدم، المسار/الجامعة | نعم | لا | وظائف التطبيق وإدارة الحساب | نعم (HTTPS/TLS) | نعم (في التطبيق والويب) |
| ملاحظات الطالب، التظليلات، التقدم الدراسي، نتائج الأسئلة | نعم | لا | الوظائف التعليمية والمزامنة | نعم (HTTPS/TLS) | نعم |
| إجابات الامتحان التحريري (عند موافقة الطالب فقط) | نعم (اختياري) | معالج AI (Cloudflare Workers AI) عند الموافقة فقط | تقييم الإجابات التحريرية | نعم (HTTPS/TLS) | نعم |
| معرّفات الجهاز / توكن FCM | نعم (عند تفعيل الإشعارات) | Google Firebase (لتوصيل الإشعارات) | الإشعارات وإدارة الأجهزة المسجّلة | نعم (HTTPS/TLS) | نعم (عند تسجيل الخروج أو حذف الحساب) |
| سجلات الفوترة والاشتراكات | نعم | لا (مدفوعات محلية/داخلية) | إدارة الاشتراكات والامتثال القانوني | نعم (HTTPS/TLS) | تُعمّى (pseudonymized) عند حذف الحساب وفق المتطلبات القانونية |
| بيانات الإعلانات أو التتبع الإعلاني (Ad ID) | **لا** | **لا** | — | — | — |

---

## 4. متطلبات متجر Google Play والإطلاق (Owner Console Checklist)

- [ ] **الأصول التسويقية:** أيقونة 512×512 PNG (متوفرة في `frontend/public/icons/lockin-midnight-512-v3.png`)، صورة غلاف Feature Graphic (1024×500)، ولقطات شاشة حقيقية (هاتف + تابلت 7" و 10" بالعربي والإنجليزي).
- [ ] **حساب اختبار لمراجعي Google Play (App Access):** إنشاء حساب طالب تجريبي مستقر على الإنتاج مع بيانات اشتراك/مواد جاهزة وتزويده في قسم *App access* دون أي كود خاص بالمراجعين.
- [ ] **تصنيف المحتوى والعمر (Content Rating / IARC):** إكمال استبيان IARC (تطبيق تعليمي — عادةً `Everyone / PEGI 3`) وتأكيد الفئة العمرية المستهدفة (طلاب الجامعات 18+).
- [ ] **إعداد Firebase (`google-services.json` + FCM Service Account):** لتفعيل الإشعارات الفورية وتقارير الأعطال (اختياري في Alpha، موصى به قبل Production).
- [ ] **اختبار الحساب الشخصي الجديد (إن كان الحساب Personal):** إذا كان حساب المطور شخصياً أُنشئ بعد نوفمبر 2023، يُلزم Google Play بـ **Closed Testing** بمشاركة 12 مختبراً على الأقل لمدة 14 يوماً متواصلة قبل فتح Production (لا ينطبق على حسابات Organization).
- [ ] **تفعيل `Pre-launch report` و `Android Vitals`:** مراجعة تقرير Firebase Test Lab التلقائي بعد الرفع إلى Internal/Closed Testing قبل أي إرسال إلى Production.
