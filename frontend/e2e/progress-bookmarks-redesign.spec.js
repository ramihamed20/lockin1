import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

test.use({ serviceWorkers: "block" });

const SCREENSHOT_DIR = process.env.LOCKIN_REVIEW_SCREENSHOT_DIR || "";
if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function maybeShot(page, filename) {
  if (!SCREENSHOT_DIR) return;
  await page.waitForFunction(() => {
    const intro = document.getElementById("startup-intro");
    return !intro || getComputedStyle(intro).opacity === "0" || getComputedStyle(intro).display === "none";
  }, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/${filename}`, fullPage: true });
}

function makeCalendar() {
  const qualified_days = [
    "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-11", "2026-12-12",
    "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-19",
    "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-27",
    "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"
  ];
  return { timezone: "UTC", start: "2026-12-07", today: "2026-12-31", qualified_days };
}

async function mountRedesignMocks(page, { locale = "en", theme = "day", emptyBookmarks = false } = {}) {
  let bookmarksList = emptyBookmarks ? [] : [
    {
      id: "bm-1",
      catalog_material_slug: "oral-histology",
      catalog_material_title: locale === "ar" ? "أنسجة الفم" : "Oral Histology",
      catalog_sheet_slug: "development-of-the-face",
      catalog_sheet_title: locale === "ar" ? "تطوّر الوجه والفكين" : "Development of the face",
      position: { page: 8 },
      created_at: "2026-12-30T10:00:00Z"
    },
    {
      id: "bm-2",
      catalog_material_slug: "general-pathology",
      catalog_material_title: locale === "ar" ? "علم الأمراض العام" : "General Pathology",
      catalog_sheet_slug: "cell-injury-and-death",
      catalog_sheet_title: locale === "ar" ? "إصابة الخلية وموتها" : "Cell Injury and Death",
      position: { page: 12 },
      created_at: "2026-12-29T10:00:00Z"
    },
    {
      id: "bm-3",
      catalog_material_slug: "pharmacology",
      catalog_material_title: locale === "ar" ? "علم الأدوية" : "Pharmacology",
      catalog_sheet_slug: "general-pharmacology",
      catalog_sheet_title: locale === "ar" ? "مبادئ علم الأدوية" : "General Pharmacology",
      position: { page: 4 },
      created_at: "2026-12-28T10:00:00Z"
    },
    {
      id: "bm-4",
      catalog_material_slug: "microbiology",
      catalog_material_title: locale === "ar" ? "الأحياء الدقيقة" : "Microbiology",
      catalog_sheet_slug: "bacteriology-structure",
      catalog_sheet_title: locale === "ar" ? "بنية الخلية البكتيرية" : "Bacteriology: Structure of Bacterial Cell",
      position: { page: 16 },
      created_at: "2026-12-27T10:00:00Z"
    },
    {
      id: "bm-5",
      catalog_material_slug: "conservative-dentistry",
      catalog_material_title: locale === "ar" ? "العلاج التحفظي" : "Conservative Dentistry",
      catalog_sheet_slug: "principles-of-cavity-preparation",
      catalog_sheet_title: locale === "ar" ? "مبادئ تحضير الحفر السنية" : "Principles of Cavity Preparation",
      position: { page: 7, question: 4, content_type: "question" },
      created_at: "2026-12-26T10:00:00Z"
    },
    {
      id: "bm-6",
      catalog_material_slug: "oral-histology",
      catalog_material_title: locale === "ar" ? "أنسجة الفم" : "Oral Histology",
      catalog_sheet_slug: "enamel-1",
      catalog_sheet_title: locale === "ar" ? "المينا 1" : "Enamel 1",
      position: {},
      created_at: "2026-12-25T10:00:00Z"
    }
  ];

  const memoryProfile = {
    personalization_enabled: true,
    active_reading_enabled: false,
    starmo_mode: "balanced",
    memory_epoch: 1
  };

  await page.addInitScript(({ lang, activeTheme }) => {
    localStorage.setItem("lock-in.locale", lang);
    localStorage.setItem("lock-in.theme", activeTheme);
    localStorage.setItem("lock-in.theme.settings", JSON.stringify({ theme: activeTheme, autoTheme: false, character: "white", appIcon: "light" }));
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    localStorage.setItem("lock-in.weekly-summary.seen", "rep-dec-27");
    document.cookie = "csrftoken=test-csrf; path=/";
  }, { lang: locale, activeTheme: theme });

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname.replace(/\/$/, "");
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname === "/api/v1/auth/session") {
      return json({
        user: {
          id: "student-redesign-1",
          email: "student@example.test",
          full_name: locale === "ar" ? "أحمد سالم" : "Ahmed Salem",
          preferred_language: locale,
          status: "active",
          is_email_verified: true,
          roles: ["student"],
          theme_settings: { theme, auto_theme: false, character: "white" },
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-11-01T10:00:00Z"
        }
      });
    }
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "test-csrf" });
    if (pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied" } }, 403);
    if (pathname === "/api/v1/bookmarks" && req.method() === "GET") {
      return json({ count: bookmarksList.length, next: null, previous: null, results: bookmarksList });
    }
    if (pathname.startsWith("/api/v1/bookmarks/catalog/") && req.method() === "DELETE") {
      const parts = pathname.split("/");
      const sheetSlug = decodeURIComponent(parts[parts.length - 1]);
      bookmarksList = bookmarksList.filter((item) => item.catalog_sheet_slug !== sheetSlug);
      return route.fulfill({ status: 204, body: "" });
    }
    if (pathname === "/api/v1/progression/xp") {
      return json({ level: 5, total_points: 2480, level_progress: 480, level_target: 800, transaction_count: 94 });
    }
    if (pathname === "/api/v1/progression/streak") {
      return json({
        current_days: 5,
        longest_days: 12,
        last_qualified_on: "2026-12-31",
        policy: { title: "Meaningful learning days", grace_days: 1 },
        calendar: makeCalendar()
      });
    }
    if (pathname === "/api/v1/progression/xp/ledger") {
      return json({
        count: 10,
        next: "?page=2",
        previous: null,
        results: [
          { id: "l1", category: "assessment", reason: "Easy question answered", points: 15, occurred_at: "2026-12-31T12:00:00Z" },
          { id: "l2", category: "focus", reason: locale === "ar" ? "إتمام جلسة دراسة" : "Study session completed", points: 25, occurred_at: "2026-12-30T12:00:00Z" },
          { id: "l3", category: "assessment", reason: "Medium question answered", points: 10, occurred_at: "2026-12-29T12:00:00Z" },
          { id: "l4", category: "learning", reason: locale === "ar" ? "إتمام المراجعة اليومية" : "Daily review completed", points: 10, occurred_at: "2026-12-28T12:00:00Z" },
          { id: "l5", category: "learning", reason: locale === "ar" ? "إتمام شيت دراسي" : "Sheet completed", points: 50, occurred_at: "2026-12-27T12:00:00Z" }
        ]
      });
    }
    if (pathname === "/api/v1/progression/achievements") {
      return json([
        { code: "first_steps", icon_key: "path", title: locale === "ar" ? "الخطوة الأولى" : "First steps", description: locale === "ar" ? "أكمل أول شيت دراسي" : "Complete your first sheet", current_value: 1, target_value: 1, earned_at: "2026-12-15T10:00:00Z" },
        { code: "on_a_roll", icon_key: "streak", title: locale === "ar" ? "انطلاقة ثابتة" : "On a roll", description: locale === "ar" ? "ادرس لمدة 7 أيام متتالية" : "Study for 7 consecutive days", current_value: 7, target_value: 7, earned_at: "2026-12-15T10:00:00Z" },
        { code: "question_master", icon_key: "mastery", title: locale === "ar" ? "متقن الأسئلة" : "Question master", description: locale === "ar" ? "أجب عن 100 سؤال" : "Answer 100 questions", current_value: 100, target_value: 100, earned_at: "2026-12-15T10:00:00Z" },
        { code: "focus_champion", icon_key: "focus", title: locale === "ar" ? "بطل التركيز" : "Focus champion", description: locale === "ar" ? "أكمل 10 جلسات تركيز" : "Complete 10 focus sessions", current_value: 6, target_value: 10, earned_at: null },
        { code: "dedicated_learner", icon_key: "path", title: locale === "ar" ? "متعلم مثابر" : "Dedicated learner", description: locale === "ar" ? "أكمل 20 شيت دراسي" : "Complete 20 sheets", current_value: 12, target_value: 20, earned_at: null },
        { code: "study_streak", icon_key: "streak", title: locale === "ar" ? "سلسلة الدراسة" : "Study streak", description: locale === "ar" ? "ادرس لمدة 30 يوماً متتالياً" : "Study for 30 consecutive days", current_value: 12, target_value: 30, earned_at: null },
        { code: "xp_collector", icon_key: "xp", title: locale === "ar" ? "جامع النقاط" : "XP collector", description: locale === "ar" ? "اجمع 5,000 نقطة خبرة" : "Earn 5,000 XP", current_value: 2480, target_value: 5000, earned_at: null }
      ]);
    }
    if (pathname === "/api/v1/biweekly/analysis") {
      return json({
        current_period: {
          period_start: "2026-12-28T00:00:00Z",
          period_end: "2027-01-11T00:00:00Z",
          next_report_at: new Date(Date.now() + 11 * 86400000).toISOString()
        },
        history: [
          {
            id: "rep-dec-27",
            report_type: "analysis",
            period_start: "2026-12-14T00:00:00Z",
            period_end: "2026-12-28T00:00:00Z",
            generated_at: "2026-12-28T08:00:00Z",
            summary: { questions_answered: 326, accuracy: 82 }
          },
          {
            id: "rep-dec-13",
            report_type: "analysis",
            period_start: "2026-11-30T00:00:00Z",
            period_end: "2026-12-14T00:00:00Z",
            generated_at: "2026-12-14T08:00:00Z",
            summary: { questions_answered: 178, accuracy: 75 }
          }
        ]
      });
    }
    if (pathname === "/api/v1/biweekly/analysis/rep-dec-27") {
      return json({
        id: "rep-dec-27",
        report_type: "analysis",
        period_start: "2026-12-14T00:00:00Z",
        period_end: "2026-12-28T00:00:00Z",
        data: {
          metrics: {
            study_time_seconds: 21 * 3600 + 50 * 60,
            questions_answered: 326,
            accuracy: 82,
            active_days: 10,
            mistakes_mastered: 22
          },
          insights: [
            "Your question accuracy improved over the previous week.",
            "Oral Histology had your highest subject accuracy among subjects with at least 10 answers.",
            "Hard question accuracy remained below Medium question accuracy."
          ],
          subject_performance: [
            { subject: "Oral Histology", answered: 122, accuracy: 88, reliable: true },
            { subject: "General Pathology", answered: 108, accuracy: 85, reliable: true },
            { subject: "Pharmacology", answered: 96, accuracy: 71, reliable: true }
          ]
        }
      });
    }
    if (pathname === "/api/v1/intelligence/memory" && req.method() === "GET") {
      return json({
        has_active_subscription: true,
        post_expiry_readonly_notice: false,
        calibration_notice: {
          en: "Mastery indicators use initial deterministic beta_v1 calibration parameters and are learning guides, not clinical or academic exam certifications.",
          ar: "تعتمد مؤشرات الإتقان على معايير معايرة حتمية أولية (beta_v1) كدليل دراسي وليست تقييماً أكاديمياً أو سريرياً معتمداً."
        },
        profile: memoryProfile,
        summary: {
          total_concepts_tracked: 4,
          by_status: { good_evidence: 1, improving: 1, needs_verification: 1, needs_practice: 1 },
          valid_evidence_count: 21,
          domains: ["Oral Histology", "Pathology", "Pharmacology"]
        },
        concept_states: [
          {
            concept_id: "c1", canonical_key: "oral.enamel", title_en: "Enamel formation", title_ar: "تكوّن المينا",
            domain: "Oral Histology", academic_year: 2, status: "good_evidence",
            scores: { understanding: 0.84, retention: 0.72, application: 0.8, recall: 0.8 },
            confidence: 0.7, evidence_count: 8
          },
          {
            concept_id: "c2", canonical_key: "path.cell_injury", title_en: "Cell injury", title_ar: "إصابة الخلية",
            domain: "Pathology", academic_year: 2, status: "improving",
            scores: { understanding: 0.61, retention: 0.65, application: 0.7, recall: null },
            confidence: 0.57, evidence_count: 6
          },
          {
            concept_id: "c3", canonical_key: "pharm.metabolism", title_en: "Drug metabolism", title_ar: "استقلاب الدواء",
            domain: "Pharmacology", academic_year: 2, status: "needs_practice",
            scores: { understanding: 0.42, retention: 0.37, application: null, recall: 0.43 },
            confidence: 0.44, evidence_count: 4
          },
          {
            concept_id: "c4", canonical_key: "oral.dentin", title_en: "Dentin development", title_ar: "تطوّر العاج",
            domain: "Oral Histology", academic_year: 2, status: "needs_verification",
            scores: { understanding: 0.72, retention: null, application: null, recall: 0.7 },
            confidence: 0.31, evidence_count: 3
          }
        ]
      });
    }
    if (pathname === "/api/v1/intelligence/memory/profile" && req.method() === "PATCH") {
      Object.assign(memoryProfile, req.postDataJSON() || {});
      return json({ profile: memoryProfile });
    }
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/intelligence/recommendations") return json({ enabled: true, items: [] });
    if (pathname === "/api/v1/intelligence/personal-bundles") return json({ items: [] });
    if (pathname === "/api/v1/intelligence/strategy") return json(null);
    if (pathname === "/api/v1/study-plan/exams") return json({ results: [] });

    return json({ count: 0, results: [] });
  });
}

async function assertNoHorizontalOverflow(page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
}

test("Progress all 6 views + Bookmarks behave accurately and capture screenshots (Phone EN Light)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountRedesignMocks(page, { locale: "en", theme: "day" });

  // 1. Progress Overview
  await page.goto("/#/progress");
  await expect(page.locator(".progress-level-hero-v2")).toBeVisible();
  await expect(page.locator(".hub-tabs.hub-tabs--materials")).toBeVisible();
  await assertNoHorizontalOverflow(page);
  // Stat cards unified equal height
  const statHeights = await page.locator(".progress-stat-card-v2").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(statHeights).toHaveLength(2);
  expect(Math.abs(statHeights[0] - statHeights[1])).toBeLessThanOrEqual(2);
  await maybeShot(page, "01_progress_overview_phone_light_en.png");

  // 2. Progress History tab
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".progress-ledger-row")).toHaveCount(5);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "02_progress_history_phone_light_en.png");

  // 3. Progress Calendar tab
  await page.getByRole("tab", { name: "Calendar" }).click();
  await expect(page.locator(".progress-calendar-cell")).toHaveCount(28);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "03_progress_calendar_phone_light_en.png");

  // 4a. Analysis list — no duplicate title, unified button heights
  await page.goto("/#/analysis");
  await expect(page.locator(".section-heading")).toHaveCount(0);
  await expect(page.locator(".biweekly-history-row")).toHaveCount(2);
  const heroBtnHeights = await page.locator(".analysis-v2 .biweekly-actions a").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(heroBtnHeights[0]).toBe(heroBtnHeights[1]);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "04_analysis_list_phone_light_en.png");

  // 4b. Analysis detail — unified 3 buttons, 3D subject icons, condensed Insights
  await page.goto("/#/analysis/rep-dec-27");
  await expect(page.locator(".analysis-detail-actions a")).toHaveCount(3);
  const detailBtnSizes = await page.locator(".analysis-detail-actions a").evaluateAll((els) =>
    els.map((e) => ({ h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width) }))
  );
  expect(detailBtnSizes[0].h).toBe(detailBtnSizes[1].h);
  expect(detailBtnSizes[1].h).toBe(detailBtnSizes[2].h);
  await expect(page.locator(".analysis-subject-well .subject-3d-art")).toHaveCount(3);
  await expect(page.locator(".analysis-insight-item")).toHaveCount(3);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "05_analysis_detail_phone_light_en.png");

  // 5. Achievements — distinct 3D art per card, enlarged size, unified heights
  await page.goto("/#/achievements");
  await expect(page.locator(".achievement-card")).toHaveCount(7);
  const artKeys = await page.locator(".achievement-badge-art").evaluateAll((els) => els.map((e) => e.getAttribute("data-achievement-art")));
  expect(new Set(artKeys).size).toBe(7);
  const artWidth = await page.locator(".achievement-badge-art").first().evaluate((e) => Math.round(e.getBoundingClientRect().width));
  expect(artWidth).toBeGreaterThanOrEqual(68);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "06_achievements_phone_light_en.png");

  // 6. Learning Memory — compact stats, modern toggle switches, no Memory Epoch, Progress active in bottom nav
  await page.goto("/#/memory");
  await expect(page.getByTestId("learning-memory-page")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Memory Epoch");
  await expect(page.locator('.lm-switch__input[role="switch"]')).toHaveCount(2);
  await expect(page.locator('.bottom-nav a[href="#/progress"]')).toHaveAttribute("aria-current", "page");
  const statCardHeight = await page.locator(".lm-stat-card").first().evaluate((e) => Math.round(e.getBoundingClientRect().height));
  expect(statCardHeight).toBeLessThanOrEqual(92);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "07_learning_memory_phone_light_en.png");

  // 7. Bookmarks — unified tabs, 3D icons, page/question info, search + filters, direct open, unbookmark
  await page.goto("/#/bookmarks");
  await expect(page.locator(".hub-tabs.hub-tabs--materials")).toBeVisible();
  await expect(page.locator(".bookmark-card")).toHaveCount(6);
  await expect(page.locator(".bookmark-card__well .subject-3d-art")).toHaveCount(6);
  await expect(page.locator(".bookmark-card").nth(4)).toContainText("Question 4");
  await expect(page.locator(".bookmark-card__main").first()).toHaveAttribute("href", "#/materials/catalog/oral-histology/sheets/development-of-the-face/workspace?page=8");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "08_bookmarks_phone_light_en.png");

  // Filter by content type (Questions) & search
  await page.getByTestId("bookmarks-type-question").click();
  await expect(page.locator(".bookmark-card")).toHaveCount(1);
  await page.getByTestId("bookmarks-type-all").click();
  await page.getByTestId("bookmarks-subject-filter").selectOption("Oral Histology");
  await expect(page.locator(".bookmark-card")).toHaveCount(2);
  await page.getByTestId("bookmarks-search-input").fill("Enamel");
  await expect(page.locator(".bookmark-card")).toHaveCount(1);
  await page.getByTestId("bookmarks-search-input").fill("");
  await page.getByTestId("bookmarks-subject-filter").selectOption("");
  await expect(page.locator(".bookmark-card")).toHaveCount(6);

  // Unbookmark flow preserves ConfirmDialog & syncs removal
  await page.locator(".bookmark-card__remove").first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.locator(".bookmark-card")).toHaveCount(5);
});

test("Phone Dark EN: Bookmarks, Progress Overview, Learning Memory", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountRedesignMocks(page, { locale: "en", theme: "night", emptyBookmarks: false });

  await page.goto("/#/bookmarks");
  await expect(page.locator(".bookmark-card")).toHaveCount(6);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "09_bookmarks_phone_dark_en.png");

  await page.goto("/#/progress");
  await expect(page.locator(".progress-level-hero-v2")).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "10_progress_overview_phone_dark_en.png");

  await page.goto("/#/memory");
  await expect(page.locator('.bottom-nav a[href="#/progress"]')).toHaveAttribute("aria-current", "page");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "11_learning_memory_phone_dark_en.png");
});

test("Bookmarks Empty State with compact 3D art and CTA (Phone Light EN)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountRedesignMocks(page, { locale: "en", theme: "day", emptyBookmarks: true });

  await page.goto("/#/bookmarks");
  await expect(page.getByTestId("bookmarks-empty-state")).toBeVisible();
  await expect(page.locator('[data-progress-art="bookmark-empty"]')).toBeVisible();
  await expect(page.locator(".bookmarks-empty__cta")).toHaveAttribute("href", "#/materials");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "12_bookmarks_empty_phone_light_en.png");
});

test("iPad Light EN (820x1180): Bookmarks 2-col grid, Progress, Achievements, Learning Memory", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await mountRedesignMocks(page, { locale: "en", theme: "day" });

  await page.goto("/#/bookmarks");
  await expect(page.locator(".bookmark-card")).toHaveCount(6);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "13_bookmarks_ipad_light_en.png");

  await page.goto("/#/progress");
  await expect(page.locator(".progress-calendar-cell")).toHaveCount(28);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "14_progress_ipad_light_en.png");

  await page.goto("/#/achievements");
  await expect(page.locator(".achievement-card")).toHaveCount(7);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "15_achievements_ipad_light_en.png");

  await page.goto("/#/memory");
  await expect(page.locator('.sidebar a[href="#/progress"]')).toHaveAttribute("aria-current", "page");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "16_learning_memory_ipad_light_en.png");
});

test("Desktop Arabic RTL Light (1440x900): Progress, Analysis Detail, Bookmarks", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountRedesignMocks(page, { locale: "ar", theme: "day" });

  await page.goto("/#/progress");
  await expect(page.locator(".progress-level-hero-v2")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "17_progress_desktop_light_ar.png");

  await page.goto("/#/analysis/rep-dec-27");
  await expect(page.locator(".analysis-subject-well .subject-3d-art")).toHaveCount(3);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "18_analysis_detail_desktop_light_ar.png");

  await page.goto("/#/bookmarks");
  await expect(page.locator(".bookmark-card")).toHaveCount(6);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "19_bookmarks_desktop_light_ar.png");
});

test("Phone Arabic RTL Dark (390x844): Achievements & Bookmarks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountRedesignMocks(page, { locale: "ar", theme: "night" });

  await page.goto("/#/achievements");
  await expect(page.locator(".achievement-card")).toHaveCount(7);
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "20_achievements_phone_dark_ar.png");

  await page.goto("/#/bookmarks");
  await expect(page.locator(".bookmark-card")).toHaveCount(6);
  await assertNoHorizontalOverflow(page);
  await maybeShot(page, "21_bookmarks_phone_dark_ar.png");
});
