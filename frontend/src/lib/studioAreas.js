import { AUTOMATION_CAPABILITIES, hasOperationalCapability } from "./authz.js";
import { normalizeSearchText } from "./globalSearch.js";

/**
 * Creator Studio areas: [key, label, capability, icon, group]. Shared by the
 * Studio navigation and by global search, which offers these destinations
 * while an operator is working in the Studio. The server still authorizes
 * every request behind them; the capability only decides what is offered.
 */
export const STUDIO_AREAS = [
  ["overview", "Overview", "overview.view", "home", "Workspace"],
  ["analytics", "Analytics", "analytics.view", "analytics", "Workspace"],
  ["users", "Students", "users.view", "user", "Students"],
  ["purchases", "Payments", "payments.view", "coins", "Students"],
  ...(import.meta.env?.VITE_WALLET_PILOT === "true" ? [["wallet-finance", (import.meta.env?.VITE_WALLET_LIVE === "true" ? "Financial center" : "Financial center (pilot)"), "payments.view", "coins", "Students"]] : []),
  ["subscriptions", "Subscriptions", "subscriptions.view", "layers", "Students"],
  ["codes", "Lock-in Codes", "subscriptions.view", "sparkles", "Students"],
  ["free-access", "Free Access Management", "subscriptions.view", "sparkles", "Students"],
  ["content", "Content", "content.view", "file", "Library"],
  ["public-site", "Public Website", "content.manage", "globe", "Library"],
  ["automation", "Automation", "content.view", "sparkles", "Library"],
  ["quality", "Content readiness", "content.view", "check", "Library"],
  ["questions", "Questions", "assessments.view", "file-question", "Library"],
  ["written", "Written Questions", "assessments.view", "file-question", "Library"],
  ["study-plan", "Study Plan 3.0", "study_plan.view", "calendar", "Library"],
  ["knowledge-graph", "Knowledge Graph", "content.view", "layers", "Library"],
  ["content-quality", "Content Quality", "content.view", "check", "Library"],
  ["decision-engine", "Decision Engine", "content.view", "sparkles", "Library"],
  ["ai-management", "AI Management", "content.view", "sparkles", "Library"],
  ["notifications", "Notifications", "notifications.view", "bell", "Engagement"],
  ["feedback", "Suggestions", "moderation.view", "messages", "Engagement"],
  ["reports", "Moderation", "moderation.view", "messages", "Engagement"],
  ["roles", "Role permissions", "operational_roles.manage", "user", "Platform"],
  ["audit", "Activity", "audit.view", "activity", "Platform"],
  ["exports", "Exports", "reports.export", "file", "Platform"],
  ["system", "System", "system_health.view", "activity", "Platform"],
  ["settings", "Settings", "configuration.view", "settings", "Platform"]
];

export function canOpenStudioArea(session, area, capability) {
  return area === "automation"
    ? AUTOMATION_CAPABILITIES.some((code) => hasOperationalCapability(session, code))
    : hasOperationalCapability(session, capability);
}

/** A single entry to the first area the operator can actually open. */
export function adminEntryPath(session) {
  const area = STUDIO_AREAS.find(([key, , capability]) => canOpenStudioArea(session, key, capability));
  return area ? `/operations/admin/${area[0]}` : null;
}

/** Sidebar group order. */
export const STUDIO_GROUPS = ["Workspace", "Students", "Library", "Engagement", "Platform"];

/** What a phone keeps in its bottom bar, in order, when the operator may open it. */
export const STUDIO_PRIMARY_AREAS = ["overview", "purchases", "content", "users"];

/** The Studio area a pathname points at, or "" outside the Studio. */
export function studioAreaFromPath(pathname) {
  const match = /^\/operations\/admin\/([^/?#]+)/.exec(String(pathname || ""));
  return match ? match[1] : "";
}

// Words an operator types for an area that are not its label.
const AREA_ALIASES = {
  "public-site": "seo pricing faq marketing publish موقع عام",
  purchases: "payments approvals recharge libyana pending",
  subscriptions: "plans trials expired renewals",
  codes: "lockin codes discount coupon voucher promo 25 50 75 free subscription",
  users: "students accounts people",
  content: "sheets pdf subjects library summaries active study",
  automation: "bulk pdf upload drafts ai question generation import workflow antigravity",
  questions: "question bank import json",
  written: "written questions complete enumerate explain rubric AI prompt أسئلة كتابية أكمل عدد علل",
  "study-plan": "study plan v3 rollout shadow rescue difficulty scheduler assistant خطة الدراسة",
  "knowledge-graph": "canonical concept prerequisite alias anchor merge cycle الرسم المعرفي مفاهيم",
  "content-quality": "quarantine defective question flag outbox dead letter backfill جودة المحتوى عزل",
  "decision-engine": "decision engine smart recovery personal bundle flags dag starmo محرك القرارات تعويض",
  "ai-management": "google ai gemini gemma quota rpm tpm rpd kill switch gateway الذكاء الاصطناعي الحصص",
  audit: "activity log history",
  reports: "moderation reports",
  system: "health status"
};

export function isStudioRoute(pathname) {
  return pathname === "/operations" || String(pathname || "").startsWith("/operations/");
}

/**
 * Studio destinations matching a query: areas the session may open, subjects
 * already loaded for the content area, and a student-directory search.
 *
 * @param {string} query
 * @param {unknown} operationsSession
 * @param {Array<{ id: string, title: string, college_title?: string, academic_year_title?: string }>} [subjects]
 */
export function studioSearchResults(query, operationsSession, subjects = []) {
  const needle = normalizeSearchText(query);
  if (!needle) return [];
  const results = [];
  for (const [key, label, capability] of STUDIO_AREAS) {
    if (!canOpenStudioArea(operationsSession, key, capability)) continue;
    const haystack = normalizeSearchText(`${label} ${AREA_ALIASES[key] || ""}`);
    if (haystack.includes(needle)) {
      results.push({ type: "studio", title: label, subtitle: "Creator Studio", destination: `/operations/admin/${key}` });
    }
  }
  if (hasOperationalCapability(operationsSession, "content.view")) {
    for (const subject of subjects) {
      if (!normalizeSearchText(subject.title).includes(needle)) continue;
      results.push({
        type: "studio-subject",
        title: subject.title,
        subtitle: [subject.college_title, subject.academic_year_title].filter(Boolean).join(" · "),
        destination: `/operations/admin/content?subject=${encodeURIComponent(subject.id)}`
      });
      if (results.length >= 8) break;
    }
  }
  if (hasOperationalCapability(operationsSession, "users.view") && needle.length >= 2) {
    results.push({ type: "studio-student", title: `Find student “${query.trim()}”`, subtitle: "Students", destination: `/operations/admin/users?q=${encodeURIComponent(query.trim())}` });
  }
  return results;
}
