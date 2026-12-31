import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { mockStudentApi } from "./helpers/mock-student-api.js";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { waitForStartupReady } from "./helpers/startupReady.js";

test.use({ serviceWorkers: "block" });

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";
const PRODUCTION_CSP = "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://www.youtube-nocookie.com; img-src 'self' blob: https://i.ytimg.com; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; style-src-elem 'self'; worker-src 'self' blob:";
const SCREENSHOT_DIR = process.env.UI_REFINEMENTS_SCREENSHOT_DIR || "";

async function maybeScreenshot(page, name) {
  if (!SCREENSHOT_DIR) return;
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: false });
}

async function attachProductionCsp(page) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (route.request().resourceType() !== "document" || !url.startsWith("http://127.0.0.1")) {
      return route.fallback();
    }
    const response = await route.fetch();
    const headers = { ...response.headers(), "content-security-policy": PRODUCTION_CSP };
    await route.fulfill({ response, headers });
  });
}

async function mockWorkspace(page, { language = "en", delayPdf = null } = {}) {
  await withoutServiceWorker(page);
  if (delayPdf) {
    await page.route("**/e2e-fixtures/pdf/**", async (route) => {
      await delayPdf;
      await route.fallback();
    });
  }
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (payload, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
    if (pathname === "/api/v1/auth/session") {
      return json({
        user: {
          id: "refinement-student",
          email: "refinement@example.test",
          full_name: "Refinement Student",
          preferred_language: language,
          status: "active",
          is_email_verified: true,
          roles: ["student"],
          date_joined: "2026-01-01T00:00:00Z"
        }
      });
    }
    if (pathname === "/api/v1/operations/session") {
      return json({ error: { code: "permission_denied", message: "Student account" } }, 403);
    }
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      return json({ active_session: null });
    }
    return json({ error: { code: "not_found", message: "Not used in refinement test" } }, 404);
  });
}

async function openWorkspace(page, viewport, options = {}) {
  await mockWorkspace(page, options);
  await page.setViewportSize(viewport);
  await openNormalReader(page, ROUTE);
  await waitForStartupReady(page);
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
}

test("Dashboard displays CSP-safe illustrations for Last Open Sheet, Study Plan, and Review in light and dark themes", async ({ page }) => {
  const cspViolations = [];
  await attachProductionCsp(page);
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });
  await mockStudentApi(page);
  await page.route("**/api/v1/catalog/workspaces/recent", (route) => route.fulfill({
    json: {
      results: [
        {
          material_slug: "biochemistry-1",
          material_title: "Biochemistry",
          sheet_slug: "vitamin-1",
          sheet_title: "Vitamins & Coenzymes",
          current_page: 3,
          page_count: 14,
          updated_at: "2026-12-30T10:00:00Z"
        }
      ]
    }
  }));
  await page.route("**/api/v1/study-plan/v3/today", (route) => route.fulfill({
    json: { schema_version: 3, plans: [{ id: "1" }], today_tasks: [{ status: "done" }, { status: "pending" }] }
  }));
  await page.route("**/api/v1/review-bank", (route) => route.fulfill({
    json: { active_count: 8, due_count: 3, subjects: [] }
  }));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");
  await waitForStartupReady(page);
  const arts = page.locator(".dashboard .home-summary-art, .dashboard .continue-sheet-art");
  await expect(arts).toHaveCount(3);
  await expect.poll(() => arts.evaluateAll((nodes) => nodes.every((node) => {
    const rect = node.getBoundingClientRect();
    return node.tagName.toLowerCase() === "svg" && rect.width >= 56 && rect.height >= 48;
  }))).toBe(true);
  await maybeScreenshot(page, "01-dashboard-phone-light");

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.locator(".streak-mini").click();
  await page.locator('[data-theme-option="night"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await expect.poll(() => arts.evaluateAll((nodes) => nodes.every((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width >= 56 && rect.height >= 48;
  }))).toBe(true);
  await maybeScreenshot(page, "02-dashboard-desktop-dark");

  cspViolations.push(...(await page.evaluate(() => window.__cspViolations || [])));
  expect(cspViolations).toEqual([]);
});

