import { AUTOMATION_CAPABILITIES, hasOperationalCapability } from "../../lib/authz.js";
import { normalizeSearchText } from "../../lib/globalSearch.js";

/**
 * Lock-in Admin 3.0 — 10-Section Information Architecture.
 * Every legacy route (/purchases, /subscriptions, /notifications, /feedback,
 * /reports, /audit, /exports, /settings) resolves seamlessly into its parent
 * Admin 3.0 section and sub-tab while preserving strict server-aligned
 * capability checks.
 */
export const ADMIN3_SECTIONS = [
  {
    key: "overview",
    route: "/operations/admin/overview",
    groupKey: "groupCore",
    labelKey: "secOverview",
    descKey: "secOverviewDesc",
    legacyLabel: "Overview",
    icon: "home",
    capabilities: ["overview.view"],
    aliases: "command center dashboard home queues attention مركز القيادة الرئيسية المهام"
  },
  {
    key: "automation",
    route: "/operations/admin/automation",
    groupKey: "groupCore",
    labelKey: "secAutomation",
    descKey: "secAutomationDesc",
    legacyLabel: "Automation",
    icon: "sparkles",
    capabilities: AUTOMATION_CAPABILITIES,
    aliases: "ai antigravity jobs queue pdf references ocr ذكاء اصطناعي أتمتة مهام مراجع"
  },
  {
    key: "content",
    route: "/operations/admin/content",
    groupKey: "groupCurriculum",
    labelKey: "secContent",
    descKey: "secContentDesc",
    legacyLabel: "Content",
    icon: "file",
    capabilities: ["content.view"],
    aliases: "sheets pdf subjects translations companion active study lofi شيتات مواد ترجمة رفيق الدراسة"
  },
  {
    key: "questions",
    route: "/operations/admin/questions",
    groupKey: "groupCurriculum",
    labelKey: "secQuestions",
    descKey: "secQuestionsDesc",
    legacyLabel: "Questions",
    icon: "file-question",
    capabilities: ["assessments.view"],
    aliases: "assessment studio exams practice import json active study أسئلة امتحانات اختبارات"
  },
  {
    key: "intelligence",
    route: "/operations/admin/intelligence",
    groupKey: "groupCurriculum",
    labelKey: "secIntelligence",
    descKey: "secIntelligenceDesc",
    legacyLabel: "Quality & Intelligence",
    icon: "brain",
    capabilities: ["content.view", "analytics.view"],
    aliases: "quality readiness coverage difficulty gaps struggle review جودة جاهزية تغطية ذكاء تعليمي"
  },
  {
    key: "users",
    route: "/operations/admin/users",
    groupKey: "groupOperations",
    labelKey: "secUsers",
    descKey: "secUsersDesc",
    legacyLabel: "Students",
    icon: "user",
    capabilities: ["users.view"],
    aliases: "students accounts directory roles entitlements طلبة حسابات صلاحيات"
  },
  {
    key: "finance",
    route: "/operations/admin/finance",
    groupKey: "groupOperations",
    labelKey: "secFinance",
    descKey: "secFinanceDesc",
    legacyLabel: "Finance",
    icon: "coins",
    capabilities: ["payments.view", "subscriptions.view"],
    aliases: "payments purchases subscriptions plans pricing libyana recharge refunds مالية مدفوعات اشتراكات باقات ليبيانا"
  },
  {
    key: "communication",
    route: "/operations/admin/communication",
    groupKey: "groupOperations",
    labelKey: "secCommunication",
    descKey: "secCommunicationDesc",
    legacyLabel: "Communication",
    icon: "messages",
    capabilities: ["notifications.view", "moderation.view"],
    aliases: "notifications campaigns feedback suggestions subject requests reports moderation تواصل إشعارات حملات اقتراحات بلاغات"
  },
  {
    key: "analytics",
    route: "/operations/admin/analytics",
    groupKey: "groupPlatform",
    labelKey: "secAnalytics",
    descKey: "secAnalyticsDesc",
    legacyLabel: "Analytics",
    icon: "analytics",
    capabilities: ["analytics.view"],
    aliases: "metrics retention cohort university specialty revenue تحليلات إحصائيات احتفاظ"
  },
  {
    key: "system",
    route: "/operations/admin/system",
    groupKey: "groupPlatform",
    labelKey: "secSystem",
    descKey: "secSystemDesc",
    legacyLabel: "System & Security",
    icon: "settings",
    capabilities: ["system_health.view", "audit.view", "configuration.view", "reports.export"],
    aliases: "health server audit logs roles security settings exports نظام أمان تدقيق إعدادات تصدير"
  }
];

export const ADMIN3_GROUPS = ["groupCore", "groupCurriculum", "groupOperations", "groupPlatform"];

