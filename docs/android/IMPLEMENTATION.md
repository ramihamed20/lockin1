# التوثيق التقني لتطبيق Lock-in على Android (Capacitor 8 + Kotlin)

## 1. المعمارية المعتمدة

يعتمد تطبيق **Lock-in** للطلاب (`ly.lockin.app`) على معمارية **قاعدة كود واحدة (Single Shared Codebase)** لكل من الويب و Android و iOS المستقبلي:

- **الغلاف الأصلي (`mobile/`):** مشروع **Capacitor 8** مستقل تماماً عن `frontend/package.json` وعن مشروع بوابة ليبيانا `android/libyana-gateway/` (`com.lockin.gateway`).
- **الواجهة المدمجة (`frontend/`):** نفس تطبيق React 18 / Vite 6 / PDF.js / Focus Workspace بدون ازدواجية في الصفحات أو المكونات. جميع تبعيات Capacitor تعيش حصراً في `mobile/package.json` وتُستدعى وقت التشغيل عبر `window.Capacitor.Plugins` من طبقة معزولة في `frontend/src/platform/mobile/`.
- **التكاملات الأصلية الخفيفة (`mobile/android/app/src/main/java/ly/lockin/app/plugins/`):** 5 إضافات Kotlin محدودة المسؤولية:
  1. `LockinSecureStoragePlugin.kt`: تشفير **AES-256-GCM** عبر **AndroidKeyStore** لتخزين Access/Refresh Tokens (دون أي اعتماد على `localStorage` أو `sessionStorage` أو مكتبات مهجورة).
  2. `LockinAuthPlugin.kt`: تسجيل الدخول بحساب Google عبر **AndroidX Credential Manager** (`GetGoogleIdOption`) وتمرير `idToken` إلى `/api/v1/auth/mobile/google`.
  3. `LockinInsetsPlugin.kt`: تمرير `WindowInsetsCompat` (`systemBars` + `displayCutout` + `ime`) إلى متغيرات CSS (`--safe-*`, `--keyboard-inset`) ومزامنة تباين أيقونات شريط الحالة والتنقل مع الوضع الليلي/النهاري على Android 15/16.
  4. `LockinDeviceInfoPlugin.kt`: قراءة `versionName` و `versionCode` والذاكرة الفعلية `totalMemoryMb` و `isLowRamDevice` لضبط ميزانية رسم Focus Workspace على الأجهزة الضعيفة تلقائياً دون خفض الجودة على الهواتف القوية والأجهزة اللوحية.
  5. `LockinAppUpdatePlugin.kt`: تكامل **Google Play Core In-App Updates** (`Flexible` و `Immediate`) مع تراجع آمن لرابط المتجر في نسخ Staging المثبّتة جانبياً.
- **الخلفية المشتركة (`backend/`):** نفس Django 5 / DRF / PostgreSQL بدون أي خادم منفصل أو Redis أو Celery أو WebSockets.

---

## 2. جرد التعديلات على الكود المشترك

### أ. الخلفية (`backend/`) — إضافات متوافقة كلياً للخلف
- **مصادقة الجوال المرتبطة بـ `AccountSession`:**
  - `backend/apps/accounts/models.py` + `migrations/0021_mobile_session_token.py`: نموذج `MobileSessionToken` بعلاقة `OneToOne` مع `AccountSession` (`on_delete=CASCADE`) وتخزين HMAC-SHA256 فقط.
  - `backend/apps/accounts/personal_data.py`: تسجيل `accounts.MobileSessionToken` كـ `erased_on_begin_deletion`.
  - `backend/apps/accounts/mobile_auth.py`, `mobile_views.py`, `authentication.py`, `urls.py`, `services.py`, `views.py`, `oauth.py`: مسارات `/api/v1/auth/mobile/*` ومصادقة `MobileBearerTokenAuthentication` التي تقبل `Authorization: Bearer` أو `X-Lockin-Mobile-Token` (لتوافق Staging Nginx Basic Auth) مع إبقاء `CsrfEnforcedSessionAuthentication` للويب دون أي إضعاف.
- **إشعارات FCM HTTP v1 الأصلية:**
  - `backend/apps/notifications/models.py` + `migrations/0007_mobile_push_devices.py`: نموذجا `MobilePushDevice` و `MobilePushDelivery`.
  - `backend/apps/notifications/mobile_push.py`, `mobile_push_views.py`, `management/commands/dispatch_mobile_push.py`, `services.py`, `urls.py` + `run_operations_scheduler.py`: مرسل FCM HTTP v1 بدون مكتبات إضافية (معطّل افتراضياً `FCM_PUSH_ENABLED=False` حتى تزويد بيانات Firebase).
