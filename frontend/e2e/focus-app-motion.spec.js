import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const MATERIALS = Array.from({ length: 30 }, (_, index) => ({
  slug: `navigation-subject-${index + 1}`,
  title: `Navigation Subject ${index + 1}`,
  sheets: [{ slug: "sheet-1", title: "Navigation Sheet", number: 1, pageCount: 5 }]
}));

async function mockStudent(page, catalogGate) {
  await withoutServiceWorker(page);
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") {
      return route.fulfill({ json: { user: {
        id: "route-motion", email: "nav@example.test", full_name: "Nav Student",
        preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"]
      } } });
    }
    if (pathname === "/api/v1/catalog/materials") {
      await catalogGate;
      return route.fulfill({ json: { count: MATERIALS.length, results: MATERIALS } });
    }
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    return route.fulfill({ json: { count: 0, results: [] } });
  });
}

test("a cold Materials route keeps its loading layout through code and data", async ({ page }) => {
  const chunk = Promise.withResolvers();
  const catalog = Promise.withResolvers();
  await mockStudent(page, catalog.promise);
  await page.route(/\/(?:assets\/MaterialsDirectory-[^/?]+\.js|src\/pages\/MaterialsDirectory\.jsx)(?:\?|$)/, async (route) => {
    await chunk.promise;
    await route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  try {
    await page.goto("/#/");
    const link = page.locator(".sidebar a[href='#/materials']");
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    const shell = page.locator("main .page--sheets");
    const loading = shell.locator("[data-route-loading='sheet-library']");
    await expect(loading).toHaveCount(1);
    await expect(loading.locator(".skeleton-sheet-library-grid")).toBeVisible();
    await loading.evaluate((node) => { node.dataset.testPhase = "chunk"; });
    await expect(loading.locator("[role='status']")).toHaveText("Loading content…");

    chunk.resolve();
    await expect(shell.locator("[data-test-phase='chunk']")).toHaveCount(0);
    await expect(loading.locator(".skeleton-sheet-library-grid")).toBeVisible();
    await expect(loading.locator("[aria-busy='true']")).toHaveCount(1);

    catalog.resolve();
    await expect(shell.getByRole("link", { name: /Navigation Subject 1\b/ })).toBeVisible();
    await expect(loading).toHaveCount(0);
  } finally {
    chunk.resolve();
    catalog.resolve();
  }
});

test("returning to the directory restores scroll with motion reduced", async ({ page }) => {
  await mockStudent(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 650 });
  await page.goto("/#/materials");
  const main = page.locator("#main-content");
  const subject = main.getByRole("link", { name: /Navigation Subject 28\b/ });
  await subject.scrollIntoViewIfNeeded();
  const scrollPosition = () => main.evaluate((node) => window.scrollY + node.scrollTop);
  const originalPosition = await scrollPosition();
  expect(originalPosition).toBeGreaterThan(500);
  await expect(main.locator(".page")).toHaveCSS("animation-name", "none");

  await subject.click();
  await expect(main.getByRole("heading", { name: "Navigation Subject 28", exact: true })).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-material-view-transition");
  await expect.poll(scrollPosition).toBe(0);
  await page.goBack();
  await expect(subject).toBeVisible();
  await expect.poll(scrollPosition).toBeCloseTo(originalPosition, 0);

  await subject.click();
  await main.locator(".catalog-back-link").click();
  await expect(subject).toBeVisible();
  await expect.poll(scrollPosition).toBeCloseTo(originalPosition, 0);
});

test("the subject stays stable on entrance and the catalog returns smoothly", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.__catalogEntrances = [];
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.closest(".page--sheets") && Array.isArray(frames)) {
        const transforms = frames.map(frame => frame.transform).filter(Boolean);
        if (transforms.some(value => /scale\(/.test(value))) {
          const route = location.hash;
          const entry = { route, transforms, settled: false };
          window.__catalogEntrances.push(entry);
          animation.finished.then(() => { entry.settled = true; }, () => { entry.settled = true; });
        }
      }
      return animation;
    };
  });
  await page.goto("/#/materials");
  const main = page.locator("#main-content");
  const subject = main.getByRole("link", { name: /Navigation Subject 1\b/ });
  await expect(subject).toBeVisible();
  await page.evaluate(() => { window.__catalogEntrances = []; });

  const expectEntrance = async (route) => {
    await expect.poll(() => page.evaluate(route => window.__catalogEntrances.filter(entry => entry.route === route).length, route)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(route => window.__catalogEntrances.filter(entry => entry.route === route).every(entry => entry.settled), route)).toBe(true);
    const transforms = await page.evaluate(route => window.__catalogEntrances.filter(entry => entry.route === route).flatMap(entry => entry.transforms), route);
    expect(transforms.some(value => /scale\((?:0?\.\d+)/.test(value))).toBe(true);
    await expect(main.locator(".page--sheets")).toHaveCSS("transform", "none");
  };
  await subject.click();
  await expect(main.getByRole("heading", { name: "Navigation Subject 1", exact: true })).toBeVisible();
  await expect(main.locator("[data-materials-subject-view]")).toHaveAttribute("data-loading-state", "ready");
  await expect(main.locator(".page--sheets")).toHaveCSS("transform", "none");
  expect(await page.evaluate(() => window.__catalogEntrances.filter(entry => entry.route === "#/materials/catalog/navigation-subject-1"))).toEqual([]);
  await main.locator(".catalog-back-link").click();
  await expect(subject).toBeVisible();
  await expectEntrance("#/materials");
});

test("Progress keeps one skeleton and one animation clock across code and data", async ({ page }) => {
  const chunk = Promise.withResolvers();
  const xp = Promise.withResolvers();
  await mockStudent(page, Promise.resolve());
  await page.route(/\/(?:assets\/Progress-[^/?]+\.js|src\/pages\/Progress\.jsx)(?:\?|$)/, async route => {
    await chunk.promise;
    await route.continue();
  });
  await page.route("**/api/v1/progression/xp", async route => {
    await xp.promise;
    await route.fulfill({ json: { level: 3, level_progress: 20, level_target: 80 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const panels = page.locator("main .loading-panel");
  const hero = panels.locator(".skeleton-level-hero");
  try {
    await page.goto("/#/progress");
    await expect(hero).toBeVisible();
    const position = await hero.boundingBox();
    const phase = () => panels.evaluate(node => parseFloat(getComputedStyle(node).animationDelay));
    const initial = await phase();
    await expect(page.locator("[data-route-fallback]")).toHaveCount(1);
    chunk.resolve();
    await expect(page.locator("[data-route-fallback]")).toHaveCount(0);
    await expect(panels).toHaveCount(1);
    await expect(hero).toBeVisible();
    expect(await hero.boundingBox()).toEqual(position);
    expect(await phase()).toBeLessThan(initial);
    const bar = hero.locator(".skeleton").first();
    await expect(bar).toHaveCSS("animation-name", "lockin-skeleton-breathe");
    expect(await bar.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(bar).toHaveCSS("animation-name", "none");
    await expect(panels).toHaveCSS("animation-name", "none");
  } finally {
    chunk.resolve();
    xp.resolve();
  }
  await expect(page.locator(".progress-level-hero-v2")).toBeVisible();
  await expect(panels).toHaveCount(0);
});
