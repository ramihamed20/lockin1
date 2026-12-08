import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

test.use({ serviceWorkers: "block" });

const SCREENSHOT_DIR =
  process.env.LOCKIN_INTEGRATION_SCREENSHOT_DIR || "../docs/intelligence-integration-screenshots";
mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function mountContextualStudentMocks(page, { locale = "en" } = {}) {
  let recs = [
    {
      id: "rec-enamel-1",
      concept_id: "33333333-3333-4333-8333-333333333333",
      concept_key: "dent.anatomy.enamel_structure",
      concept_title_en: "Enamel Structure",
      concept_title_ar: "تركيب المينا",
      intervention_type: "prerequisite_recovery",
      status: "proposed",
      priority_score: 0.88,
      reason_codes: ["repeated_mistake"],
      title_en: "Review Enamel Structure & Amelogenesis",
      title_ar: "راجع تركيب المينا وتكوينها",
      payload: { estimated_minutes: 12 },
    },
  ];

  await page.addInitScript((lang) => {
    localStorage.setItem("lock-in.locale", lang);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    document.cookie = "csrftoken=test-csrf; path=/";
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname.endsWith("/auth/session")) {
      return json({
        user: {
          id: "00000000-0000-4000-8000-000000000501",
          full_name: locale === "ar" ? "سارة الفيتوري" : "Sara Al-Fitouri",
          email: "sara.intel@example.test",
          roles: ["student"],
          is_email_verified: true,
          cohort: {
            code: "tripoli-dent-y2",
            name_en: "Tripoli Dentistry Y2",
            name_ar: "طب أسنان طرابلس - سنة 2",
          },
          accepted_policy_version: POLICY_VERSION,
        },
        authenticated: true,
        policy: { required_version: POLICY_VERSION, accepted: true },
      });
    }
    if (pathname.endsWith("/entitlements/me") || pathname.endsWith("/subscriptions/me")) {
      return fulfillAccessContract(route, { full: true });
    }
    if (pathname.endsWith("/intelligence/recommendations")) {
      return json({
        enabled: true,
        personalization_enabled: true,
        has_active_subscription: true,
        subscription_tier: "full",
        scoped: false,
        scope_fallback: false,
        items: recs,
      });
    }
    if (pathname.includes("/intelligence/recommendations/") && pathname.endsWith("/respond")) {
      recs = [];
      return json({ id: "rec-enamel-1", status: "dismissed" });
    }
    if (pathname.endsWith("/intelligence/personal-bundles") && req.method() === "POST") {
      return json({ id: "bundle-enamel-1" }, 201);
    }
    if (pathname.endsWith("/intelligence/personal-bundles/bundle-enamel-1")) {
      return json({
        id: "bundle-enamel-1",
        title_en: "Recovery Bundle: Enamel Structure",
        title_ar: "حزمة التعويض: تركيب المينا",
        status: "active",
        tier: 0,
        items: [],
      });
    }
    if (pathname.endsWith("/progress/summary")) {
      return json({ completed_count: 4, bookmark_count: 2 });
    }
    if (pathname.endsWith("/motivation/xp")) {
      return json({ level: 3, total_points: 420, level_progress: 120, level_target: 200, transaction_count: 14 });
    }
    if (pathname.endsWith("/motivation/streak")) {
      return json({ current_days: 5, longest_days: 9, policy: { grace_days: 1 } });
    }
    if (pathname.endsWith("/review/bank")) {
      return json({ due_count: 2, active_count: 3, mastered_this_week: 1, subjects: [], results: [] });
    }
    if (pathname.endsWith("/review/daily")) {
      return json({ due_count: 2, seconds_per_question: 30, results: [] });
    }
    if (pathname.endsWith("/review/weekly")) {
      return json({ available: false, eligible_count: 0 });
    }
    if (pathname.endsWith("/content/catalog")) {
      return json({ subjects: [], materials: [] });
    }
    return json({});
  });
}

test("Contextual Intelligence Strip renders across Home, Review, and Progress (EN desktop) with explain & dismiss sync", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await mountContextualStudentMocks(page, { locale: "en" });

  await page.goto("/#/progress");
  await expect(page.getByTestId("contextual-intelligence-progress")).toBeVisible();
  await expect(page.getByTestId("contextual-intelligence-progress")).toContainText("Enamel Structure");
  await page.getByTestId("contextual-intelligence-progress").getByRole("button", { name: "Why?" }).click();
  await expect(page.getByTestId("ci-explain-rec-enamel-1")).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/01_progress_contextual_en_desktop.png`, fullPage: true });

  await page.goto("/#/questions");
  await expect(page.getByTestId("contextual-intelligence-questions")).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/02_questions_contextual_en_desktop.png`, fullPage: true });

  await page.getByTestId("contextual-intelligence-questions").getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("contextual-intelligence-questions")).toHaveCount(0);
});