test("Materials subject navigation shows inline skeleton and transitions smoothly without full-page remount", async ({ page }) => {
  await mockStudentApi(page);
  await page.route("**/api/v1/catalog/workspaces/recent", route => route.fulfill({
    json: { results: [{ material_slug: "anatomy-1", sheet_slug: "cranial-nerves-1", current_page: 6, page_count: 14, updated_at: "2026-12-30T10:00:00Z" }] }
  }));
  let releaseSubject;
  const subjectGate = new Promise((resolve) => { releaseSubject = resolve; });

  await page.route("**/api/v1/catalog/materials**", async (route) => {
    const url = new URL(route.request().url());
    const slug = url.searchParams.get("material");
    if (slug === "anatomy-1") {
      await subjectGate;
      await route.fulfill({
        json: {
          results: [
            {
              id: "mat-anat-1",
              slug: "anatomy-1",
              title: "Human Anatomy",
              code: "ANA-101",
              sheet_count: 2,
              description: "Head, neck, and neuroanatomy",
              sheets: [
                {
                  id: "sheet-anat-1",
                  slug: "cranial-nerves-1",
                  title: "Cranial Nerves Overview",
                  sheet_number: 1,
                  page_count: 14,
                  has_pdf: true,
                  access_state: "unlocked",
                  tags: ["high-yield"],
                  number: 1,
                  pageCount: 14,
                  deliverable: true,
                  learningObjectId: "written-anatomy-sheet",
                  writtenQuestions: { count: 36, subjectId: "written-anatomy" },
                  editions: [
                    { edition: "university", slug: "cranial-nerves-1", deliverable: true, pageCount: 14 },
                    { edition: "lockin", slug: "cranial-nerves-1-lockin", deliverable: true, pageCount: 12 }
                  ]
                },
                {
                  id: "sheet-anat-2",
                  slug: "brachial-plexus-2",
                  title: "Brachial Plexus",
                  sheet_number: 2,
                  page_count: 18,
                  has_pdf: true,
                  access_state: "unlocked",
                  tags: ["exam"]
                }
              ]
            }
          ]
        }
      });
      return;
    }
    await route.fulfill({
      json: {
        results: [
          {
            id: "mat-anat-1",
            slug: "anatomy-1",
            title: "Human Anatomy",
            code: "ANA-101",
            sheet_count: 2,
            description: "Head, neck, and neuroanatomy"
          }
        ]
      }
    });
  });

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/materials");
  await waitForStartupReady(page);
  const subjectCard = page.getByRole("link", { name: /Human Anatomy/i }).first();
  await expect(subjectCard).toBeVisible();
  await subjectCard.click();

  const subjectView = page.locator("[data-materials-subject-view]");
  await expect(subjectView).toBeVisible();
  await expect(page.locator("[data-materials-sheets-skeleton]")).toBeVisible();
  await maybeScreenshot(page, "03-materials-subject-skeleton-ipad");

  // Record the exact DOM element identity so we prove no full-page remount occurs.
  await subjectView.evaluate((el) => { el.dataset.stableMarker = "kept"; });

  releaseSubject();
  const sheetGrid = page.locator(".catalog-sheet-grid--reveal");
  await expect(sheetGrid).toBeVisible();
  await expect(page.getByText("Cranial Nerves Overview")).toBeVisible();
  await expect(page.locator("[data-materials-sheets-skeleton]")).toHaveCount(0);
  await expect(subjectView).toHaveAttribute("data-stable-marker", "kept");
  await expect(subjectView.locator(".catalog-detail-heading .catalog-directory-title")).toHaveText("Human Anatomy");
  await expect(sheetGrid.locator(".sheet-library-description")).toHaveCount(0);
  const started = sheetGrid.locator(".sheet-library-card.has-reading");
  const unopened = sheetGrid.locator(".sheet-library-card.is-unopened");
  await expect(started).toHaveCount(1);
  await expect(unopened).toHaveCount(1);
  await expect(started.getByRole("progressbar")).toBeVisible();
  await expect(unopened.getByRole("progressbar")).toHaveCount(0);
  await expect.poll(async () => {
    const geometry = await Promise.all([started, unopened].map(async card => ({
      card: await card.boundingBox(),
      button: await card.locator(".sheet-library-open").boundingBox()
    })));
    return Math.max(
      Math.abs(geometry[0].card.height - geometry[1].card.height),
      Math.abs(geometry[0].button.y - geometry[1].button.y)
    );
  }).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => {
    const [first, second] = await Promise.all([started.boundingBox(), unopened.boundingBox()]);
    return first.height - second.height;
  }).toBeGreaterThan(20);
  await page.setViewportSize({ width: 820, height: 1180 });
  await maybeScreenshot(page, "04-materials-subject-loaded-ipad");

  const writtenSheet = sheetGrid.getByRole("link", { name: /Cranial Nerves Overview/ });
  await expect(writtenSheet).toBeVisible();
  await expect(writtenSheet.locator(".sheet-library-detail")).toHaveCount(0);
  await writtenSheet.click();
  const sheetDetail = page.locator(".catalog-sheet-detail");
  await expect(sheetDetail.locator(".catalog-edition-option")).toHaveCount(2);
  await expect(sheetDetail.locator(".catalog-detail-heading .catalog-directory-title")).toHaveText("Cranial Nerves Overview");
  await expect(sheetDetail.locator(".catalog-edition-option small")).toHaveCount(0);

  await expect(sheetDetail.getByText("University Sheet", { exact: true })).toBeVisible();
  await expect(sheetDetail.getByText("Lock-in Sheet", { exact: true })).toBeVisible();
  await expect(sheetDetail.getByRole("link", { name: /Written Questions|الأسئلة الكتابية/ })).toHaveCount(0);
  await expect(sheetDetail.locator('a[href*="/questions/categories/written"]')).toHaveCount(0);
  await page.goBack();
  await expect(sheetGrid).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("link", { name: /Human Anatomy/i }).first()).toBeVisible();
});

