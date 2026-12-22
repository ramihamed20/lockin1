/**
 * Lock-in Visual Refresh — Authentic Bilingual Data & Original Route Model
 * Preserves Lock-in's exact page separation:
 *   / (Home), /materials, /study-plan, /questions, /review, /progress
 */

window.LOCKIN_REFRESH = (() => {
  const ICONS = {
    home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
    book: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2.5"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    help: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 5 .5c0 2-2.5 2-2.5 4"/><circle cx="12" cy="17.2" r=".7" fill="currentColor"/></svg>`,
    target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
    activity: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    bag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1 12H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>`,
    wallet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M16 12.5h2.5"/></svg>`,
    users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M3 19c0-3 2.5-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4 1.5 4 4"/></svg>`,
    bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/></svg>`,
    settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9c0 .7.4 1.3 1.5 1.5H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z"/></svg>`,
    menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
    panel: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2.5"/><path d="M9 3v18"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.5-3.5"/></svg>`,
    play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.25a1 1 0 0 1 1.5-.86l10.5 6.75a1 1 0 0 1 0 1.72L9 19.61a1 1 0 0 1-1.5-.86V5.25Z"/></svg>`,
    chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>`,
    tooth: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M7.2 4.5C5 4.5 3.5 6.4 3.5 9c0 2.6 1 4.2 1.7 6.3.6 1.8.8 4.2 2.2 4.2 1.4 0 1.8-2.4 2.8-4.2.5-.9 1.2-1.3 1.8-1.3s1.3.4 1.8 1.3c1 1.8 1.4 4.2 2.8 4.2 1.4 0 1.6-2.4 2.2-4.2.7-2.1 1.7-3.7 1.7-6.3 0-2.6-1.5-4.5-3.7-4.5-1.5 0-2.8.8-3.8 1.7-1-.9-2.3-1.7-3.8-1.7Z"/></svg>`,
    microscope: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18h8M3 22h18M14 22a7 7 0 1 0 0-14h-1M9 14h2M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2ZM12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/></svg>`,
    capsule: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>`,
    heart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l1.5-3 2 6 1.5-3h5.27"/></svg>`,
    crown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18h16M5 14c0-5 3-9 7-9s7 4 7 9M8 14v-3a4 4 0 0 1 8 0v3M12 5V3"/></svg>`,
    dna: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M2 15c6.667-6 13.333 0 20-6M9 22c1.8-2 2.5-4 2.8-6M15 2c-1.8 2-2.5 4-2.8 6"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/></svg>`
  };

  const SUBJECTS = [
    {
      id: "oral-anatomy", code: "DEN-201", tone: "cobalt", icon: "tooth",
      ar: "تشريح الفم والأنسجة", en: "Oral Anatomy & Histology",
      done: 9, total: 12, due: 2, qCount: 145,
      lastSheetAr: "شيت 08 · بنية المينا وتكوينها", lastSheetEn: "Sheet 08 · Enamel Structure",
      sheets: [
        { num: "08", ar: "بنية المينا وتكوينها (Amelogenesis)", en: "Enamel Structure & Amelogenesis", page: 14, pages: 18, pct: 78 },
        { num: "09", ar: "العاج واللب السني (Dentin-Pulp)", en: "Dentin-Pulp Complex", page: 0, pages: 16, pct: 0 },
        { num: "07", ar: "الرباط اللثوي والملاط", en: "Periodontal Ligament & Cementum", page: 15, pages: 15, pct: 100 }
      ]
    },
    {
      id: "oral-pathology", code: "PAT-204", tone: "emerald", icon: "microscope",
      ar: "علم الأمراض الفموية", en: "Oral Pathology",
      done: 7, total: 11, due: 3, qCount: 128,
      lastSheetAr: "شيت 06 · الأكياس السنية", lastSheetEn: "Sheet 06 · Odontogenic Cysts",
      sheets: [
        { num: "06", ar: "الأكياس السنية (Odontogenic Cysts)", en: "Odontogenic Cysts & Tumors", page: 11, pages: 20, pct: 55 },
        { num: "05", ar: "الالتهاب الحاد والمزمن", en: "Acute & Chronic Inflammation", page: 14, pages: 14, pct: 100 },
        { num: "07", ar: "آفات الغشاء المخاطي الفموي", en: "Oral Mucosal Lesions", page: 0, pages: 18, pct: 0 }
      ]
    },
    {
      id: "dental-pharmacology", code: "PHM-202", tone: "amber", icon: "capsule",
      ar: "علم الأدوية السنية", en: "Dental Pharmacology",
      done: 5, total: 10, due: 2, qCount: 96,
      lastSheetAr: "شيت 05 · المخدرات الموضعية", lastSheetEn: "Sheet 05 · Local Anesthetics",
      sheets: [
        { num: "05", ar: "المخدرات الموضعية وحساب الجرعة", en: "Local Anesthetics & Dosages", page: 9, pages: 14, pct: 64 },
        { num: "06", ar: "المضادات الحيوية في طب الأسنان", en: "Antibiotics in Dentistry", page: 0, pages: 16, pct: 0 }
      ]
    },
    {
      id: "general-physiology", code: "PHY-103", tone: "rose", icon: "heart",
      ar: "علم وظائف الأعضاء", en: "General Physiology",
      done: 11, total: 14, due: 0, qCount: 160,
      lastSheetAr: "شيت 11 · الدورة القلبية", lastSheetEn: "Sheet 11 · Cardiac Cycle",
      sheets: [
        { num: "11", ar: "الدورة القلبية وتخطيط القلب ECG", en: "Cardiac Cycle & ECG Basics", page: 16, pages: 16, pct: 100 },
        { num: "12", ar: "تنظيم ضغط الدم الكلوي", en: "Renal Blood Pressure Control", page: 4, pages: 15, pct: 27 }
      ]
    },
    {
      id: "prosthodontics", code: "PRS-205", tone: "violet", icon: "crown",
      ar: "الاستعاضة السنية", en: "Prosthodontics",
      done: 4, total: 9, due: 1, qCount: 84,
      lastSheetAr: "شيت 04 · مواد الطبع", lastSheetEn: "Sheet 04 · Impression Materials",
      sheets: [
        { num: "04", ar: "طبعات الفكين ومواد الطبع", en: "Impression Materials & Trays", page: 7, pages: 14, pct: 50 },
        { num: "05", ar: "العلاقة المركزية والإطباق", en: "Centric Relation & Occlusion", page: 0, pages: 17, pct: 0 }
      ]
    },
    {
      id: "biochemistry", code: "BIO-104", tone: "teal", icon: "dna",
      ar: "الكيمياء الحيوية الطبية", en: "Medical Biochemistry",
      done: 6, total: 10, due: 0, qCount: 112,
      lastSheetAr: "شيت 06 · دورة كريبس", lastSheetEn: "Sheet 06 · Krebs Cycle",
      sheets: [
        { num: "06", ar: "تمثيل الكربوهيدرات ودورة كريبس", en: "Glycolysis & Krebs Cycle", page: 18, pages: 18, pct: 100 },
        { num: "07", ar: "الإنزيمات والحركية الإنزيمية", en: "Enzymes & Michaelis-Menten", page: 3, pages: 14, pct: 21 }
      ]
    }
  ];

  const RECENT_ACTIVITY = [
    { icon: "file", tone: "cobalt", ar: "قراءة شيت 08 · بنية المينا وتكوينها", en: "Studied Sheet 08 · Enamel Structure", subAr: "تشريح الفم · صفحة 14 من 18", subEn: "Oral Anatomy · Page 14 of 18", timeAr: "منذ ساعتين", timeEn: "2h ago", route: "materials" },
    { icon: "help", tone: "emerald", ar: "حل 12 سؤالًا في الأكياس السنية (83%)", en: "Completed 12 QBank items · Odontogenic Cysts (83%)", subAr: "علم الأمراض الفموية", subEn: "Oral Pathology", timeAr: "أمس", timeEn: "Yesterday", route: "questions" },
    { icon: "target", tone: "amber", ar: "مراجعة 6 أخطاء سابقة في المخدرات الموضعية", en: "Reviewed 6 missed items · Local Anesthetics", subAr: "علم الأدوية السنية", subEn: "Dental Pharmacology", timeAr: "قبل يومين", timeEn: "2d ago", route: "review" }
  ];

  const PLAN_BLOCKS = [
    { id: "p1", done: true, durAr: "25 د", durEn: "25m", subAr: "تشريح الفم", subEn: "Oral Anatomy", titleAr: "إكمال شيت 08 · بنية المينا", titleEn: "Finish Sheet 08 · Enamel Structure" },
    { id: "p2", done: false, durAr: "15 د", durEn: "15m", subAr: "الأمراض الفموية", subEn: "Oral Pathology", titleAr: "مراجعة 5 أسئلة مستحقة في الأكياس السنية", titleEn: "Review 5 due questions · Odontogenic Cysts" },
    { id: "p3", done: false, durAr: "25 د", durEn: "25m", subAr: "الأدوية السنية", subEn: "Dental Pharmacology", titleAr: "قراءة شيت 05 · المخدرات الموضعية", titleEn: "Study Sheet 05 · Local Anesthetics" }
  ];

  const REVIEW_ITEMS = [
    { tone: "emerald", subAr: "الأمراض الفموية", subEn: "Oral Pathology", ar: "الفرق النسيجي بين الكيس الجذري (Radicular) والتاجي (Dentigerous)", en: "Histological distinction: Radicular vs. Dentigerous cyst", tagAr: "خطأ متكرر", tagEn: "Repeated miss" },
    { tone: "amber", subAr: "الأدوية السنية", subEn: "Dental Pharmacology", ar: "الجرعة القصوى لليدوكائين مع الإبينفرين 1:100,000", en: "Max safe dose of Lidocaine with 1:100,000 Epinephrine", tagAr: "مستحق اليوم", tagEn: "Due today" },
    { tone: "cobalt", subAr: "تشريح الفم", subEn: "Oral Anatomy", ar: "مرحلة التمعدن في تكوين المينا (Maturation Stage)", en: "Mineralization events during Enamel Maturation Stage", tagAr: "يحتاج تثبيتًا", tagEn: "Reinforce" }
  ];

  const COPY = {
    ar: {
      brand: "Lock-in",
      groupStudy: "الدراسة",
      groupPersonal: "مساحتي",
      navHome: "الرئيسية",
      navMaterials: "المواد",
      navPlan: "خطتي",
      navQuestions: "الأسئلة",
      navReview: "المراجعة",
      navProgress: "التقدم",
      navLockin: "وضع التركيز",
      navStore: "المتجر",
      navWallet: "محفظتي",
      navCommunity: "المجتمع",
      navSettings: "الإعدادات",
      navMore: "المزيد",
      greetingActive: "مساء الخير، رامي",
      greetingNew: "أهلًا بك في Lock-in",
      studentRole: "طب وجراحة الفم والأسنان · السنة 2",
      resumeLabel: "آخر شيت مفتوح",
      resumeBtn: "متابعة الشيت",
      pageOf: (p, t) => `صفحة ${p} من ${t}`,
      todaySummary: "ملخص اليوم",
      planCardTitle: "خطة اليوم · 3.0",
      planCardActive: (left) => `متبقي ${left} مهام اليوم (40 د)`,
      planCardNew: "أنشئ خطتك الدراسية في 30 ثانية",
      reviewCardTitle: "المراجعات المستحقة",
      reviewCardActive: "5 أسئلة جاهزة للمراجعة",
      reviewCardNew: "لا توجد مراجعات مستحقة بعد",
      recentSubjectsTitle: "المواد الأخيرة",
      viewAllMaterials: "كل المواد",
      recentActivityTitle: "النشاطات الأخيرة",
      starmoQuietActive: "ستارمو: 3 أسئلة في الأكياس السنية جاهزة للتثبيت قبل اختبار الأسبوع القادم.",
      starmoQuietNew: "ستارسي: افتح أول شيت من صفحة المواد وسنرتّب خطتك ومراجعاتك تلقائيًا.",
      starmoAction: "افتح المراجعة",
      starseaAction: "تصفح المواد",
      newHeroTitle: "ابدأ أول جلسة دراسية لك",
      newHeroBody: "تصفح موادك وافتح أول شيت، أو أنشئ خطة دراسية مرنة تناسب جدولك.",
      newHeroBtn: "تصفح المواد",
      newHeroBtn2: "إعداد خطتي",
      materialsHubTabs: ["المواد", "مساحة الورق", "ملخصاتي"],
      reviewHubTabs: ["مركز المراجعة", "المحفوظات"],
      progressHubTabs: ["نظرة عامة", "التحليل", "الإنجازات"],
      allSubjectsSub: "اختر مادة للوصول إلى جميع شيتاتها وملخصاتها",
      openSubject: "عرض الشيتات",
      backToMaterials: "العودة لكل المواد",
      sheetsCount: (d, t) => `${d} من ${t} شيت`,
      planPageSub: "جدولك اليومي المرن ضمن Study Plan 3.0",
      questionsPageSub: "بنك الأسئلة التدريبية مصنّف حسب المادة",
      startQuiz: "بدء تدريب (10 أسئلة)",
      reviewPageSub: "أخطاؤك السابقة والمراجعات المستحقة بالتكرار المتباعد",
      startDailyReview: "بدء المراجعة اليومية",
      progressPageSub: "المستوى، نقاط الخبرة XP، السلسلة اليومية، وتحليل الأداء",
      level: "المستوى",
      streak: "السلسلة اليومية",
      completed: "الشيتات المكتملة",
      accuracy: "متوسط الدقة",
      activeMode: "طالب نشط",
      newMode: "طالب جديد",
      collapseSidebar: "طي الشريط الجانبي"
    },
    en: {
      brand: "Lock-in",
      groupStudy: "Study",
      groupPersonal: "Personal",
      navHome: "Home",
      navMaterials: "Materials",
      navPlan: "Study Plan",
      navQuestions: "Questions",
      navReview: "Review",
      navProgress: "Progress",
      navLockin: "Lock-in Mode",
      navStore: "Store",
      navWallet: "My Wallet",
      navCommunity: "Community",
      navSettings: "Settings",
      navMore: "More",
      greetingActive: "Good evening, Rami",
      greetingNew: "Welcome to Lock-in",
      studentRole: "Dental Medicine · Year 2",
      resumeLabel: "Last opened sheet",
      resumeBtn: "Resume Sheet",
      pageOf: (p, t) => `Page ${p} of ${t}`,
      todaySummary: "Today at a glance",
      planCardTitle: "Today's Plan · 3.0",
      planCardActive: (left) => `${left} blocks remaining (40m)`,
      planCardNew: "Build your study plan in 30 seconds",
      reviewCardTitle: "Due Reviews",
      reviewCardActive: "5 items ready for recall",
      reviewCardNew: "No spaced reviews due yet",
      recentSubjectsTitle: "Recent Subjects",
      viewAllMaterials: "All Materials",
      recentActivityTitle: "Recent Activity",
      starmoQuietActive: "Starmo: 3 Odontogenic Cysts questions are ready to lock in before next week's quiz.",
      starmoQuietNew: "Starsea: Open your first sheet from Materials and your plan & reviews will organize automatically.",
      starmoAction: "Open Review",
      starseaAction: "Browse Materials",
      newHeroTitle: "Start your first study session",
      newHeroBody: "Browse your subjects to open your first sheet, or set up a calm daily study plan.",
      newHeroBtn: "Browse Materials",
      newHeroBtn2: "Set up Study Plan",
      materialsHubTabs: ["Subjects", "Paper Workspace", "My Summaries"],
      reviewHubTabs: ["Review Center", "Bookmarks"],
      progressHubTabs: ["Overview", "Analysis", "Achievements"],
      allSubjectsSub: "Select any subject to open its sheets and summaries",
      openSubject: "View sheets",
      backToMaterials: "Back to all subjects",
      sheetsCount: (d, t) => `${d} of ${t} sheets`,
      planPageSub: "Your adaptive daily rhythm powered by Study Plan 3.0",
      questionsPageSub: "Clinical & academic question bank organized by subject",
      startQuiz: "Start 10-question drill",
      reviewPageSub: "Missed questions and spaced-repetition items due today",
      startDailyReview: "Start Daily Review",
      progressPageSub: "Level, XP, study streak, and subject mastery analytics",
      level: "Level",
      streak: "Daily Streak",
      completed: "Completed Sheets",
      accuracy: "Avg. Accuracy",
      activeMode: "Active",
      newMode: "New",
      collapseSidebar: "Collapse sidebar"
    }
  };

  function getUrlState() {
    const p = new URLSearchParams(window.location.search);
    const validPages = ["home", "materials", "study-plan", "questions", "review", "progress"];
    return {
      page: validPages.includes(p.get("page")) ? p.get("page") : "home",
      lang: p.get("lang") === "en" ? "en" : "ar",
      theme: ["night", "day", "dawn", "sunset"].includes(p.get("theme")) ? p.get("theme") : "night",
      mode: p.get("mode") === "new" ? "new" : "active",
      capture: p.get("capture") === "1"
    };
  }

  return { ICONS, SUBJECTS, RECENT_ACTIVITY, PLAN_BLOCKS, REVIEW_ITEMS, COPY, getUrlState };
})();
