# مراجعة أهلية Lock-in للحساب الشخصي في Google Play

الحالة: مرشح للمراجعة الهندسية في Staging، **ليس جاهزًا لإعادة التقديم قبل اجتياز الاختبارات والتحقق من التصنيف**. لا نشر تلقائي أو تغيير في Production.

## الأدلة من الإصدار المرفوض

- package: `ly.lockin.app`, versionCode: `10010`, versionName: `0.1.7-closed-testing`.
- release commit: `369b253d7ad697ac1d30392b19bd26774b1aea6e`; run `53053227850`; artifact `18366272972`.
- AAB SHA-256: `f08d8c9fd45acb563e32b1b159b9900bd9e542f1354e70d38470854e62c25fb3`.
- upload certificate SHA-256: `8D:60:C6:C4:74:74:6D:35:BC:32:5E:F4:2B:DA:2E:2D:0D:21:F6:60:08:C3:57:14:EA:C3:54:F2:7B:45:F1:2F`.
- Manifest: targetSDK 36, minSDK 26; ARM64 ELF load alignments 16384. No SMS permission. Internet, network state, notifications, biometric, wake lock and C2DM receive observed.
- Signed bundle included Subscription and WalletPilot JavaScript chunks, Libyana checkout, static showcase pricing links, as well as educational features. Mere presence of code does not prove Google identified it as the rejection cause.
- About and Questions English SEO titles presented the platform as medicine/dentistry; demo catalog contained 4 medical/dental subjects including Clinical Pharmacology. Clinical case studies are academically useful but could affect Health app classification.
- Base 0.1.7 commit: `8546951dcdfd15bb71d869acdb0e639d4e02f602`. The rejected release added one commit containing signing fixes and hardcoded 10010. This branch retains signing fixes.

## Policy assessment

1. High evidence of narrow presentation and potentially medical classification. Academic content does not provide individualized healthcare, but Google explicitly includes medical reference and education in its health declaration categories; absence of diagnosis alone is not an exemption.
2. High evidence of a consumption-only defect. Financial routes were present and accessible via UI; distinguish this Payments policy issue from the Organization classification.
3. Lock Coin: cosmetics model and service explicitly use a non-monetary ledger independent of wallet2 and XP. Student endpoints earn/use points for theme customization; demo points are simulated (1,500). No cash-out, real-money purchase or P2P transfer endpoint found in the reviewed cosmetics routes. Do not change the financial declaration solely for approval. Ask Google whether the earned cosmetic system falls under their Rewards/points declaration.
4. Privacy and deletion links: repository documentation previously reported Production 404; live URLs could not be verified in this environment. Recheck public unauthenticated access before submission.
5. Google makes the final account-type determination. Personal is an option only if Google confirms the actual app is eligible.

Official references (reviewed):
- https://support.google.com/googleplay/android-developer/answer/10788890
- https://support.google.com/googleplay/android-developer/answer/13849271
- https://support.google.com/googleplay/android-developer/answer/10281818
- https://support.google.com/googleplay/android-developer/answer/14738291
- https://support.google.com/googleplay/android-developer/answer/16679511

## الإصلاحات

- Static and in-app About/Questions pages now describe the general educational audience, and state content varies by published path. Existing medical education is preserved, not concealed. Arabic/English health disclaimer appears in About, medical pages and policy information.
- Isolated demo seed adds Secondary Mathematics, Secondary Physics, University Statistics and University Computer Science. Each includes original 6-page PDF, 12 MCQ/true-false questions across 3 difficulty levels, a final exam and 10 written questions (the supported exam size). Intended aggregate: 8 subjects, 12 PDFs, 144 normal questions, 8 finals, 80 written questions, 8 written exams and 36 Active Study banks. Original 4 medical subjects remain. Demo seed is forbidden in Production, and independent demo accounts remain unchanged.
- Play build mode is fixed at compile time, not dependent on native bridge readiness or user identity. The route for subscriptions is read-only; wallet and admin navigation are blocked, upgrade dialog no longer offers payment buttons; checkout imports are replaced during the Play bundle build; static showcase pricing links are removed only in the Play distribution.
- Client request guard blocks known financial APIs; server authenticator blocks financial requests for marked Play mobile token sessions, and token rotation keeps the marker. Standard website and native distributions retain existing flows. The marker is build metadata, **not cryptographically attested app provenance**. For a hostile-client-resistant distinction, adopt an authenticated distribution boundary or verify Play Integrity before enabling any native financial capability. Existing endpoint authorization remains necessary.
- Cosmetic store labels points as non-monetary, used for appearance. Do not disable educational XP, rankings, achievements or themes.
- VersionCode uses a monotonic candidate with optional owner-verified override >10010; ensure unused and higher than all uploaded Play Console version codes. Signing fixes use existing authorized key. AAB verification checks actual manifest, signing fingerprint, ARM64 alignment, and exclusion of payment pages; never upload automatically.

## Store metadata — العربية

Name: Lock-in: منصة تعليمية

Short description: منصة تعليمية للجامعات والشهادة الثانوية: شيتات، أسئلة وخطط ومراجعة.

Full description:

Lock-in منصة تعليمية عامة مصممة لطلاب الجامعات والشهادة الثانوية، تجمع أدوات الدراسة والمراجعة والتحضير للامتحانات في مكان واحد.