test("Sheet opening skeleton, simplified pen settings, Lock Mode beside Reading Mode, and Reading Mode safe areas", async ({ page }) => {
  let releasePdf;
  const pdfGate = new Promise((resolve) => { releasePdf = resolve; });
  await mockWorkspace(page, { delayPdf: pdfGate });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(ROUTE);
  const normalButton = page.getByRole("button", { name: /Normal Study|الدراسة العادية/ });
  await expect(normalButton).toBeVisible({ timeout: 15_000 });
  await normalButton.click();

  // Workspace document skeleton mirrors the PDF reader while PDF bytes are still loading
  await waitForStartupReady(page);
  await expect(page.locator("[data-workspace-loading-skeleton]")).toBeVisible();
  const skeletonSheetBox = await page.locator(".workspace-doc-skeleton__sheet").boundingBox();
  expect(skeletonSheetBox.width).toBeGreaterThanOrEqual(280);
  await maybeScreenshot(page, "05-sheet-opening-skeleton-phone");
  releasePdf();
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

  // Pen settings: no redundant Size label, clear thickness options with >= 44px touch targets
  const penButton = page.locator('.workspace-pane.is-active [data-workspace-tool="pen"]');
  await penButton.click();
  const penPanel = page.locator("#workspace-pen-options");
  await expect(penPanel).toBeVisible();
  await expect(penPanel.locator(".workspace-size-presets")).not.toContainText(/\bSize\b/i);
  const sizeButtons = penPanel.locator(".workspace-size-presets button");
  await expect(sizeButtons).toHaveCount(4);
  await sizeButtons.nth(2).click();
  await expect(sizeButtons.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(sizeButtons.nth(2)).toHaveClass(/is-active/);
  expect(await sizeButtons.nth(2).evaluate((el) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
  await maybeScreenshot(page, "06-pen-settings-phone");
  await page.keyboard.press("Escape");

  // Lock Mode restored right next to Reading Mode (single control, zero duplicates)
  const lockToggle = page.locator("[data-zoom-lock-toggle]");
  const readingToggle = page.locator("[data-reading-mode-toggle]");
  await expect(lockToggle).toHaveCount(1);
  await expect(lockToggle).toBeVisible();
  await expect(readingToggle).toBeVisible();
  const lockBox = await lockToggle.boundingBox();
  const readingBox = await readingToggle.boundingBox();
  expect(Math.abs(lockBox.y - readingBox.y)).toBeLessThanOrEqual(8);
  expect(Math.abs((lockBox.x + lockBox.width) - readingBox.x)).toBeLessThanOrEqual(24);
  await lockToggle.click();
  await expect(lockToggle).toHaveAttribute("aria-pressed", "true");
  await lockToggle.click();
  await expect(lockToggle).toHaveAttribute("aria-pressed", "false");

  // Reading Mode safe areas (simulating iPhone Dynamic Island / Android edge-to-edge WindowInsets)
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-top", "44px");
    document.documentElement.style.setProperty("--safe-bottom", "34px");
    document.documentElement.style.setProperty("--safe-left", "12px");
    document.documentElement.style.setProperty("--safe-right", "12px");
  });
  await readingToggle.click();
  await expect(page.locator("main.workspace-v2.is-reading-mode")).toBeVisible();
  const stageMetrics = await page.locator(".workspace-v2-document-stage[data-edge-to-edge]").evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      paddingTop: parseFloat(cs.paddingTop),
      paddingBottom: parseFloat(cs.paddingBottom),
      paddingLeft: parseFloat(cs.paddingLeft),
      paddingRight: parseFloat(cs.paddingRight)
    };
  });
  expect(stageMetrics.paddingTop).toBeGreaterThanOrEqual(44);
  expect(stageMetrics.paddingBottom).toBeGreaterThanOrEqual(80);
  expect(stageMetrics.paddingLeft).toBeGreaterThanOrEqual(12);
  expect(stageMetrics.paddingRight).toBeGreaterThanOrEqual(12);
  const readingToolbarBox = await page.locator(".workspace-reading-toolbar").boundingBox();
  expect(readingToolbarBox.y + readingToolbarBox.height).toBeLessThanOrEqual(844 - 30);
  await maybeScreenshot(page, "07-reading-mode-safe-area-phone");
});

