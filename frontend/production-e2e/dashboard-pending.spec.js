import { expect, test } from "@playwright/test";
import { studentSession } from "../e2e/fixtures/productionApi.js";

// The Visual Refresh dashboard reads its summary cards independently; holding
// the summary reads keeps them pending while study navigation stays usable.
const HELD_READS = ["/api/v1/review-bank", "/api/v1/study-plan/v3/today"];

async function holdDashboardReads(page) {
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  let release;
  let requested = false;
  const pending = new Promise((done) => { release = done; });
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/\/$/, "");
    if (!HELD_READS.includes(path)) return route.fallback();
    requested = true;
    await pending;
    if (!page.isClosed()) await route.fallback();
  });
  return { release: () => release(), requested: () => requested };
}

test("study navigation remains usable while dashboard statistics are pending", async ({ page }) => {
  const held = await holdDashboardReads(page);
  try {
    await page.goto("/#/dashboard");
    await expect.poll(held.requested).toBe(true);
    await expect(page.locator(".continue-card").getByRole("link", { name: "Browse materials" })).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("home-summary-pair")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("dashboard-review-link")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("No spaced reviews due right now", { exact: true })).toHaveCount(0);
    await page.locator(".continue-card").getByRole("link", { name: "Browse materials" }).click();
    await expect(page.getByRole("link", { name: /Synthetic Subject 1\b/ }).first()).toBeVisible();
  } finally { held.release(); }
});

test("pending statistics become fresh values when the held request resolves", async ({ page }) => {
  await page.route("**/api/v1/review-bank", (route) => route.fulfill({ json: { due_count: 3, active_count: 3, subjects: [] } }));
  const held = await holdDashboardReads(page);
  try {
    await page.goto("/#/dashboard");
    await expect.poll(held.requested).toBe(true);
    await expect(page.getByTestId("home-summary-pair")).toHaveAttribute("aria-busy", "true");
    held.release();
    await expect(page.getByTestId("home-summary-pair")).toHaveAttribute("aria-busy", "false");
    const reviewLink = page.getByTestId("dashboard-review-link");
    await expect(reviewLink).toHaveAttribute("aria-busy", "false");
    await expect(reviewLink).toHaveAttribute("href", "#/review/daily");
    await expect(reviewLink).toContainText("3 items due for recall");
  } finally { held.release(); }
});

test("a failed review panel never claims an empty queue and can retry", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  let fail = true;
  await page.route("**/api/v1/review-bank", (route) => fail
    ? route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "Synthetic review unavailable" } } })
    : route.fulfill({ json: { due_count: 2, active_count: 2, subjects: [] } }));
  await page.goto("/#/dashboard");
  const summary = page.getByTestId("dashboard-review-summary");
  await expect(summary.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator(".continue-card a").first()).toBeVisible();
  await expect(page.getByText("No spaced reviews due right now", { exact: true })).toHaveCount(0);
  fail = false;
  await summary.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("dashboard-review-link")).toContainText("2 items due for recall");
  await expect(page.getByTestId("dashboard-review-summary")).toHaveCount(0);
});

test("all dashboard data failing keeps each section's own error recovery", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  let fail = true;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (fail && ["/api/v1/catalog/workspaces/recent", "/api/v1/review-bank", "/api/v1/study-plan/v3/today"].includes(path)) {
      return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "Synthetic dashboard unavailable" } } });
    }
    return route.continue();
  });
  await page.goto("/#/dashboard");
  const reviewSummary = page.getByTestId("dashboard-review-summary");
  await expect(reviewSummary).toContainText("Latest mistakes could not be loaded. Try again here.");
  // Continue stays usable while the summary reads are unavailable.
  await expect(page.locator(".continue-card a").first()).toBeVisible();
  fail = false;
  await reviewSummary.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByTestId("dashboard-review-summary")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-review-link")).toBeVisible();
});

for (const profile of [
  { name: "Arabic phone", viewport: { width: 390, height: 844 }, locale: "ar" },
  { name: "English tablet", viewport: { width: 834, height: 1194 }, locale: "en" }
]) {
  test.describe(profile.name, () => {
    test.use({ viewport: profile.viewport, hasTouch: true, reducedMotion: "reduce" });
    test("pending dashboard has usable keyboard navigation and no horizontal overflow", async ({ page }) => {
      const held = await holdDashboardReads(page);
      await page.addInitScript((locale) => localStorage.setItem("lock-in.locale", locale), profile.locale);
      await page.route("**/api/v1/auth/session", (route) => route.fulfill({ json: { user: studentSession({ id: "perf-navigation", preferred_language: profile.locale }) } }));
      try {
        await page.goto("/#/dashboard");
        await expect.poll(held.requested).toBe(true);
        const link = page.locator('.continue-card a[href="#/materials"]');
        await expect(link).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("dir", profile.locale === "ar" ? "rtl" : "ltr");
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
        await link.focus();
        await expect(link).toBeFocused();
        await link.press("Enter");
        await expect(page.getByRole("link", { name: /Synthetic Subject 1\b/ }).first()).toBeVisible();
      } finally { held.release(); }
    });
  });
}


// Leaving Dashboard must abort its private in-flight reads cleanly and load
// fresh summary values on return.
test("leaving Dashboard cancels its private pending reads and returning loads fresh values", async ({ page }) => {
  const paths = ["/api/v1/catalog/workspaces/recent", "/api/v1/review-bank", "/api/v1/study-plan/v3/today"];
  await page.addInitScript((paths) => {
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    const nativeFetch = window.fetch.bind(window);
    window.__dashboardReadRequests = [];
    window.fetch = (input, options) => {
      const path = new URL(typeof input === "string" ? input : input.url, location.origin).pathname;
      if (paths.includes(path)) {
        const record = { path, aborted: Boolean(options?.signal?.aborted) };
        window.__dashboardReadRequests.push(record);
        options?.signal?.addEventListener("abort", () => { record.aborted = true; }, { once: true });
      }
      return nativeFetch(input, options);
    };
  }, paths);
  const cancelledPaths = new Set();
  page.on("requestfailed", (request) => {
    const path = new URL(request.url()).pathname;
    if (paths.includes(path) && /abort|cancel/i.test(request.failure()?.errorText || "")) cancelledPaths.add(path);
  });
  let release;
  const held = new Promise((done) => { release = done; });
  let blocking = true;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (blocking && paths.includes(path)) await held;
    try { await route.continue(); } catch (error) { if (!/closed|abort|cancel|invalid interception/i.test(error.message)) throw error; }
  });
  try {
    await page.goto("/#/dashboard");
    await expect.poll(() => page.evaluate(() => window.__dashboardReadRequests.length)).toBe(3);
    await page.locator('a[href="#/materials"]:visible').first().click();
    await expect(page.getByRole("link", { name: /Synthetic Subject 1\b/ }).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__dashboardReadRequests.filter((read) => read.aborted).length), { timeout: 2000 }).toBe(3);
    blocking = false;
    release();
    await expect.poll(() => cancelledPaths.size).toBe(3);
    await page.locator('a[href="#/"]:visible').first().click();
    await expect(page.getByTestId("home-summary-pair")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("dashboard-review-link")).toHaveAttribute("aria-busy", "false");
  } finally { blocking = false; release(); }
});
