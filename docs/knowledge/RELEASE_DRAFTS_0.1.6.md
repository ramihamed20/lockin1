# Lock-in Knowledge 2.0 — release-dependent editorial drafts

Status: INTERNAL ONLY. These drafts are not part of the public content registry,
HTML pages, search sitemap, or Markdown exports. Product Engineering must verify
the deployed release, entitlements, UI, and feature flags before publication.
Do not enable application features to make a documentation test pass.
Do not turn a target release configuration into a claim of live availability.

## Reading Mode — وضع القراءة

AR: يوسع وضع القراءة مساحة عرض الشيت داخل القارئ الفردي، عبر إخفاء العناصر
غير الضرورية، مع إبقاء Active Study عندما تتوفر للشيت وزر للخروج. الهدف
تسهيل القراءة لا إنشاء نسخة أخرى من الملف. اختبر الرجوع إلى الصفحة وموضع
التمرير والتكبير، وإتاحة الوضع عند العودة من التقسيم، قبل نشر دليل الخطوات.
EN: Reading Mode removes nonessential controls in the single-pane reader while
retaining eligible Active Study controls and an exit action. It is a viewing
mode, not a new document edition. Verify page, scroll and zoom preservation,
and the return from split view before publishing exact instructions.
Evidence: frontend/src/pages/CatalogFocusWorkspace.jsx.
Gate: deployed reader build and device regression checks.

## Written Questions 2.0 — الأسئلة الكتابية

AR: تختلف الكتابة عن أسئلة الاختيار من متعدد؛ يكتب الطالب الإجابة. يعرض
النظام الجديد امتحانات كتابية للشيتات المنشورة وسجل المحاولات، مع الرجوع إلى
التدريب السابق عند عدم تفعيله. التصحيح المدعوم بالذكاء الاصطناعي له تفعيل
مستقل وحدود استخدام. لا تعد بدقة كاملة أو قبول كل صياغة أو توفر التصحيح
في كل محاولة. اشرح النتيجة ومراجعتها بعد التحقق من سلوك النسخة المنشورة.
EN: Written Questions require a typed answer rather than selecting an option.
The newer exam directory supports published sheet exams and attempt history,
with legacy practice retained when the newer system is disabled. AI-assisted
marking has separate controls and usage limits. Do not promise perfect grading
or automatic acceptance of every paraphrase.
Evidence: frontend/src/components/learning/WrittenQuestions.jsx;
frontend/src/components/learning/WrittenExam.jsx; backend/config/settings/base.py.
Gate: WRITTEN_EXAMS_ENABLED, WRITTEN_AI_ENABLED, provider validation, actual content and entitlements.

## Lock-in Intelligence — ذاكرة التعلم وخريطة المعرفة

AR: Intelligence نظام لتحليل إشارات الدراسة المؤهلة وربطها بالمفاهيم
التعليمية، عندما يكون مفعّلًا. لا يقرأ كل نشاط خارج المنصة ولا يقيس القدرة
العلمية يقينًا. خريطة المعرفة تعتمد على البيانات التي استقبلها النظام؛
قد تكون ناقصة. للمستخدم مسارات الوصول إلى بيانات الذاكرة وتصديرها وإعادة
ضبطها دون ربط هذه الحقوق ببقاء الاشتراك. لا تنشر وصفًا بأن الاسترجاع
التاريخي يعمل لجميع الطلبة.
EN: Intelligence processes eligible study signals and associates them with
learning concepts when enabled. It is not a comprehensive record of offline
study or a definitive measure of academic ability. A knowledge map can be
incomplete. Memory access, export and reset rights are distinct from premium
feature availability. Do not claim that all historic activity is imported.
Evidence: backend/apps/intelligence/flags.py; frontend/src/api/intelligence.js.
Gate: verify core, content quality and knowledge-map controls separately.
History backfill is excluded from the target initial configuration.

## Starmo and Intelligence P2 — الوظائف الذكية المتقدمة

AR: يحتوي الكود على مسارات لوظائف الاسترداد الذكي والتوصيات والحزم الشخصية
ومقترحات تعديل الخطة وStarmo. لا تخلط هذه الوظائف برفيق الدراسة المنشور
للصفحات، ولا تصفها بأنها تعمل أو تتخذ قرارات تلقائية نيابة عن الطالب.
EN: P2 contains paths for recovery, recommendations, personal bundles,
plan changes and Starmo. These are distinct from published Study Companion
cards. Do not advertise proactive guidance, open-ended chat, or automatic
plan changes until the corresponding capabilities are verified and approved.
Evidence: backend/apps/intelligence/flags.py; frontend/src/api/intelligence.js.
Gate: P2 is held; separate performance, privacy and entitlement acceptance required.

## Learn from Others — تعلم من الآخرين

AR: يتيح المسار التجريبي عرض محتوى دراسي من مسار مقابل عندما يمنح النظام
إتاحة مناسبة. اختيار المسار الآخر لا يغيّر حساب الطالب أو تخصصه تلقائيًا.
عرض الشيتات والأسئلة مرتبط بالمسار المصرح به، ولا يعني فتح جميع الجامعات
أو بنوكها. اختبر الاختيار والإلغاء وتبديل القوائم ونطاق الدراسة النشطة.
EN: The pilot exposes permitted content from another curriculum. Selecting
that curriculum does not automatically change the student's home programme.
Sheets and questions are scoped to an authorized destination; this is not
unrestricted access to every university. Verify selection, cancellation,
switching and Active Study scope before publishing.
Evidence: frontend/src/api/learnFromOthers.js; frontend/src/pages/Questions.jsx;
frontend/src/pages/CatalogFocusWorkspace.jsx.
Gate: confirmed pilot destinations, access rules, deployed UI.

