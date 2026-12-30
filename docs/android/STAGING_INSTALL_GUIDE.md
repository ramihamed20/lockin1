# دليل تثبيت نسخة Alpha/Staging واختبارها — Lock-in Android Student App

> **مهم:** هذه النسخة موجهة **حصراً لبيئة Staging (`https://staging.lockin.ly`)** ولا تتصل بالإنتاج (`lockin.ly`) ولا تُجري أي معاملات مالية حقيقية.

---

## 1. موقع ملفات البناء الناتجة

- **ملف Debug APK القابل للتثبيت على Android (متصل بـ Staging):**
  - `mobile/android/app/build/outputs/apk/debug/app-debug.apk`
- **حزمة Release AAB (جاهزة للتوقيع عبر Upload Keystore):**
  - `mobile/android/app/build/outputs/bundle/release/app-release.aab`

*(لإعادة البناء محلياً في أي وقت من الجذر:)*
```bash
cd mobile
pnpm run android:staging:apk
```

---

## 2. متطلبات الجهاز

- نظام **Android 8.0 (API 26)** أو أحدث (يُنصح بالاختبار أيضاً على Android 14 / 15 / 16 للتحقق من Edge-to-Edge و Predictive Back).
- مساحة تخزين فارغة لا تقل عن 200 MB (إضافية لملفات PDF المحلية).
- اتصال إنترنت للوصول إلى `https://staging.lockin.ly`، مع إمكانية التحويل لوضع الطيران لاختبار Offline Mode.

---

## 3. خطوات التثبيت على هاتف أو تابلت Android

### الطريقة أ — التثبيت المباشر على الجهاز (Sideload)
1. انقل ملف `app-debug.apk` إلى هاتف/تابلت Android.
2. افتح الملف من مدير الملفات، وعند الطلب اسمح بالتثبيت من هذا المصدر (**Install unknown apps**).
3. اضغط **تثبيت (Install)** ثم افتح تطبيق **Lock-in** (معرّف الحزمة: `ly.lockin.app` — مستقل تماماً عن `com.lockin.gateway`).

### الطريقة ب — التثبيت عبر USB باستخدام ADB
```bash
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
```
لمراقبة سجلات التطبيق وتصحيح WebView في Chrome (`chrome://inspect/#devices`):
```bash
adb logcat -s Capacitor:V LockinAuth:V LockinInsets:V AndroidRuntime:E
```

---

## 4. التحقق من الاتصال ببيئة Staging

- يبني سكربت `android:staging:apk` حزمة الواجهة مع:
  - `VITE_API_ORIGIN=https://staging.lockin.ly`
  - `VITE_PAYMENT_DISTRIBUTION_MODE=standard` (جميع مزايا المحفظة وليبيانا والاشتراكات مفعّلة لاختبارات Staging المصرح بها).
- تُرسل جميع طلبات API مع ترويستي `Authorization: Bearer <token>` و `X-Lockin-Mobile-Token: <token>` لتجاوز تجريد `Authorization` عند استخدام Nginx Basic Auth على Staging دون أي تعديل على أمان الويب.
- **ملاحظة Staging:** يجب نشر تغييرات الـ Backend في فرع `feat/android-app` (المسارات `/api/v1/auth/mobile/*` و `/api/v1/client/config` و `MobileApiCorsMiddleware`) على خادم Staging قبل تسجيل الدخول من الـ APK، لأن الإنتاج/Staging القديم لا يتضمن بعد نقاط المصادقة المحمولة وترويسات CORS الخاصة بـ `https://app.lockin.ly`.

---

## 5. قائمة فحص القبول السريع على الأجهزة الحقيقية (QA Checklist)

- [ ] **المصادقة:** تسجيل الدخول بالبريد وكلمة المرور، إغلاق التطبيق نهائياً وإعادة فتحه للتحقق من بقاء الجلسة عبر Android Keystore، ثم تسجيل الخروج والتأكد من إلغاء الجلسة.
- [ ] **Google Sign-In / Passkeys:** التحقق بعد إعداد Web Client ID و SHA-256 fingerprint في `/.well-known/assetlinks.json`.
- [ ] **الواجهة والتجاوب:** التحقق من العربي (RTL) والإنجليزي (LTR)، الوضع الليلي والنهاري، شريط الحالة والتنقل (Edge-to-Edge)، وعدم تغطية لوحة المفاتيح لحقول الإدخال.
- [ ] **زر الرجوع (Back / Predictive Back):** إغلاق النوافذ المنبثقة ثم القائمة الجانبية ثم حماية الخروج من الامتحان التحريري ثم الضغط مرتين للخروج من الشاشة الرئيسية.
- [ ] **Focus Workspace و PDF Reader:** فتح شيت PDF، التمرير السلس، Pinch-to-Zoom، تدوير الشاشة (Portrait/Landscape)، القلم والهايلايتر والممحاة والأشكال والنص، شريط الأدوات العائم/الفقاعة، والقلم الإلكتروني (Stylus + Palm Rejection) على التابلت.
- [ ] **الوضع دون إنترنت (Offline):** تنزيل شيت PDF + Active Study + بنك أسئلة، تفعيل وضع الطيران، إغلاق التطبيق وإعادة فتحه، والتحقق من استمرار العمل والملاحظات ثم المزامنة عند عودة الاتصال.
- [ ] **الاشتراكات والمحفظة (بيانات Staging فقط):** التحقق من استعراض الاشتراكات والمحفظة ورموز التفعيل والخصم في بيئة Staging دون أي عمليات مالية حقيقية.
- [ ] **التحديث دون فقدان بيانات:** تثبيت إصدار أحدث (`adb install -r`) بـ `versionCode` أعلى والتحقق من بقاء كل الملاحظات والملفات المحمّلة سليمة.
