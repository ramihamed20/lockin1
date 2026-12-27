import { waitForStartupReady } from "./helpers/startupReady.js";
import { expect, test } from "@playwright/test";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { STOREFRONT_SHIPPED } from "./helpers/storefront.js";

/**
 * The interaction-state contract, exercised on real surfaces.
 *
 * Each test here corresponds to a defect the rebuild set out to remove:
 * a control that stayed lit after a tap, a click that left a focus ring, two
 * indicators on one element, or a list row that acquired a selection just by
 * being touched.
 */

async function mockStudent(page) {
  // The install prompt is a modal dialog over the shell; these tests are about
  // the controls behind it, so start from a session that already dismissed it.
  await withoutServiceWorker(page);
  await page.addInitScript(() => {
    try { window.localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())); } catch { /* private mode */ }
  });
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    // The gated routes need the access contract answered before they render.
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: { id: "ix", email: "ix@example.test", full_name: "Interaction Student", preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } }) });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    // The shell gates every study route on an access-granting subscription, so
    // the mock has to satisfy it before any of these surfaces render.
    if (pathname === "/api/v1/subscriptions/current") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ subscription: { id: "sub-ix", status: "active", plan_id: "plan-ix", access_allowed: true, expires_at: "2999-01-01T00:00:00Z", current_period_ends_at: "2999-01-01T00:00:00Z" } }) });
      return;
    }
    if (pathname === "/api/v1/entitlements/me") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ results: [] }) });
      return;
    }
    if (route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ count: 0, results: [] }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Unused by the interaction tests" } }) });
  });
}

/** Number of simultaneously rendered indicators on one element. */
async function indicatorCount(locator) {
  return locator.evaluate((node) => {
    const style = getComputedStyle(node);
    const transparent = (value) => !value || value === "none" || /rgba\(0, 0, 0, 0\)|transparent/.test(value);
    let count = 0;
    if (!transparent(style.outlineStyle) && style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) count += 1;
    if (!transparent(style.backgroundColor)) count += 1;
    if (!transparent(style.boxShadow)) count += 1;
    return count;
  });
}

