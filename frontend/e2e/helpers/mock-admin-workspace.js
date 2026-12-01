import { POLICY_VERSION } from "../../src/lib/policyContent.js";
import { STUDIO_AREAS } from "../../src/lib/studioAreas.js";
export const ID = "00000000-0000-4000-8000-000000000201";
export const STUDENT = { id: ID, full_name: "Synthetic Student", email: "long.synthetic.student.address@example.test", status: "active", product_roles: ["student"], cohort: null, date_joined: "2026-10-01T12:00:00Z" };
const DETAIL = { ...STUDENT, email_verified: true, preferred_language: "ar", sessions: [], subscriptions: [], purchases: [], learning_activity: { focus_sessions: [], progress: [] }, assessments: { attempts: [], results: [] } };
const ANALYTICS = {
  period: { from: "2026-09-01", to: "2026-10-01" },
  users: { total: 1, new_week: 1, online_now: 0, seen_today: 0 },
  learning: { active_learners: 0, focus_sessions: 0, focus_sessions_today: 0, focus_seconds: 0, focus_activity: [], completion_rate: 0, material_completions: 0, quiz_attempts: 0, exam_attempts: 0, average_score: null, pass_rate: null, most_used_materials: [], most_active_subjects: [] },
  creators: { content_awaiting_review: 0 }, operations: { failed_notification_deliveries: 0 },
  revenue: { net_minor: 0, paying_users: 0, gross_minor: 0, refund_total_minor: 0, average_order_minor: 0, failed_payments: 0 },
  subscriptions: { churn_rate: null, renewals: 0, active: 0, trial: 0, expired: 0, cancelled: 0, upcoming_expirations: 0 },
  manual_reviews: { pending: 0, approved: 0, rejected: 0 }
};

