/** Review candidate. Its dates are intentionally unset until approval. */
export const CANDIDATE_POLICY = {
  version: "2026.12",
  publicationDate: null,
  effectiveDate: null,
  en: {
    title: "Lock-in User Policies",
    status: "Review candidate · Publication and effective dates pending approval",
    changesTitle: "Summary of material changes",
    contents: "Contents",
    pdf: "Download English candidate (PDF)",
    changes: "This revision describes how Lock-in Intelligence uses learning data, how optional external AI is gated, how wallet funding differs from a subscription purchase, and what happens to offline work and account data. Existing purchase rights and refund rules are preserved.",
  },
  ar: {
    title: "سياسات مستخدمي Lock-in",
    status: "مسودة للمراجعة · تاريخا النشر والنفاذ رهن الاعتماد",
    changesTitle: "ملخص التغييرات الجوهرية",
    contents: "المحتويات",
    pdf: "تنزيل المسودة العربية (PDF)",
    changes: "يوضح هذا التحديث كيفية استخدام Lock-in Intelligence لبيانات التعلم، وشروط إتاحة الذكاء الاصطناعي الخارجي الاختياري، والفرق بين تمويل المحفظة وشراء الاشتراك، وما يحدث للأعمال غير المتصلة وبيانات الحساب. تبقى حقوق المشتريات السابقة وقواعد الاسترداد محفوظة.",
  },
};

