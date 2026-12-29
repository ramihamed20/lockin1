import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

/** Small navigation affordances that were missing rather than broken. */

async function mockStudent(page, materialCount = 0, locale = "en") {
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    // The gated routes need the access contract answered before they render.
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: { id: "nav", email: "nav@example.test", full_name: "Nav Student", preferred_language: locale, status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } }) });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    if (pathname === "/api/v1/catalog/materials" && materialCount) {
      const results = Array.from({ length: materialCount }, (_, index) => ({
        slug: `test-material-${index}`, title: `Test material ${index + 1}`, sheetCount: 3, sheets: []
      }));
      await route.fulfill({ json: { count: results.length, results } });
      return;
    }
    if (route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ count: 0, results: [] }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by the navigation tests" } }) });
  });
}

// The dashboard answers to both "/" and "/dashboard". Matching "/" on equality
// alone left the second one with nothing highlighted and no aria-current, so a
// screen reader could not say which destination was open.
for (const route of ["/#/", "/#/dashboard"]) {
  test(`the dashboard destination is marked current at ${route}`, async ({ page }) => {
    await mockStudent(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(route);
    const dashboard = page.locator(".sidebar .nav-btn", { hasText: "Dashboard" });
    await expect(dashboard).toHaveClass(/active/);
    await expect(dashboard).toHaveAttribute("aria-current", "page");
    // Exactly one destination claims to be the current page.
    await expect(page.locator(".sidebar .nav-btn[aria-current='page']")).toHaveCount(1);
  });
}

test("the bottom bar marks the dashboard current on both of its routes", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/dashboard");
  await expect(page.locator(".bottom-nav")).toBeVisible();
  await expect(page.locator(".bottom-nav button")).toHaveCount(0);
  await expect(page.locator('.bottom-nav a[href="#/progress"]')).toBeVisible();
  await expect(page.locator(".bottom-nav a[aria-current='page']")).toHaveCount(1);
  await expect(page.locator(".bottom-nav a[aria-current='page']")).toContainText("Dashboard");
});

// Store and Progress are both Personal, but they sat either side of the Social
// pair, and the sidebar labels a group whenever it changes between consecutive
// items - so "Personal" was printed twice.
test("the sidebar names each destination group once", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/");
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".sidebar .rail-expand")).toHaveCount(0);
  await expect(page.locator(".sidebar .nav-list")).toHaveCSS("overflow-y", "auto");
  for (const path of ["study-plan", "bookmarks", "achievements", "settings"]) {
    const link = page.locator('.sidebar a[href="#/' + path + '"]');
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport();
  }
  const headings = await page.locator(".sidebar .nav-section-label").allTextContents();
  expect(headings.length).toBeGreaterThan(0);
  expect(new Set(headings).size, `duplicate group headings: ${headings.join(", ")}`).toBe(headings.length);
});