- **روابط Google Play العامة والتهيئة و CORS:**
  - `backend/apps/public_site/mobile_views.py`, `urls.py`: `/.well-known/assetlinks.json` وصفحات HTML عامة قابلة للفهرسة `/privacy/`, `/en/privacy/`, `/terms/`, `/en/terms/`, `/delete-account/`, `/en/delete-account/`.
  - `backend/platform_core/api/middleware.py` (`MobileApiCorsMiddleware`), `platform_core/api/views.py` (`GET /api/v1/client/config`), `platform_core/maintenance/middleware.py`, `apps/system_configuration/catalog.py`, `apps/offline/urls.py`, `config/settings/base.py`.
  - تحديث قوائم Nginx المسموحة في `frontend/nginx/default.conf`, `deploy/staging/nginx.conf`, `deploy/container-host/nginx.conf.template` و `robots.txt`.

### ب. الواجهة الأمامية (`frontend/`) — تعديلات جراحية معزولة
- **مجلد جديد معزول (`frontend/src/platform/mobile/`):** `bridge.js`, `paymentsModule.js`, `authStorage.js`, `backStack.js`, `insets.js`, `flushRegistry.js`, `offlineFiles.js`, `updateCheck.js`, `pushBridge.js`, `nativeAuth.js`, `MobileRuntimeBootstrap.jsx`, `mobile.css`.
- **نقاط ربط جراحية في الملفات المشتركة:**
  - `frontend/src/main.jsx`: تهيئة Keystore tokens قبل الفحص المبكر للجلسة + تحميل `MobileRuntimeBootstrap`.
  - `frontend/src/App.jsx`: مسح توكنات الجوال عند إنهاء الجلسة + مزامنة/إلغاء تسجيل إشعارات FCM.
  - `frontend/src/api/client.js`, `frontend/src/api/accounts.js`: استخدام `VITE_API_ORIGIN` وترويسات Bearer + تجديد تلقائي أحادي الرحلة عند `401` على الجوال فقط.
  - `frontend/src/offline/pdfSource.js`, `pdfTransfer.js`, `downloads.js`: تمرير ترويسات المصادقة لـ PDF.js وتخزين ملفات PDF المحمّلة داخل **Capacitor Filesystem (`Directory.Data`)** المعزول لكل حساب مع الحفاظ الكامل على تحقق SHA-256 و Ed25519 offline lease.
  - `frontend/src/workspace/catalog/renderBudget.js`: كشف الأجهزة ذات الذاكرة المحدودة (`<= 3.5 GB` أو `isLowRamDevice`) وتقييد لوحة الحبر إلى `4M px` والـ overscan إلى `1` لمنع OOM على الهواتف الاقتصادية فقط.
  - `frontend/src/components/auth/AuthPage.jsx`: Google Sign-In عبر Credential Manager وفتح Telegram OAuth عبر Chrome Custom Tabs.
  - `frontend/src/components/shared/ConfirmDialog.jsx`, `components/layout/index.jsx`, `components/learning/WrittenExamPlayer.jsx`, `pages/CatalogFocusWorkspace.jsx`: ربط زر الرجوع في Android (`backStack`) وحفظ التعديلات المعلقة قبل إعادة التشغيل (`flushRegistry`).
  - `frontend/src/components/shared/PwaUpdatePrompt.jsx`, `pwa/updateManager.js`: كتم إشعار تحديث PWA على التطبيق الأصلي وأثناء الامتحانات/التلخيص + استدعاء `flushAllPendingWork` قبل أي إعادة تحميل.
- **ما لم يُمسّ:** `frontend/package.json`, `frontend/pnpm-lock.yaml`, `android/libyana-gateway/`, جميع شاشات ونماذج وسياسات المحفظة والمدفوعات.

---

## 3. وحدة المدفوعات المعزولة والتقييم الشفاف لامتثال Google Play

### التصميم المعماري (`frontend/src/platform/mobile/paymentsModule.js`)
- في جميع نسخ التطوير و Staging الحالية، يعمل التطبيق في الوضع **`standard`** الذي يُبقي **100% من النظام المالي الحالي لـ Lock-in** فعالاً دون أي حذف أو تعطيل:
  - بطاقات ليبيانا (Libyana)، المحفظة (Wallet)، الاشتراكات التعليمية، اشتراكات الأسئلة فقط، الترقيات والتجديدات، خطط التقسيط، أكواد الخصم، أكواد التفعيل، وسياسات الاسترداد، وإدارة المدفوعات الإدارية.