export const CANDIDATE_SECTIONS = [
  {
    id: "terms",
    title: { en: "Terms of Service", ar: "شروط الخدمة" },
    paragraphs: [
      {
        en: "Lock-in is an independent study platform offering course sheets, questions, reviews, notes, summaries, maps and study plans. Some features require a subscription. Lock-in issues no academic credentials and guarantees no grades or exam results. Scientific and medical content is for study.",
        ar: "Lock-in منصة مستقلة للمذاكرة تقدم الشيتات والأسئلة والمراجعات والملاحظات والملخصات والخرائط وخطط الدراسة. تتطلب بعض الميزات اشتراكًا. لا تمنح المنصة اعتمادات أكاديمية ولا تضمن درجات أو نتائج امتحانات. المحتوى العلمي والطبي مخصص للمذاكرة.",
      },
      {
        en: "Each account is for one person and may be used on that person's devices under the published rules. Keep your account information accurate and your password and verification codes private. Selling or sharing an account is prohibited. Changing a device or network alone does not establish a violation.",
        ar: "الحساب مخصص لشخص واحد، ويمكن استخدامه على أجهزته الشخصية وفق القواعد المعلنة. احرص على دقة بيانات الحساب وسرية كلمة المرور ورموز التحقق. يُمنع بيع الحساب أو مشاركته. تغيير الجهاز أو الشبكة وحده لا يثبت مخالفة.",
      },
      {
        en: "Students under 18 may use the educational service subject to legal capacity and family supervision. A minor's paid subscription requires approval from a parent or legal representative where the law requires it. Lock-in may ask for appropriate proof. Optional external AI may have stricter age and eligibility rules.",
        ar: "يمكن للطلاب دون 18 عامًا استخدام الخدمة التعليمية مع مراعاة الأهلية القانونية والإشراف الأسري. يلزم حصول القاصر على موافقة ولي الأمر أو الممثل القانوني للاشتراك المدفوع متى تطلب القانون ذلك، وقد تطلب Lock-in إثباتًا مناسبًا. قد تخضع خدمات الذكاء الاصطناعي الخارجي الاختيارية لشروط سن وأهلية أشد.",
      },
      {
        en: "When a subscription expires, access to its paid features stops, including access through those features to saved notes, summaries and maps. Expiry alone does not delete the work or progress. Access resumes with a qualifying renewal. Privacy, deletion and eligible refund requests remain available. We explain material changes to paid services. Announced future features form part of a purchase only if included in its description.",
        ar: "عند انتهاء الاشتراك يتوقف الوصول إلى ميزاته المدفوعة، بما في ذلك الوصول عبرها إلى الملاحظات والملخصات والخرائط المحفوظة. انتهاء الاشتراك وحده لا يحذف العمل أو التقدم. يعود الوصول عند التجديد باشتراك مؤهل. تبقى طلبات الخصوصية والحذف والاسترداد المستحق متاحة. نوضح التغييرات الجوهرية في الخدمات المدفوعة. لا تدخل الميزات المستقبلية المعلنة في الشراء إلا إذا أُدرجت في وصفه.",
      },
      {
        en: "We announce material policy changes and the effective date and ask for renewed acceptance where required. Earlier transactions keep their applicable terms and mandatory rights. A pending acceptance does not prevent you from seeking access to personal data, correction, export, deletion, an eligible refund or help through support.",
        ar: "نعلن التغييرات الجوهرية في السياسات وتاريخ النفاذ، ونطلب قبولًا جديدًا عند الاقتضاء. تبقى الشروط المنطبقة والحقوق الإلزامية للمعاملات السابقة محفوظة. لا يمنع انتظار الموافقة من طلب الوصول إلى البيانات الشخصية أو تصحيحها أو تصديرها أو حذفها أو طلب استرداد مستحق أو مساعدة من الدعم.",
      },
    ],
  },
  {
    id: "privacy",
    title: { en: "Privacy Policy", ar: "سياسة الخصوصية" },
    paragraphs: [
      {
        en: "Rami Wael Ahmed Hamad (رامي وائل أحمد حمد) operates Lock-in in an individual capacity and is responsible for processing account data. We use personal data to provide the service, personalize study, synchronize work, verify identity and payments, protect accounts, respond to support and disputes, and meet legal obligations. Lock-in does not sell student data.",
        ar: "رامي وائل أحمد حمد هو مشغّل Lock-in بصفته الفردية والمسؤول عن معالجة بيانات الحساب. نستخدم البيانات الشخصية لتقديم الخدمة وتخصيص المذاكرة ومزامنة الأعمال والتحقق من الهوية والمدفوعات وحماية الحسابات ومعالجة طلبات الدعم والنزاعات والوفاء بالالتزامات القانونية. لا تبيع Lock-in بيانات الطلاب.",
      },
      {
        en: "We process account names, email, academic affiliation, profile image and preferences, identity verification and policy acceptance records, and technical data such as IP and request details, browser or device information, session and login activity and errors. We process study records described below, optional sharing and community interactions, support messages, and payment data such as purchase details, references, amounts, balances, sender or receiving numbers where needed and card codes submitted through the payment form.",
        ar: "نعالج أسماء الحساب والبريد الإلكتروني والانتماء الأكاديمي وصورة الملف والتفضيلات وسجلات التحقق من الهوية وقبول السياسات، وبيانات فنية مثل عنوان بروتوكول الإنترنت وتفاصيل الطلب والمتصفح أو الجهاز ونشاط الجلسات والدخول والأخطاء. ونعالج سجلات الدراسة الموضحة أدناه، والمشاركة الاختيارية والتفاعلات المجتمعية ومراسلات الدعم، وبيانات الدفع كبيانات الشراء والمراجع والمبالغ والأرصدة وأرقام الإرسال أو الاستلام عند الحاجة ورموز البطاقات المقدمة عبر نموذج الدفع.",
      },
      {
        en: "We use essential session and security cookies, role-based access and limited notifications. Authorized staff access information needed for their duties. Full recharge codes and restricted financial records are reserved for authorized finance personnel. We investigate incidents and give notices where required. Private annotations and other work saved for yourself are not published by saving them. If you share, the audience depends on the option you choose. Profiles, rankings and achievements may appear according to the feature and its settings.",
        ar: "نستخدم ملفات ارتباط ضرورية للجلسات والأمان وصلاحيات مرتبطة بالأدوار وإشعارات محدودة البيانات. يطّلع العاملون المخولون على ما يلزم لأداء مهامهم. تقتصر رموز الشحن الكاملة والسجلات المالية المقيدة على المخولين ماليًا. نحقق في الحوادث ونقدم الإخطارات عند وجوبها. لا تُنشر الملاحظات الخاصة والأعمال التي تحفظها لنفسك بمجرد حفظها. عند المشاركة يتحدد الجمهور وفق الخيار الذي تحدده. قد تظهر الملفات الشخصية والترتيب والإنجازات بحسب الميزة وإعداداتها.",
      },
      {
        en: "Hosting, file storage, delivery and security services process service requests, technical logs and stored files as needed. Cloudflare supports traffic delivery and security where configured and has a separate AI service described below. Email delivery handles your address and the contents and delivery details of verification, recovery and service messages. Google and Apple sign-in, where offered and chosen, share account identifiers and authorized profile information such as email and name. Lock-in does not receive your provider password.",
        ar: "تعالج خدمات الاستضافة وتخزين الملفات والتسليم والحماية طلبات الخدمة والسجلات الفنية والملفات المخزنة بحسب الحاجة. تدعم Cloudflare تسليم الحركة والحماية حيث تُضبط لذلك، ولديها خدمة ذكاء اصطناعي منفصلة موضحة أدناه. تعالج خدمة البريد عنوانك ومحتوى رسائل التحقق والاستعادة والخدمة وبيانات تسليمها. عند إتاحة واختيار تسجيل الدخول عبر Google أو Apple، تُشارك معرّفات الحساب وبيانات الملف المصرح بها مثل البريد والاسم. لا تتلقى Lock-in كلمة مرور حسابك لدى المزود.",
      },
      {
        en: "Telegram handles messages you send to support and limited payment notices sent to authorized operators. YouTube search or video playback may involve search terms, video identifiers and connection or playback information. Optional web push uses your browser's delivery service, a device subscription endpoint and notification data. Some features use internal activity and performance metrics to operate and troubleshoot the service.",
        ar: "يعالج Telegram الرسائل التي ترسلها للدعم وإشعارات دفع محدودة تُرسل للمشغلين المخولين. قد يشمل البحث في YouTube أو تشغيل الفيديو معالجة عبارات البحث ومعرّفات الفيديو وبيانات الاتصال أو التشغيل. تستخدم إشعارات الويب الاختيارية خدمة التسليم في المتصفح وعنوان اشتراك الجهاز وبيانات الإشعار. تستخدم بعض الميزات مقاييس داخلية للنشاط والأداء لتشغيل الخدمة وتشخيص المشكلات.",
      },
      {
        en: "If you enable browser dictation and grant microphone access, your browser or device may send audio to its speech recognition provider. You can type instead. Published sheet translations are supplied or reviewed by editors. An optional editorial workflow can use Gemini for approved course material. Some providers may process data outside Libya. You can ask support for the applicable provider, processing location and safeguards for your use, exercise applicable rights or raise a privacy complaint.",
        ar: "إذا فعّلت الإملاء ومنحت المتصفح إذن استخدام الميكروفون، فقد يرسل المتصفح أو الجهاز الصوت إلى مزود التعرف على الكلام. يمكنك الكتابة بدلًا من ذلك. يعد المحررون ترجمات الشيتات المنشورة أو يراجعونها. يمكن لمسار تحريري اختياري استخدام Gemini لمعالجة مواد المقرر المعتمدة. قد يعالج بعض المزودين البيانات خارج ليبيا. يمكنك سؤال الدعم عن المزود ومكان المعالجة وتدابير الحماية المنطبقة على استخدامك، أو ممارسة حقوقك المقررة أو تقديم شكوى خصوصية.",
      },
    ],
  },
  {
    id: "ai-learning",
    title: { en: "AI and Learning Data Policy", ar: "سياسة الذكاء الاصطناعي وبيانات التعلم" },
    paragraphs: [
      {
        en: "Lock-in Intelligence uses study activity and reading progress, answers and mistakes, learning performance and estimated mastery, study habits and session details, exam schedules and study availability, study plans and their revisions and recommendations, and XP and achievements. It uses these records inside Lock-in to prioritize tasks, suggest reviews, personalize learning and adapt Study Plans. Mastery estimates are provisional study signals drawn from available activity. They do not establish academic ability or replace institutional assessment. Lock-in Intelligence adapts your study experience using your activity inside the platform. This internal personalization is not, by itself, permission to send your personal information or private work to an external model or to use it for model training.",
        ar: "تستخدم Lock-in Intelligence نشاط المذاكرة وتقدم القراءة والإجابات والأخطاء والأداء التعليمي وتقديرات الإتقان وعادات الدراسة وتفاصيل الجلسات ومواعيد الامتحانات وأوقات التفرغ وخطط الدراسة وتعديلاتها وتوصياتها ونقاط الخبرة والإنجازات. وتستخدم هذه السجلات داخل Lock-in لترتيب المهام واقتراح المراجعة وتخصيص التعلم وتكييف خطط الدراسة. تقديرات الإتقان مؤشرات مؤقتة للمذاكرة تستند إلى النشاط المتاح. وهي لا تثبت القدرة الأكاديمية ولا تحل محل تقييم المؤسسة التعليمية. يتكيف Lock-in Intelligence مع طريقة دراستك اعتمادًا على نشاطك داخل المنصة. ولا يعني هذا التخصيص الداخلي موافقتك على إرسال بياناتك الشخصية أو أعمالك الخاصة إلى نموذج خارجي أو استخدامها في تدريبه.",
      },
      {
        en: "Starmo and Starsea are study companions that explain your current sheet and answer questions. If external page chat is approved and enabled, Google Gemini API may process the readable text from the authorized current PDF page, limited document details, your question and recent conversation turns. Only approved source material is eligible. Images or scanned pages without readable text are not interpreted by this text-only route. This draft does not authorize external processing of student data.",
        ar: "Starmo وStarsea مساعدان دراسيان لشرح الشيت الحالي والإجابة عن أسئلتك. عند اعتماد الدردشة الخارجية وتفعيلها، قد تعالج خدمة Google Gemini API النص المقروء من صفحة PDF الحالية المصرح لك بها، وبيانات محدودة عن المستند، وسؤالك، والرسائل الأخيرة في المحادثة. يقتصر ذلك على المصادر المعتمدة. لا يستطيع هذا المسار النصي تفسير الصور أو الصفحات الممسوحة التي لا تحتوي على نص مقروء. لا تجيز هذه المسودة معالجة بيانات الطلاب خارجيًا.",
      },
      {
        en: "Where enabled under the applicable approvals, Cloudflare Workers AI can help generate Study Plan replies or coaching, grade written practice and evaluate selected study answers. The relevant feature may use your submitted text, a limited summary of current tasks, due reviews or availability, a prior reply, or the exercise prompt, answer and grading rubric. Some features can use internal rules or manual review if external processing is unavailable.",
        ar: "حيث تُفعّل وفق الموافقات المنطبقة، يمكن لخدمة Cloudflare Workers AI أن تساعد في إنشاء ردود أو إرشادات خطة الدراسة وتصحيح التمارين الكتابية وتقييم إجابات دراسية محددة. قد تستخدم الميزة المعنية النص الذي تقدمه وملخصًا محدودًا للمهام الحالية أو المراجعات المستحقة أو أوقات التفرغ، أو ردًا سابقًا، أو سؤال التمرين والإجابة ومعايير التصحيح. يمكن لبعض الميزات استخدام قواعد داخلية أو مراجعة بشرية عند تعذر المعالجة الخارجية.",
      },
      {
        en: "Reader chat uses a short account- and document-scoped continuation in the browser. Its server validity is up to two hours from issuance. Study Plan may keep response and action records on Lock-in servers. The continuation limit is separate from server, backup or provider retention. You can stop using chat or start a fresh thread where offered. Contact support about access to or deletion of saved records. Account erasure applies to eligible Lock-in records after review.",
        ar: "تستخدم دردشة القارئ متابعة قصيرة للمحادثة في المتصفح تقتصر على الحساب والمستند. يقبلها الخادم لمدة تصل إلى ساعتين من إصدارها. قد تحتفظ خطة الدراسة بسجلات الردود والإجراءات على خوادم Lock-in. تختلف مهلة المتابعة عن مدد احتفاظ الخادم أو النسخ الاحتياطية أو المزود. يمكنك التوقف عن استخدام الدردشة أو بدء محادثة جديدة حيث يتيح النظام ذلك. تواصل مع الدعم للوصول إلى السجلات المحفوظة أو طلب حذفها. يشمل حذف الحساب سجلات Lock-in المؤهلة بعد المراجعة.",
      },
      {
        en: "We limit context and apply feature-specific filtering and redaction to eligible requests. These steps may miss identifying details. Keep patient identifiers, account credentials, financial codes and other people's private information out of all AI inputs and uploads. External providers process submitted information under their applicable terms. Google's unpaid Gemini terms allow human review and use for product improvement. Before enabling an external feature for students, Lock-in must verify the service terms, billing tier, retention and model-improvement terms.",
        ar: "نحدّ من السياق ونطبق تصفية وحجبًا يتناسبان مع الميزة على الطلبات المؤهلة. قد لا تلتقط هذه التدابير كل التفاصيل التعريفية. لا تُدخل أو ترفع بيانات تعريف المرضى أو بيانات الدخول أو الرموز المالية أو معلومات الآخرين الخاصة في أي ميزة ذكاء اصطناعي. يعالج المزودون الخارجيون المعلومات المقدمة وفق شروطهم المنطبقة. تسمح شروط Gemini المجانية لدى Google بالمراجعة البشرية والاستخدام لتحسين المنتجات. تُراجع شروط الخدمة وفئة الفوترة والاحتفاظ وتحسين النماذج قبل إتاحة ميزة خارجية للطلاب.",
      },
      {
        en: "General service acceptance does not grant optional external AI consent. Where separate consent is needed, Lock-in will ask for it through the feature's own notice and choice before sending eligible data, and provide a way to withdraw it for future processing. AI replies and grading suggestions can be incomplete or wrong. Use them for study, check against course materials and your instructor, and never use them for diagnosis, treatment, clinical decisions or to bypass academic integrity rules.",
        ar: "لا يشمل قبول الخدمة العام الموافقة الاختيارية على الذكاء الاصطناعي الخارجي. حيث تلزم موافقة منفصلة، تُطلب من خلال إشعار وخيار خاصين بالميزة قبل إرسال البيانات المؤهلة، مع إتاحة سحبها للمعالجة المستقبلية. قد تكون الردود واقتراحات التصحيح ناقصة أو خاطئة. استخدمها للمذاكرة، وتحقق منها بالرجوع إلى مواد المقرر والمدرّس، ولا تستخدمها للتشخيص أو العلاج أو القرارات السريرية أو لتجاوز قواعد النزاهة الأكاديمية.",
      },
    ],
  },
  {
    id: "wallet-payment",
    title: { en: "Wallet and Payment Policy", ar: "سياسة المحفظة والدفع" },
    paragraphs: [
      {
        en: "Checkout shows the price, included services and access period. A fixed-end subscription keeps its advertised end date even if it is purchased shortly before that date. Rolling access starts when the purchase is approved. Subscriptions do not renew or charge automatically. Later price changes do not change an agreed order.",
        ar: "تعرض شاشة الدفع السعر والخدمات المشمولة وفترة الوصول. يحتفظ الاشتراك محدد النهاية بتاريخ انتهائه المعلن ولو تم شراؤه قبله بقليل. تبدأ المدة المحسوبة من التفعيل عند اعتماد الشراء. لا يتجدد الاشتراك ولا يُحصّل المقابل تلقائيًا. لا يغير تعديل السعر اللاحق طلبًا متفقًا عليه.",
      },
      {
        en: "Where available, the Lock-in Wallet records balance, top-ups and transaction history. Funding the wallet adds available credit after verification. To activate a subscription you must separately confirm the purchase. Depending on the offer and options shown, you may pay with wallet credit, eligible Libyana recharge cards, Lock-in codes or supported combinations. Apply a valid discount code before confirming to see the resulting price. Use unused recharge codes only through the designated payment flow.",
        ar: "حيث تتاح محفظة Lock-in، تعرض الرصيد وعمليات التعبئة وسجل المعاملات. تضيف التعبئة رصيدًا متاحًا بعد التحقق. لتفعيل اشتراك يجب تأكيد شرائه في خطوة مستقلة. بحسب العرض والخيارات الظاهرة، يمكنك استخدام رصيد المحفظة أو بطاقات شحن ليبيانا المؤهلة أو رموز Lock-in أو الجمع بينها حسب الخيارات المدعومة. أدخل رمز خصم صالحًا قبل التأكيد للاطلاع على السعر الناتج. لا تُدخل رموز الشحن غير المستخدمة إلا في مسار الدفع المخصص.",
      },
      {
        en: "Where a Libyana balance transfer is offered, follow the instructions in your current wallet request. Authorized finance staff can verify payment manually. Where separately authorized and operational, automated verification checks the sender number, exact requested amount and the eligible payment request. A short, excess, unmatched, expired or ambiguous transfer is not automatically credited and requires review. A confirmed transfer must not be credited twice. The operator's Android gateway can process a carrier notice with the sender number, amount, time and reference. Configured Telegram notices can contain payment status or a reference and limited payment details. Recharge PINs in Telegram payment notices are masked. Use of Libyana payment channels does not establish an official partnership.",
        ar: "عند إتاحة تحويل رصيد ليبيانا، اتبع تعليمات طلبك الحالي في المحفظة. يمكن للمخولين ماليًا التحقق من الدفع يدويًا. عند اعتماد التحقق الآلي وتفعيله، يتحقق النظام من رقم المرسل والمبلغ المطلوب بالضبط وطلب الدفع المؤهل. لا يُضاف تلقائيًا أي تحويل ناقص أو زائد أو غير مطابق أو منتهي الطلب أو ملتبس، بل يحتاج إلى مراجعة. لا يجوز قيد التحويل المؤكد مرتين. قد تعالج بوابة Android التي يشغّلها المشغّل إشعار شركة الاتصال بما يتضمن رقم المرسل والمبلغ والوقت والمرجع. قد تتضمن إشعارات Telegram عند تهيئتها حالة الدفع أو مرجعه وتفاصيل محدودة. تُحجب أجزاء رموز الشحن في إشعارات الدفع على Telegram. استخدام قنوات دفع ليبيانا لا يثبت وجود شراكة رسمية.",
      },
      {
        en: "Pending or rejected requests do not by themselves confirm that a transfer was credited or that a subscription was paid. Contact support with the payment reference and relevant details for a wrong, insufficient, excessive, unmatched or duplicate transfer before trying again. For a used, invalid or differently valued recharge card, you may arrange to pay the remaining amount with a valid card or cancel and recover the amount actually collected for Lock-in. Rejection of one card does not cancel your rights to amounts already collected.",
        ar: "لا تثبت حالة الانتظار أو الرفض وحدها قيد التحويل أو دفع الاشتراك. تواصل مع الدعم بمرجع الدفع والتفاصيل اللازمة عند التحويل الخاطئ أو الناقص أو الزائد أو غير المطابق أو المكرر قبل تكرار المحاولة. عند استخدام بطاقة شحن سبق استعمالها أو كانت غير صالحة أو مختلفة القيمة، يمكنك ترتيب سداد الباقي ببطاقة صالحة أو الإلغاء واسترداد ما حُصّل فعليًا لصالح Lock-in. لا يسقط رفض بطاقة واحدة حقك في المبالغ المحصّلة بالفعل.",
      },
      {
        en: "When installments are offered, checkout shows the total, number, amounts and due dates. Access begins after the first installment is approved, subject to plan terms. Late payment can suspend access until settlement, while the advertised end date stays fixed. You may request cancellation of future unpaid installments. See the Refund Policy for the amount recoverable and contact support about disputed installments or split payments.",
        ar: "عند إتاحة الأقساط، تعرض شاشة الدفع الإجمالي والعدد وقيمة كل قسط وموعده. يبدأ الوصول بعد اعتماد القسط الأول وفق شروط الخطة. قد يؤدي التأخر إلى تعليق الوصول حتى التسوية مع بقاء تاريخ الانتهاء المعلن ثابتًا. يمكنك طلب إلغاء الأقساط المستقبلية غير المدفوعة. راجع سياسة الاسترداد لمعرفة المبلغ المستحق وتواصل مع الدعم بشأن الأقساط أو الدفعات المشتركة المتنازع عليها.",
      },
      {
        en: "The wallet has no general self-service cash withdrawal. Contact support about incorrect or disputed funding, an unused balance or a refund. Eligibility and the available settlement method depend on the transaction and applicable rights. An unused balance or a failed transfer is handled separately from a voluntary subscription refund. The unused balance is not automatically treated as a subscription purchase or forfeited under the subscription refund window. This draft does not introduce a new withdrawal entitlement or waive any applicable refund right.",
        ar: "لا تتيح المحفظة سحبًا نقديًا عامًا بالخدمة الذاتية. تواصل مع الدعم بشأن تعبئة خاطئة أو متنازع عليها، أو رصيد غير مستخدم، أو استرداد. تتوقف الأهلية وطريقة التسوية المتاحة على المعاملة والحقوق المنطبقة. يُعالج الرصيد غير المستخدم أو التحويل غير الناجح بصورة مستقلة عن الاسترداد الاختياري للاشتراك. ولا يُعد الرصيد غير المستخدم شراءً لاشتراك تلقائيًا، ولا تسقط الحقوق المتعلقة به بمجرد انتهاء مهلة استرداد الاشتراك. لا تنشئ هذه المسودة حقًا جديدًا في السحب ولا تلغي أي حق مستحق في الاسترداد.",
      },
    ],
  },
  {
    id: "refunds",
    title: { en: "Refund Policy", ar: "سياسة الاسترداد" },
    paragraphs: [
      {
        en: "The voluntary subscription refund period starts when the purchase is approved and the agreed paid service is available. Installment purchases have one period starting at first activation. Later installments do not restart it. Days are calendar days.",
        ar: "تبدأ مهلة الاسترداد الاختياري للاشتراك عند اعتماد الشراء وإتاحة الخدمة المدفوعة المتفق عليها. للأقساط مهلة واحدة تبدأ عند التفعيل الأول. لا تبدأ مهلة جديدة مع الأقساط اللاحقة. تُحسب الأيام تقويميًا.",
      },
      {
        en: "Through day 10, full and installment payments qualify for a refund of 100% of amounts actually paid. On days 11–15, full payments qualify for 100%, and installment payments for 50% of amounts actually paid. Future unpaid installments are cancelled with the voluntary refund. A day-12 installment claim on 30 paid toward 50 returns 15 and cancels the remaining installments. After day 15, legal and applicable rights for payment errors, unowed payments or failure to provide the service remain.",
        ar: "حتى نهاية اليوم العاشر يُرد 100% مما دُفع فعليًا للدفع الكامل وبالأقساط. من اليوم الحادي عشر إلى نهاية اليوم الخامس عشر يُرد 100% من المدفوع فعليًا في الدفع الكامل و50% في الأقساط. تُلغى الأقساط المستقبلية غير المدفوعة مع الاسترداد الاختياري. إذا دُفع 30 من إجمالي 50 بالأقساط وطُلب الاسترداد في اليوم الثاني عشر، يُرد 15 وتُلغى الأقساط المتبقية. بعد اليوم الخامس عشر تبقى الحقوق القانونية والمنطبقة عند خطأ الدفع أو دفع مبلغ غير مستحق أو عدم تقديم الخدمة.",
      },
      {
        en: "If a Lock-in error prevents delivery of the agreed paid service, you may choose a refund of the full amount actually paid for that subscription or a free compensatory extension until the service is restored. The 15-day voluntary period does not limit rights arising from non-delivery or breach. Earlier purchases keep applicable terms, including any more favorable earlier installment guarantee.",
        ar: "إذا منع خطأ من Lock-in إتاحة الخدمة المدفوعة المتفق عليها، يمكنك اختيار استرداد كامل ما دفعته فعليًا للاشتراك المعني أو تمديد مجاني تعويضي حتى تعود الخدمة. لا تحد مهلة الاسترداد الاختيارية البالغة 15 يومًا من الحقوق الناتجة عن عدم تقديم الخدمة أو الإخلال بالعقد. تحتفظ المشتريات السابقة بشروطها المنطبقة، بما فيها أي ضمان تقسيط سابق أكثر فائدة.",
      },
      {
        en: "Make a clear request from your account or through support. The original receipt time counts even when information needs to be added or corrected. We complete an eligible refund within 48 hours of receipt through an approved channel, including holidays, when correct transfer details are available. For Libyana airtime refunds we pay the transfer fee and you receive the full approved net amount. If airtime transfer is unavailable, we agree an alternative with you. Wallet settlement, when available for an eligible purchase, needs your separate agreement and may be withdrawn before settlement. We do not require a voucher, wallet credit or extension in place of an amount due.",
        ar: "قدّم طلبًا واضحًا من حسابك أو عبر الدعم. يُعتد بوقت الاستلام الأول ولو لزم استكمال البيانات أو تصحيحها. نتم الاسترداد المستحق خلال 48 ساعة من استلامه عبر قناة معتمدة، بما في ذلك العطلات، عند توفر بيانات التحويل الصحيحة. عند الرد برصيد ليبيانا نتحمل رسوم التحويل وتتلقى كامل المبلغ الصافي المعتمد. إذا تعذر تحويل الرصيد نتفق معك على بديل. تتطلب تسوية المشتريات المؤهلة في المحفظة، حيث تتاح، موافقة مستقلة منك يمكنك سحبها قبل التسوية. لا نفرض قسيمة أو رصيدًا في المحفظة أو تمديدًا بدلًا من المبلغ المستحق.",
      },
    ],
  },
  {
    id: "offline",
    title: { en: "Offline Storage Policy", ar: "سياسة التخزين والعمل دون اتصال" },
    paragraphs: [
      {
        en: "Lock-in can download authorized PDFs and supported summaries for offline access and use Smart PDF Preloading to prepare likely next reading. The browser uses Cache Storage and IndexedDB for downloads, local reading data, preferences, offline work and synchronization. Downloads consume device storage and network data. You can change supported download preferences or remove downloaded files. A Wi-Fi preference relies on network information the browser exposes. Where that information is unavailable, automatic downloads may still use the current connection.",
        ar: "يمكن أن ينزّل Lock-in ملفات PDF المصرح بها والملخصات المدعومة للعمل دون اتصال، ويستخدم التحميل الذكي المسبق لتجهيز مواد القراءة المرجحة. يستخدم المتصفح Cache Storage وIndexedDB للتنزيلات وبيانات القراءة المحلية والتفضيلات والأعمال غير المتصلة والمزامنة. تستهلك التنزيلات مساحة تخزين وبيانات اتصال. يمكنك تغيير تفضيلات التنزيل المتاحة أو إزالة الملفات المنزّلة. يعتمد تفضيل شبكة Wi‑Fi على معلومات الشبكة المتاحة للمتصفح. عند غيابها قد تستخدم التنزيلات التلقائية الاتصال الحالي.",
      },
      {
        en: "Protected offline access is scoped to the account and requires a periodically renewed authorization that lasts up to 24 hours or the earlier entitlement expiry. Offline activity and supported edits synchronize when the same account reconnects and the service accepts them. Sign-out or account switching clears the former account's protected downloads, local profile and offline authorization. Selected unsynchronized operations, answers and drafts are retained in account-scoped device storage for the original account to resume or sync.",
        ar: "يقتصر الوصول المحمي دون اتصال على الحساب، ويتطلب إذنًا يُجدد دوريًا ويدوم حتى 24 ساعة أو انتهاء الاستحقاق إن حدث أولًا. تتم مزامنة النشاط غير المتصل والتعديلات المدعومة عند اتصال الحساب نفسه مجددًا وقبول الخدمة لها. يزيل تسجيل الخروج أو تبديل الحساب تنزيلات الحساب السابق المحمية وملفه المحلي وإذن الوصول دون اتصال. تبقى عمليات وإجابات ومسودات معينة غير متزامنة في تخزين الجهاز المقيد بالحساب الأصلي لاستئنافها أو مزامنتها.",
      },
      {
        en: "Removing site or app data, browser eviction, or uninstalling where it clears site storage can erase locally stored files and unsynchronized work. Sync or copy work you need before clearing storage. On shared devices you can remove remaining site data through browser or device controls.",
        ar: "قد تؤدي إزالة بيانات الموقع أو التطبيق، أو الحذف التلقائي من المتصفح، أو إلغاء التثبيت إذا أدى لمسح تخزين الموقع، إلى فقد الملفات المحلية والأعمال غير المتزامنة. زامن الأعمال اللازمة أو انسخها قبل مسح التخزين. على الأجهزة المشتركة يمكنك إزالة بيانات الموقع المتبقية من إعدادات المتصفح أو الجهاز.",
      },
    ],
  },
  {
    id: "deletion",
    title: { en: "Account Deletion and Retention", ar: "حذف الحساب والاحتفاظ بالبيانات" },
    paragraphs: [
      {
        en: "Use account settings or support to request access, correct inaccurate data, export available data, ask about processing and retention or request deletion. The signed-in export provides available server-side profile and study records and masked payment information. It excludes passwords, session credentials and full recharge codes. Local unsynchronized work requires a separate copy. Support can review requests for data outside the self-service export.",
        ar: "استخدم إعدادات الحساب أو الدعم لطلب الوصول إلى البيانات أو تصحيح البيانات غير الدقيقة أو تصدير البيانات المتاحة أو الاستفسار عن المعالجة والاحتفاظ أو طلب الحذف. يتيح التصدير بعد تسجيل الدخول البيانات المتاحة على الخادم عن الملف والدراسة وبيانات دفع محجوبة جزئيًا. ويستثني كلمات المرور وبيانات الجلسة ورموز الشحن الكاملة. تحتاج الأعمال المحلية غير المتزامنة إلى نسخة مستقلة. يمكن للدعم مراجعة طلبات البيانات خارج التصدير الذاتي.",
      },
      {
        en: "A deletion request may require confirmation of your identity in the account and a single-use email confirmation. You can track its status and cancel before processing begins. Confirmation records your request. We aim to respond and complete processing within the existing 30-day target; this is not confirmation that deletion has occurred. A confirmed request may await approved retention handling or other required review. We explain justified delays, limitations, the expected timing where known and the result. You keep an eligible refund claim when you request deletion.",
        ar: "قد يتطلب طلب الحذف تأكيد هويتك داخل الحساب وتأكيدًا بالبريد الإلكتروني لمرة واحدة. يمكنك تتبع الحالة وإلغاء الطلب قبل بدء المعالجة. يسجّل التأكيد طلبك. نستهدف الرد وإتمام المعالجة خلال المهلة المستهدفة الحالية البالغة 30 يومًا، ولا يعني ذلك أن الحذف قد اكتمل بمجرد تأكيد الطلب. قد ينتظر الطلب المؤكد إجراءات الاحتفاظ المعتمدة أو مراجعة أخرى لازمة. نوضح أسباب التأخر المبررة والقيود والموعد المتوقع إذا عُرف ونتيجة المعالجة. يبقى حقك في طلب استرداد مستحق عند طلب الحذف.",
      },
      {
        en: "Expiry alone does not erase saved work. Reviewed erasure revokes access and removes eligible account information, private learning work and eligible saved AI records under Lock-in's control. Published or shared work and references affecting other users may need separate review. Financial, security, audit or dispute evidence may be retained for a justified purpose with restricted access and limited identification. This does not require keeping all study work. Provider-held data is subject to the relevant processing terms and applicable rights.",
        ar: "انتهاء الاشتراك وحده لا يمحو الأعمال المحفوظة. يوقف المحو بعد المراجعة الوصول ويزيل بيانات الحساب المؤهلة والأعمال الدراسية الخاصة وسجلات الذكاء الاصطناعي المحفوظة المؤهلة تحت سيطرة Lock-in. قد تحتاج الأعمال المنشورة أو المشتركة والمراجع المؤثرة في مستخدمين آخرين إلى مراجعة مستقلة. قد يُحتفظ بأدلة مالية أو أمنية أو تدقيقية أو متعلقة بنزاع لغرض مبرر، مع تقييد الوصول وتقليل بيانات التعريف. لا يلزم لذلك الاحتفاظ بجميع الأعمال الدراسية. تخضع البيانات لدى المزودين لشروط المعالجة ذات الصلة والحقوق المنطبقة.",
      },
      {
        en: "Older backup copies can retain data until their applicable retention cycle ends and are reserved for recovery. The restoration procedure is designed to reapply completed erasures and learning-data suppression before a restored service is reopened. We will announce any future policy for closing inactive accounts or reducing older records before applying it. Contact support for information about applicable retention and the status of your request. Export or copy work you need before deletion.",
        ar: "قد تبقى البيانات في نسخ احتياطية أقدم حتى انتهاء دورة الاحتفاظ المنطبقة عليها، وتُخصص هذه النسخ للتعافي. صُمم إجراء الاستعادة لإعادة تطبيق عمليات المحو المكتملة ومنع إعادة استخدام بيانات التعلم المشمولة بالاستبعاد قبل إعادة فتح الخدمة المستعادة. نعلن أي سياسة مستقبلية لإغلاق الحسابات غير النشطة أو تقليل السجلات القديمة قبل تطبيقها. تواصل مع الدعم للاستفسار عن الاحتفاظ المنطبق وحالة طلبك. صدّر الأعمال التي تحتاجها أو انسخها قبل الحذف.",
      },
    ],
  },
  {
    id: "ip-use",
    title: { en: "Intellectual Property and Acceptable Use", ar: "الملكية الفكرية والاستخدام المقبول" },
    paragraphs: [
      {
        en: "Rights in original materials remain with their owners. You may study personally and use supported download, print or export options within applicable rights. Resale, mass redistribution, removing attribution and bypassing access are prohibited. Free or prior circulation alone does not establish permission for commercial republication.",
        ar: "تبقى حقوق المواد الأصلية لأصحابها. يُسمح بالمذاكرة الشخصية واستخدام خيارات التنزيل والطباعة والتصدير المدعومة ضمن الحقوق المنطبقة. يُمنع إعادة البيع أو التوزيع الجماعي أو إزالة نسبة التأليف أو تجاوز الوصول. لا يثبت التداول السابق أو المجاني وحده الإذن بإعادة النشر التجاري.",
      },
      {
        en: "You retain rights to your original contributions, notes, drawings, summaries and maps. You give Lock-in limited, nonexclusive permission to store, show, synchronize and back up that work as needed to provide the service, and to share it when you choose. This permission does not authorize sale of your work or external model training. Share only work you have the right to share. Recipients may keep copies outside Lock-in's control.",
        ar: "تبقى لك حقوق مساهماتك وملاحظاتك ورسوماتك وملخصاتك وخرائطك الأصلية. تمنح Lock-in إذنًا محدودًا غير حصري لتخزين عملك وعرضه ومزامنته ونسخه احتياطيًا بالقدر اللازم للخدمة، ولمشاركته عند اختيارك. لا يجيز هذا الإذن بيع عملك أو استخدامه لتدريب نماذج خارجية. لا تشارك إلا عملًا تملك حق مشاركته. قد يحتفظ المستلمون بنسخ خارج سيطرة Lock-in.",
      },
      {
        en: "Do not upload or share patient-identifying information, payment secrets or confidential information about others. Do not compromise accounts or access controls, automate harmful extraction, use cards without authorization, falsify payment proof, distribute malicious software, threaten, harass, defraud, impersonate or falsely claim official affiliation. Follow your institution's academic integrity rules.",
        ar: "يُمنع رفع أو مشاركة بيانات تعريف المرضى أو أسرار الدفع أو معلومات سرية عن الآخرين. ويُمنع اختراق الحسابات أو تجاوز ضوابط الوصول أو الاستخراج الآلي الضار أو استخدام بطاقات دون إذن أو تزوير إثبات الدفع أو نشر برمجيات ضارة أو التهديد أو التحرش أو الاحتيال أو انتحال صفة أو ادعاء ارتباط رسمي دون تصريح. التزم بقواعد النزاهة الأكاديمية في مؤسستك.",
      },
      {
        en: "We may temporarily restrict access on reasonable evidence of a serious violation, fraud or a security risk. We explain the reason as far as protection and investigation allow and provide review. Permanent action should be proportionate to the established violation. Suspension does not waive data rights or an eligible refund. Report copyright concerns with the material or link, evidence of your authority and your contact details. We may restrict the material while reviewing it, seek clarification and apply refund or compensation rights if removal affects the agreed paid service.",
        ar: "قد نقيد الوصول مؤقتًا عند وجود مؤشرات معقولة على مخالفة جسيمة أو احتيال أو خطر أمني. نوضح السبب بالقدر الذي تسمح به الحماية والتحقيق ونتيح المراجعة. يجب أن يتناسب الإجراء الدائم مع المخالفة المثبتة. لا يسقط التعليق حقوق البيانات أو الاسترداد المستحق. أرسل بلاغ حقوق المؤلف مع المادة أو رابطها وما يثبت صفتك وبيانات التواصل. قد نقيد المادة أثناء المراجعة ونطلب إيضاحات ونطبق حقوق الاسترداد أو التعويض إذا أثّرت الإزالة على الخدمة المدفوعة المتفق عليها.",
      },
    ],
  },
  {
    id: "contact",
    title: { en: "Contact and Complaints", ar: "التواصل والشكاوى" },
    paragraphs: [
      {
        en: "Contact lockin.support.team@gmail.com, Telegram @LockinTeam or 0916364280. Include a description and the account or order reference. Never send passwords or account verification or recovery codes. Email and Telegram accept written refund requests. Include the account email or order reference, amount and receiving Libyana number if available.",
        ar: "تواصل عبر lockin.support.team@gmail.com أو Telegram ‏@LockinTeam أو 0916364280. أرفق وصفًا ومرجع الحساب أو الطلب. لا ترسل كلمات المرور أو رموز التحقق أو الاستعادة. يقبل البريد وTelegram طلبات الاسترداد المكتوبة. أرفق بريد الحساب أو مرجع الطلب والمبلغ ورقم ليبيانا للاستلام إن توفر.",
      },
      {
        en: "We acknowledge complaints and privacy requests within two working days and aim to answer complaints within seven working days and substantively respond to privacy requests within 30 days. We explain justified delays. The separate 48-hour eligible refund commitment still applies. You may request review of a suspension or refusal and raise a complaint with the competent authorities or courts under applicable Libyan law.",
        ar: "نؤكد استلام الشكاوى وطلبات الخصوصية خلال يومَي عمل، ونستهدف الرد على الشكاوى خلال سبعة أيام عمل والرد الموضوعي على طلبات الخصوصية خلال 30 يومًا. نوضح أسباب التأخر المبررة. يبقى التزام الاسترداد المستحق خلال 48 ساعة مستقلًا. يمكنك طلب مراجعة التعليق أو الرفض وتقديم شكوى للجهات أو المحاكم المختصة وفق القانون الليبي المنطبق.",
      },
    ],
  },
];

export const PROVIDER_PRIVACY_LINKS = [
  ["Cloudflare", "https://www.cloudflare.com/privacypolicy/"],
  ["Cloudflare Workers AI", "https://developers.cloudflare.com/workers-ai/platform/data-usage/"],
  ["Google / YouTube", "https://policies.google.com/privacy"],
  ["Google Gemini API", "https://ai.google.dev/gemini-api/terms"],
  ["Apple", "https://www.apple.com/legal/privacy/"],
  ["Telegram", "https://telegram.org/privacy"],
  ["Libyana / ليبيانا", "https://libyana.ly/privacy-policy/"],
];