## Free Access — الوصول المجاني

AR: يتيح النظام إعداد قواعد إتاحة مجانية لمحتوى محدد حسب المادة والشيت
والفترة. الإتاحة المجانية لمورد لا تمنح صلاحية الاشتراك الكامل أو كل الأسئلة
أو التنزيل. قد تظهر خيارات ترقية عند فتح محتوى لا يملك الطالب صلاحيته.
تأكد من سياسة الإتاحة الفعلية قبل نشر أمثلة محددة، وتجنب أسعارًا أو تواريخ
تسويقية غير مؤكدة.
EN: Free-access rules can cover particular subjects, sheets and time windows.
A free resource does not confer full subscription, all question sources or
download rights. Upgrade options may appear for unavailable content. Verify
the actual access policy before publishing concrete offers or expiry dates.
Evidence: backend/apps/entitlements/models.py; backend/config/settings/base.py;
frontend/src/components/subscription/FreeAccessUpgradeModal.jsx.
Gate: FREE_ACCESS_V1_ENABLED and deployed policy verification.

## Wallet — المحفظة

AR: واجهة المحفظة الحالية في الكود تجريبية وتعرض تنبيهًا بعدم تحويل أموال
حقيقية. لا تنشر طرق شحن أو بيانات دفع أو وعودًا بإمكانية السحب أو الشراء
حتى اعتماد الربط الحقيقي. الاشتراك الحالي مصدر مستقل لحالة الحساب.
EN: The wallet UI in the candidate build is test-only and warns against
real transfers. Do not publish payment instructions, withdrawal promises or
purchase claims until real integration is approved and verified.
Evidence: frontend/src/pages/WalletPilot.jsx; frontend/src/App.jsx.
Gate: test-only; no real-money publication.

## Lock-in Mode and friends — التركيز المشترك والأصدقاء

AR: توجد واجهات برمجية لميزات الدراسة الفردية والجماعية، لكنها محجوبة
حاليًا في سجل إتاحة المنتج. لا تساوِ بين Rank Mode وهذه الميزات ولا تنشر
دليل بدء فريق أو دعوة صديق قبل التفعيل.
EN: Individual and group focus capabilities are held by the product
availability registry. Rank Mode is not proof of live teams or friends.
Verify creation, membership and privacy before releasing how-to guides.
Evidence: frontend/src/lib/featureAvailability.js.
Gate: held; no public indexing.

## Standalone Flashcards and AI explanations — البطاقات والشرح

AR: البطاقات الموجودة في Study Companion مرتبطة بالشيت. لا تعني وجود
نظام بطاقات مستقل أو محادثة توليدية للشرح. توثيق هذه المنتجات المستقلة
مؤجل حتى تثبت إتاحتها.
EN: Study Companion cards belong to the sheet-linked companion experience.
They do not establish a standalone Flashcards product or open-ended AI
explanations. Separate documentation is held until availability is confirmed.
Evidence: frontend/src/lib/constants.js; frontend/src/workspace/knowledge/model.js.
Gate: held registry entries.

## Start Rescue — خطة الإنقاذ

AR: لا تصف خطة الإنقاذ كميزة مضمونة لجميع الطلاب أو تعد بإنهاء المنهج في
مدة ثابتة. تحقق من تفعيلها ومن الفرق بينها وبين الخطة الدراسية العادية.
EN: Do not advertise Start Rescue as generally available or promise that it
will finish a curriculum within a fixed time. Verify the release gate and
how it differs from the standard study planner.
Evidence: frontend/src/rescue/model.js.
Gate: held; separate launch approval.


## Release acceptance: documented behavior is not activation

Before publishing any held guide, verify the deployed version and the following
student-facing scenarios using test accounts. Record actual outcomes and evidence
in the release report; a passed static check alone is not sufficient.

| Area | Acceptance scenario | Publication boundary |
| --- | --- | --- |
| Reading Mode | Enter and exit in a single pane; retain page, zoom, scroll and eligible Active Study | No general claim until deployed reader is verified |
| Written 2.0 | Start, save, reload, resume, submit and review published exam; verify inaccessible exam remains blocked | Distinguish exam results from legacy practice |
| Written AI | Explicit consent, accepted and ambiguous answers, disabled provider, exhausted quota, pending feedback | Never claim perfect grading or universal AI |
| Study Plan 3.0 | Enabled and disabled cohorts, permission denial, feasibility, pause/resume, previous planner fallback | Do not describe v3 as universal |
| Intelligence P1 | Core and map enabled independently of P2; missing/insufficient data; export/reset and privacy rights | No historic import or proactive action claim |
| Intelligence P2 | Keep advanced recommendations, bundles and Starmo proactive actions disabled for initial rollout | Held until separate approval |
| Free Access | Allowed and denied resources, expired rules, paid-only boundaries and questions-only account | No offer amount or expiry without live confirmation |
| Learn from Others | Eligible and ineligible destinations; switch and cancel; no cohort or entitlement leak | Pilot scope only |
| Wallet | Test-only status; no real transfer route or unsupported payment instructions | No real-money launch claim |

For Intelligence P1, the approved **target** is core, content-quality and
knowledge-map enabled, with history backfill and all P2 flags off.
This target is not evidence that production configuration has changed.
Use the actual account status and server gates at validation time.
