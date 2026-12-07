import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

const WORKSPACE_ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";
const MATERIALS_ROUTE = "/#/materials";

async function mockAuthenticatedStudent(page) {
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    localStorage.setItem("lock-in.catalog-workspace.settings.v1", JSON.stringify({
      eraserMode: "stroke",
      eraserSize: 14
    }));
  });
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: "refinement-student",
            email: "refinement@example.test",
            full_name: "Refinement Student",
            preferred_language: "en",
            status: "active",
            is_email_verified: true,
            roles: ["student"],
            date_joined: "2026-01-01T00:00:00Z"
          }
        })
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
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
  });
}

test("precision-only eraser normalizes stale storage and tool popovers close with zero center-jump frames", async ({ page }) => {
  await mockAuthenticatedStudent(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(WORKSPACE_ROUTE);
  await page.getByRole("button", { name: /Normal Study/ }).click();
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

  // Open Eraser tool and its options popover.
  const eraserBtn = page.locator('[data-workspace-tool="eraser"]').first();
  await eraserBtn.click();
  await eraserBtn.click();
  const panel = page.locator(".workspace-v2-tool-options.lockin-tool-inspector");
  await expect(panel).toBeVisible();

  // Verify only precision eraser exists (no Stroke/Object mode selector).
  await expect(panel.getByText(/Stroke Eraser|Object Eraser|Erase mode/i)).toHaveCount(0);
  await expect(panel.getByText(/Eraser size/i)).toBeVisible();

  // Capture anchored left coordinate while open, then sample every rAF during close.
  const openBox = await panel.boundingBox();
  expect(openBox).not.toBeNull();

  const exitSamplesPromise = page.evaluate(() => new Promise((resolve) => {
    const samples = [];
    const started = performance.now();
    function tick() {
      const el = document.querySelector(".workspace-v2-tool-options.lockin-tool-inspector");
      if (el) {
        const rect = el.getBoundingClientRect();
        samples.push({
          t: Math.round(performance.now() - started),
          left: Math.round(rect.left),
          exiting: el.classList.contains("is-exiting")
        });
      }
      if (!el || performance.now() - started > 320) {
        resolve(samples);
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }));

  // Trigger close via Escape.
  await page.keyboard.press("Escape");
  const samples = await exitSamplesPromise;
  await expect(panel).toHaveCount(0);

  // Verify ZERO frames jumped toward the center of the viewport.
  const maxDrift = samples.reduce((max, s) => Math.max(max, Math.abs(s.left - Math.round(openBox.x))), 0);
  expect(maxDrift).toBeLessThanOrEqual(24);

  // Verify stale storage normalized to precision.
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem("lock-in.catalog-workspace.settings.v1") || "{}"));
  expect(persisted.eraserMode).toBe("precision");
});

test("origin-based route transition expands cleanly without leaving stray veil overlays", async ({ page }) => {
  await mockAuthenticatedStudent(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(MATERIALS_ROUTE);
  const firstCard = page.locator("a.catalog-sheet-card").first();
  await expect(firstCard).toBeVisible({ timeout: 15_000 });

  await firstCard.click();
  await expect(page).toHaveURL(/#\/materials\/catalog\//);
  // After transition settles, zero decorative veil overlays remain in DOM.
  await page.waitForTimeout(550);
  await expect(page.locator(".lockin-origin-veil")).toHaveCount(0);
});