• اقرأ الشيتات والمقررات المتاحة لمسارك الدراسي باستخدام قارئ PDF وأدوات الكتابة والتظليل والملاحظات.
• اختبر فهمك عبر بنوك الأسئلة والأسئلة الكتابية والامتحانات المنشورة، واستخدم الدراسة النشطة للشيتات المجهّزة.
• نظّم دراستك بالخطة الدراسية، وراجع الأخطاء وتابع تقدّمك.
• استخدم أدوات التركيز والعلامات المرجعية والملاحظات والتعليقات على الشيتات.
• واجهة عربية وإنجليزية، وأوضاع فاتحة وداكنة، وتجربة للهواتف والأجهزة اللوحية.

يتحدد المحتوى حسب المسار الدراسي والمواد المنشورة وصلاحيات الحساب. تشمل المواد المنشورة مسارات الطب البشري وطب الأسنان، ويضم المسار التجريبي التعليمي أمثلة للرياضيات والفيزياء والإحصاء وعلوم الحاسوب بعد نشر الكتالوج الجديد. لا يدّعي التطبيق توفر جميع المقررات أو المؤسسات التعليمية.

Lock-in منصة تعليمية. ليست جهازًا طبيًا، ولا تشخّص أو تعالج أو تشفي أو تقي من أي حالة طبية. المحتوى الطبي مخصص للدراسة الأكاديمية فقط. استشر مختصًا صحيًا مؤهلًا للحصول على المشورة الطبية أو التشخيص أو العلاج.

نسخة Google Play تقدم الوصول التعليمي إلى المحتوى المتاح لحسابك، ولا توفر عمليات شراء أو تعبئة محفظة داخل التطبيق.

## Store metadata — English

Name: Lock-in: Learning Platform

Short description: Study for university and high school exams with notes, quizzes, and plans.

Full description:

Lock-in is a general learning platform designed for university and secondary school certificate students. It brings study materials, academic practice and exam preparation together.

• Read published course sheets using a PDF reader with highlighting, writing and annotation tools.
• Practise with available question banks, written assessments and exams, or use Active Study for prepared sheets.
• Plan study sessions, revisit mistakes and track your learning progress.
• Stay focused using study tools, bookmarks, notes and annotations.
• Use Arabic or English, light or dark mode, on phones and tablets.

Content availability depends on published study paths and account access. Medicine and dentistry are among the existing academic paths. The expanded demo offers original mathematics, physics, statistics and computer science study samples once deployed. Not all courses or institutions are covered.

Lock-in is an educational platform. It is not a medical device and does not diagnose, treat, cure or prevent any medical condition. Medical content is for academic study only. Consult a qualified healthcare professional for medical advice, diagnosis or treatment.

The Google Play version provides educational access to content available to the account; it does not offer in-app purchases or wallet top-ups.

Category: Education. Target age 16–17 and 18+ only if actual audience and content rating questionnaire remain accurate. Verify Data Safety against real backend/SDK data handling, including optional AI processing, account deletion and retention.

## Reviewer instructions (use only after Staging deployment and actual verification)

1. Open the app and select Use demo account on sign-in. Each installation obtains an independent demo account; no payment required.
2. Open Materials and choose Secondary Mathematics, Secondary Physics, University Statistics, University Computer Science or an existing medicine/dentistry subject. Open a PDF, use notes and Active Study.
3. Open Questions, try MCQ, true/false, written assessment and final exam, then Review and Study Plan.
4. Store shows non-monetary study points for cosmetic themes. There is no real-money transfer, cash-out or purchase flow in the Play build.
5. Existing educational access can be viewed; buying, top-ups and financial transactions are not available in the Play build.
6. Settings → Privacy → Delete account. Follow demo deletion confirmation; do not claim completed erasure until processing is verified.
7. Medical content is academic study material only; no clinical or individualized healthcare functionality.

## Human policy review request (draft; do not submit automatically)

Hello Google Play Policy Team,

Lock-in (ly.lockin.app) is a general educational platform designed for university and secondary school certificate students. The app provides course sheets, question banks, practice exams, notes, study planning and progress tracking. Some academic material covers medicine and dentistry, but it does not provide clinical healthcare, diagnosis, treatment, symptom checking or patient-specific advice. The Google Play distribution is intended to be consumption-only; its cosmetic study points are non-monetary and separate from any real-money website services.

The prior submissions were rejected under Play Console Requirements with an Organization account requirement. Could you identify the specific feature, content category or declaration triggering that requirement, and clarify whether an educational question-bank app with academic medicine/dentistry study material and earned-only cosmetic rewards is eligible for a Personal developer account? We intend to declare all functionality accurately and will use an Organization account if required by the policy.

Thank you.

## Verification and release gates

Local checks executed: old AAB manifest/certificate and ARM64 ELF alignment; market-copy generation comparison; standalone demo data and PDF generation (8/12/144/56 aggregate before the written-exam sizing correction); Python syntax checks; server path policy matrix; 2 Node consumption-only tests. The old AAB correctly fails new financial page absence test.

Still required: complete Django/DB and demo idempotence tests, actual checkout denial tests using normal and demo accounts, full frontend lint/typecheck/Playwright, Gradle and signed AAB artifact validation, actual Staging deployment and demo seed, public privacy/deletion checks, physical device verification and accurate Play Console forms. Do not submit until these gates pass and classification is resolved. 