export async function mockAdmin(page, { locale = "en", detailGate = null, detailStatus = 200, listStatus = () => 200, actionGate = null } = {}) {
  const writes = [];
  await page.addInitScript((lang) => {
    localStorage.setItem("lock-in.locale", lang);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname.endsWith("/auth/session")) return json({ user: { ...STUDENT, roles: ["student", "administrator"], is_email_verified: true, policy_version: POLICY_VERSION, policy_accepted_at: "2026-11-01T12:00:00Z", preferred_language: locale } });
    if (pathname.endsWith("/auth/csrf")) return json({ csrf_token: "synthetic-csrf" });
    if (pathname.endsWith("/operations/session")) return json({ roles: ["administrator"], capabilities: [...STUDIO_AREAS.map((area) => area[2]), "users.manage", "configuration.manage", "notifications.manage", "content.manage", "assessments.manage"], dashboards: ["overview"], timezone: "UTC" });
    if (pathname.endsWith("/analytics/dashboard")) return json(ANALYTICS);
    if (pathname.endsWith("/analytics/scope")) return json({ scope: { level: "overall" }, options: { universities: [], specialties: [], years: [] }, metrics: {}, breakdown: { level: "university", rows: [] } });
    if (pathname.endsWith("/dashboards/overview")) return json({ queues: {}, recent_events: [] });
    if (pathname.endsWith("/operations/admin/roles")) return json({ operational_roles: [{ code: "support", name: "Support", capabilities: ["users.view"] }] });
    if (pathname.endsWith("/system-health")) return json({ status: "ok", components: [{ code: "database", status: "ok" }], checked_at: "2026-10-01T12:00:00Z" });
    if (pathname.endsWith("/configuration")) return json({ results: [{ key: "trial.enabled", name: "Trial availability", description: "Synthetic setting", value: true, value_type: "boolean", version: 1 }] });
    if (pathname.endsWith("/operations/users")) {
      const status = listStatus();
      return json(status === 200 ? { count: 1, results: [STUDENT] } : { error: { code: status === 403 ? "permission_denied" : "server_error", message: "Synthetic load failure" } }, status);
    }
    if (pathname.endsWith(`/users/${ID}/actions`)) {
      writes.push(route.request().postDataJSON());
      if (actionGate) await actionGate;
      return json({ user: DETAIL });
    }
    if (pathname.endsWith(`/users/${ID}`)) {
      if (detailGate) await detailGate;
      return json(detailStatus === 200 ? DETAIL : { error: { code: "server_error", message: "Synthetic detail failure" } }, detailStatus);
    }
    if (pathname.endsWith("/automation/jobs")) return json({ count: 0, results: [], status_counts: {}, task_types: [] });
    if (pathname.endsWith("/operations/admin/public-site/")) {
      return json({ results: ["ar", "en"].map((language) => ({
        key: "home", language, label: language === "ar" ? "الرئيسية" : "Home"
      })), images: [] });
    }
    if (pathname.includes("/operations/admin/public-site/") && pathname.endsWith("/home")) {
      const language = pathname.split("/").at(-2);
      return json({
        key: "home", language, label: language === "ar" ? "الرئيسية" : "Home",
        preview_path: pathname + "/preview", visible: true, revision: 0, has_draft: false,
        draft: {
          heading: "Lock-in", lead: "Public website fixture", title: "Lock-in Libya",
          description: "Public website fixture", image: "", blocks: []
        }
      });
    }
    if (pathname.endsWith("/lofi-scenes")) return json({ scenes: [], max_scenes: 12, min_seconds: 2, max_seconds: 300, max_bytes: 50 * 1024 * 1024, recommended: { width: 1920, height: 1080, alternative: "1280×720" } });
    if (pathname.endsWith("/operations/admin/knowledge/concepts")) return json({ results: [], items: [] });
    if (pathname.endsWith("/operations/admin/knowledge/coverage")) {
      return json({
        question_bank: { total_questions: 10, approved_mapped: 4, draft_mapped: 2, unmapped: 4, coverage_pct: 40.0 },
        sheets_summary: { total_sheets: 3, mapped_sheets: 1, unmapped_sheets_count: 2, coverage_pct: 33.3 },
        by_subject: [{ academic_node_id: "node-1", title: "Physiology", slug: "physiology", total_questions: 10, approved_mapped: 4, draft_mapped: 2, unmapped: 4, coverage_pct: 40.0 }],
        by_sheet: [],
        unmapped_questions: [{ question_id: "q-1", question_version_id: "qv-1", academic_node_id: "node-1", academic_node_title: "Physiology", sheet_id: null, topic: "ECG", source_page: 4, prompt_preview: "Which wave represents ventricular depolarization?" }],
        unmapped_sheets: [],
      });
    }
    if (pathname.endsWith("/operations/admin/intelligence/overview")) {
      return json({
        flags: {
          intelligence_core: { raw: false, effective: false, parents: [], blocked_by: [] },
          content_quality_quarantine: { raw: false, effective: false, parents: ["intelligence_core"], blocked_by: ["intelligence_core"] },
          history_backfill: { raw: false, effective: false, parents: ["intelligence_core", "content_quality_quarantine"], blocked_by: ["intelligence_core", "content_quality_quarantine"] },
          knowledge_map: { raw: false, effective: false, parents: ["intelligence_core"], blocked_by: ["intelligence_core"] }
        },
        outbox: { pending: 0, processing: 0, done: 0, dead_letter: 0, oldest_pending_age_seconds: 0 },
        dead_letters: [],
        quality_summary: { open: 0, quarantined: 0, fixed: 0, dismissed: 0 },
        backfill_cursors: []
      });
    }
    if (pathname.endsWith("/operations/admin/intelligence/quality-flags")) return json({ items: [] });
    if (pathname.endsWith("/operations/admin/intelligence/issue-reports")) return json({ items: [] });
    return json({ count: 0, results: [], items: [], plans: [], editions: [] });
  });
  return writes;
}

