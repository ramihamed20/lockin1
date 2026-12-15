# P1/P2 Performance Report

بيئة تشغيل الأوامر غير متاحة. لذلك لا يوجد baseline للـ dist ولا build مرشح يمكن قياسه. المرجع [cd33e16b222678715c580746efed2432707a022d](https://github.com/ramihamed20/lockin1/commit/cd33e16b222678715c580746efed2432707a022d) والمرشح [51232e46c20d4a2fc6de3f9b739540548e8643ea](https://github.com/ramihamed20/lockin1/commit/51232e46c20d4a2fc6de3f9b739540548e8643ea).

| المؤشر | Baseline | After | الملاحظة |
|---|---|---|---|
| Initial JS raw/min/gzip | BLOCKED | BLOCKED | حد الزيادة 15 KiB gzip مطلوب قبل تحديث الفرع. فرق ملفات المصدر ليس زيادة الحزمة. |
| Route/lazy JS وCSS/assets | BLOCKED | BLOCKED | Showcase داخل import مشروط، `motion` للـ stagger يُستورد ديناميكيًا. لم يثبت chunk graph أو غياب showcase من production dist. |
| LCP ≤2.5s / INP ≤200ms / CLS ≤0.1 | NOT RUN | NOT RUN | أهداف. نتائج الحقل تحتاج عينة واقعية، ولا توجد telemetry مضافة. |
| Frames / responsiveness / CPU / memory | BLOCKED | BLOCKED | سجّل traces على الجهاز نفسه والـ viewport والشبكة نفسها. |
| PWA offline وPDF | BLOCKED | BLOCKED | الخدمة ومخازن البيانات ظلت خارج التعديل. تحقق من cache chain وfocus smoke بعد build. |

شغّل بناء baseline والمرشح تحت إعدادات staging المتطابقة وبرقم SHA مناسب، ثم قارِن entry imports/preload والـ minified gzip لنفس البيئة (بما فيها Vite env). استخدم `pnpm check:bundle` والـ manifest و`frontend/scripts/performance-navigation.mjs`. تحقق من عدم preload لميزة Showcase من index ومن غياب route الإنتاجي ضمن بناء عادي. شغّل `pnpm lint` و`pnpm typecheck` و`pnpm build` و`node --test tests/motion-policy.test.js` وPlaywright بالملفات `focus-app-motion.spec.js` و`interaction-states.spec.js` و`pwa-update.spec.js` ضمن مشاريع Chromium/WebKit المتاحة. لا استنتاج من نجاح syntax وحده.
