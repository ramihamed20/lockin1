import { fileURLToPath } from "node:url";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

// Verify multi-page PDF jumps paint visible bitmaps quickly and keep attached
// canvas backing-store memory bounded across first visits and revisits.

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

async function mockWorkspace(page, { language = "en" } = {}) {
  await withoutServiceWorker(page);
  await page.route("**/e2e-fixtures/pdf/**", (route) => route.fulfill({ path: fileURLToPath(new URL("./fixtures/pdf/sheet-41.pdf", import.meta.url)), contentType: "application/pdf" }));
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "toolbar-student", email: "toolbar@example.test", full_name: "Toolbar Student", preferred_language: language, status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
      });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ active_session: null }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by jump tests" } }) });
  });
}

async function openWorkspace(page, viewport, options) {
  await mockWorkspace(page, options);
  await page.setViewportSize(viewport);
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
}

test("multi-page jumps paint visible bitmaps and keep canvas memory bounded", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await openWorkspace(page, { width: 820, height: 1180 });
  await page.waitForFunction(() => document.querySelector('[data-pdf-page="1"] .is-visible')?.width > 0);
  await expect(page.locator("[data-pdf-page]")).toHaveCount(41);

  const results = await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const samples = [];
    for (const pageNumber of [20, 38, 5, 20, 38, 5]) {
      const el = document.querySelector(`[data-pdf-page="${pageNumber}"]`);
      const start = performance.now();
      el.scrollIntoView({ block: "start", behavior: "instant" });
      let last = start;
      let painted = false;
      let peak = 0;
      do {
        await frame();
        const now = performance.now();
        last = now;
        peak = Math.max(peak, [...document.querySelectorAll(".workspace-v2-a4-canvas")].reduce((sum, canvas) => sum + canvas.width * canvas.height * 4, 0));
        if (!painted && el.querySelector(".is-visible")?.width > 0) painted = true;
      } while (!painted && last - start < 2000);
      samples.push({ pageNumber, painted, peakMiB: Math.round((peak / 1048576) * 10) / 10 });
    }
    return samples;
  });

  expect(pageErrors).toEqual([]);
  for (const sample of results) {
    expect(sample.painted, `page ${sample.pageNumber} should paint a visible bitmap`).toBe(true);
    expect(sample.peakMiB, `peak attached PDF canvas memory on page ${sample.pageNumber}`).toBeLessThan(64);
  }
});
