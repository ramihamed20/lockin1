import { expect, test } from "@playwright/test";
test.use({ serviceWorkers: "block" });

test("Arabic Card uses the original full-screen showcase", async ({ page }) => {
  await page.goto("/card/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("h1")).toHaveText("اقرأ. اختبر. راجِع.");
  await expect(page.locator(".deck > .scene")).toHaveCount(16);
  await expect(page.locator(".hero figure img")).toHaveCount(3);
  await expect(page.locator("#play")).toBeVisible();
  await expect(page.locator("#prev-scene, #next-scene")).toHaveCount(0);
});

test("original Arabic Card retains scroll parallax", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/card/");
  await page.locator(".deck").evaluate(el => { el.scrollTop = el.clientHeight / 3; });
  await expect.poll(() => page.locator(".hero").evaluate(el => parseFloat(el.style.getPropertyValue("--art-y")))).not.toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => page.locator(".hero").evaluate(el => parseFloat(el.style.getPropertyValue("--art-y")))).toBe(0);
});

test("English Card keeps independent styling and manual scroll", async ({ page }) => {
  await page.goto("/en/card/#reader");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.locator(".deck > .scene")).toHaveCount(14);
  await expect(page.locator("#play, #prev-scene, #next-scene")).toHaveCount(0);
});

test("both Card versions fit narrow mobile and retain static content", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 568 } });
  try {
    const page = await context.newPage();
    for (const route of ["/card/", "/en/card/"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
  } finally { await context.close(); }
});