test.describe("desktop pointer", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a mouse click leaves no focus ring, keyboard focus still shows one", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".sidebar .nav-btn", { hasText: "Questions" }).waitFor();
    await page.locator(".sidebar .nav-btn", { hasText: "Questions" }).click();
    // Navigation hands focus to the main region once the route changes. Wait
    // for that hand-off, or a Tab pressed before it lands is undone by it and
    // the check reads the main region's deliberately ringless focus.
    await expect(page).toHaveURL(/#\/questions/);
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("main-content");
    // What was clicked must not keep a visible ring.
    const outlineAfterClick = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    expect(outlineAfterClick).toBe("none");

    await page.keyboard.press("Tab");
    const outlineAfterTab = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
    });
    expect(outlineAfterTab.style).not.toBe("none");
    expect(outlineAfterTab.width).toBeGreaterThan(0);
  });

  test("the press state is cleared the moment the pointer lifts", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const button = page.locator(".notifications-menu-wrap .icon-btn");
    await button.waitFor();
    const box = await button.boundingBox();

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-ix-pressed", "");
    await page.mouse.up();
    await expect(button).not.toHaveAttribute("data-ix-pressed", "");
  });

  test("soft press uses one reversible scale channel and clears without leaving styles", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const button = page.locator(".notifications-menu-wrap .icon-btn");
    await button.waitFor();
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-ix-soft-press", "");
    await expect.poll(() => button.evaluate(el => Number(el.style.getPropertyValue("--ix-soft-scale")))).toBeLessThan(.995);
    await page.mouse.up();
    await expect(button).not.toHaveAttribute("data-ix-pressed", "");
    await expect(button).not.toHaveAttribute("data-ix-soft-press", "");
    await expect(button).toHaveAttribute("aria-expanded", "true");
  });

  test("notification popover remains anchored to its bell", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const trigger = page.locator(".notifications-menu-wrap .icon-btn");
    await trigger.click();
    const panel = page.locator(".notifications-dropdown");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-motion6-overlay", "notifications");
    await expect.poll(async () => {
      const a = await trigger.boundingBox(), b = await panel.boundingBox();
      return a && b ? Math.abs(b.y - a.y - a.height - 6) : Infinity;
    }).toBeLessThan(3);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("notification bell toggles and outside presses dismiss its panel", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const bell = page.locator(".notification-bell");
    await bell.click();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    await bell.click();
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".notifications-dropdown")).toHaveCount(0);
    await bell.click();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    const destination = page.locator(".sidebar .nav-btn", { hasText: "Questions" }).first();
    const bounds = await destination.boundingBox();
    expect(bounds).not.toBeNull();
    // A physical tap on the covered link dismisses ONLY notifications.
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".notifications-dropdown")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
    await destination.click();
    await expect(page).toHaveURL(/#\/questions$/);
  });

  test("question categories share one entrance and release their animation state", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".sidebar .nav-btn", { hasText: "Questions" }).waitFor();
    test.skip(await page.locator("html").getAttribute("data-lockin-motion-version") !== "6.0", "Requires the staging Motion 6 build");
    await page.evaluate(() => {
      window.__categoryEntranceCount = 0;
      new MutationObserver(records => {
        for (const { target } of records) {
          if (target.hasAttribute("data-motion6-route-enter") && target.querySelector(".questions-category-grid")) {
            window.__categoryEntranceCount += 1;
          }
        }
      }).observe(document.getElementById("main-content"), { subtree: true, attributes: true, attributeFilter: ["data-motion6-route-enter"] });
    });
    await page.locator(".sidebar .nav-btn", { hasText: "Questions" }).click();
    await expect.poll(() => page.evaluate(() => window.__categoryEntranceCount)).toBe(1);
    await expect(page.locator("[data-motion6-route-enter]")).toHaveCount(0);
    await expect(page.locator("[data-motion6-cascade-item]")).toHaveCount(0);
  });

  test("primary study destinations and back navigation share the Dashboard page entrance", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".sidebar .nav-btn", { hasText: "Materials" }).waitFor();
    test.skip(await page.locator("html").getAttribute("data-lockin-motion-version") !== "6.0", "Requires the staging Motion 6 build");
    await page.evaluate(() => {
      window.__studyEntrances = [];
      const main = document.getElementById("main-content");
      new MutationObserver(records => {
        for (const record of records) {
          if (record.attributeName === "data-motion6-route-enter") {
            const mode = record.target.getAttribute("data-motion6-route-enter");
            if (mode) window.__studyEntrances.push({ path: location.hash, mode });
          }
        }
      }).observe(main, { subtree: true, attributes: true, attributeFilter: ["data-motion6-route-enter"] });
    });
    for (const [label, path] of [["Materials", "/materials"], ["Questions", "/questions"], ["Review", "/review"]]) {
      await page.locator(".sidebar .nav-btn", { hasText: label }).click();
      await expect.poll(() => page.evaluate(path => window.__studyEntrances.find(entry => entry.path === "#" + path)?.mode, path)).toBe("pop");
    }
    await page.goBack();
    await expect(page).toHaveURL(/#\/questions$/);
    await expect.poll(() => page.evaluate(() => window.__studyEntrances.filter(entry => entry.path === "#/questions").length)).toBeGreaterThan(1);
    expect(await page.evaluate(() => window.__studyEntrances.filter(entry => entry.path === "#/questions").every(entry => entry.mode === "pop"))).toBe(true);
  });

  test("materials hub keeps one persistent segment indicator while switching routes", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/materials");
    await waitForStartupReady(page);
    const hub = page.locator(".hub-tabs--materials");
    await expect(hub.locator(".hub-materials-indicator")).toHaveCount(1);
    await hub.locator('a[href="#/paper-workspace"]').click();
    await expect(page).toHaveURL(/#\/paper-workspace/);
    await expect(hub.locator('[aria-current="page"]')).toHaveAttribute("href", "#/paper-workspace");
    await expect(hub.locator(".hub-materials-indicator")).toHaveCount(1);
    await hub.locator('a[href="#/materials"]').click();
    await expect(page).toHaveURL(/#\/materials$/);
    await expect(hub.locator(".hub-materials-indicator")).toHaveCount(1);
  });

  test("a press that turns into a drag is cancelled, not left behind", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const button = page.locator(".notifications-menu-wrap .icon-btn");
    await button.waitFor();
    const box = await button.boundingBox();

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-ix-pressed", "");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 120, { steps: 6 });
    await expect(button).not.toHaveAttribute("data-ix-pressed", "");
    await page.mouse.up();
  });

  test("exactly one navigation item is current, and it is decided by the route", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/questions");
    await waitForStartupReady(page);
    await expect(page.locator(".sidebar .nav-btn[aria-current='page']")).toHaveCount(1);
    await expect(page.locator(".sidebar .nav-btn[data-ix-current]")).toHaveCount(1);

    // Focusing a different destination must not move the current marker.
    await page.locator(".sidebar .nav-btn", { hasText: "Review" }).focus();
    await expect(page.locator(".sidebar .nav-btn[aria-current='page']")).toHaveCount(1);
    await expect(page.locator(".sidebar .nav-btn[aria-current='page']")).toContainText("Questions");
  });

  test("the current navigation item shows a single indicator", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/questions");
    await waitForStartupReady(page);
    const current = page.locator(".sidebar .nav-btn[aria-current='page']");
    await expect(current).toHaveCount(1);
    // Background tint only: no ring, no border, no shadow stacked on top.
    expect(await indicatorCount(current)).toBe(1);
  });
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap does not leave hover visuals behind", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const bell = page.locator(".notifications-menu-wrap .icon-btn");
    await bell.waitFor();

    const before = await bell.evaluate((node) => getComputedStyle(node).backgroundColor);
    await bell.tap();
    await expect(page.locator("html")).not.toHaveClass(/ix-hover/);
    await expect(bell).not.toHaveAttribute("data-ix-pressed", "");
    // Close the surface the tap opened, then compare the resting appearance.
    await page.keyboard.press("Escape");
    await bell.tap();
    const after = await bell.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(after).toBe(before);
  });

  test("a long press releases cleanly instead of sticking", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const bell = page.locator(".notifications-menu-wrap .icon-btn");
    await bell.waitFor();
    const box = await bell.boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    await page.touchscreen.tap(point.x, point.y);
    await page.waitForTimeout(700);
    await expect(bell).not.toHaveAttribute("data-ix-pressed", "");
    await expect(page.locator("[data-ix-pressed]")).toHaveCount(0);
  });

  test("navigating away and back leaves no stale interaction state", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".bottom-nav a", { hasText: "Review" }).tap();
    await expect(page.locator(".bottom-nav a[aria-current='page']")).toContainText("Review");
    await page.locator(".bottom-nav a", { hasText: "Dashboard" }).tap();
    await expect(page.locator(".bottom-nav a[aria-current='page']")).toContainText("Dashboard");
    await expect(page.locator("[data-ix-pressed]")).toHaveCount(0);
    await expect(page.locator(".bottom-nav [aria-current='page']")).toHaveCount(1);
  });

  test("a tapped list row keeps no selection", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/notifications");
    await waitForStartupReady(page);
    const filter = page.locator(".notification-filter-actions [role='tab']").first();
    await filter.waitFor();
    await filter.tap();
    // Tabs do hold a selection; rows and cards must not.
    await expect(page.locator("[data-ix-pressed]")).toHaveCount(0);
    await expect(page.locator(".notification-feed-item[data-ix-selected]")).toHaveCount(0);
  });

  test("the filter strip never shows two selections at once", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/notifications");
    await waitForStartupReady(page);
    const tabs = page.locator(".notification-filter-actions [role='tab']");
    await tabs.first().waitFor();
    await expect(page.locator(".notification-filter-actions [aria-selected='true']")).toHaveCount(1);
    await tabs.nth(1).tap();
    await expect(page.locator(".notification-filter-actions [aria-selected='true']")).toHaveCount(1);
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "false");
  });

  test("the bottom bar reflects the route, and one destination at a time", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await expect(page.locator(".bottom-nav a[aria-current='page']")).toHaveCount(1);
    await page.locator(".bottom-nav a", { hasText: "Review" }).tap();
    await expect(page.locator(".bottom-nav a[aria-current='page']")).toHaveCount(1);
    await expect(page.locator(".bottom-nav a[aria-current='page']")).toContainText("Review");
  });

  test("settings back restores the compact list scroll position", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/settings");
    await waitForStartupReady(page);
    const nav = page.locator(".settings-v2-nav");
    await expect(nav).toBeVisible();
    const row = nav.locator('button[aria-controls="settings-v2-detail"]').last();
    await row.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => ({
      main: document.getElementById("main-content").scrollTop,
      window: window.scrollY
    }));
    expect(before.main + before.window).toBeGreaterThan(0);
    await row.tap();
    await expect(page.locator(".settings-v2[data-view='detail']")).toBeVisible();
    await page.locator(".settings-v2-back").tap();
    await expect(page.locator(".settings-v2[data-view='root']")).toBeVisible();
    await expect.poll(() => page.evaluate(saved => Math.abs(document.getElementById("main-content").scrollTop - saved.main) + Math.abs(window.scrollY - saved.window), before)).toBeLessThan(8);
  });

  test("ordinary drawer opening uses consistent displacement across primary pages", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    const durations = [];
    for (const path of ["/", "/materials", "/questions", "/review"]) {
      await page.goto("/#" + path);
      await waitForStartupReady(page);
      const drawer = page.locator("#mobile-drawer");
      const more = page.locator(".bottom-nav button", { hasText: "More" });
      await more.waitFor();
      await expect(drawer).toHaveCSS("visibility", "hidden");
      await page.evaluate(() => {
        window.__drawerOpeningTime = null;
        const el = document.getElementById("mobile-drawer");
        const begin = performance.now();
        const sample = () => {
          const transform = getComputedStyle(el).transform;
          const offset = transform === "none" ? 0 : Math.abs(new DOMMatrixReadOnly(transform).m41);
          if (el.classList.contains("open") && Number.isFinite(offset)) {
            if (window.__drawerOpeningStart == null) window.__drawerOpeningStart = performance.now();
            if (offset <= el.offsetWidth * .1) {
              window.__drawerOpeningTime = performance.now() - window.__drawerOpeningStart;
              return;
            }
          }
          if (performance.now() - begin < 5000) requestAnimationFrame(sample);
        };
        window.__drawerOpeningStart = null;
        requestAnimationFrame(sample);
      });
      await more.tap();
      await expect.poll(() => page.evaluate(() => window.__drawerOpeningTime)).not.toBeNull();
      durations.push(await page.evaluate(() => window.__drawerOpeningTime));
      await expect(drawer).toHaveCSS("visibility", "visible");
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCSS("visibility", "hidden");
    }
    // Broad browser scheduling tolerance: catches divergent presets or snap
    // opens, not small variation in frame timing on loaded CI machines.
    expect(Math.min(...durations)).toBeGreaterThan(30);
    expect(Math.max(...durations) - Math.min(...durations)).toBeLessThan(180);
  });

  test("drawer closing uses a compositor track and removes it at rest", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const drawer = page.locator("#mobile-drawer");
    await page.locator(".bottom-nav button", { hasText: "More" }).tap();
    await expect.poll(() => drawer.evaluate(el => {
      const transform = getComputedStyle(el).transform;
      return transform === "none" ? 0 : Math.abs(new DOMMatrixReadOnly(transform).m41);
    })).toBeLessThan(2);
    const expressive = await drawer.evaluate(el => el.hasAttribute("data-motion6-drawer"));
    // Both builds must animate transform. Only the isolated Motion 6 build
    // exposes the spring's private compositor marker; production uses a CSS
    // transform transition instead, so observe that real track.
    await drawer.evaluate(el => {
      el.addEventListener("transitionrun", event => {
        if (event.target === el && event.propertyName === "transform") el.setAttribute("data-test-close-transform", "true");
      });
    });
    await drawer.locator(".drawer-close").tap();
    if (expressive) {
      await expect(drawer).toHaveAttribute("data-motion6-compositor", "");
    } else {
      await expect(drawer).toHaveAttribute("data-test-close-transform", "true");
    }
    await expect(drawer).toHaveCSS("visibility", "hidden");
    await expect(drawer).not.toHaveAttribute("data-motion6-compositor", "");
    await expect.poll(() => drawer.evaluate(el => el.getAnimations().filter(animation => animation.playState === "running").length)).toBe(0);
  });

  test("drawer closure stays offscreen after its first hidden frame", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const drawer = page.locator("#mobile-drawer");
    await page.locator(".bottom-nav button", { hasText: "More" }).tap();
    await expect(drawer).toHaveCSS("visibility", "visible");
    await expect.poll(() => drawer.evaluate(el => {
      const transform = getComputedStyle(el).transform;
      return transform === "none" ? 0 : Math.abs(new DOMMatrixReadOnly(transform).m41);
    })).toBeLessThan(2);
    await page.evaluate(() => {
      window.__drawerVisibilityFrames = [];
      const el = document.getElementById("mobile-drawer");
      const start = performance.now();
      const sample = () => {
        window.__drawerVisibilityFrames.push(getComputedStyle(el).visibility);
        if (performance.now() - start < 1400) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await drawer.locator(".drawer-close").tap();
    await expect(drawer).toHaveCSS("visibility", "hidden");
    await page.waitForTimeout(500);
    const frames = await page.evaluate(() => window.__drawerVisibilityFrames);
    expect(frames.indexOf("hidden")).toBeGreaterThan(-1);
    expect(frames.slice(frames.indexOf("hidden")).every(value => value === "hidden")).toBe(true);
  });

  test("drawer question entry never re-hides already visible category cards", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".bottom-nav button", { hasText: "More" }).tap();
    const drawer = page.locator("#mobile-drawer");
    await expect(drawer).toHaveClass(/open/);
    await page.evaluate(() => {
      window.__questionRevealTrace = { visible: false, drops: 0, samples: 0, legacyStarts: 0 };
      const trace = window.__questionRevealTrace;
      document.addEventListener("animationstart", event => {
        if (location.hash === "#/questions" && event.animationName === "study-surface-enter" && event.target.closest(".questions-category-grid")) trace.legacyStarts++;
      }, true);
      const start = performance.now();
      const sample = () => {
        const tile = document.querySelector(".page:not(.motion6-route-copy) .questions-category-grid > .catalog-tile");
        if (location.hash === "#/questions" && tile && tile.isConnected) {
          const surface = tile.closest(".page");
          const opacity = Number(getComputedStyle(tile).opacity) * Number(getComputedStyle(surface).opacity);
          trace.samples++;
          if (opacity > .85) trace.visible = true;
          if (trace.visible && opacity < .4) trace.drops++;
        }
        if (performance.now() - start < 3500) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    if (await drawer.locator(".drawer-more-trigger").getAttribute("aria-expanded") === "false") await drawer.locator(".drawer-more-trigger").tap();
    await drawer.getByRole("link", { name: "Questions" }).tap();
    await expect(page).toHaveURL(/#\/questions$/);
    await expect.poll(() => page.evaluate(() => window.__questionRevealTrace.visible)).toBe(true);
    await expect(page.locator("[data-motion6-cascade-item]")).toHaveCount(0);
    await page.waitForTimeout(650);
    const trace = await page.evaluate(() => window.__questionRevealTrace);
    expect(trace.samples).toBeGreaterThan(3);
    expect(trace.drops).toBe(0);
    expect(trace.legacyStarts).toBe(0);
  });

  test("the drawer commits navigation before its exit has finished", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".bottom-nav button", { hasText: "More" }).tap();
    const drawer = page.locator("#mobile-drawer");
    test.skip(await page.locator("html").getAttribute("data-lockin-motion-version") !== "6.0", "Requires the staging Motion 6 build");
    await expect(drawer).toHaveClass(/open/);
    await expect(drawer).toHaveCSS("visibility", "visible");
    await expect.poll(() => drawer.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return Math.abs(document.documentElement.dir === "rtl" ? rect.right - innerWidth : rect.left);
    })).toBeLessThan(2);
    // Observe commit geometry independently of the network and the route module.
    await page.evaluate(() => {
      window.__drawerRouteHandoff = null;
      const observer = new MutationObserver(() => {
        if (location.hash !== "#/materials") return;
        const el = document.getElementById("mobile-drawer");
        const rect = el.getBoundingClientRect();
        const offset = document.documentElement.dir === "rtl" ? rect.right - innerWidth : -rect.left;
        window.__drawerRouteHandoff = { progress: offset / rect.width, visibility: getComputedStyle(el).visibility };
        observer.disconnect();
      });
      observer.observe(document.querySelector(".app-shell"), { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current"] });
    });
    if (await drawer.locator(".drawer-more-trigger").getAttribute("aria-expanded") === "false") await drawer.locator(".drawer-more-trigger").tap();
    await drawer.getByRole("link", { name: "Materials" }).tap();
    await expect(page).toHaveURL(/#\/materials$/);
    await expect.poll(() => page.evaluate(() => window.__drawerRouteHandoff?.visibility)).toBe("visible");
    expect(await page.evaluate(() => window.__drawerRouteHandoff.progress)).toBeLessThan(.65);
    await expect(drawer).toHaveCSS("visibility", "hidden");
    await expect(drawer.locator("[data-motion6-drawer-choice]")).toHaveCount(0);
  });

  test("drawer destinations navigate on the first tap and Search stays in the top bar", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    await page.locator(".bottom-nav button", { hasText: "More" }).tap();

    const drawer = page.locator("#mobile-drawer");
    await expect(drawer).toHaveClass(/open/);
    await expect(drawer.getByRole("link", { name: "Search" })).toHaveCount(0);
    if (await drawer.locator(".drawer-more-trigger").getAttribute("aria-expanded") === "false") await drawer.locator(".drawer-more-trigger").tap();
    await drawer.getByRole("link", { name: "Materials" }).tap();
    await expect(page).toHaveURL(/#\/materials$/);
    await expect(drawer).not.toHaveClass(/open/);
    await expect(drawer).toHaveCSS("visibility", "hidden");

    await page.locator(".bottom-nav button", { hasText: "More" }).tap();
    await drawer.getByRole("link", { name: "Ranked" }).tap();
    await expect(page).toHaveURL(/#\/ranked$/);
    await expect(drawer).not.toHaveClass(/open/);
  });
});

test.describe("keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Space and Enter drive the press state and release it", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/");
    await waitForStartupReady(page);
    const bell = page.locator(".notifications-menu-wrap .icon-btn");
    await bell.waitFor();
    await bell.focus();

    await page.keyboard.down("Space");
    await expect(bell).toHaveAttribute("data-ix-pressed", "");
    await page.keyboard.up("Space");
    await expect(bell).not.toHaveAttribute("data-ix-pressed", "");
  });

  test("a tab strip is a single tab stop", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/notifications");
    await waitForStartupReady(page);
    await page.locator(".notification-filter-actions [role='tab']").first().waitFor();
    // Roving tabindex: only the selected tab is reachable with Tab.
    await expect(page.locator(".notification-filter-actions [role='tab'][tabindex='0']")).toHaveCount(1);
  });
});

