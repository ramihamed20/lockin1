# Staging Preview Handoff

- Target branch `preview/admin3-rebuild-20261201`، baseline [cd33e16b222678715c580746efed2432707a022d](https://github.com/ramihamed20/lockin1/commit/cd33e16b222678715c580746efed2432707a022d)، مرشح الكود [51232e46c20d4a2fc6de3f9b739540548e8643ea](https://github.com/ramihamed20/lockin1/commit/51232e46c20d4a2fc6de3f9b739540548e8643ea). هذه commits مرشحة قابلة للمراجعة دون تغيير branch.
- مصدر Staging هو `/home/lockin/lockin-staging` وCompose project `lockin-staging`. رابط المعاينة الموجود وحالة الصورة الحالية لم يتم الوصول إليهما. المسار المتوقع للعرض عند رفع وتشغيل بناء صالح هو `/index.html#/motion-showcase` مع operator له `overview.view` وبعد رحلة تسجيل الدخول.
- التفعيل compile-time، dev أو release `staging-<full SHA>`. `LOCKIN_MOTION_PREVIEW=0` يعطّل جميع آثار النموذج في build. `LOCKIN_MOTION_LAUNCH=0` و`LOCKIN_MOTION_ROUTES=0` و`LOCKIN_MOTION_SHOWCASE=0` تعزل الشرائح. تتطلب flags تمريرها إلى عملية Vite في build المصرح. Production release العادي خارج التفعيل.

## قائمة تحقق التشغيل المأذون

1. تحقق مرة أخرى من HEAD، راجع compare وRun الاختبارات المحلية وميزانية JS قبل التقديم. أنجز fast-forward فقط إذا المرجع المتوقع ما زال فعالًا. تغيره يستلزم دمج التغييرات بالمسار المصرح.
2. دفع الفرع قد يبدأ `staging-images.yml`. تحقق من إذن بناء الصور، وراقب SHA وtags لكل Edge/Backend. إذا توجد PR مرتبطة، فكّ تعارض full CI مع شرط الإذن قبل الرفع. لا تحتاج CI كامل لهذا الطلب.
3. بعد إذن المالك بتشغيل المرشح، سجّل images المعمول بها وأخذ نسخة احتياطية وحالة Resources/Compose ونطاق preview كما هو. استعمل سكربت وإجراءات Staging القائمة وصور SHA المثبتة. ابق خوادم الإنتاج والبوتات خارج العملية.
4. Smoke على sync/app build وlogin/roles وشعار/سكلتون ومسار المواد، ثم افتح Showcase بالحساب المصرح وجرب Reduced وRTL وحوار الحفظ. إكمال فيديو Before/After هو بوابة الموافقة.
5. الرجوع بعد إذن النشر بإعادة تثبيت وسحب صورة Edge/Backend للـ SHA السابق في Compose نفسه وإعادة تشغيل الخدمات المعنية فقط. حافظ على volumes وبيانات الطالب وCloudflare. تأكد من بقاء assets القديمة متاحة وألا يفرض update على طالب أثناء الحفظ. بديل لشريحة واحدة إعادة بناء staging flags المعطلة. توثيق السبب ولقطة التحقق بعد الرجوع دون نشر Production.

## Staging build request

The approved P1/P2 baseline is `22796504753b16273ff5cad73cde2b610343e7dc`. This documentation-only commit requests the Staging Images workflow on the existing preview branch. Use the workflow head SHA for both GHCR image tags.
