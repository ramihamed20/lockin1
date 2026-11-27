# Written Questions — isolated staging candidate

Separate subject-scoped written-question bank under Questions and Content Studio / Written. Draft creation, explicit publish/unpublish, one server-recorded answer per user/question, rubric snapshots, weighted score out of 10, staff review of uncertain answers. Existing MCQ, Active Study, Explain, XP and Review Bank remain unchanged. To revise a rubric, create a replacement draft and unpublish the previous question.

Each administrator-authored rubric has 1–12 concepts, positive tenths of a point summing to exactly 10, and 1–6 accepted phrases per concept. Local Unicode-normalized whole-phrase matches award points except answers with explicit negation. Unmatched criteria stay uncertain, not automatically wrong. AI receives unresolved concepts, question and answer, not profile or PDF. The server computes the score. Uncertain or unavailable responses remain provisional until staff review. Student explicitly opts in to Cloudflare processing; AI is off by default. At most 10 reserved calls/user/day and 100/site/day, one reservation per recorded answer. Provider timeout does not refund quota. Staff can finalize the full rubric. No XP awarded.

Deploy only after CI, migration checks and isolated device checks. A provider account and scoped Workers AI token are necessary for live AI; none is included. Set WRITTEN_AI_ENABLED=true, WRITTEN_AI_ACCOUNT_ID and WRITTEN_AI_API_TOKEN_FILE (mounted secret, or WRITTEN_AI_API_TOKEN in an isolated runtime) in the staging backend environment only; WRITTEN_AI_MODEL defaults to @cf/google/gemma-4-26b-a4b-it. Existing Compose does not pass these settings automatically: use a reviewed staging-only override before enabling AI. Never enable production automatically. Verify provider model availability, privacy terms, rubric accuracy with teacher-labelled Arabic/English cases, prompt injection, timeouts and quota concurrency. Local phrase matching is not semantic proof; use meaning-bearing phrases rather than isolated keywords. No complete exam timer, bulk import, XP, handwritten OCR or review-bank integration in this candidate.


## Three question formats

- Complete (أكمل): exactly one or two `___` markers, one weighted criterion per blank. The learner types directly into the sentence. Grading respects blank order.
- Enumerate (عدّد): 1–10 numbered input fields, one criterion per expected point. Order-independent, one distinct entry can earn credit for at most one concept; duplicates do not score twice.
- Explain / mention (علّل / اذكر): unrestricted text up to 2,400 characters, independent weighted concepts.

Administrators select the format and number of fields; an equal-weight helper distributes exactly ten marks in tenths. Each criterion can have six approved alternative words or phrases. High-confidence internal insertion/deletion or adjacent-letter transposition in words of at least five letters is accepted without losing marks and returned as a spelling correction. Ambiguous spelling, negation and semantic paraphrases go to selective AI or staff review rather than blindly matching a similar medical term. The AI must cite exact student evidence and may not reuse a list entry or assign it to the wrong blank. Provider output is bounded; scores remain server-calculated. No public marketing claims about Written have been added. Existing Questions directory behavior was reviewed for the additive tile and route only; full regression tests still required.


## دليل الإدارة والتوليد والاستيراد

من Admin 3.0 افتح قسم **الأسئلة الكتابية / Written Questions** في قائمة التعلّم، أو تبويب الأسئلة الكتابية في استوديو التقييم، ثم اختر المادة. يمكن إضافة سؤال يدويًا أو توليد دفعة باستخدام البرومت الموجود في اللوحة. حدّد أعداد أكمل وعدّد وعلّل/اذكر، انسخ البرومت مع الشيتات إلى أداة AI، ثم الصق JSON الناتج. يدعم الاستيراد 1–50 سؤالًا في الدفعة وحتى 200 لكل مادة حاليًا. زر التحقق لا يكتب شيئًا في قاعدة البيانات. الاستيراد يعيد التحقق من كل سؤال داخل معاملة واحدة، ويرفض التكرار، ويحفظ الأسئلة كمسودات فقط. راجع المحتوى ومعايير التصحيح والإجابة النموذجية قبل نشر كل سؤال. لا يرسل مولد البرومت تلقائيًا ملفات الطلاب أو محتوى المنصة إلى مزود خارجي.

قالب الاستيراد:
```json
{"schema_version":"lockin.written.v1","questions":[{"kind":"complete","response_slots":1,"prompt":"Enamel is formed by ___.","reference_answer":"Ameloblasts.","rubric":[{"concept":"Enamel-forming cells","points":"10.0","phrases":["ameloblasts","ameloblast"]}]}]}
```

المولد الكامل بثلاثة أمثلة وقواعد كل نوع موجود في `frontend/src/lib/writtenQuestionPrompt.js`. مسار الطالب Questions → Written Questions بجانب AI Sheet. يظهر المصدر فقط للمسارات التي تمتلك أسئلة كتابية منشورة. النشر منفصل عن إنشاء المسودة. لا يتغير بنك الاختيار من متعدد أو الاشتراكات.
