# Motion Storyboard — P2

الأزمنة التالية من المرشح [P2](https://github.com/ramihamed20/lockin1/commit/51232e46c20d4a2fc6de3f9b739540548e8643ea)، وهي مواصفات الكود المصور المقترحة. لا يوجد تصوير مصادق عليه في هذه المرحلة.

| المشهد | بداية | منتصف | نهاية | الوظيفة |
|---|---|---|---|---|
| شعار cold · Full | 0ms، الشعار 96×96 داخل emblem 112×112، clip يخفي 78% من جهة block-end، scale .92 وy 12px | نحو 248ms، 21% clip وscale .98 وy 4px | 460ms clip مكتمل وscale 1. أو فور الجاهزية تبدأ مغادرة الغلاف بحد 210ms ودون منع التفاعل. | شعار أصلي بدرجة ذهبية وحدود خفيفة، يتضح تدريجيًا ثم يسلم المشهد. |
| Halo | scale .88 وopacity 0 | عند 275ms opacity .58 | عند 500ms opacity .38، scale 1. يمنع loop. | تحديد الحواف مع بقاء إطار الشعار ثابتًا. |
| انتقال سطح Full | عند commit، ±16px وفق اتجاه history وRTL وopacity .82 في العنوان أو الوحدة | cubic-bezier(.22,1,.36,1)، المسافة المتبقية تقل سريعًا | 220ms، transform none وopacity 1 | الإحساس بالدخول من اتجاه منطقي مع ثبات shell. |
| Back/title | لقطة آمنة من غير DOM حي، بدء من موضع عنوان المادة | shared title خلال 280ms، خروج عنصر ثانوي 150ms بتغيّر X حتى 8px مع fade | استعادة الاسم وموضع scroll حسب المالك الحالي. غياب counterpart يلغي snapshot. | حفظ علاقة بطاقة المادة بعنوانها. |
| بسرعة تحميل أقل من 160ms | إطار الوجهة محجوز | عرض الحالة المنطقية بدون shimmer مرئي | البيانات جاهزة والزر قابل للاستخدام | لا ومضة بين code وdata. |
| بطء code/data | نفس نوع إطار الصفحة والموضع | skeleton يظهر بعد 160ms، بدون نسبة مختلقة | حتى أربع مجموعات على stagger 28ms، Y 9px → 0 وspring 380/36/.8. عند وصول chunk متأخر لا يبدأ reveal. | تمييز توالي التحميل من أول تفاعل. |
| Light/Reduced | Light يبدأ من 6px أو y 3px | 120ms وبدون shared VT أو stagger. Reduced يعرض الحالة فورًا. | cleanup عبر policy change وhidden وunmount | اتساق الوصول وتفضيل OS. |
| Showcase | لوح قديم وجديد، نفس الـ sample | مؤشر spring يتحرك بين الأزرار وPresence لطبقة زخرفية وتحميل mock | رمز الحفظ يؤدي scale sequence عند تبدل حالة الحفظ المؤكدة. Dialog يفتح من زر ويغلق بالزر أو Escape. | توضيح الفرق بسرعة التشغيل العادية. |

[تقرير القبول](P2_VISUAL_ACCEPTANCE_REPORT.md)