test.describe("keyboard on a category strip", () => {
  test.skip(!STOREFRONT_SHIPPED, "The storefront is withheld until commerce launches, so the category strip does not render.");
  test.use({ viewport: { width: 1440, height: 900 } });

  test("arrows move both focus and the selection, and never select two", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/store");
    await waitForStartupReady(page);
    const tabs = page.locator(".store-tabs [role='tab']");
    await tabs.first().waitFor();

    await tabs.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(1)).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".store-tabs [aria-selected='true']")).toHaveCount(1);
    await expect(page.locator(".store-tabs [role='tab'][tabindex='0']")).toHaveCount(1);

    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(0)).toBeFocused();
    await expect(page.locator(".store-tabs [aria-selected='true']")).toHaveCount(1);
  });

  // Skipped until questions are published: the local demo quiz is gone; re-enable with the first published questions.
  test.skip("an unanswered question group is still reachable with Tab", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/questions/demo/microbiology/sheet-1");
    await waitForStartupReady(page);
    const group = page.locator(".demo-answer-list[role='radiogroup']");
    await group.waitFor();
    // Nothing is chosen yet, so the first option carries the tab stop rather
    // than the whole group dropping out of the tab order.
    await expect(page.locator(".demo-answer-list [role='radio'][tabindex='0']")).toHaveCount(1);
    await expect(page.locator(".demo-answer-list [role='radio'][aria-checked='true']")).toHaveCount(0);

    await page.locator(".demo-answer-list [role='radio']").nth(1).click();
    await expect(page.locator(".demo-answer-list [role='radio'][aria-checked='true']")).toHaveCount(1);
    await expect(page.locator(".demo-answer-list [role='radio'][tabindex='0']")).toHaveCount(1);
  });

  test("the selected category shows one indicator, and pressing another clears the first", async ({ page }) => {
    await mockStudent(page);
    await page.goto("/#/store");
    await waitForStartupReady(page);
    const tabs = page.locator(".store-tabs [role='tab']");
    await tabs.first().waitFor();

    await tabs.nth(2).click();
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".store-tabs [data-ix-selected]")).toHaveCount(1);
    // The click must not leave the tab pressed or ringed.
    await expect(page.locator("[data-ix-pressed]")).toHaveCount(0);
    expect(await tabs.nth(2).evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");
  });
});
