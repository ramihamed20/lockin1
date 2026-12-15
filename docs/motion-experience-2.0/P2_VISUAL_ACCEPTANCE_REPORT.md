# P2 Visual Acceptance Report

SHA baseline [cd33e16b222678715c580746efed2432707a022d](https://github.com/ramihamed20/lockin1/commit/cd33e16b222678715c580746efed2432707a022d)، SHA كود P2 [51232e46c20d4a2fc6de3f9b739540548e8643ea](https://github.com/ramihamed20/lockin1/commit/51232e46c20d4a2fc6de3f9b739540548e8643ea). **بوابة القبول البصري BLOCKED**. اختبارات V8 لا تمثل جهازًا أو متصفحًا فعليًا.

| VA | سيناريو | حالة | دليل |
|---|---|---|---|
| VA-01 | cold/warm، أول سطح قابل للتفاعل، back من الخلفية | BLOCKED | لا تصوير أو متصفح، شيفرة Handoff موجودة. |
| VA-02 | Dashboard → Materials → مادة → Back → وجهة أخرى | BLOCKED | لا تشغيل واقعي. محاكاة V8 لحالتين مسجلتان أدناه. |
| VA-03 | سريع بلا Skeleton، بطيء، خطأ/retry/offline | BLOCKED | لا تثبيت Playwright، وواجهة اصطناعية لتجربة الحالات. |
| VA-10 | Showcase dialog/hotkeys وحفظ touch | BLOCKED | تجربتها الفعلية مؤجلة حتى إتاحة Chrome/WebKit/iPhone ومعاينة محمية. |
| VA-11 | Auto/Full/Light/Reduced وRTL | BLOCKED بصريًا | V8 أكد غلبة OS وحساب الاتجاه. لا اختبار مطابقة RTL بصريًا. |
| VA-12 | scroll/focus وquery-only | BLOCKED | owner hook قائم. لم ينفذ focus-app-motion spec. |
| VA-13 | PWA offline وupdate، WebKit وiOS | BLOCKED | لا تشغيل service worker أو جهاز في البيئة المتاحة. |

## فحوص محددة منفذة

| الحالة | النتيجة | الدليل |
|---|---|---|
| سياسة الحركة والاختيار | PASS · V8 فقط | أولوية النظام، fallback لقيمة غير صالحة، السطوح المستبعدة، POP/RTL. |
| آخر نقر يفوز | PASS · V8 DOM mock | استدعاء callback للانتقال الملغى بعد تجهيز الأحدث لا يمس اسم الأحدث. الملاحة الأخيرة فقط تنفذ. |
| غياب View Transitions | PASS · V8 DOM mock | المتصفح البديل لا يبتلع click، والـ Link يبقى صاحب قرار navigate. |
| Before/After native 60fps | NOT RUN | لا تسجيل. لا استنتاج للفرق بسرعة طبيعية. |

عند توفر Staging المأذون، نفس الداتا واللغة وحساب الاختبار والجهاز والـ viewport والشبكة بين مرجعي الفيديو. سجّل SHA وiPhone Safari/Standalone وiPad حقيقيين وChromium/WebKit، ثم ارجع إلى الفيديو الطبيعي لمراجعة مظهر الحركة قبل P3.
