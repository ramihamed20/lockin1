import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { signE2eLease } from "./fixtures/offlineLease.js";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const CAPTURE_DIR = process.env.CAPTURE_DIR || "";
const SHEET_ID = "5b0e2f7a-9d4c-4a51-8f11-2a7c0e3b9a10";
const RUN_ID = "0c9a3f55-6b7e-4d20-9e1a-3f5c7d8e9b01";

async function snap(page, name, fullPage = false) {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.waitForFunction(() => {
    const overlays = document.querySelectorAll("[class*='startup'], [id*='startup'], [class*='splash'], [data-motion-launch]");
    return Array.from(overlays).every((el) => getComputedStyle(el).opacity === "0" || getComputedStyle(el).display === "none");
  }, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${CAPTURE_DIR}/${name}.png`, fullPage });
}

const MATERIALS = {
  count: 3,
  results: [
    {
      slug: "dental-anatomy",
      title: "Dental Anatomy",
      sheets: [{ slug: "anatomy-1", learningObjectId: "sheet-da-1", number: 1, title: "Sheet 1 · Maxillary Incisors", pageCount: 12, hasActiveStudy: true, deliverable: true }]
    },
    {
      slug: "oral-histology",
      title: "Oral Histology",
      sheets: [
        { slug: "sheet-3-epithelium", learningObjectId: SHEET_ID, number: 1, title: "Sheet 3 · Epithelial Tissue", pageCount: 10, hasActiveStudy: true, deliverable: true },
        { slug: "sheet-4-no-active-study", learningObjectId: "sheet-oh-2", number: 2, title: "Sheet 4 · Connective Tissue", pageCount: 8, hasActiveStudy: false, deliverable: true }
      ]
    },
    {
      slug: "biochemistry-1",
      title: "Biochemistry 1",
      sheets: [{ slug: "bio-1", learningObjectId: "sheet-bio-1", number: 1, title: "Sheet 1 · Amino Acids", pageCount: 10, hasActiveStudy: true, deliverable: true }]
    }
  ]
};

const QUESTIONS = [
  {
    position: 1,
    question: "Which junction seals neighbouring epithelial cells?",
    options: { A: "Tight junction", B: "Gap junction", C: "Desmosome", D: "Hemidesmosome" },
    correct: "A",
    explanation: "Tight junctions fuse neighbouring membranes into an impermeable seal."
  },
  {
    position: 2,
    question: "Epithelium receives nutrients mainly by…",
    options: { A: "Its own capillaries", B: "Diffusion from the lamina propria", C: "Lymph vessels", D: "Saliva" },
    correct: "B",
    explanation: "Epithelium is avascular and relies on diffusion."
  }
];

async function mountPaperLockInMock(page, { locale = "en", theme = "day", lockInEnabled = false } = {}) {
  const ranges = [{ part: 1, start_page: 1, end_page: 5 }, { part: 2, start_page: 6, end_page: 10 }];
  const run = {
    id: RUN_ID,
    sheet_id: SHEET_ID,
    difficulty: "medium",
    status: "active",
    stage: "reading",
    current_part: 1,
    completed_parts: [],
    last_score: null,
    number_of_parts: 2,
    current_page_range: ranges[0]
  };
  const answers = {};

  await withoutServiceWorker(page);
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem("lock-in.locale", locale);
    localStorage.setItem("lock-in.theme", theme);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, { locale, theme });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (payload, status = 200) => route.fulfill({ status, json: payload });
    if (await fulfillAccessContract(route, pathname)) return;

    if (pathname === "/api/v1/auth/session") {
      return json({
        user: studentSession({
          preferred_language: locale,
          theme_settings: { theme, character: "white", auto_theme: false },
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-10-26T12:00:00Z"
        })
      });
    }
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "pl-csrf" });
    if (pathname === "/api/v1/offline/lease/") return json({ lease: signE2eLease("e2e-student") });
    if (pathname === "/api/v1/offline/manifest/") return json({ items: [], subjects: [], version: 1 });
    if (pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student" } }, 403);
    if (pathname === "/api/v1/catalog/materials") return json(MATERIALS);
    if (pathname === "/api/v1/focus/paper-workspace/scenes") return json({ scenes: [] });
    if (pathname === "/api/v1/focus/lock-in/availability") return json({ enabled: lockInEnabled });

    if (pathname.endsWith(`/sheets/${SHEET_ID}`)) {
      return json({
        sheet_id: SHEET_ID,
        enabled: true,
        difficulties: ["easy", "medium", "hard"].map((difficulty) => ({
          difficulty,
          status: difficulty === "hard" ? "missing_questions" : "ready",
          number_of_parts: 2,
          page_ranges: ranges,
          progress: null,
          completed: false
        }))
      });
    }
    if (pathname.endsWith("/start")) return json({ run, resumed: false });
    if (pathname.endsWith("/complete-reading")) {
      run.stage = "checkpoint";
      return json({ run });
    }
    if (pathname.endsWith("/questions")) {
      return json({
        run,
        attempt_id: "att-1",
        kind: "checkpoint",
        questions: QUESTIONS.map((q) => ({
          position: q.position,
          question: q.question,
          options: q.options,
          answered: answers[q.position] || null
        }))
      });
    }
    if (pathname.endsWith("/answer")) {
      const body = request.postDataJSON();
      answers[body.position] = body.selected_answer;
      const q = QUESTIONS.find((item) => item.position === body.position);
      return json({
        correct: body.selected_answer === q.correct,
        correct_answer: q.correct,
        explanation: q.explanation,
        answered_count: Object.keys(answers).length,
        total: QUESTIONS.length
      });
    }
    return json({ count: 0, results: [] });
  });
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<html><body style='background:#0f172a'></body></html>" }));
}

test("Paper Workspace 0.1.7 (EN, Day, Mobile): setup, session & Active Study questions", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/paper-workspace");
  await expect(page.locator('[data-focus-art="paper-setup"]')).toBeVisible();
  await snap(page, "paper-setup-subjects-en-day-mobile");

  await page.getByRole("button", { name: /Oral Histology/ }).click();
  await page.getByRole("radio", { name: /Sheet 3 · Epithelial Tissue/ }).click();
  await page.getByRole("button", { name: /Start Session/ }).click();
  await expect(page.locator(".paper-status")).toBeVisible();
  await snap(page, "paper-session-en-day-mobile", true);

  await page.getByRole("button", { name: /Checkpoint/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: QUESTIONS[0].question })).toBeVisible();
  await snap(page, "paper-checkpoint-question-en-day-mobile");

  await dialog.getByRole("button", { name: /Tight junction/ }).click();
  await expect(dialog.getByRole("button", { name: "Explanation" })).toBeVisible();
  await snap(page, "paper-checkpoint-answered-en-day-mobile");
});

test("Paper Workspace 0.1.7 (AR, Night, iPad): RTL setup, session & Notes panel", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "ar", theme: "night" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/paper-workspace");
  await page.getByRole("button", { name: /Oral Histology/ }).click();
  await page.getByRole("radio", { name: /Sheet 3 · Epithelial Tissue/ }).click();
  await snap(page, "paper-setup-sheets-ar-night-ipad");

  await page.getByRole("button", { name: /ابدأ الجلسة/ }).click();
  await expect(page.locator(".paper-status")).toBeVisible();
  await page.getByRole("button", { name: "ملاحظات", exact: true }).click();
  await page.getByRole("textbox", { name: "ملاحظات" }).fill("Basal lamina = lucida + densa");
  await snap(page, "paper-session-notes-ar-night-ipad");
});

test("Paper Workspace 0.1.7 (EN, Day, Desktop): active session layout", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/paper-workspace");
  await page.getByRole("button", { name: /Oral Histology/ }).click();
  await page.getByRole("radio", { name: /Sheet 3 · Epithelial Tissue/ }).click();
  await page.getByRole("button", { name: /Start Session/ }).click();
  await expect(page.locator(".paper-status")).toBeVisible();
  await snap(page, "paper-session-en-day-desktop");
});

test("Lock-in Mode 0.1.7 (EN, Day, Mobile): calm Coming Soon with 3D focus stopwatch", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "en", theme: "day", lockInEnabled: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lock-in");
  await expect(page.locator('[data-focus-art="lockin-stopwatch"]')).toBeVisible();
  await snap(page, "lockin-coming-soon-en-day-mobile");
});

test("Lock-in Mode 0.1.7 (AR, Night, iPad): RTL Coming Soon", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "ar", theme: "night", lockInEnabled: false });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/lock-in");
  await expect(page.locator('[data-focus-art="lockin-stopwatch"]')).toBeVisible();
  await snap(page, "lockin-coming-soon-ar-night-ipad");
});

test("Paper setup keeps its banner through a slow catalogue read", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "ar", theme: "night" });
  const gate = Promise.withResolvers();
  await page.route("**/api/v1/catalog/materials**", async route => {
    await gate.promise;
    await route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 740 });
  try {
    await page.goto("/#/paper-workspace");
    await expect(page.locator("main .skeleton-paper-banner")).toBeVisible();
    await expect(page.locator("main .loading-panel")).toHaveCount(1);
    await expect(page.locator(".loading-panel--document")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    gate.resolve();
  }
  await expect(page.locator(".paper-setup-hero")).toBeVisible();
  await expect(page.locator("main .loading-panel")).toHaveCount(0);
});

test("Lock-in preview reserves one card while its module loads", async ({ page }) => {
  await mountPaperLockInMock(page, { locale: "en", theme: "day" });
  const gate = Promise.withResolvers();
  await page.route(/\/(?:assets\/FeatureComingSoon-[^/?]+\.js|src\/components\/FeatureComingSoon\.jsx)(?:\?|$)/, async route => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto("/#/lock-in");
    await expect(page.locator("main .skeleton-focus-card")).toBeVisible();
    await expect(page.locator(".skeleton-focus-action")).toHaveCount(2);
    await expect(page.locator(".skeleton-lockin-modes")).toHaveCount(0);
  } finally {
    gate.resolve();
  }
  await expect(page.locator(".lockin-coming-soon-card")).toBeVisible();
  await expect(page.locator("main .loading-panel")).toHaveCount(0);
});
