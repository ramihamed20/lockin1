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

test("the material title transition completes in both directions", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const start = document.startViewTransition?.bind(document);
    if (!start) return;
    document.startViewTransition = (callback) => {
      const transition = start(callback);
      transition.ready.then(() => {
        const root = document.documentElement;
        const count = Number(root.dataset.readyTitleTransitions || 0);
        const sharedTitle = Array.from(document.querySelectorAll("[data-material-transition-title]"))
          .find((node) => node.style.viewTransitionName === "lockin-material-title");
        if (sharedTitle) root.dataset.readyTitleTransitions = String(count + 1);
      }, () => undefined);
      return transition;
    };
  });
  await page.goto("/#/materials");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nativeSupported = await page.evaluate(() => typeof document.startViewTransition === "function");
  test.skip(!nativeSupported, "Native view transitions are optional on this browser");

  const main = page.locator("#main-content");
  const root = page.locator("html");
  const subject = main.getByRole("link", { name: /Navigation Subject 1\b/ });
  await subject.click();
  await expect(main.getByRole("heading", { name: "Navigation Subject 1", exact: true })).toBeVisible();
  await expect(root).toHaveAttribute("data-ready-title-transitions", "1");
  await expect(root).not.toHaveAttribute("data-material-view-transition");

  await main.locator(".catalog-back-link").click();
  await expect(subject).toBeVisible();
  await expect(root).toHaveAttribute("data-ready-title-transitions", "2");
  await expect(root).not.toHaveAttribute("data-material-view-transition");
});