- صُممت الوحدة كملف واحد شفاف يعتمد على متغير بناء صريح (`VITE_PAYMENT_DISTRIBUTION_MODE=standard | consumption_only`) دون أي سلوك خفي لمراجعي المتجر أو مفاتيح عن بُعد للالتفاف على السياسات.

### التقييم الشفاف لسياسة مدفوعات Google Play قبل النشر العام
- **الحالة التنظيمية الرسمية:** وفق [سياسة Google Play Payments](https://support.google.com/googleplay/android-developer/answer/9858738)، فإن المحتوى الرقمي والوصول إلى خدمات تعليمية رقمية يُشترى داخل تطبيق Android منشور على Google Play يخضع عموماً لمتطلب **Google Play Billing** (مع استثناءات محددة مثل تطبيقات الاستهلاك فقط *Consumption-Only* حيث يتم الشراء عبر الويب ولا يُعرض مسار شراء رقمي داخل التطبيق، أو برامج الفوترة البديلة المصرح بها جغرافياً والتي لا تشمل ليبيا حالياً).
- **ملاحظة حول التطبيقات الليبية الأخرى:** ظهور طرق دفع محلية أو محافظ داخل تطبيقات ليبية أخرى على Google Play **لا يُشكّل إعفاءً رسمياً عاماً**؛ قد تكون تلك التطبيقات مصنّفة كسلع/خدمات فعلية (Physical Goods/Services) أو مراكز تعليمية حضورية أو لم تُراجَع آلياً في مسار مدفوعاتها بعد، وبالتالي يبقى خطر رفض المراجعة أو تعليق التحديث قائماً إذا رُفع تطبيق رقمي يحتوي مسارات دفع محلية غير متوافقة دون توضيح مسبق.
- **التوصية الشفافة للمالك قبل الرفع العام على Google Play:**
  1. **في مرحلة Alpha / Staging والتوزيع المباشر والاختبار الداخلي:** إبقاء `VITE_PAYMENT_DISTRIBUTION_MODE=standard` كما هو معتمد لاختبار كل المزايا المالية على Staging.
  2. **قبل إرسال الإصدار العام (Production) إلى مراجعة Google Play:** اتخاذ قرار صريح من المالك بين:
     - **الخيار أ (الأسرع والأكثر أماناً للقبول):** تفعيل وضع `consumption_only` في نسخة Google Play العامة (يتيح للطلاب في ليبيا الوصول الكامل لكل محتواهم واشتراكاتهم المفعّلة مسبقاً عبر `lockin.ly` مع الاحتفاظ بالمتجر المجاني بعملة Lock Coin)، بينما تبقى جميع عمليات الشحن والدفع عبر ليبيانا والمحفظة على موقع الويب.
     - **الخيار ب (التقدم بالوضع `standard` مع إفصاح شفاف):** تقديم التطبيق بالوضع الحالي مع إفصاح كامل لمراجعي Google Play (مع تقبّل احتمالية طلب Google Play إما دمج Play Billing أو إزالة مسار الدفع الرقمي داخل التطبيق في المراجعة).

---

## 4. سير العمل الموحّد على فرع `0.1.7` (Web + Android + iOS المستقبلي)

أصبح فرع **`0.1.7`** هو الفرع التطويري المشترك الوحيد للويب و Android و iOS المستقبلي دون الحاجة لفرع Android طويل الأمد منفصل. أي تحسينات على `frontend/` أو `backend/` على `0.1.7` تدخل تلقائياً في بناء Android التالي.

```bash
# 1. تطوير الويب المحلي
pnpm --dir frontend --config.engine-strict=false run dev

# 2. بناء الويب للإنتاج
pnpm --dir frontend --config.engine-strict=false run build

# 3. بناء Android Staging APK (متصل حصراً بـ https://staging.lockin.ly)
pnpm --dir mobile run android:staging:apk

# 4. بناء Android Production AAB (متصل بـ https://lockin.ly — جاهز لمراجعة Google Play عند موافقة المالك)
pnpm --dir mobile run android:production:aab

# 5. اختبارات وحدات Android (Kotlin) للبيئتين
cd mobile/android && ./gradlew :app:testStagingDebugUnitTest :app:testProductionDebugUnitTest

# 6. فحص Android Lint للبيئتين (أو اختبارات الوحدات + Lint معاً عبر pnpm --dir mobile run android:test)
cd mobile/android && ./gradlew :app:lintStagingDebug :app:lintProductionDebug
```

كما يمكن توليد Staging APK (أو Production AAB عند الموافقة) مباشرةً عبر GitHub Actions (`Android Student App CI & Release` على `0.1.7`).