test("Contextual Intelligence Strip Arabic RTL mobile 390px: zero horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountContextualStudentMocks(page, { locale: "ar" });

  await page.goto("/#/progress");
  await expect(page.getByTestId("contextual-intelligence-progress")).toBeVisible();
  await expect(page.getByTestId("contextual-intelligence-progress")).toContainText("ستارمو وستارسي");
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/03_progress_contextual_ar_mobile.png`, fullPage: true });
});

test("Admin 3.0 Knowledge Graph companion card coverage & Decision Engine backfill dry-run", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await mockAdmin(page, { locale: "en" });

  await page.route("**/api/v1/operations/admin/knowledge/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname.endsWith("/coverage")) {
      return json({
        question_bank: { total_questions: 100, approved_mapped: 78, draft_mapped: 12, unmapped: 10, coverage_pct: 78.0 },
        sheets_summary: { total_sheets: 20, mapped_sheets: 17, unmapped_sheets_count: 3, coverage_pct: 85.0 },
        companion_cards: { total_cards: 40, approved_mapped: 30, draft_mapped: 5, unmapped: 5, coverage_pct: 75.0 },
        by_subject: [],
        by_sheet: [],
        unmapped_questions: [],
        unmapped_sheets: [],
        unmapped_companion_cards: [],
      });
    }
    return json({ items: [] });
  });

  await page.route("**/api/v1/operations/admin/intelligence/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (pathname.endsWith("/p2-analytics")) {
      return json({
        flags: {
          intelligence_core: { phase: "P1", raw: true, effective: true, parents: [], blocked_by: [] },
          smart_recovery_v1: { phase: "P2", raw: true, effective: true, parents: ["intelligence_core"], blocked_by: [] },
        },
        decision_engine: { decisions_total: 42, interventions_total: 18, verified_interventions_count: 7, average_effectiveness_delta: 0.21, escalated_to_quality_count: 1 },
        decision_queue: { pending: 2, processing: 0, oldest_pending_lag_seconds: 1.4 },
        personal_bundles: { bundles_total: 11, shared_cache_hits: 4 },
        outbox: { recent_throughput_events_per_sec: 12.5, counts: { pending: 0 }, oldest_pending_lag_seconds: 0.2, suppression_ledger_health: { healthy: true } },
        mapping_coverage: { question_bank: { coverage_pct: 78.0 } },
        backfill_cursors: [
          { source_name: "assessments", status: "completed", total_scanned: 120, total_emitted: 120, total_duplicates: 0 },
          { source_name: "written_exams", status: "idle", total_scanned: 30, total_emitted: 30, total_duplicates: 0 },
        ],
        supported_backfill_sources: ["questions", "question_retries", "assessments", "active_study", "learn_from_others", "review", "written", "written_exams", "explain_attempts", "focus_sessions"],
        ai_spend_microdollars: 0,
      });
    }
    if (pathname.endsWith("/backfill/dry-run")) {
      return json({
        enabled: true,
        dry_run: true,
        totals: { scanned: 150, emitted: 12, duplicates: 138, skipped_suppressed: 0, skipped_unversioned: 0 },
      });
    }
    return json({ items: [] });
  });

  await page.goto("/#/operations/admin/knowledge-graph");
  await expect(page.getByTestId("kg-mapping-coverage")).toContainText("Companion Cards:");
  await expect(page.getByTestId("kg-mapping-coverage")).toContainText("75%");
  await page.screenshot({ path: `${SCREENSHOT_DIR}/04_admin_knowledge_graph_coverage.png`, fullPage: true });

  await page.goto("/#/operations/admin/decision-engine");
  await expect(page.getByTestId("admin-backfill-management")).toBeVisible();
  await page.getByTestId("backfill-dry-run-btn").click();
  await expect(page.getByTestId("backfill-dry-run-summary")).toContainText("150");
  await page.screenshot({ path: `${SCREENSHOT_DIR}/05_admin_decision_engine_backfill.png`, fullPage: true });
});
