import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("Arabic and English keep the same reader section when switching languages", async ({ page }) => {
  await page.goto("/card/#reader");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.getByRole("link", { name: "English" })).toHaveAttribute("href", /\/(?:en\/card|card\/en)\/#reader$/);
  await page.getByRole("link", { name: "English" }).click();

  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.locator("#reader h2")).toHaveText("Keep your notes beside the text");
  await expect(page.getByRole("link", { name: "العربية" })).toHaveAttribute("href", /\/card\/#reader$/);
});

test("the five-second tour and keyboard pause work with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.goto("/en/card/");
  const play = page.getByRole("button", { name: "Play showcase" });
  const pause = page.getByRole("button", { name: "Pause showcase" });

  await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
  await play.focus();
  await page.keyboard.press("Space");
  await expect(pause).toBeFocused();
  await page.clock.fastForward(5100);
  await expect(page.locator("#overview")).toHaveAttribute("data-current", "");
  await expect(page.locator(".count")).toHaveText("2 / 11");
  await page.keyboard.press("Space");
  await expect(play).toBeFocused();
  await page.clock.fastForward(5500);
  await expect(page.locator(".count")).toHaveText("2 / 11");
  expect(await page.locator("#overview").evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.locator("#overview")).toHaveAttribute("data-current", "");
});

test("manual scrolling stops playback without cancelling native keyboard controls", async ({ page }) => {
  await page.goto("/en/card/");
  await page.getByRole("button", { name: "Play showcase" }).click();
  const pause = page.getByRole("button", { name: "Pause showcase" });
  await expect(pause).toBeVisible();
  expect(await pause.evaluate((button) => button.dispatchEvent(new KeyboardEvent("keydown", {
    key: "PageDown", bubbles: true, cancelable: true,
  })))).toBe(true);
  await expect(page.getByRole("button", { name: "Play showcase" })).toBeVisible();

  await page.getByRole("button", { name: "Play showcase" }).click();
  await page.mouse.move(50, 160);
  await page.mouse.wheel(0, 300);
  await expect(page.getByRole("button", { name: "Play showcase" })).toBeVisible();
});

test("static copy and the answer are accessible without JavaScript in short landscape", async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 568, height: 320 },
  });
  try {
    const page = await context.newPage();
    for (const route of ["/card/", "/en/card/"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.locator(".tour")).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(568);
      const summary = page.locator(".quiz summary");
      await summary.click();
      await expect(page.locator(".quiz details[open] strong")).toBeVisible();
      await page.locator(".site-footer a").last().scrollIntoViewIfNeeded();
      await expect(page.locator(".site-footer a").last()).toBeInViewport();
    }
  } finally {
    await context.close();
  }
});

test("Arabic controls and illustrations fit a 320px viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/card/#tools");
  await expect(page.getByRole("button", { name: "تشغيل العرض" })).toBeVisible();
  await expect(page.locator("#tools")).toHaveAttribute("data-current", "");
  const tour = await page.locator(".tour").boundingBox();
  expect(tour.x).toBeGreaterThanOrEqual(0);
  expect(tour.x + tour.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator("#translation a")).toHaveAttribute("href", "/study-tools/translation/");
  await page.goto("/card/#reader");
  const readingTitle = await page.locator("#reader h2").boundingBox();
  const readerImage = await page.locator("#reader figure").boundingBox();
  expect(readerImage.y).toBeGreaterThan(readingTitle.y + readingTitle.height);
});

test("expanded feature guides work in both languages without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 375, height: 667 } });
  try {
    const page = await context.newPage();
    for (const route of ["/card/", "/en/card/"]) {
      await page.goto(route);
      await expect(page.locator("main > .scene")).toHaveCount(11);
      const detail = page.locator("#reader .feature-more");
      await expect(detail).not.toHaveAttribute("open", "");
      await detail.locator("summary").click();
      await expect(detail.locator(".feature-detail")).toBeVisible();
      await expect(detail.locator(".detail-gallery img")).toHaveCount(2);
      await detail.locator("summary").click();
      await expect(detail.locator(".feature-detail")).toBeHidden();
      for (const id of ["ai", "split", "rescue", "friends", "challenges", "translation"]) {
        await expect(page.locator("#" + id + " .feature-more summary")).toBeVisible();
      }
      await expect(page.locator("#subscriptions")).toBeVisible();
      await expect(page.locator("#landing-faq")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    }
  } finally {
    await context.close();
  }
});