/** Maps any legacy /operations/admin/<slug> route to { sectionKey, subTab, legacyLabel }. */
export const ROUTE_TO_ADMIN3 = Object.freeze({
  overview: { sectionKey: "overview", subTab: "", legacyLabel: "Overview" },
  automation: { sectionKey: "automation", subTab: "pipeline", legacyLabel: "Automation" },
  content: { sectionKey: "content", subTab: "library", legacyLabel: "Content" },
  questions: { sectionKey: "questions", subTab: "banks", legacyLabel: "Questions" },
  intelligence: { sectionKey: "intelligence", subTab: "", legacyLabel: "Quality & Intelligence" },
  users: { sectionKey: "users", subTab: "", legacyLabel: "Students" },
  finance: { sectionKey: "finance", subTab: "payments", legacyLabel: "Finance" },
  purchases: { sectionKey: "finance", subTab: "payments", legacyLabel: "Payments" },
  subscriptions: { sectionKey: "finance", subTab: "subscriptions", legacyLabel: "Subscriptions" },
  communication: { sectionKey: "communication", subTab: "campaigns", legacyLabel: "Communication" },
  notifications: { sectionKey: "communication", subTab: "campaigns", legacyLabel: "Notifications" },
  feedback: { sectionKey: "communication", subTab: "suggestions", legacyLabel: "Suggestions" },
  reports: { sectionKey: "communication", subTab: "reports", legacyLabel: "Moderation" },
  analytics: { sectionKey: "analytics", subTab: "", legacyLabel: "Analytics" },
  system: { sectionKey: "system", subTab: "health", legacyLabel: "System" },
  audit: { sectionKey: "system", subTab: "audit", legacyLabel: "Activity" },
  exports: { sectionKey: "system", subTab: "exports", legacyLabel: "Exports" },
  settings: { sectionKey: "system", subTab: "config", legacyLabel: "Settings" }
});

export function canSeeAdmin3Section(operationsSession, section) {
  return section.capabilities.some((cap) => hasOperationalCapability(operationsSession, cap));
}

export function visibleAdmin3Sections(operationsSession) {
  return ADMIN3_SECTIONS.filter((section) => canSeeAdmin3Section(operationsSession, section));
}

export function resolveAdmin3Route(requestedArea, operationsSession) {
  const mapped = ROUTE_TO_ADMIN3[requestedArea];
  const visible = visibleAdmin3Sections(operationsSession);
  if (mapped) {
    const targetSection = visible.find((item) => item.key === mapped.sectionKey);
    if (targetSection) {
      return {
        section: targetSection,
        subTab: mapped.subTab,
        requestedArea,
        legacyLabel: mapped.legacyLabel
      };
    }
  }
  const fallback = visible[0] || ADMIN3_SECTIONS[0];
  return {
    section: fallback,
    subTab: ROUTE_TO_ADMIN3[fallback.key]?.subTab || "",
    requestedArea: fallback.key,
    legacyLabel: fallback.legacyLabel
  };
}

/**
 * Capability-filtered search for the Admin 3.0 Command Palette (Cmd/Ctrl+K).
 */
export function searchAdmin3Commands(query, operationsSession, subjects = [], tr = (k) => k) {
  const needle = normalizeSearchText(query);
  const items = [];
  const visible = visibleAdmin3Sections(operationsSession);

  for (const section of visible) {
    const label = tr(section.labelKey);
    const haystack = normalizeSearchText(`${label} ${section.legacyLabel} ${section.aliases}`);
    if (!needle || haystack.includes(needle)) {
      items.push({
        id: `sec:${section.key}`,
        type: "section",
        icon: section.icon,
        title: label,
        subtitle: tr(section.groupKey),
        to: section.route
      });
    }
  }

  // Direct sub-destinations for rapid 1-step access
  const quickLinks = [
    { id: "quick:purchases", cap: "payments.view", icon: "coins", title: tr("tabFinancePayments"), subtitle: tr("secFinance"), to: "/operations/admin/purchases", aliases: "payments approvals libyana recharge مدفوعات موافقات ليبيانا" },
    { id: "quick:subscriptions", cap: "subscriptions.view", icon: "layers", title: tr("tabFinanceSubscriptions"), subtitle: tr("secFinance"), to: "/operations/admin/subscriptions", aliases: "subscriptions plans trials اشتراكات باقات" },
    { id: "quick:audit", cap: "audit.view", icon: "activity", title: tr("tabSysAudit"), subtitle: tr("secSystem"), to: "/operations/admin/audit", aliases: "audit log history تدقيق سجل" },
    { id: "quick:exports", cap: "reports.export", icon: "file", title: tr("tabSysExports"), subtitle: tr("secSystem"), to: "/operations/admin/exports", aliases: "csv excel export reports تصدير تقارير" },
    { id: "quick:settings", cap: "configuration.view", icon: "settings", title: tr("tabSysConfig"), subtitle: tr("secSystem"), to: "/operations/admin/settings", aliases: "settings configuration إعدادات" }
  ];

  for (const link of quickLinks) {
    if (!hasOperationalCapability(operationsSession, link.cap)) continue;
    const haystack = normalizeSearchText(`${link.title} ${link.subtitle} ${link.aliases}`);
    if (needle && haystack.includes(needle)) {
      items.push({ id: link.id, type: "quick", icon: link.icon, title: link.title, subtitle: link.subtitle, to: link.to });
    }
  }

  if (needle && hasOperationalCapability(operationsSession, "content.view")) {
    let added = 0;
    for (const subject of subjects) {
      const hay = normalizeSearchText(`${subject.title} ${subject.college_title || ""} ${subject.academic_year_title || ""}`);
      if (!hay.includes(needle)) continue;
      items.push({
        id: `subj:${subject.id}`,
        type: "subject",
        icon: "book-open",
        title: subject.title,
        subtitle: [subject.college_title, subject.academic_year_title].filter(Boolean).join(" · ") || tr("secContent"),
        to: `/operations/admin/content?subject=${encodeURIComponent(subject.id)}`
      });
      added += 1;
      if (added >= 6) break;
    }
  }

  if (needle.length >= 2 && hasOperationalCapability(operationsSession, "users.view")) {
    items.push({
      id: "student-search",
      type: "student",
      icon: "user",
      title: `${tr("secUsers")}: “${query.trim()}”`,
      subtitle: tr("secUsers"),
      to: `/operations/admin/users?q=${encodeURIComponent(query.trim())}`
    });
  }

  return items;
}