test("Stickers (20 CSP-safe), rebuilt Add Text (EN+AR), rebuilt Note Card, automatic Copy/Paste, and persistence", async ({ page }) => {
  await attachProductionCsp(page);
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });
  await openWorkspace(page, { width: 1280, height: 860 });

  // 1) Stickers: 20 stickers available, inserts visibly under Production CSP with blob: URL
  await page.locator('[data-workspace-surface="add"]').click();
  await page.locator(".study-stickers summary").click();
  const stickerButtons = page.locator(".study-stickers .study-stickers__grid button");
  await expect(stickerButtons).toHaveCount(20);
  await stickerButtons.first().click();

  const stickerImage = page.locator('image[data-annotation-type="image"]').first();
  await expect(stickerImage).toBeVisible();
  const stickerHref = await stickerImage.getAttribute("href");
  expect(stickerHref).toMatch(/^blob:/);

  // 2) Automatic Copy & Paste on selected sticker without enabling any separate mode
  const selToolbar = page.locator("[data-selection-toolbar]");
  await expect(selToolbar).toBeVisible();
  await selToolbar.getByRole("button", { name: /^Copy$/i }).click();
  await page.keyboard.press("Escape");
  const pasteBar = page.locator("[data-paste-bar]");
  await expect(pasteBar).toBeVisible();
  await pasteBar.click();
  await expect(page.locator('image[data-annotation-type="image"]')).toHaveCount(2);

  // Undo pasted sticker cleanly
  await page.keyboard.press("Control+z");
  await expect(page.locator('image[data-annotation-type="image"]')).toHaveCount(1);

  // 3) Rebuilt Add Text (English + Arabic)
  await page.locator('[data-workspace-surface="add"]').click();
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  const textDialog = page.locator("#workspace-text-popover");
  await expect(textDialog).toBeVisible();
  await textDialog.locator("textarea").fill("Vitamin B12 — فيتامين ب12");
  await textDialog.locator(".workspace-v3-menu-primary").click();
  const textAnn = page.locator('[data-annotation-type="text"]').last();
  await expect(textAnn).toBeVisible();
  await expect(textAnn).toContainText("Vitamin B12");

  // 4) Rebuilt Note Card with medical study palette
  await page.locator('[data-workspace-surface="add"]').click();
  await page.getByRole("button", { name: "Add note card", exact: true }).click();
  const cardDialog = page.locator("#workspace-card-popover");
  await expect(cardDialog).toBeVisible();
  await cardDialog.locator(".workspace-card-editor-v2__palettes button").nth(2).click();
  await cardDialog.locator("textarea").fill("Exam High-Yield\nMegaloblastic anemia & neurologic signs");
  await cardDialog.locator(".workspace-v3-menu-primary").click();
  const cardAnn = page.locator(".workspace-note-card").first();
  await expect(cardAnn).toBeVisible();
  await expect(cardAnn).toContainText("Exam High-Yield");
  await maybeScreenshot(page, "08-workspace-stickers-text-notecard-desktop");

  // Zero CSP violations!
  expect(await page.evaluate(() => window.__cspViolations || [])).toEqual([]);

  // 5) Persistence across full page reload
  await page.waitForTimeout(700);
  await page.reload();
  const normalBtn = page.getByRole("button", { name: /Normal Study|الدراسة العادية/ });
  if (await normalBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await normalBtn.click();
  }
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('image[data-annotation-type="image"]')).toHaveCount(1);
  await expect(page.locator('[data-annotation-type="text"]').first()).toContainText("Vitamin B12");
  await expect(page.locator(".workspace-note-card").first()).toContainText("Exam High-Yield");
});

