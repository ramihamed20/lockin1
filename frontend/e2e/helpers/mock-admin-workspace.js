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
    if (pathname.endsWith("/auth/session")) return json({ user: { ...STUDENT, roles: ["student", "administrator"], is_email_verified: true, preferred_language: locale } });
    if (pathname.endsWith("/auth/csrf")) return json({ csrf_token: "synthetic-csrf" });
    if (pathname.endsWith("/operations/session")) return json({ roles: ["administrator"], capabilities: [...STUDIO_AREAS.map((area) => area[2]), "users.manage", "configuration.manage", "notifications.manage", "content.manage", "assessments.manage"], dashboards: ["overview"], timezone: "UTC" });
    if (pathname.endsWith("/analytics/dashboard")) return json(ANALYTICS);
    if (pathname.endsWith("/analytics/scope")) return json({ scope: { level: "overall" }, options: { universities: [], specialties: [], years: [] }, metrics: {}, breakdown: { level: "university", rows: [] } });
    if (pathname.endsWith("/dashboards/overview")) return json({ queues: {}, recent_events: [] });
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
    if (pathname.endsWith("/intelligence/readiness")) return json({
      generated_at: "2026-10-01T12:00:00Z",
      summary: { subjects_count: 1, published_sheets: 1, draft_sheets: 0, total_published_pages: 20, translation_coverage_pct: 60, companion_coverage_pct: 40, active_study_full_sheets: 1, active_study_coverage_pct: 100 },
      question_quality: { total_published: 30, difficulty: { easy: 10, medium: 12, hard: 8 }, missing_explanation: 1, unlinked_source_page: 2, duplicate_prompts: 0, verified_review_links: 5, total_review_items: 6 },
      struggle_signals: { subjects: [{ subject_label_snapshot: "Conservative", active_items: 3, total_mistakes: 12, learners: 4 }], sources: [{ source_label_snapshot: "Operative Intro", subject_label_snapshot: "Conservative", mistakes: 8, learners: 3 }] },
      ecosystem: { focus_sessions: 42, learning_progress_records: 35, quiz_attempts: 28, active_study_runs: 19, review_items_active: 6, review_items_mastered: 14, weekly_recall_completed: 9 },
      recommendations: [{ code: "missing_explanations", severity: "warning", count: 1, title_en: "1 published question missing explanation", title_ar: "سؤال واحد بدون شرح", detail_en: "Add clear explanations.", detail_ar: "أضف شرحاً واضحاً.", action_url: "/operations/admin/questions" }],
      sheets: [{ sheet_id: ID, title: "Synthetic sheet", workflow_status: "published", subject_id: ID, subject_title: "Conservative", cohort_label: "Benghazi Year 2", page_count: 20, has_lockin_edition: false, translated_pages: 12, translation_pct: 60, companion_cards: 8, companion_drafts: 0, companion_pct: 40, active_study_enabled: true, active_study_levels_ready: 3, published_questions: 30, readiness_score: 76, gaps: ["incomplete_translation"] }],
      sheets_total: 1
    });
    if (pathname.endsWith("/page-coverage")) return json({ available: true, published_scope: true, different_draft: false, page_count: 2, eligible_pages: 2, excluded_start_pages: 0, excluded_end_pages: 0, exclusions_configured: true, exclusions_valid: true, published_companion_total: 2, companion_drafts: 0, general_companion_cards: 0, out_of_range_companion_cards: 0, published_question_total: 4, coverage: { companion: 1, translation: 1, active_study: { easy: 2, medium: 2, hard: 2 } }, bank_status: { easy: { status: "ready", page_mapping: "matched_file", checkpoint_total: 30, final_total: 50 }, medium: { status: "ready", page_mapping: "matched_file", checkpoint_total: 30, final_total: 50 }, hard: { status: "ready", page_mapping: "matched_file", checkpoint_total: 30, final_total: 50 } }, pages: [{ page: 1, eligible: true, active_study: { easy: 15, medium: 15, hard: 15 }, published_companion: 2, translated: true, published_question_page_claims: { easy: 1, medium: 1, hard: 0 } }, { page: 2, eligible: true, active_study: { easy: 15, medium: 15, hard: 15 }, published_companion: 0, translated: false, published_question_page_claims: { easy: 0, medium: 0, hard: 0 } }] });
    if (pathname.endsWith("/lofi-scenes")) return json({ scenes: [], max_scenes: 12, min_seconds: 2, max_seconds: 300, max_bytes: 50 * 1024 * 1024, recommended: { width: 1920, height: 1080, alternative: "1280×720" } });
    return json({ count: 0, results: [], plans: [], editions: [] });
  });
  return writes;
}

