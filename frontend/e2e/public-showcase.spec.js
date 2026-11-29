import { expect, test } from "@playwright/test";
test.use({ serviceWorkers: "block" });

test("Arabic Card uses the original full-screen showcase", async ({ page }) => {
  await page.goto("/card/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("h1")).toHaveText("اقرأ. اختبر. راجِع.");
  await expect(page.locator(".deck > .scene")).toHaveCount(12);
  await expect(page.locator(".hero figure img")).toHaveCount(3);
  await expect(page.locator("#play, #prev-scene, #next-scene")).toHaveCount(0);
});

test("Arabic Card varies scene motion and respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/card/");
  const deck = page.locator(".deck");
  const slide = page.locator('[data-motion="slide"] figure').first();
  const tilt = page.locator('[data-motion="tilt"] figure').first();
  const zoom = page.locator('[data-motion="zoom"] figure').first();
  await deck.evaluate(el => {
    el.scrollTop = el.querySelector('[data-motion="slide"]').offsetTop;
  });
  await expect.poll(() => slide.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41)).toBe(0);
  await deck.evaluate(el => {
    el.scrollTop = el.querySelector('[data-motion="slide"]').offsetTop + el.clientHeight / 3;
  });
  await expect.poll(() => slide.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41)).not.toBe(0);
  await expect.poll(() => tilt.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m13)).not.toBe(0);
  await expect.poll(() => zoom.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m11)).toBeLessThan(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const art of [slide, tilt, zoom]) {
    await expect(art).toHaveCSS("transform", "none");
  }
});

test("Arabic Card fits phone and iPad in portrait and landscape", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/card/");
  for (const [width, height] of [[320, 568], [568, 320], [820, 1180], [1180, 820], [1024, 1366]]) {
    await page.setViewportSize({ width, height });
    const layout = await page.locator(".deck").evaluate(deck => {
      const scene = deck.querySelector(".hero");
      const words = scene.querySelector(".words").getBoundingClientRect();
      const art = scene.querySelector("figure").getBoundingClientRect();
      const clipped = Array.from(deck.children).some(section => {
        const bounds = section.getBoundingClientRect();
        return Array.from(section.querySelectorAll(".words, figure, .definition-copy, .sample, address")).some(item => {
          const rect = item.getBoundingClientRect();
          return rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1 ||
            rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
        });
      });
      return {
        overflows: deck.scrollWidth > deck.clientWidth,
        clipped,
        stacked: art.top >= words.bottom,
      };
    });
    expect(layout).toEqual({ overflows: false, clipped: false, stacked: height > width });
  }
});


test("Arabic Card shows the study tour photos in expandable details", async ({ page }) => {
  await page.goto("/card/");
  await expect(page.locator(".feature-details")).toHaveCount(9);
  const details = page.locator("#pomodoro details");
  await details.locator("summary").click();
  await expect(details).toHaveAttribute("open", "");
  const photo = details.locator("img");
  await photo.scrollIntoViewIfNeeded();
  await expect.poll(() => photo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
});

test("English Card keeps independent styling and manual scroll", async ({ page }) => {
  await page.goto("/en/card/#reader");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("#reader")).toHaveAttribute("data-current", "");
  await expect(page.locator("#programs a").first()).toHaveAttribute("href", "/en/universities/");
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
