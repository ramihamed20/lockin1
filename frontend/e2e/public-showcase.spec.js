import { expect, test } from "@playwright/test";
test.use({ serviceWorkers: "block" });

test("Arabic and English retain the same section when switching languages", async ({ page }) => {
  await page.goto("/card/#reader");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.locator(".locale")).toHaveAttribute("href", /\/en\/card\/#reader$/);
  await page.locator(".locale").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.locator(".locale")).toHaveAttribute("href", /\/card\/#reader$/);
});

test("five-second tour respects reduced motion, keyboard pause and navigation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.goto("/en/card/");
  const play = page.locator("#play");
  await expect(page.locator("#prev-scene")).toBeDisabled();
  await play.focus();
  await page.keyboard.press("Space");
  await expect(play).toHaveAttribute("aria-pressed", "true");
  await page.clock.fastForward(5100);
  await expect(page.locator("#overview")).toHaveAttribute("data-current", "");
  await expect(page.locator("#scene-count")).toHaveText("02 / 14");
  await page.keyboard.press("Space");
  await expect(play).toHaveAttribute("aria-pressed", "false");
  await page.clock.fastForward(5500);
  await expect(page.locator("#scene-count")).toHaveText("02 / 14");
  expect(await page.locator("#overview").evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.locator("#next-scene").click();
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await page.locator("#prev-scene").click();
  await expect(page.locator("#overview")).toHaveAttribute("data-current", "");
});

test("scrolling restores device parallax and pauses playback", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/en/card/");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "active");
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".deck").hover();
  await page.mouse.wheel(0, 160);
  await expect(page.locator("#play")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.locator("#hero").evaluate(el => parseFloat(el.style.getPropertyValue("--art-y")))).not.toBe(0);
  expect(await page.locator("#hero figure").evaluate(el => getComputedStyle(el).transform)).not.toBe("none");
  expect(await page.locator("#play").evaluate(button => button.dispatchEvent(new KeyboardEvent("keydown", {
    key: "PageDown", bubbles: true, cancelable: true,
  })))).toBe(true);
});

test("static concise copy and feature links remain accessible without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 568, height: 320 } });
  try {
    const page = await context.newPage();
    for (const route of ["/card/", "/en/card/"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.locator(".tour-dock")).toBeHidden();
      await expect(page.locator(".deck > .scene")).toHaveCount(14);
      for (const id of ["reader", "active-study", "review", "questions", "study-plan", "companion", "translation"]) {
        await expect(page.locator("#" + id + " .desc")).toHaveCount(1);
        await expect(page.locator("#" + id + " .more")).toHaveAttribute("href", /^\//);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(568);
      const footer = page.locator(".site-footer a").last();
      await footer.scrollIntoViewIfNeeded();
      await expect(footer).toBeInViewport();
    }
  } finally { await context.close(); }
});

test("Arabic controls and images fit narrow mobile screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/card/#translation");
  await expect(page.locator("#play")).toBeVisible();
  await expect(page.locator("#translation")).toHaveAttribute("data-current", "");
  const dock = await page.locator(".tour-dock").boundingBox();
  expect(dock.x).toBeGreaterThanOrEqual(0);
  expect(dock.x + dock.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator("#translation .more")).toHaveAttribute("href", "/study-tools/translation/");
  await page.goto("/card/#reader");
  const title = await page.locator("#reader h2").boundingBox();
  const image = await page.locator("#reader figure").boundingBox();
  expect(image.y).toBeGreaterThan(title.y + title.height);
});