test("light-theme sidebar section labels meet text contrast", async ({ page }) => {
  await mockStudent(page);
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.theme", "light");
    localStorage.setItem("lock-in.theme.settings", JSON.stringify({ theme: "light", autoTheme: false }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/");
  const ratios = await page.locator(".sidebar .nav-section-label").evaluateAll((labels) => {
    const rgba = (value) => (value.match(/[\d.]+/g) || []).map(Number);
    const linear = (value) => {
      const channel = value / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    };
    const luminance = (color) => .2126 * linear(color[0]) + .7152 * linear(color[1]) + .0722 * linear(color[2]);
    return labels.map((label) => {
      const foreground = rgba(getComputedStyle(label).color);
      const background = rgba(getComputedStyle(label.closest(".sidebar")).backgroundColor);
      const alpha = foreground[3] ?? 1;
      const painted = foreground.slice(0, 3).map((channel, index) => channel * alpha + background[index] * (1 - alpha));
      const [lighter, darker] = [luminance(painted), luminance(background)].sort((a, b) => b - a);
      return (lighter + .05) / (darker + .05);
    });
  });
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
});

test("Account is absent from navigation menus while Profile remains available", async ({ page }) => {
  await mockStudent(page);

  for (const viewport of [
    { width: 390, height: 844, compact: true },
    { width: 768, height: 1024, compact: false },
    { width: 1440, height: 900, compact: false }
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/#/");

    if (viewport.compact) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.getByRole("dialog", { name: "Mobile navigation" });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText("Account", { exact: true })).toHaveCount(0);
      // The drawer no longer carries the reader's identity: no name, no email,
      // and no profile row. Profile itself is still one tap away through the
      // account menu, which this test goes on to check for every viewport.
      await expect(drawer.locator(".drawer-profile")).toHaveCount(0);
      await expect(drawer.locator("a[href='#/profile']")).toHaveCount(0);
      await expect(drawer.getByText("student@example.test")).toHaveCount(0);
      // The streak follows the navigation.
      await expect(drawer.getByRole("navigation", { name: "Mobile navigation destinations" })).toBeVisible();
      await expect(drawer.getByRole("link", { name: "Settings" })).toBeVisible();
      await expect(drawer.getByRole("button", { name: "Log out" })).toBeVisible();
      const gap = await drawer.evaluate((element) => {
        const scroll = element.querySelector(".drawer-scroll");
        const nav = scroll.querySelector(".drawer-navigation");
        const streak = scroll.querySelector(".drawer-streak-card");
        return Math.round(streak.getBoundingClientRect().top - nav.getBoundingClientRect().bottom);
      });
      expect(gap).toBeLessThanOrEqual(24);
      await page.getByRole("button", { name: "Close navigation" }).click();
    } else {
      const sidebar = page.locator(".sidebar");
      await expect(sidebar).toBeVisible();
      await expect(sidebar.getByText("Account", { exact: true })).toHaveCount(0);
    }

    await page.getByRole("button", { name: "Open profile menu" }).click();
    const profileMenu = page.locator("#profile-menu");
    await expect(profileMenu).toBeVisible();
    await expect(profileMenu.getByText("Account", { exact: true })).toHaveCount(0);
    const profileLink = profileMenu.locator("a[href='#/profile']");
    await expect(profileLink).toContainText(/Profile/);
    await expect(profileLink).toHaveAttribute("href", "#/profile");
    await page.keyboard.press("Escape");
  }
});

// Opening search from the topbar icon means the intent is to type. The icon is
// the compact shells route to search - wider viewports carry the field itself.
test("search from the topbar icon opens its dialog with the field focused", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");
  await page.locator(".topbar-search-action").click();
  await expect(page).toHaveURL(/#\/$/);
  const searchDialog = page.getByRole("dialog", { name: "Search" });
  await expect(searchDialog).toBeVisible();
  const field = searchDialog.getByRole("combobox", { name: "Search" });
  await expect(field).toBeFocused();
});

// A visit that already carries a query came from a submitted search, where the
// results deserve attention more than the box does.
test("a search opened with a query does not steal focus from its results", async ({ page }) => {
  await mockStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/search?q=anatomy");
  const field = page.locator(".page-shell input[type='search']");
  await expect(field).toHaveValue("anatomy");
  await expect(field).not.toBeFocused();
});


for (const entry of ["sidebar", "bottom", "drawer"]) {
  test(`materials entrance plays on each visit from ${entry}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockStudent(page);
    await page.setViewportSize(entry === "sidebar" ? { width: 1440, height: 900 } : { width: 390, height: 844 });
    await page.goto("/#/");
    await expect(page.locator("#startup-intro")).toHaveCount(0, { timeout: 15000 });
    await page.locator(".page-shell").waitFor();
    test.skip(await page.locator("html").getAttribute("data-lockin-motion-version") !== "6.0", "Requires a Motion 6 build");
    await page.evaluate(() => {
      window.__materialsEntrances = [];
      const observer = new MutationObserver(records => {
        for (const { target } of records) {
          if (location.hash !== "#/materials" || !target.hasAttribute("data-motion6-route-enter")) continue;
          window.__materialsEntrances.push({
            content: Boolean(target.querySelector("#cohort-materials-heading")),
            skeleton: Boolean(target.querySelector("[data-route-loading]")),
          });
        }
      });
      observer.observe(document.getElementById("main-content"), {
        subtree: true, attributes: true, attributeFilter: ["data-motion6-route-enter"],
      });
    });
    for (let visit = 1; visit <= 2; visit += 1) {
      if (entry === "drawer") await page.getByRole("button", { name: "Open navigation" }).click();
      const nav = page.locator(entry === "sidebar" ? ".sidebar" : entry === "bottom" ? ".bottom-nav" : "#mobile-drawer");
      await nav.locator("a[href='#/materials']").click();
      await expect(page.locator(".catalog-sheet-directory[aria-labelledby=cohort-materials-heading]")).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.__materialsEntrances.length)).toBe(visit);
      expect(await page.evaluate(() => window.__materialsEntrances.at(-1))).toEqual({ content: true, skeleton: false });
      await expect(page.locator("[data-motion6-route-enter]")).toHaveCount(0);
      await page.locator(entry === "sidebar" ? ".sidebar a[href='#/']" : ".bottom-nav a[href='#/']").click();
      await expect(page.locator("#cohort-materials-heading")).toHaveCount(0);
    }
  });
}


test("long materials directory animates visible cards and opens the drawer before any scroll", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await mockStudent(page, 40);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");
  await expect(page.locator("#startup-intro")).toHaveCount(0, { timeout: 15000 });
  await page.locator(".page-shell").waitFor();
  test.skip(await page.locator("html").getAttribute("data-lockin-motion-version") !== "6.0", "Requires the staging Motion 6 build");
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.__catalogMotion = [];
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (location.hash === "#/materials") {
        window.__catalogMotion.push({
          card: this.matches(".sheet-library-card"),
          fullPage: this.matches(".page"),
          drawer: this.matches(".mobile-drawer"),
          frames: Array.isArray(frames) ? frames : [],
        });
      }
      return animation;
    };
  });
  await page.locator(".bottom-nav a[href='#/materials']").click();
  const main = page.locator("#main-content");
  const cards = page.locator("[data-materials-render-grid] > .sheet-library-card");
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(18);
  await expect.poll(() => page.evaluate(() => window.__catalogMotion.filter(entry => entry.card).length)).toBeGreaterThan(0);
  const entrance = await page.evaluate(() => window.__catalogMotion);
  expect(entrance.some(entry => entry.fullPage)).toBe(false);
  expect(entrance.filter(entry => entry.card).length).toBeLessThan(await cards.count());
  await expect.poll(() => main.evaluate(element => element.scrollTop)).toBe(0);

  for (const scrollTop of [0, 300, 0]) {
    if (scrollTop) await expect.poll(() => main.evaluate(element => Math.max(element.scrollHeight - element.clientHeight, document.documentElement.scrollHeight - window.innerHeight))).toBeGreaterThanOrEqual(scrollTop);
    await main.evaluate((element, top) => {
      if (element.scrollHeight - element.clientHeight >= top && element.scrollHeight > element.clientHeight) element.scrollTo({ top, behavior: "instant" });
      else window.scrollTo({ top, behavior: "instant" });
    }, scrollTop);
    await expect.poll(() => main.evaluate(element => element.scrollTop + window.scrollY)).toBe(scrollTop);
    const before = await page.evaluate(() => window.__catalogMotion.filter(entry => entry.drawer).length);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect.poll(() => page.evaluate(() => window.__catalogMotion.filter(entry => entry.drawer).length)).toBeGreaterThan(before);
    const opening = await page.evaluate(() => window.__catalogMotion.filter(entry => entry.drawer).at(-1));
    expect(opening.frames.length).toBeGreaterThan(2);
    expect(opening.frames[0].transform).not.toBe(opening.frames.at(-1).transform);
    expect(opening.frames.at(-1).transform).toBe("translate3d(0px, 0, 0)");
    await expect(page.locator(".mobile-drawer")).not.toHaveAttribute("data-motion6-compositor", "");
    await page.getByRole("button", { name: "Close navigation" }).click();
    await expect(page.locator(".mobile-drawer")).toBeHidden();
  }
});

for (const [name, viewport, locale] of [
  ["iphone", { width: 390, height: 844 }, "en"],
  ["android-rtl", { width: 360, height: 640 }, "ar"],
  ["short-phone", { width: 320, height: 430 }, "en"],
  ["ipad", { width: 768, height: 1024 }, "en"],
  ["desktop", { width: 1440, height: 900 }, "en"],
]) {
  test(`rebuilt drawer preserves live calendar, routes and appearance on ${name}`, async ({ page }, testInfo) => {
    await mockStudent(page, 0, locale);
    await page.route("**/api/v1/progression/streak", route => route.fulfill({ json: {
      current_days: 1,
      longest_days: 5,
      calendar: { start: "2026-12-01", today: "2026-12-27", qualified_days: ["2026-12-21", "2026-12-25", "2026-12-27"] },
    } }));
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/#/settings");
    const drawer = page.locator("#mobile-drawer");
    // Wait for the actual responsive shell: the auth bootstrap can render
    // neither trigger yet, so a synchronous visibility probe races desktop.
    const trigger = page.locator(".sidebar .streak-mini:visible, .mobile-menu:visible");
    await expect(trigger).toHaveCount(1);
    await trigger.click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".drawer-close")).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const links = drawer.locator(".drawer-main-group a");
    await expect(links).toHaveCount(6);
    const paths = await links.evaluateAll(items => items.map(item => item.getAttribute("href")));
    expect(paths).toEqual(["#/materials", "#/questions", "#/review", "#/study-plan", "#/bookmarks", "#/progress"]);
    expect(await links.evaluateAll(items => items.map(item => item.querySelector("svg").dataset.lockinIcon)))
      .toEqual(["study", "questions", "review", "plan", "saved", "progress"]);
    const extra = drawer.locator(".drawer-navigation");
    await expect(drawer.locator(".drawer-scroll")).toHaveCSS("overflow-y", "auto");
    await expect(page.locator("html")).toHaveCSS("overflow-y", "hidden");
    await expect(page.locator(".drawer-backdrop")).toHaveCSS("touch-action", "none");
    await expect(extra.locator('a[href="#/settings"]')).toHaveAttribute("aria-current", "page");
    await expect(extra.locator('a[href="#/wallet"], a[href="#/subscription"]')).toHaveCount(1);
    for (const path of ["analysis", "ranked", "notifications", "achievements"]) {
      await expect(extra.locator(`a[href="#/${path}"]`)).toBeVisible();
    }
    await expect(drawer.locator(".drawer-streak-day")).toHaveCount(7);
    await expect.poll(() => drawer.locator(".drawer-streak-day").evaluateAll(items => items.map(item => item.dataset.active))).toEqual(["true", "false", "false", "false", "true", "false", "true"]);
    expect(await drawer.locator(".drawer-streak-count").evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
    if (locale === "en") await expect(drawer.locator(".drawer-streak-count")).toHaveText("1 day");
    await expect(drawer.locator(".drawer-planned-group [aria-disabled=true]")).toHaveCount(2);
    await expect(drawer.locator(".drawer-planned-group a")).toHaveCount(0);
    const bounds = await drawer.boundingBox();
    expect(bounds.width).toBeLessThanOrEqual(384);
    expect(Math.abs(bounds.width - Math.min(viewport.width * .9, 384))).toBeLessThan(2);
    const heights = await links.evaluateAll(items => items.map(item => item.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const themes = drawer.locator(".drawer-theme-options button");
    await expect(themes).toHaveCount(4);
    for (const theme of ["dawn", "day", "sunset", "night"]) {
      const choice = drawer.locator(`[data-theme-option="${theme}"]`);
      await choice.click();
      await expect(choice).toHaveAttribute("aria-checked", "true");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      if (name === "iphone") await page.screenshot({ path: testInfo.outputPath(`drawer-${theme}.png`) });
    }
    await drawer.locator(".drawer-logout").scrollIntoViewIfNeeded();
    await expect(drawer.locator(".drawer-logout")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    await expect(trigger).toHaveCount(1);
    await trigger.click();
    await expect(drawer.locator(".drawer-navigation")).toBeVisible();
    await drawer.locator('a[href="#/ranked"]').click();
    await expect(page).toHaveURL(/#\/ranked$/);
    await expect(drawer).toBeHidden();
  });
}

// Keep the first focus target temporarily hidden, as it can be while the
// drawer's motion layer commits its RTL geometry. The production modal must
// acquire focus once the close control becomes visible, without test-side focus.
test("RTL drawer acquires keyboard focus when its close control becomes visible", async ({ page }) => {
  await mockStudent(page, 0, "ar");
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/settings");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const trigger = page.locator(".mobile-menu:visible");
  await expect(trigger).toBeVisible();
  const delayedVisibility = await page.addStyleTag({ content: "#mobile-drawer.open .drawer-close { visibility: hidden !important; }" });
  await trigger.click();
  const drawer = page.locator("#mobile-drawer");
  const close = drawer.locator(".drawer-close");
  await expect(drawer).toBeVisible();
  await expect(close).toBeHidden();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await delayedVisibility.evaluate(element => element.remove());
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(drawer.locator(".drawer-logout")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("scrolling the open drawer and its backdrop leaves the page in place", async ({ page }) => {
  await mockStudent(page, 0, "en");
  await page.setViewportSize({ width: 390, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/settings");
  await page.locator(".mobile-menu").click();
  const drawer = page.locator("#mobile-drawer");
  await expect(drawer.locator(".drawer-close")).toBeFocused();
  await expect(drawer.locator(".drawer-more-trigger")).toHaveCount(0);
  const list = drawer.locator(".drawer-scroll");
  const initial = await page.evaluate(() => scrollY);
  await page.mouse.move(120, 230);
  await page.mouse.wheel(0, 2400);
  await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.mouse.wheel(0, 500);
  await page.mouse.move(385, 230);
  await page.mouse.wheel(0, 500);
  await expect(drawer.locator(".drawer-logout")).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(initial);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(initial);
});
