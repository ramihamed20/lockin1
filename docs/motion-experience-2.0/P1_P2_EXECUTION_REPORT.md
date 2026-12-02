# Lock-in Motion & Experience 2.0 — P1/P2

**الحالة** · كود مرشح قابل للمراجعة، والبناء والقبول البصري معلقان. تمت القراءة في 2 ديسمبر 2026 بتوقيت ليبيا.

| المرجع | القيمة |
|---|---|
| Latest HEAD قبل إعداد الكود | [cd33e16b222678715c580746efed2432707a022d](https://github.com/ramihamed20/lockin1/commit/cd33e16b222678715c580746efed2432707a022d) على `preview/admin3-rebuild-20261201` |
| P1 | [69da0bc960ee74e1e99217c824d51ab7e55180d3](https://github.com/ramihamed20/lockin1/commit/69da0bc960ee74e1e99217c824d51ab7e55180d3) |
| P2 | [51232e46c20d4a2fc6de3f9b739540548e8643ea](https://github.com/ramihamed20/lockin1/commit/51232e46c20d4a2fc6de3f9b739540548e8643ea) |
| وضع Git | كائنات commit في المستودع نفسه متفرعة خطيًا من HEAD المستهدف. الفرع البعيد ما زال على مرجع P0. |
| الحزمة المعتمدة | تعذر فك ZIP بسبب فقدان بيئة التنفيذ. قُرئت الوثائق الاثنتا عشرة الأصلية كاملة من ملفات Markdown المقابلة، من السطر الأول إلى الأخير. |

## التغييرات المطبقة في المصدر

| نطاق / بوابة | ما نُفّذ | ملفات الارتكاز |
|---|---|---|
| P1 · VA-11 | سياسة Auto/Full/Light/Reduced محلية مع غلبة OS. Meta لإلغاء الحركة وtokens للأزمنة والمنحنيات وsprings. مفتاح رئيسي وأعلام إطلاق ومسارات وعرض. | `motionPolicy.js`، `MotionProvider.jsx`، `MotionPreferences.jsx`، `motion.js`، `vite.config.js` |
| WP-01 · GH-01 · VA-01 | كشف الشعار الأصلي، نفس عنصر poster عند تسليم root إلى React، وخروج لا يمسك pointer/focus. إشارات الظهور والخطأ الحالية تستمر. | `index.html`، `startup.css`، `motionLaunch.js`، `main.jsx` |
| WP-02 · GH-02/02B · VA-02/12 | دخول WAAPI محلي للسطوح المسموح بها، مع عنوان مادة مشترك وخروج آخر frame آمن عبر VT. Serial latest intent وcleanup لاسم snapshot. POP يعتمد الفهرس عندما يتوفر واتجاه RTL منطقي. | `useMotionRouteRegion.js`، `useMaterialTransition.js`، `startMaterialTransition.js`، `motion.css` |
| WP-03 · GH-03/04 · VA-03 | عتبة التحميل الحالية 160ms تُشارك عبر طبقات العرض. إزالة إطار Page متداخل في بيانات المواد المرشحة. كشف مجموعة ثانوية محدودة بـ Motion spring وstagger؛ المستخدم يستطيع الفتح قبل وصول حزمة الحركة. | `components/ui/index.jsx`، `Dashboard.jsx`، `Materials.jsx` |
| Showcase · GH-04/10A/10B/10C · VA-10/11 | مقارنة styling سابق محاكى مقابل جديد ببيانات اصطناعية. اختيار الاتجاه والسياسة واستجابة mock. العرض يستخدم lazy route بعد capability موجودة، وLazyMotion وLayoutGroup وAnimatePresence وAutoAnimate وLucide. | `App.jsx`، `MotionShowcase.jsx`، `motion-showcase.css`، `NOTICE.md` |

**ملكية الحالة** · React Router للتنقل، مؤشرات Shell وعقد `useRouteScroll` كما في المرجع، ومسارات الدراسة تستعمل أصحاب الحالة الحاليين. تفضيل الحركة محلي. تطابق بناء CSS وJS وPWA يحتاج smoke. تهيئة التشغيل والإنتاج وDB خارج تغيير الكود. التعامل مع nested keyboard/modal في العرض ما زال محتاجًا تجربة فعلية.

## التحقق

- Acorn وAcorn JSX قرآ 17 ملف JavaScript/JSX بلا أخطاء نحوية في الدفعة المفحوصة، قبل إعادة ترتيب المسافات وإضافة تعريفات globals.
- نُفذت 3 مجموعات اختبارات سياسة وفهرس في V8، ومحاكاة حالة السباق والـ fallback عبر بدائل DOM بسيطة. نتائجها في تقرير القبول.
- `pnpm lint` و`pnpm typecheck` و`pnpm build` وPlaywright والفيديو **BLOCKED** بسبب عدم توفر executor. فحص syntax وmock لا يثبت تكامل React أو Vite أو سلامة CSS على المتصفح.
- فُحصت triggers. تحديث فرع المعاينة يطلق `staging-images.yml`، و`ci.yml` يشمل PR وpush إلى main. لم نحدّث branch أو PR ولم نطلب تشغيل workflow.
