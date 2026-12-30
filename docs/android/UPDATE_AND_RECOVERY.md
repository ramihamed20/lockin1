# خطة التحديثات والطوارئ والاستعادة — Lock-in Android Student App

> **الجمهور المستهدف:** مالك المشروع وفريق الهندسة والتشغيل.
> **البيئة المستهدفة في هذه المرحلة:** Staging (`https://staging.lockin.ly`) والإعداد للإنتاج (`https://lockin.ly`) بعد اعتماد المالك.

---

## 1. تصنيف التحديثات: ما الذي يتطلب AAB جديداً وما لا يتطلب؟

| نوع التغيير | يتطلب AAB جديداً على Google Play؟ | آلية التوصيل |
|---|---|---|
| **المحتوى التعليمي** (شيتات PDF جديدة، أسئلة، Active Study، جداول دراسية، خصومات، باقات، إعلانات، ثيمات المتجر) | **لا** | تُنشر عبر Django/Admin وتظهر فوراً عند مزامنة التطبيق. |
| **منطق Backend وواجهات API متوافقة للخلف** (إصلاحات Django/PostgreSQL، تحسينات AI Grading، تعديلات المحفظة والمدفوعات في السيرفر) | **لا** | نشر Docker/VPS المعتاد مع الحفاظ على التوافق الخلفي مع الإصدارات الأقدم. |
| **سياسات الصيانة والتحديث الإلزامي** (`mobile.android.*` في `SystemSetting`) | **لا** | تحديث الإعدادات من لوحة الإدارة؛ يقرأها التطبيق عبر `GET /api/v1/client/config?platform=android`. |
| **تغييرات الواجهة المدمجة** (React / Vite / CSS / PDF.js / Focus Workspace / أدوات الرسم) | **نعم (AAB جديد)** | لأن الأصول مدمجة داخل الحزمة (`bundled webDir`) ولا يُسمح بتحديث الكود التنفيذي عن بُعد خارج المتجر. |
| **تغييرات Native Kotlin أو Capacitor أو الصلاحيات أو Target SDK** | **نعم (AAB جديد)** | بناء جديد عبر `.github/workflows/android-student-release.yml` مع `versionCode` أعلى. |

---

## 2. إدارة الإصدارات (`versionName` و `versionCode`)

- **`versionName`**: يتبع إصدار Lock-in الدلالي (مثل `0.1.7`, `0.1.8`, `1.0.0`) ويُمرَّر عبر متغير البيئة `LOCKIN_VERSION_NAME`.
- **`versionCode`**: عدد صحيح متزايد رتيباً (monotonically increasing) يُولَّد تلقائياً من `github.run_number` في GitHub Actions (أو `LOCKIN_VERSION_CODE`)؛ لا يمكن رفع AAB جديد على Google Play بنفس `versionCode` أو أقل منه.
- **التحكم من الخادم عبر `SystemSetting`:**
  - `mobile.android.recommended_version_code`: يعرض للتطبيق شريط **تحديث اختياري** (`Flexible` Play In-App Update) دون مقاطعة الدراسة.
  - `mobile.android.min_version_code`: يعرض للتطبيق شاشة **تحديث إلزامي** (`Immediate` Play In-App Update) للإصدارات الأقدم من الحد الأدنى.
  - `mobile.android.store_url`: رابط المتجر الاحتياطي إذا لم يكن Play Core متوفراً (مثل التثبيت الجانبي على Staging).
  - `mobile.android.update_message_ar` و `mobile.android.update_message_en`: رسائل التحديث باللغتين.

---

## 3. حماية بيانات الطالب أثناء التحديثات وإعادة التشغيل

1. **لا يُمسح IndexedDB أو ملفات PDF المحلية أبداً** كإجراء روتيني عند التحديث.
2. **حفظ التعديلات المعلّقة قبل أي إعادة تشغيل (`flushRegistry.js`):**
   - يسجّل **Focus Workspace** (`focus-workspace-autosave`) والامتحان التحريري النشط (`written-exam-draft`) دوال تفريغ فوري تُنفَّذ قبل أي تحديث/إعادة تحميل بمهلة أمان `1500ms`.
3. **قمع إعادة التحميل التلقائي أثناء الدراسة:**
   - تم تعطيل `PwaUpdatePrompt` كلياً داخل التطبيق الأصلي (`isNativeApp() === true`)، وكذلك أثناء `/summary` و`/paper-workspace` و`/questions/attempts/` على الويب.
4. **ترحيل قاعدة البيانات الآمن (Backward-Compatible Migrations):**
   - تُطبَّق قاعدة **Expand → Deploy → Contract** على جميع تغييرات Django/PostgreSQL بحيث لا تنكسر إصدارات Android الأقدم التي لا تزال قيد التحديث التدريجي.

---

## 4. سياسة الإطلاق التدريجي (Staged Rollouts)

- **الإصدار العام الأول (Initial Public Production Release):** يُنشر بنسبة **100%** (سياسة Google Play لا تدعم الإطلاق التدريجي على الإصدار الأول للمسار الإنتاجي).
- **الإصدارات اللاحقة المؤهلة:**
  1. **Internal Testing** (فريق Lock-in) لمدة 24–48 ساعة للتحقق الوظيفي.
  2. **Staged Rollout** على Production: `10% → 25% → 50% → 100%` مع مراقبة **Android Vitals** (معدل الأعطال `< 1.09%` و ANR `< 0.47%`) لمدة 24 ساعة بين كل مرحلة.

---

## 5. دليل الطوارئ والاستعادة (Emergency Recovery Runbook)

في حال وصول إصدار Android معيب إلى Production:

1. **إيقاف التوزيع فوراً (Halt Rollout):**
   - في Google Play Console → Production → إيقاف التوزيع (`Halt rollout`) لمنع المستخدمين الجدد من تنزيل الإصدار المعيب.
   - *(ملاحظة: لا يدعم Google Play الرجوع إلى `versionCode` أقدم؛ التصحيح يكون دائماً بإصدار جديد ذي `versionCode` أعلى.)*
2. **حماية الطلاب المتأثرين فوراً عبر الخادم (دون انتظار مراجعة المتجر):**
   - إن كان الخلل في ميزة مرتبطة بالخادم: تعطيلها عبر Feature Flag أو إعداد `SystemSetting` أو تفعيل **وضع الصيانة (`maintenance`)** مؤقتاً لحماية سلامة البيانات.
   - يُبقي الخادم نقاط `/api/v1/client/config` و`/.well-known/*` والصفحات القانونية متاحة حتى أثناء الصيانة حتى يعرض التطبيق رسالة واضحة للطالب.
3. **بناء إصلاح عاجل (Hotfix AAB):**
   - فرع إصلاح صغير ومحدود، التحقق عبر اختبارات الوحدة + Lint + Staging APK.
   - رفع AAB جديد بـ **`versionCode` أعلى** عبر `.github/workflows/android-student-release.yml` ثم طلب مراجعة عاجلة بعد اختبار Internal Testing.
4. **إلزام الترقية من الإصدار المعيب:**
   - بعد توفر الإصدار المصحّح في المتجر، رفع `mobile.android.min_version_code` إلى `versionCode` الإصدار المصحّح لإرشاد المتأثرين إلى التحديث الفوري مع الحفاظ الكامل على ملاحظاتهم وملفاتهم المحلية.
5. **المراجعة اللاحقة (Post-Mortem):**
   - تحليل تقارير الأعطال (Android Vitals / Crashlytics)، إضافة اختبار انحدار (regression test) يمنع تكرار الخلل، وتوثيق السبب الجذري.
