/** @type {Array<[string, string, string[]]>} */
export const departments = [
  ["Workspace", "مساحة العمل", ["overview", "analytics"]],
  ["Learning", "التعلّم", ["automation", "content", "questions", "written", "study-plan", "knowledge-graph", "content-quality", "decision-engine", "ai-management", "quality", "public-site"]],
  ["Students & finance", "الطلبة والمالية", ["users", "purchases", "wallet-finance", "subscriptions", "codes", "free-access"]],
  ["Communication", "التواصل", ["notifications", "feedback", "reports"]],
  ["System & security", "النظام والأمان", ["system", "roles", "audit", "settings", "exports"]]
];

export const titles = {
  "public-site": ["Public Website", "الموقع العام"],
  overview: ["Command Center", "مركز القيادة"], analytics: ["Analytics", "التحليلات"],
  automation: ["AI Automation", "أتمتة المحتوى"], content: ["Content Studio", "استوديو المحتوى"],
  questions: ["Assessment Studio", "استوديو التقييم"], written: ["Written Questions", "الأسئلة الكتابية"],
  "study-plan": ["Study Plan 3.0", "خطة الدراسة 3.0"],
  "knowledge-graph": ["Knowledge Graph", "الرسم المعرفي"],
  "content-quality": ["Content Quality & Outbox", "جودة المحتوى والطابور"],
  "decision-engine": ["Decision Engine (P2)", "محرك القرارات (P2)"],
  "ai-management": ["AI Management (Google AI)", "إدارة الذكاء الاصطناعي"],
  quality: ["Content Readiness", "جاهزية المحتوى"],
  users: ["Student Management", "إدارة الطلبة"], purchases: ["Payments", "المدفوعات"],
  "wallet-finance": import.meta.env?.VITE_WALLET_LIVE === "true" ? ["Financial center", "المركز المالي"] : ["Financial center (pilot)", "المركز المالي التجريبي"],
  subscriptions: ["Subscriptions & plans", "الاشتراكات والباقات"],
  codes: ["Lock-in Codes", "رموز لوك إن"],
  "free-access": ["Free Access Management", "إدارة الوصول المجاني"],
  notifications: ["Campaigns", "الحملات"],
  feedback: ["Suggestions & requests", "الاقتراحات والطلبات"], reports: ["Moderation", "البلاغات"],
  roles: ["Role permissions", "صلاحيات الأدوار"],
  system: ["Service health", "صحة الخدمات"], audit: ["Audit log", "سجل التدقيق"],
  settings: ["Platform settings", "إعدادات المنصة"], exports: ["Exports", "التقارير والتصدير"]
};
