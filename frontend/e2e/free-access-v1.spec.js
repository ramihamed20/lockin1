import { expect, test } from "@playwright/test";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

async function mockFreeAccessApp(page, { subscribed = false, welcomeRequired = false, locale = "ar" } = {}) {
  const events = [];
  await withoutServiceWorker(page);
  await page.addInitScript((lang) => {
    localStorage.setItem("lock-in.locale", lang);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const { pathname } = url;
    if (pathname === "/api/v1/auth/session") {
      return route.fulfill({
        json: {
          user: {
            id: "free-access-student",
            email: "free@example.test",
            full_name: "طالب تجريبي",
            preferred_language: locale,
            status: "active",
            is_email_verified: true,
            welcome_required: welcomeRequired,
            roles: ["student"]
          }
        }
      });
    }
    if (pathname === "/api/v1/auth/csrf") return route.fulfill({ json: { csrf_token: "fa-csrf" } });
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (pathname === "/api/v1/subscriptions/current") {
      return route.fulfill({
        json: {
          subscription: subscribed
            ? {
                id: "sub-1",
                status: "active",
                plan_code: "lockin_monthly",
                plan_title: "Monthly",
                access_allowed: true,
                access_exempt: false,
                expires_at: "2999-01-01T00:00:00Z",
                current_period_ends_at: "2999-01-01T00:00:00Z"
              }
            : null,
          free_access_v1_enabled: true,
          access_tier: subscribed ? "paid" : "free"
        }
      });
    }
    if (pathname === "/api/v1/entitlements/me") {
      return route.fulfill({
        json: {
          results: subscribed
            ? [{ id: "g1", code: "content.premium", source_type: "subscription", status: "active" }]
            : []
        }
      });
    }
    if (pathname === "/api/v1/entitlements/free-access/paywall-event") {
      events.push(route.request().postDataJSON());
      return route.fulfill({ json: { recorded: true } });
    }
    if (pathname === "/api/v1/catalog/materials") {
      return route.fulfill({
        json: {
          count: 1,
          results: [
            {
              slug: "anatomy",
              title: "التشريح العام",
              cohort: { program_code: "dentistry-tripoli", cohort_code: "year-1", name: "Year 1" },
              added: false,
              sheets: [
                {
                  slug: "sheet-1",
                  learningObjectId: "11111111-1111-1111-1111-111111111111",
                  number: 1,
                  title: "الشيت الأول - مقدمة",
                  pageCount: 12,
                  deliverable: true,
                  is_free: true,
                  is_locked: false,
                  access_status: subscribed ? "full" : "free",
                  editions: [{ edition: "university", slug: "sheet-1", deliverable: true, pageCount: 12 }]
                },
                {
                  slug: "sheet-2",
                  learningObjectId: "22222222-2222-2222-2222-222222222222",
                  number: 2,
                  title: "الشيت الثاني - متقدم",
                  pageCount: 18,
                  deliverable: true,
                  is_free: false,
                  is_locked: !subscribed,
                  access_status: subscribed ? "full" : "locked",
                  editions: [{ edition: "university", slug: "sheet-2", deliverable: true, pageCount: 18 }]
                }
              ]
            }
          ]
        }
      });
    }
    if (pathname === "/api/v1/my-group") return route.fulfill({ json: { available: false } });
    if (pathname === "/api/v1/notifications/summary") return route.fulfill({ json: { revision: 1, unread_count: 0 } });
    if (pathname === "/api/v1/notifications") return route.fulfill({ json: { results: [], next: null } });
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  return { events };
}

test("new free student sees Arabic welcome without trial", async ({ page }) => {
  await mockFreeAccessApp(page, { subscribed: false, welcomeRequired: true, locale: "ar" });
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "ابدأ مجاناً، بدون مدة محدودة." })).toBeVisible();
  await expect(page.getByRole("button", { name: "ابدأ الدراسة" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("سبعة أيام");
});

test("free student sees Free badge on sheet 1 and Upgrade Modal on locked sheet 2", async ({ page }) => {
  const { events } = await mockFreeAccessApp(page, { subscribed: false, welcomeRequired: false, locale: "ar" });
  await page.goto("/#/materials/catalog/anatomy");
  await expect(page.locator(".free-badge-pill", { hasText: "مجاني" })).toBeVisible();
  const lockedCard = page.locator("button.catalog-sheet-card[data-locked='true']");
  await expect(lockedCard).toBeVisible();
  await lockedCard.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("أكمل رحلتك الدراسية");
  await expect(dialog.getByRole("button", { name: "عرض الاشتراكات" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "المحفظة" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "متابعة الدراسة المجانية" })).toBeVisible();
  await expect.poll(() => events.length).toBeGreaterThan(0);

  await dialog.getByRole("button", { name: "متابعة الدراسة المجانية" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".free-badge-pill", { hasText: "مجاني" })).toBeVisible();
  await expect(lockedCard).toBeVisible();
});

test("paid subscriber sees no unnecessary locks on materials", async ({ page }) => {
  await mockFreeAccessApp(page, { subscribed: true, welcomeRequired: false, locale: "ar" });
  await page.goto("/#/materials/catalog/anatomy");
  await expect(page.locator("a.catalog-sheet-card")).toHaveCount(2);
  await expect(page.locator("[data-locked='true']")).toHaveCount(0);
});

test("mobile RTL viewport renders cleanly with Escape dismissal and upgrade navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { events } = await mockFreeAccessApp(page, { subscribed: false, welcomeRequired: false, locale: "ar" });
  await page.goto("/#/materials/catalog/anatomy");

  const lockedCard = page.locator("button.catalog-sheet-card[data-locked='true']");
  await expect(lockedCard).toBeVisible();

  const rtlMetrics = await page.evaluate(() => ({
    dir: document.documentElement.dir || document.body.dir,
    overflowX: document.documentElement.scrollWidth - window.innerWidth
  }));
  expect(rtlMetrics.dir).toBe("rtl");
  expect(rtlMetrics.overflowX).toBeLessThanOrEqual(1);

  await lockedCard.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await lockedCard.click();
  await expect(dialog).toBeVisible();
  expect(events.length).toBe(1);

  await dialog.getByRole("button", { name: "عرض الاشتراكات" }).click();
  await expect(page).toHaveURL(/#\/subscription/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/materials\/catalog\/anatomy/);
});


for (const locale of ["ar", "en"]) {
  test(`sheet card cover and body remain separate in ${locale} on tablet and phone`, async ({ page }) => {
    await mockFreeAccessApp(page, { subscribed: true, locale });
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.goto("/#/materials/catalog/anatomy");
    const cards = page.locator(".catalog-sheet-grid .sheet-library-card");
    await expect(cards).toHaveCount(2);
    for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      for (const card of await cards.all()) {
        await expect(card).toHaveCSS("display", "flex");
        await expect(card).toHaveCSS("flex-direction", "column");
        await expect.poll(() => card.evaluate(node => {
          const cover = node.querySelector(".sheet-library-cover").getBoundingClientRect();
          const body = node.querySelector(".sheet-library-body").getBoundingClientRect();
          const pages = node.querySelector(".sheet-library-pages").getBoundingClientRect();
          return cover.bottom <= body.top + 1 && Math.abs(cover.width - body.width) <= 1 && pages.left >= cover.left - 1 && pages.right <= cover.right + 1 && pages.bottom <= cover.bottom + 1;
        })).toBe(true);
      }
    }
  });
}

test("Arabic sheet cards show plain metadata and open the edition picker", async ({ page }) => {
  await mockFreeAccessApp(page, { locale: "ar" });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/#/materials/catalog/anatomy");
  const cards = page.locator(".sheet-library-card");
  await expect(cards).toHaveCount(2);
  await expect(page.locator(".library-tools, .sheet-library-subject")).toHaveCount(0);
  await expect(cards.first()).not.toContainText("التشريح العام");
  for (const selector of [".sheet-library-pages", ".free-badge-pill", ".locked-badge-pill"]) {
    const label = cards.locator(selector).first();
    await expect(label).toBeVisible();
    if (selector === ".sheet-library-pages") {
      await expect(label).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    } else {
      await expect(label).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    await expect(label).toHaveCSS("box-shadow", "none");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const open = cards.locator(".sheet-library-open");
  await expect(open).toHaveText("افتح الشيت");
  await expect(open.locator("span")).toBeVisible();
  await expect(open).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(open).toHaveCSS("min-height", "44px");
  await open.click();
  await expect(page.locator(".catalog-edition-option")).toHaveAttribute("href", "#/materials/catalog/anatomy/sheets/sheet-1/workspace");
  const editionOpen = page.locator(".catalog-edition-open");
  await expect(editionOpen.locator("span")).toBeVisible();
  await expect(editionOpen).toHaveText("فتح");
  await expect(editionOpen).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(editionOpen).toHaveCSS("min-height", "44px");
});

test("material loading reserves the return link and respects reduced motion", async ({ page }) => {
  await mockFreeAccessApp(page, { locale: "ar" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/api/v1/catalog/materials*", async route => {
    await pending;
    await route.fallback();
  });
  await page.goto("/#/materials/catalog/anatomy");
  const subject = page.locator("[data-materials-subject-view]");
  const back = subject.locator(".catalog-back-link");
  try {
    await expect(subject).toHaveAttribute("data-loading-state", "skeleton");
    await expect(subject.locator("[data-materials-sheets-skeleton]")).toBeVisible();
    await expect(back).toBeVisible();
    await expect(back).toHaveAttribute("href", "#/materials");
    await expect(back).toHaveCSS("animation-name", "none");
    await subject.evaluate(node => { node.dataset.testMountedShell = "1"; });
  } finally {
    release();
  }
  await expect(subject).toHaveAttribute("data-loading-state", "ready");
  await expect(subject).toHaveAttribute("data-test-mounted-shell", "1");
  await expect(back).toHaveAttribute("href", "#/materials");
  await back.hover();
  await expect(back).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(back).toHaveCSS("box-shadow", "none");
  await expect(back).toHaveCSS("animation-name", "none");
  await back.click();
  await expect(page).toHaveURL(/#\/materials$/);
});
