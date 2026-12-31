import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

test("dashboard shows illustrated destinations without redundant material links", async ({ page }) => {
  await mockStudentApi(page);
  await page.route("**/api/v1/study-plan/v3/today", route => route.fulfill({
    json: { schema_version: 3, plans: [{ id: "1" }], today_tasks: [{ status: "done" }, { status: "pending" }] }
  }));
  await page.route("**/api/v1/review-bank", route => route.fulfill({
    json: { active_count: 5, due_count: 2, subjects: [] }
  }));
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/#/");
  const dashboard = page.locator(".dashboard");
  await expect(dashboard.getByRole("link", { name: "Start studying" })).toHaveAttribute("href", "#/materials");
  await expect(dashboard).not.toContainText(/Browse materials|All Materials|Study today/i);
  await expect(dashboard.locator(".daily-ring")).toContainText("50%");
  await expect(page.getByTestId("dashboard-plan-link")).toHaveAttribute("href", "#/study-plan");
  await expect(page.getByTestId("dashboard-review-link")).toHaveAttribute("href", "#/review/daily");
  await expect.poll(() => dashboard.locator(".home-summary-link .home-summary-art").evaluateAll(items =>
    items.filter(item => {
      const rect = item.getBoundingClientRect();
      return rect.width >= 90 && rect.height >= 50;
    }).length
  )).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("sidebar keeps unified neutral inactive icons and distinct active accent across themes", async ({ page }) => {
  await mockStudentApi(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/#/");
  for (const theme of ["dawn", "sunset", "day", "night"]) {
    await page.locator(".streak-mini").click();
    await page.locator(`[data-theme-option="${theme}"]`).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.keyboard.press("Escape");
    const activeColor = await page.locator(".sidebar a[aria-current='page'] [data-lockin-icon]").first().evaluate((el) => getComputedStyle(el).color);
    const inactiveColors = await page.locator(".sidebar a:not([aria-current='page']) [data-lockin-icon]").evaluateAll((items) =>
      [...new Set(items.map((item) => getComputedStyle(item).color))]
    );
    expect(inactiveColors.length).toBe(1);
    expect(activeColor).not.toBe(inactiveColors[0]);
  }
});
