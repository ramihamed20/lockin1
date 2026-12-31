import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const updates = [
  { id: "lesson", title: "New lesson", body: "A new sheet is ready.", category: "learning", has_target: true },
  { id: "notice", title: "Platform update", body: "The weekly update is here.", category: "platform", has_target: false }
];

function gate() {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release };
}

async function mockInbox(page, locale = "en") {
  const rows = updates.map((item) => ({ ...item, read_at: null, created_at: "2026-12-02T09:00:00Z" }));
  const state = { revision: 1, logs: [], bulk: null, open: null, holdSummary: null, failBulk: false };
  await withoutServiceWorker(page);
  await page.addInitScript((language) => {
    localStorage.setItem("lock-in.locale", language);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);
  await page.route("**/api/v1/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") return route.fulfill({ json: { user: {
      id: "notification-student", email: "notification@example.test", full_name: "Test Student",
      preferred_language: locale, status: "active", is_email_verified: true, roles: ["student"]
    } } });
    if (pathname === "/api/v1/auth/csrf") return route.fulfill({ json: { csrf_token: "inbox-csrf" } });
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (pathname === "/api/v1/notifications/summary") {
      state.logs.push("summary");
      if (state.holdSummary) await state.holdSummary.wait;
      return route.fulfill({ json: { revision: state.revision, unread_count: rows.filter((item) => !item.read_at).length } });
    }
    if (pathname === "/api/v1/notifications") {
      const unread = searchParams.get("unread") === "true";
      state.logs.push(unread ? "unread" : "all");
      return route.fulfill({ json: { results: unread ? rows.filter((item) => !item.read_at) : rows, next: null } });
    }
    if (pathname === "/api/v1/notifications/read-all") {
      state.logs.push("mark-all");
      if (state.bulk) await state.bulk.wait;
      if (state.failBulk) return route.fulfill({ status: 500, json: { error: { code: "offline", message: "Try again" } } });
      const pending = rows.filter((item) => !item.read_at);
      pending.forEach((item) => { item.read_at = "2026-12-03T09:01:00Z"; });
      state.revision += 1;
      return route.fulfill({ json: { updated: pending.length } });
    }
    const itemAction = /^\/api\/v1\/notifications\/([^/]+)\/(read|open)$/.exec(pathname);
    if (itemAction) {
      const item = rows.find((record) => record.id === itemAction[1]);
      state.logs.push(itemAction[2]);
      if (state.open) await state.open.wait;
      item.read_at = "2026-12-03T09:02:00Z";
      state.revision += 1;
      return route.fulfill({ json: itemAction[2] === "open" ? { route: "/progress" } : item });
    }
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  return { state, rows };
}

test("the bell and inbox share cached rows and roll back a failed mark-all", async ({ page }) => {
  const { state } = await mockInbox(page);
  await page.goto("/#/notifications");
  const bell = page.locator(".notification-bell");
  await expect(bell).toHaveAccessibleName("Notifications · 2 unread");
  await expect(page.locator(".notification-feed")).toContainText("New lesson");
  await bell.click();
  const panel = page.locator(".notifications-dropdown");
  await expect(panel).toContainText("New lesson");
  expect(state.logs.filter((log) => log === "all")).toHaveLength(1);

  state.bulk = gate();
  state.failBulk = true;
  await panel.getByRole("button", { name: "Mark all read" }).click();
  await expect(bell).toHaveAccessibleName("Notifications");
  await expect(page.locator(".notification-feed-row[data-unread]")).toHaveCount(0);
  state.bulk.release();
  await expect(panel.getByRole("status").filter({ hasText: "Notifications could not be marked read." })).toBeVisible();
  await expect(bell).toHaveAccessibleName("Notifications · 2 unread");
  await expect(page.locator(".notification-feed-row[data-unread]")).toHaveCount(2);

  state.failBulk = false;
  await panel.getByRole("button", { name: "Mark all read" }).click();
  await expect(panel.getByRole("button", { name: "All read" })).toBeVisible();
  await expect(bell).toHaveAccessibleName("Notifications");
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  await expect(panel).toHaveCount(0);
  await bell.click();
  await expect(page.locator(".notifications-dropdown")).toContainText("New lesson");
  expect(state.logs.filter((log) => log === "all")).toHaveLength(1);
});

test("opening a notification navigates before a slow badge reconciliation finishes", async ({ page }) => {
  const { state } = await mockInbox(page);
  await page.goto("/#/");
  const bell = page.locator(".notification-bell");
  await expect(bell).toHaveAccessibleName("Notifications · 2 unread");
  await bell.click();
  state.holdSummary = gate();
  try {
    await page.locator(".notifications-dropdown").getByRole("button", { name: /New lesson/ }).click();
    await expect(page).toHaveURL(/#\/progress$/);
    await expect(bell).toHaveAccessibleName("Notifications · 1 unread");
  } finally {
    state.holdSummary.release();
  }
});

test("marking one item as read keeps the inbox open and the unread filter accurate", async ({ page }) => {
  const { state } = await mockInbox(page);
  await page.goto("/#/notifications");
  const unreadTab = page.getByRole("tab", { name: "2 unread" });
  await unreadTab.click();
  await page.getByRole("button", { name: "Mark New lesson as read", exact: true }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await expect(page.getByRole("tab", { name: "1 unread" })).toBeFocused();
  await expect(page.locator(".notification-feed")).not.toContainText("New lesson");
  await expect(page.locator(".notification-feed")).toContainText("Platform update");
  await page.getByRole("tab", { name: "All", exact: true }).click();
  await expect(page.locator(".notification-feed-row").filter({ hasText: "New lesson" })).not.toHaveAttribute("data-unread");
  expect(state.logs.filter((event) => event === "read")).toHaveLength(1);
  expect(state.logs).not.toContain("open");
});

test("Arabic mobile notifications announce an arrival and support reduced motion", async ({ page }) => {
  const { state, rows } = await mockInbox(page, "ar");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/#/notifications");
  const bell = page.locator(".notification-bell");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(bell.locator(".notification-count")).toBeVisible();
  await bell.click();
  rows.unshift({ id: "new", title: "إشعار دراسي جديد", body: "شيت جديد", category: "learning", has_target: false, read_at: null, created_at: "2026-12-03T09:00:00Z" });
  state.revision += 1;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const panel = page.locator(".notifications-dropdown");
  await expect(panel).toContainText("إشعار دراسي جديد");
  await expect(bell.locator("svg")).toHaveCSS("animation-name", "bell-arrived");
  await expect(page.locator(".notifications-menu-wrap").getByRole("status").filter({ hasText: "وصلت إشعارات جديدة" })).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(bell.locator("svg")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".notification-feed-row").first()).toHaveCSS("animation-name", "none");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("a change from a second tab reconciles the bell and the visible feed", async ({ page, context }) => {
  const { state, rows } = await mockInbox(page);
  await page.goto("/#/notifications");
  const bell = page.locator(".notification-bell");
  await expect(bell).toHaveAccessibleName("Notifications · 2 unread");
  await expect(page.locator(".notification-feed-row[data-unread]")).toHaveCount(2);

  const otherTab = await context.newPage();
  await otherTab.route("**/notification-sync-test", (route) => route.fulfill({
    contentType: "text/html",
    body: "<title>Notification sync test</title>"
  }));
  await otherTab.goto(new URL("/notification-sync-test", page.url()).href);
  rows[0].read_at = "2026-12-03T10:00:00Z";
  state.revision += 1;
  await otherTab.evaluate(() => {
    const channel = new BroadcastChannel("lock-in:notifications:notification-student");
    channel.postMessage("changed");
    channel.close();
  });
  await page.bringToFront();
  await expect(bell).toHaveAccessibleName("Notifications · 1 unread");
  await expect(page.locator(".notification-feed-row[data-unread]")).toHaveCount(1);
  await otherTab.close();
});

test("opening notifications focuses only the panel above the topbar and traps keyboard focus", async ({ page }) => {
  await mockInbox(page);
  await page.goto("/#/");
  const bell = page.locator(".notification-bell");
  await bell.click();

  const panel = page.locator(".notifications-dropdown");
  const backdrop = page.locator(".notifications-backdrop");
  await expect(panel).toBeVisible();
  await expect(backdrop).toBeVisible();
  await expect(page.locator(".dropdown-backdrop.open")).toHaveCount(0);

  const layers = await page.evaluate(() => {
    const z = (selector) => Number.parseInt(getComputedStyle(document.querySelector(selector)).zIndex, 10) || 0;
    return {
      topbar: z(".topbar"),
      backdrop: z(".notifications-backdrop"),
      panel: z(".notifications-dropdown")
    };
  });
  expect(layers.backdrop).toBeGreaterThan(layers.topbar);
  expect(layers.panel).toBeGreaterThan(layers.backdrop);

  await expect.poll(async () => page.evaluate(() => {
    const dialog = document.querySelector(".notifications-dropdown");
    return Boolean(dialog && dialog.contains(document.activeElement));
  })).toBe(true);

  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press("Tab");
    const insidePanel = await page.evaluate(() => {
      const dialog = document.querySelector(".notifications-dropdown");
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    expect(insidePanel).toBe(true);
  }

  // Clicking on the backdrop over the topbar dismisses notifications without triggering topbar controls.
  const search = page.locator(".topbar .global-search-desktop-input input");
  const box = await search.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".global-search-panel--desktop")).toHaveCount(0);
});


test("global search keeps keyboard selection visible and restores focus on dismissal", async ({ page }) => {
  await mockInbox(page, "ar");
  await page.goto("/#/notifications");
  const trigger = page.locator(".global-search-desktop-input input");
  const dialog = page.locator(".global-search-panel--desktop");
  await trigger.click();
  await expect(dialog.locator("input")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(dialog.locator(".is-active")).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(dialog.locator(".icon-btn")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await expect(dialog.locator("input")).toBeFocused();
});

test("dashboard topbar keeps the theme switch next to notifications across routes", async ({ page }) => {
  await mockInbox(page, "ar");
  for (const [path, width] of [["/", 1280], ["/notifications", 320], ["/store", 390]]) {
    await page.setViewportSize({ width, height: 840 });
    await page.goto("/#" + path);
    const bar = page.locator("header.topbar.study-bar");
    const toggle = bar.locator(".topbar-theme-toggle");
    const bell = bar.locator(".notification-bell");
    await expect(toggle).toBeVisible();
    await expect(bell).toBeVisible();
    await expect(bar.locator(".page-title")).toHaveCount(0);
    const a = await toggle.boundingBox();
    const b = await bell.boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThan(70);
    expect(Math.min(a.x, b.x)).toBeGreaterThanOrEqual(0);
    expect(Math.max(a.x + a.width, b.x + b.width)).toBeLessThanOrEqual(width);
    const root = page.locator("html");
    const theme = await root.getAttribute("data-theme");
    await toggle.click();
    await expect(root).toHaveAttribute("data-theme", theme === "night" ? "day" : "night");
  }
});
