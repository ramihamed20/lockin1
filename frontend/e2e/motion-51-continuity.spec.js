import { expect, test } from "@playwright/test";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

async function mockStudentSession(page, locale = "en") {
  await withoutServiceWorker(page);
  await page.addInitScript((lang) => {
    try {
      window.localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      window.localStorage.setItem("lock-in.locale", lang);
      window.localStorage.setItem("lockin.motion.preference.v1", "light");
    } catch { /* ignore */ }
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      return route.fulfill({
        json: {
          user: {
            id: "m51-user",
            email: "m51@example.test",
            full_name: locale === "ar" ? "طالب الحركة" : "Motion Student",
            preferred_language: locale,
            status: "active",
            is_email_verified: true,
            roles: ["student"],
            date_joined: "2026-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (pathname === "/api/v1/subscriptions/current") {
      return route.fulfill({
        json: {
          subscription: {
            id: "sub-m51",
            status: "active",
            plan_id: "plan-m51",
            access_allowed: true,
            expires_at: "2999-01-01T00:00:00Z",
            current_period_ends_at: "2999-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/catalog/materials") {
      return route.fulfill({
        json: {
          count: 2,
          results: [
            { slug: "anatomy-101", title: "Human Anatomy", sheets: [{ slug: "upper-limb", title: "Upper Limb", number: 1, pageCount: 6 }] },
            { slug: "physiology-101", title: "Physiology", sheets: [{ slug: "cardiac-cycle", title: "Cardiac Cycle", number: 1, pageCount: 8 }] }
          ]
        }
      });
    }
    return route.fulfill({ json: { count: 0, results: [] } });
  });
}

test("live OS prefers-reduced-motion toggle remains active across navigation and GC cycles", async ({ page }) => {
  await mockStudentSession(page, "en");
  await page.goto("/#/progress");
  await page.waitForSelector("#main-content");
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");

  // Trigger rapid tab transitions + route changes before toggling OS accessibility setting.
  const tabs = page.locator(".hub-tabs a, .hub-tabs button");
  const count = await tabs.count();
  for (let i = 0; i < 6 && count >= 2; i += 1) {
    await tabs.nth((i + 1) % count).click();
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(300);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "reduced");

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");
});

test("rapid HubTabs switching preserves continuous single glider node and cleans up completely at rest", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  await mockStudentSession(page, "en");
  await page.goto("/#/progress");
  await page.waitForSelector(".hub-tabs");

  const tabs = page.locator(".hub-tabs a, .hub-tabs button");
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(2);

  // Rapid 10-step reversals across tabs: glider must never stack multiple nodes and must clean up cleanly.
  let maxSimultaneousGliders = 0;
  for (let i = 0; i < 10; i += 1) {
    await tabs.nth(i % count).click();
    const currentCount = await page.locator(".hub-tabs .ix-glider").count();
    maxSimultaneousGliders = Math.max(maxSimultaneousGliders, currentCount);
    await page.waitForTimeout(45);
  }
  expect(maxSimultaneousGliders).toBeLessThanOrEqual(1);

  await expect.poll(async () => page.locator(".ix-glider").count()).toBe(0);
  await expect.poll(async () => page.locator("[data-gliding]").count()).toBe(0);
  expect(errors).toEqual([]);
});

test("RTL desktop sidebar active indicator and navigation remain continuous without console errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  await mockStudentSession(page, "ar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/questions");
  await page.waitForSelector(".sidebar .nav-btn[aria-current='page']");

  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");

  // Wait for any initial glide to settle, then verify single visible tinted background indicator.
  await expect.poll(async () => page.locator(".sidebar .ix-glider").count()).toBe(0);
  const bg = await page.locator(".sidebar .nav-btn[aria-current='page']").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  expect(bg).not.toBe("transparent");

  // Rapidly switch sidebar destinations and return back.
  await page.locator(".sidebar .nav-btn[href='#/review']").click();
  await page.waitForTimeout(55);
  await page.locator(".sidebar .nav-btn[href='#/progress']").click();
  await page.waitForTimeout(55);
  await page.locator(".sidebar .nav-btn[href='#/questions']").click();

  await expect.poll(async () => page.locator(".ix-glider").count()).toBe(0);
  await expect(page.locator(".sidebar .nav-btn[aria-current='page']")).toHaveAttribute("href", "#/questions");
  expect(errors).toEqual([]);
});
