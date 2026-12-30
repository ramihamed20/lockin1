# دليل تثبيت نسخة Staging (`Lock-in Staging`) ونشر Backend على Staging

> **عزل كامل للبيئات:** تطبيق **Lock-in Staging** (`ly.lockin.app.staging`) وتطبيق **Lock-in** الإنتاجي (`ly.lockin.app`) منفصلان تماماً في معرّف الحزمة، الاسم المعروض، مفتاح التشفير في Android Keystore، مخزن البيانات، نطاق الـ WebView (`staging-app.lockin.ly` مقابل `app.lockin.ly`)، روابط App Links، إعدادات Firebase، ومفاتيح التوقيع — ويمكن تثبيتهما معاً جنباً إلى جنب على نفس الجهاز دون أي تداخل.

---

## 1. ملفات البناء الناتجة

- **Staging Debug APK (متصل حصراً بـ `https://staging.lockin.ly`):**
  - `mobile/android/app/build/outputs/apk/staging/debug/app-staging-debug.apk`
  - معرّف الحزمة: `ly.lockin.app.staging` | الاسم: `Lock-in Staging`
- **Production Release AAB (متصل بـ `https://lockin.ly` — جاهز للتوقيع بـ Upload Keystore):**
  - `mobile/android/app/build/outputs/bundle/productionRelease/app-production-release.aab`
  - معرّف الحزمة: `ly.lockin.app` | الاسم: `Lock-in`

إعادة البناء محلياً:
```bash
# بناء Staging APK
pnpm --dir mobile run android:staging:apk

# بناء Production AAB
pnpm --dir mobile run android:production:aab

# تشغيل اختبارات Kotlin و Android Lint للبيئتين
pnpm --dir mobile run android:test
```

---

## 2. خطوات نشر تغييرات Backend على خادم Staging (قبل اختبار الـ APK)

> **مهم:** لا تنشر على الإنتاج (`main`). تُنشر التغييرات التالية على **Staging فقط**:

1. **نشر فرع `0.1.7` (الذي يضم تكامل Android المدمج) على بيئة Staging** وتشغيل هجرات Django الجديدة (هجرتان متوافقتان للخلف بالكامل):
   - `accounts.0021_mobile_session_token`
   - `notifications.0007_mobile_push_devices`
   ```bash
   python manage.py migrate
   ```
2. **تحديث إعدادات Nginx على Staging** من `deploy/staging/nginx.conf` وإعادة تحميل Nginx:
   - يُمرّر المسارات الجديدة `/.well-known/assetlinks.json` و `/privacy/` و `/terms/` و `/delete-account/` و `/en/...`.
   - **ملاحظة تقنية حول `X-Lockin-Mobile-Token`:** يحتوي `deploy/staging/nginx.conf` في السطر 146 على `proxy_set_header Authorization "";` لحماية الخلفية من ترويسة HTTP Basic Auth الخاصة بـ Staging؛ لذلك يُرسل تطبيق Android ترويسة مرافقة `X-Lockin-Mobile-Token` بجانب `Authorization: Bearer` وتقبلها `MobileBearerTokenAuthentication` تلقائياً دون إضعاف أمان الويب.
3. **متغيرات البيئة الاختيارية على Staging:**
   - `MOBILE_CORS_ALLOWED_ORIGINS`: تتضمن افتراضياً `https://staging-app.lockin.ly` و `https://app.lockin.ly` (لا حاجة لتعديل يدوي).
   - `ANDROID_APP_PACKAGE_NAME=ly.lockin.app.staging` و `ANDROID_APP_SHA256_CERT_FINGERPRINTS=<staging-debug-sha256>` (فقط عند اختبار App Links / Passkeys على Staging).
   - `FCM_PUSH_ENABLED=False` افتراضياً؛ يُفعَّل عند تزويد حساب خدمة Firebase لـ Staging.

---

## 3. تثبيت `app-staging-debug.apk` على جهاز Android

### أ. عبر USB (ADB)
```bash
adb install -r mobile/android/app/build/outputs/apk/staging/debug/app-staging-debug.apk
```
فحص السجلات الحية وتصحيح WebView (`chrome://inspect/#devices`):
```bash
adb logcat -s Capacitor:V LockinAuth:V LockinInsets:V AndroidRuntime:E
```

### ب. التثبيت المباشر (Sideload)
1. انقل `app-staging-debug.apk` إلى هاتف أو تابلت Android (Android 8.0 / API 26 فأحدث).
2. اسمح بالتثبيت من هذا المصدر، وثبّت التطبيق؛ سيظهر باسم **Lock-in Staging**.

---

## 4. قائمة فحص القبول الميداني على أجهزة Android الحقيقية

- [ ] **التعايش:** تثبيت `Lock-in Staging` دون أي تعارض مع `com.lockin.gateway` أو النسخة الإنتاجية `ly.lockin.app`.
- [ ] **المصادقة والجلسات:** الدخول بالبريد/كلمة المرور، إغلاق التطبيق من الخلفية وإعادة فتحه (بقاء الجلسة عبر Keystore)، استعراض الجهاز في *الإعدادات ← الأجهزة*، إلغاء الجلسة عن بُعد، تسجيل الخروج، وتبديل الحساب دون أي تسرّب بيانات.
- [ ] **الواجهة الأصلية:** شاشة الإقلاع، Edge-to-Edge، لوحة المفاتيح، زر الرجوع و Predictive Back، العربي RTL والإنجليزي LTR، الوضع الليلي والنهاري، التابلت و Split-Screen.
- [ ] **Focus Workspace و PDF Reader:** التمرير، Pinch-to-Zoom، التدوير، القلم/الهايلايتر/الممحاة/الأشكال/النص، الشريط العائم والفقاعة، والقلم الإلكتروني (Stylus + Palm Rejection).
- [ ] **Offline وسلامة البيانات:** تنزيل شيت PDF + Active Study + أسئلة، قطع الإنترنت، إغلاق التطبيق قسراً وإعادة فتحه، تعديل الملاحظات، ثم إعادة الاتصال للتحقق من المزامنة وترقية التطبيق (`adb install -r`) دون فقدان بيانات.
- [ ] **النظام المالي على Staging فقط:** التحقق من المحفظة، الاشتراكات، أسئلة فقط، الأقساط، أكواد الخصم والتفعيل، دون أي معاملات مالية حقيقية.
