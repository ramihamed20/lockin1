import { expect } from "@playwright/test";

export async function checkStudentLoading(page, { path, request, ready }) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const pending = page.waitForRequest("**/api/v1/" + request + "**");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/v1/" + request + "**", async route => {
    await gate;
    await route.fallback();
  });
  const bar = page.locator("header.topbar.study-bar");
  const back = page.locator(".student-return .catalog-back-link");
  const panel = page.locator(".loading-panel--" + path);
  try {
    await page.goto("/#/" + path);
    await pending;
    await expect(bar).toBeVisible();
    await expect(bar.locator(".global-search-mobile-trigger")).toBeVisible();
    await expect(bar.locator(".page-title, .topbar-lang-chip")).toHaveCount(0);
    await expect(back).toBeVisible();
    await expect(back.locator("svg")).toHaveCSS("width", "23px");
    await expect(panel).toHaveAttribute("aria-busy", "true");
    await expect(panel.locator(".sk-student-hero")).toBeVisible();
    await expect(panel.locator(".sk-student-art")).toHaveCSS("animation-name", "lockin-skeleton-breathe");
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(panel.locator(".sk-student-art")).toHaveCSS("animation-name", "none");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    release();
  }
  await expect(page.locator(ready)).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(bar).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(back).toHaveCount(0);
}
