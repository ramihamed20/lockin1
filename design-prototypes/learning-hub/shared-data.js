/**
 * Shared authentic Lock-in medical & dental dataset, 4 ergonomic themes,
 * bilingual AR/EN strings, Active vs New student states, and custom medical SVGs.
 * Zero external runtime dependencies — works completely offline in GitHub Actions Artifacts.
 */

window.LOCKIN_HUB = (() => {
  const ICONS = {
    tooth: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M7.2 4.5C5 4.5 3.5 6.4 3.5 9c0 2.6 1 4.2 1.7 6.3.6 1.8.8 4.2 2.2 4.2 1.4 0 1.8-2.4 2.8-4.2.5-.9 1.2-1.3 1.8-1.3s1.3.4 1.8 1.3c1 1.8 1.4 4.2 2.8 4.2 1.4 0 1.6-2.4 2.2-4.2.7-2.1 1.7-3.7 1.7-6.3 0-2.6-1.5-4.5-3.7-4.5-1.5 0-2.8.8-3.8 1.7-1-.9-2.3-1.7-3.8-1.7Z"/></svg>`,
    capsule: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>`,
    microscope: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18h8"/><path d="M3 22h18"/><path d="M14 22a7 7 0 1 0 0-14h-1"/><path d="M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z"/><path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/></svg>`,
    heart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l1.5-3 2 6 1.5-3h5.27"/></svg>`,
    dna: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M2 15c6.667-6 13.333 0 20-6"/><path d="M9 22c1.798-1.998 2.518-3.995 2.807-5.993"/><path d="M15 2c-1.798 1.998-2.518 3.995-2.807 5.993"/><path d="m17 6-2.5-2.5"/><path d="m14 8-1-1"/><path d="m7 18 2.5 2.5"/><path d="m3.5 14.5.5.5"/><path d="m20 9 .5.5"/><path d="m6.5 12.5 1 1"/><path d="m16.5 10.5 1 1"/><path d="m10 16 1.5 1.5"/></svg>`,
    crown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18h16"/><path d="M5 14c0-5 3-9 7-9s7 4 7 9"/><path d="M8 14v-3a4 4 0 0 1 8 0v3"/><path d="M12 5V3"/></svg>`,
    book: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/></svg>`,
    home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
    layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2.5"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
    help: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 5 .5c0 2-2.5 2-2.5 4"/><circle cx="12" cy="17.2" r=".7" fill="currentColor"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.5-3.5"/></svg>`,
    play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.25a1 1 0 0 1 1.5-.86l10.5 6.75a1 1 0 0 1 0 1.72L9 19.61a1 1 0 0 1-1.5-.86V5.25Z"/></svg>`,
    chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>`,
    bookmark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    flame: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5Z"/></svg>`,
    arrowUpRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M7 7h10v10"/></svg>`,
    panel: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2.5"/><path d="M9 3v18"/></svg>`
  };

  const SUBJECTS = [
    {
      id: "oral-anatomy",
      code: "DEN-201",
      tone: "cobalt",
      icon: "tooth",
      ar: "تشريح الفم والأنسجة",
      en: "Oral Anatomy & Histology",
      termAr: "السنة الثانية · طب الأسنان",
      termEn: "Year 2 · Dentistry",
      completed: 9,
      total: 12,
      dueReviews: 4,
      lastStudiedAr: "منذ ساعتين",
      lastStudiedEn: "2h ago",
      sheets: [
        { id: "oa-08", num: "08", ar: "بنية المينا وتكوينها (Amelogenesis)", en: "Enamel Structure & Amelogenesis", page: 14, pages: 18, progress: 78, due: 2, active: true },
        { id: "oa-09", num: "09", ar: "العاج واللب السني (Dentin-Pulp)", en: "Dentin-Pulp Complex", page: 0, pages: 16, progress: 0, due: 0 },
        { id: "oa-07", num: "07", ar: "الرباط اللثوي والملاط", en: "Periodontal Ligament & Cementum", page: 15, pages: 15, progress: 100, due: 2 }
      ]
    },
    {
      id: "oral-pathology",
      code: "PAT-204",
      tone: "emerald",
      icon: "microscope",
      ar: "علم الأمراض الفموية",
      en: "Oral Pathology",
      termAr: "السنة الثانية · طب الأسنان",
      termEn: "Year 2 · Dentistry",
      completed: 7,
      total: 11,
      dueReviews: 5,
      lastStudiedAr: "أمس",
      lastStudiedEn: "Yesterday",
      sheets: [
        { id: "op-06", num: "06", ar: "الأكياس السنية (Odontogenic Cysts)", en: "Odontogenic Cysts & Tumors", page: 11, pages: 20, progress: 55, due: 3 },
        { id: "op-05", num: "05", ar: "الالتهاب الحاد والمزمن", en: "Acute & Chronic Inflammation", page: 14, pages: 14, progress: 100, due: 2 },
        { id: "op-07", num: "07", ar: "آفات الغشاء المخاطي الفموي", en: "Oral Mucosal Lesions", page: 0, pages: 18, progress: 0, due: 0 }
      ]
    },
    {
      id: "dental-pharmacology",
      code: "PHM-202",
      tone: "amber",
      icon: "capsule",
      ar: "علم الأدوية السنية",
      en: "Dental Pharmacology",
      termAr: "السنة الثانية · طب الأسنان",
      termEn: "Year 2 · Dentistry",
      completed: 5,
      total: 10,
      dueReviews: 3,
      lastStudiedAr: "قبل يومين",
      lastStudiedEn: "2d ago",
      sheets: [
        { id: "dp-05", num: "05", ar: "المخدرات الموضعية وحساب الجرعة", en: "Local Anesthetics & Dosages", page: 9, pages: 14, progress: 64, due: 3 },
        { id: "dp-06", num: "06", ar: "المضادات الحيوية في طب الأسنان", en: "Antibiotics in Dentistry", page: 0, pages: 16, progress: 0, due: 0 },
        { id: "dp-04", num: "04", ar: "المسكنات ومضادات الالتهاب NSAIDs", en: "Analgesics & NSAIDs", page: 12, pages: 12, progress: 100, due: 0 }
      ]
    },
    {
      id: "general-physiology",
      code: "PHY-103",
      tone: "rose",
      icon: "heart",
      ar: "علم وظائف الأعضاء",
      en: "General Physiology",
      termAr: "العلوم الطبية الأساسية",
      termEn: "Basic Medical Sciences",
      completed: 11,
      total: 14,
      dueReviews: 0,
      lastStudiedAr: "قبل 3 أيام",
      lastStudiedEn: "3d ago",
      sheets: [
        { id: "gp-11", num: "11", ar: "الدورة القلبية وتخطيط القلب ECG", en: "Cardiac Cycle & ECG Basics", page: 16, pages: 16, progress: 100, due: 0 },
        { id: "gp-12", num: "12", ar: "تنظيم ضغط الدم الكلوي", en: "Renal Blood Pressure Control", page: 4, pages: 15, progress: 27, due: 0 },
        { id: "gp-10", num: "10", ar: "انتقال السيال العصبي والمشابك", en: "Synaptic Transmission", page: 12, pages: 12, progress: 100, due: 0 }
      ]
    },
    {
      id: "prosthodontics",
      code: "PRS-205",
      tone: "violet",
      icon: "crown",
      ar: "الاستعاضة السنية",
      en: "Prosthodontics",
      termAr: "السنة الثانية · سريري تمهيدي",
      termEn: "Year 2 · Pre-Clinical",
      completed: 4,
      total: 9,
      dueReviews: 2,
      lastStudiedAr: "قبل 4 أيام",
      lastStudiedEn: "4d ago",
      sheets: [
        { id: "pr-04", num: "04", ar: "طبعات الفكين ومواد الطبع", en: "Impression Materials & Trays", page: 7, pages: 14, progress: 50, due: 2 },
        { id: "pr-05", num: "05", ar: "العلاقة المركزية والإطباق", en: "Centric Relation & Occlusion", page: 0, pages: 17, progress: 0, due: 0 },
        { id: "pr-03", num: "03", ar: "التحضير السني للتيجان", en: "Crown Preparation Principles", page: 13, pages: 13, progress: 100, due: 0 }
      ]
    },
    {
      id: "biochemistry",
      code: "BIO-104",
      tone: "teal",
      icon: "dna",
      ar: "الكيمياء الحيوية الطبية",
      en: "Medical Biochemistry",
      termAr: "العلوم الطبية الأساسية",
      termEn: "Basic Medical Sciences",
      completed: 6,
      total: 10,
      dueReviews: 0,
      lastStudiedAr: "الأسبوع الماضي",
      lastStudiedEn: "Last week",
      sheets: [
        { id: "bc-06", num: "06", ar: "تمثيل الكربوهيدرات ودورة كريبس", en: "Glycolysis & Krebs Cycle", page: 18, pages: 18, progress: 100, due: 0 },
        { id: "bc-07", num: "07", ar: "الإنزيمات والحركية الإنزيمية", en: "Enzymes & Michaelis-Menten", page: 3, pages: 14, progress: 21, due: 0 },
        { id: "bc-05", num: "05", ar: "الأحماض الأمينية وبنية البروتين", en: "Amino Acids & Protein Folding", page: 15, pages: 15, progress: 100, due: 0 }
      ]
    }
  ];

  const STUDY_PLAN_TODAY = [
    {
      id: "sp-1",
      type: "sheet",
      done: true,
      durationAr: "25 د",
      durationEn: "25m",
      subjectAr: "تشريح الفم والأنسجة",
      subjectEn: "Oral Anatomy",
      titleAr: "إكمال شيت 08 · بنية المينا",
      titleEn: "Finish Sheet 08 · Enamel Structure",
      metaAr: "صفحة 14 من 18",
      metaEn: "Page 14 of 18"
    },
    {
      id: "sp-2",
      type: "review",
      done: false,
      urgent: true,
      durationAr: "10 د",
      durationEn: "10m",
      subjectAr: "علم الأمراض الفموية",
      subjectEn: "Oral Pathology",
      titleAr: "استرجاع متباعد · 5 أسئلة مستحقة",
      titleEn: "Spaced Recall · 5 due questions",
      metaAr: "الأكياس السنية والالتهاب",
      metaEn: "Odontogenic Cysts & Inflammation"
    },
    {
      id: "sp-3",
      type: "sheet",
      done: false,
      durationAr: "30 د",
      durationEn: "30m",
      subjectAr: "علم الأدوية السنية",
      subjectEn: "Dental Pharmacology",
      titleAr: "مراجعة شيت 05 · المخدرات الموضعية",
      titleEn: "Study Sheet 05 · Local Anesthetics",
      metaAr: "مطلوب قبل امتحان الأسبوع القادم",
      metaEn: "Priority before next week's quiz"
    }
  ];

  const DUE_RECALL = [
    {
      id: "dr-1",
      subjectId: "oral-pathology",
      subjectAr: "الأمراض الفموية",
      subjectEn: "Oral Pathology",
      promptAr: "الفرق النسيجي بين الكيس الجذري (Radicular) والتاجي (Dentigerous)",
      promptEn: "Histological distinction: Radicular vs. Dentigerous cyst",
      reasonAr: "خطأ متكرر",
      reasonEn: "Repeated miss",
      tone: "emerald"
    },
    {
      id: "dr-2",
      subjectId: "dental-pharmacology",
      subjectAr: "الأدوية السنية",
      subjectEn: "Dental Pharmacology",
      promptAr: "الجرعة القصوى لليدوكائين مع الإبينفرين 1:100,000",
      promptEn: "Max safe dose of Lidocaine with 1:100,000 Epinephrine",
      reasonAr: "حان وقت الاسترجاع",
      reasonEn: "Due for recall",
      tone: "amber"
    },
    {
      id: "dr-3",
      subjectId: "oral-anatomy",
      subjectAr: "تشريح الفم",
      subjectEn: "Oral Anatomy",
      promptAr: "مرحلة التمعدن في تكوين المينا (Maturation Stage)",
      promptEn: "Mineralization events during Enamel Maturation Stage",
      reasonAr: "يحتاج تثبيتًا",
      reasonEn: "Needs reinforcement",
      tone: "cobalt"
    }
  ];

  const STARMO_SIGNAL = {
    active: {
      companion: "starmo",
      badgeAr: "إشارة ستارمو · خطة 3.0",
      badgeEn: "Starmo Cue · Plan 3.0",
      shortAr: "قبل بدء شيت 09، ثبّت 3 أسئلة مستحقة في الأكياس السنية (5 دقائق).",
      shortEn: "Before Sheet 09, lock in 3 due questions on Odontogenic Cysts (5 min).",
      detailAr: "لاحظنا انخفاض الاحتفاظ في موضوع الأكياس السنية بعد 4 أيام. جلسة استرجاع قصيرة الآن سترفع الجاهزية قبل اختبار الأسبوع القادم.",
      detailEn: "Retention on Odontogenic Cysts dipped after 4 days. A 5-minute recall burst now locks it in before next week's assessment.",
      ctaAr: "ابدأ حزمة التثبيت (5 د)",
      ctaEn: "Start 5m Recall Burst",
      secondaryAr: "تأجيل 24 ساعة",
      secondaryEn: "Snooze 24h"
    },
    newStudent: {
      companion: "starsea",
      badgeAr: "مرحبًا بك مع ستارسي",
      badgeEn: "Welcome with Starsea",
      shortAr: "اختر مادتك الأولى أو أنشئ خطة دراسية ذكية في 30 ثانية.",
      shortEn: "Pick your first subject or build a smart study plan in 30 seconds.",
      detailAr: "كل شيتاتك وأسئلتك ومراجعاتك المتباعدة ستنتظم هنا تلقائيًا بمجرد فتح أول شيت.",
      detailEn: "Your sheets, practice questions, and spaced reviews organize here automatically once you open your first sheet.",
      ctaAr: "إعداد خطة 3.0 السريعة",
      ctaEn: "Quick Plan 3.0 Setup",
      secondaryAr: "تصفح المكتبة بحرية",
      secondaryEn: "Browse freely"
    }
  };

  const SECONDARY_STATS = {
    active: {
      nameAr: "رامي حامد",
      nameEn: "Rami Hamed",
      roleAr: "طب وجراحة الفم والأسنان · السنة 2",
      roleEn: "Dental Medicine · Year 2",
      initialsAr: "رح",
      initialsEn: "RH",
      level: 12,
      xpCurrent: 1420,
      xpTarget: 1800,
      streak: 9,
      bestStreak: 16,
      completedSheets: 42,
      totalSheets: 66,
      savedCount: 18,
      dueTotal: 14,
      weeklyGoalDone: 4,
      weeklyGoalTotal: 5
    },
    newStudent: {
      nameAr: "سارة المنصوري",
      nameEn: "Sara Al-Mansouri",
      roleAr: "الطب البشري · السنة 2",
      roleEn: "Medicine · Year 2",
      initialsAr: "سم",
      initialsEn: "SM",
      level: 1,
      xpCurrent: 0,
      xpTarget: 200,
      streak: 0,
      bestStreak: 0,
      completedSheets: 0,
      totalSheets: 66,
      savedCount: 0,
      dueTotal: 0,
      weeklyGoalDone: 0,
      weeklyGoalTotal: 4
    }
  };

  const COPY = {
    ar: {
      brand: "Lock-in",
      hubTitle: "مركز التعلّم",
      navHub: "التعلّم",
      navLibrary: "المواد",
      navQuestions: "الأسئلة",
      navPlan: "الخطة 3.0",
      navReview: "المراجعة",
      navBookmarks: "المحفوظات",
      searchPlaceholder: "ابحث في الشيتات، المواد، أو الأسئلة...",
      resumeEyebrow: "استئناف الدراسة",
      resumeBtn: "متابعة الشيت",
      pageOf: (p, t) => `صفحة ${p} من ${t}`,
      minLeft: (m) => `متبقي ~${m} د`,
      subjectsTitle: "مكتبة المواد",
      subjectsSub: "ادخل مباشرة إلى الشيتات أو تصفح المادة",
      directSheets: "دخول مباشر للشيتات",
      openSheet: "فتح",
      allSubjects: "الكل",
      inProgress: "قيد الدراسة",
      hasDue: "مراجعة مستحقة",
      planTitle: "خطة اليوم · 3.0",
      planProgress: (d, t) => `${d} من ${t} مكتمل`,
      dueTitle: "المراجعات المستحقة",
      dueStart: "جلسة استرجاع",
      dueCount: (n) => `${n} مستحق`,
      sheetsCount: (c, t) => `${c}/${t} شيت`,
      newTitle: "ابدأ أول جلسة دراسية لك",
      newSub: "اختر مادة من مكتبتك أدناه لفتح أول شيت، وسيتولى Lock-in تنظيم خطتك ومراجعاتك تلقائيًا.",
      newPrimary: "افتح شيت 01 · تشريح الفم",
      newSecondary: "بناء خطة 3.0",
      newPlanEmptyTitle: "خطتك اليومية جاهزة للتفعيل",
      newPlanEmptyBody: "حدّد تاريخ امتحانك وساعاتك اليومية لتوليد جدول ذكي متوازن.",
      newRecallEmptyTitle: "لا توجد مراجعات متباعدة بعد",
      newRecallEmptyBody: "بعد حل أول مجموعة أسئلة، ستظهر نقاط المراجعة المستحقة هنا تلقائيًا.",
      statsTitle: "التقدم والـ XP (مساحة ثانوية)",
      statsNote: "نُقل الـ XP والمستوى والإحصائيات هنا لتبقى مساحة الدراسة مركّزة على المحتوى.",
      levelLabel: (l) => `المستوى ${l}`,
      streakLabel: (d) => `${d} يوم متتالي`,
      completedLabel: "شيت مكتمل",
      savedLabel: "محفوظ",
      openFullProgress: "فتح صفحة التقدم التفصيلية",
      starmoOpen: "توجيه ستارمو",
      starseaOpen: "دليل ستارسي",
      themeNight: "ليلي",
      themeDay: "نهاري",
      themeDawn: "فجر",
      themeSunset: "غروب",
      studentActive: "طالب نشط",
      studentNew: "طالب جديد",
      sheetToast: (title) => `جاري فتح الشيت في مساحة التركيز: ${title}`,
      reviewToast: "بدء جلسة الاسترجاع المتباعد (5 دقائق)",
      planToast: "فتح معالج Study Plan 3.0"
    },
    en: {
      brand: "Lock-in",
      hubTitle: "Learning Hub",
      navHub: "Hub",
      navLibrary: "Library",
      navQuestions: "QBank",
      navPlan: "Plan 3.0",
      navReview: "Recall",
      navBookmarks: "Saved",
      searchPlaceholder: "Search sheets, subjects, or concepts...",
      resumeEyebrow: "Resume Reading",
      resumeBtn: "Resume Sheet",
      pageOf: (p, t) => `Page ${p} of ${t}`,
      minLeft: (m) => `~${m}m left`,
      subjectsTitle: "Subject Library",
      subjectsSub: "Jump directly into sheets or open full subject",
      directSheets: "Direct sheet access",
      openSheet: "Open",
      allSubjects: "All",
      inProgress: "In Progress",
      hasDue: "Due Recall",
      planTitle: "Today's Plan · 3.0",
      planProgress: (d, t) => `${d} of ${t} done`,
      dueTitle: "Due for Recall",
      dueStart: "Start Recall",
      dueCount: (n) => `${n} due`,
      sheetsCount: (c, t) => `${c}/${t} sheets`,
      newTitle: "Start your first study session",
      newSub: "Pick any subject below to open your first sheet — Lock-in organizes your study plan and spaced recall automatically.",
      newPrimary: "Open Sheet 01 · Oral Anatomy",
      newSecondary: "Build Plan 3.0",
      newPlanEmptyTitle: "Your daily plan is ready to activate",
      newPlanEmptyBody: "Set your exam dates and daily pace to generate a balanced study rhythm.",
      newRecallEmptyTitle: "No spaced reviews due yet",
      newRecallEmptyBody: "Once you practice your first questions, due recall cues appear here automatically.",
      statsTitle: "Progress & XP (Secondary Space)",
      statsNote: "XP, levels, and detailed metrics live here so your study canvas stays focused on subjects and sheets.",
      levelLabel: (l) => `Level ${l}`,
      streakLabel: (d) => `${d}-day streak`,
      completedLabel: "Sheets done",
      savedLabel: "Saved",
      openFullProgress: "Open full Progress & Analytics",
      starmoOpen: "Starmo Cue",
      starseaOpen: "Starsea Guide",
      themeNight: "Night",
      themeDay: "Day",
      themeDawn: "Dawn",
      themeSunset: "Sunset",
      studentActive: "Active Student",
      studentNew: "New Student",
      sheetToast: (title) => `Opening sheet in Focus Reader: ${title}`,
      reviewToast: "Launching 5-minute Spaced Recall session",
      planToast: "Opening Study Plan 3.0 builder"
    }
  };

  function getUrlState() {
    const p = new URLSearchParams(window.location.search);
    return {
      lang: p.get("lang") === "en" ? "en" : "ar",
      theme: ["night", "day", "dawn", "sunset"].includes(p.get("theme")) ? p.get("theme") : "night",
      mode: p.get("mode") === "new" ? "new" : "active",
      capture: p.get("capture") === "1"
    };
  }

  return { ICONS, SUBJECTS, STUDY_PLAN_TODAY, DUE_RECALL, STARMO_SIGNAL, SECONDARY_STATS, COPY, getUrlState };
})();