test("iPad portrait/landscape menus stay unclipped and scroll animations hide menus smoothly without discarding drafts", async ({ page }) => {
  await openWorkspace(page, { width: 820, height: 1180 });

  const assertInsideViewport = async (locator, width, height) => {
    await expect(locator).toBeVisible();
    await expect.poll(async () => {
      const box = await locator.boundingBox();
      if (!box) return false;
      return (
        box.width > 180
        && box.height > 100
        && box.x >= 0
        && box.y >= 0
        && box.x + box.width <= width + 2
        && box.y + box.height <= height + 2
      );
    }).toBe(true);
  };

  // Study menu on iPad portrait
  await page.locator('[data-workspace-surface="study"]').click();
  await assertInsideViewport(page.locator("#workspace-study-popover"), 820, 1180);
  await page.keyboard.press("Escape");

  // Notes drawer on iPad portrait
  await page.locator('[data-workspace-tool="note"]').click();
  await assertInsideViewport(page.locator("#workspace-notes-panel.is-open"), 820, 1180);
  await page.keyboard.press("Escape");

  // Settings popover on iPad portrait -> rotate to landscape
  await page.locator('[data-workspace-surface="more"]').click();
  await page.locator('#workspace-more-popover [aria-controls="workspace-settings-popover"]').click();
  await assertInsideViewport(page.locator("#workspace-settings-popover"), 820, 1180);
  await maybeScreenshot(page, "09-ipad-portrait-settings-menu");

  await page.setViewportSize({ width: 1180, height: 820 });
  await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
  await page.waitForTimeout(260);
  await assertInsideViewport(page.locator("#workspace-settings-popover"), 1180, 820);
  await page.keyboard.press("Escape");

  // Return to iPad portrait for Add menu + scroll visibility + unsaved draft preservation
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForTimeout(200);
  await page.locator('[data-workspace-surface="add"]').click();
  await assertInsideViewport(page.locator("#workspace-add-popover"), 820, 1180);
  await maybeScreenshot(page, "10-ipad-portrait-add-menu");

  // Open Note Card editor, type unsaved draft, then scroll stage > 50px
  await page.getByRole("button", { name: "Add note card", exact: true }).click();
  const cardPopover = page.locator("#workspace-card-popover");
  await assertInsideViewport(cardPopover, 820, 1180);
  await cardPopover.locator("textarea").fill("Unsaved medical note draft");
  await page.waitForTimeout(380);
  await page.locator(".workspace-v2-document-stage").evaluate((stage) => {
    stage.scrollTop = 180;
    stage.dispatchEvent(new Event("scroll"));
  });
  await expect(page.locator("main.workspace-v2")).toHaveAttribute("data-scroll-hidden", "true");
  // Wait for scroll idle restoration and verify draft was preserved
  await expect(page.locator("main.workspace-v2")).not.toHaveAttribute("data-scroll-hidden", "true", { timeout: 3000 });
  await expect(cardPopover.locator("textarea")).toHaveValue("Unsaved medical note draft");
});
