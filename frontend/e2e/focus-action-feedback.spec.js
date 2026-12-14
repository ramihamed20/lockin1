import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

async function openNotifications(page, state = {}) {
  await withoutServiceWorker(page);
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") return route.fulfill({ json: { user: studentSession() } });
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (pathname === "/api/v1/notifications") await state.refreshGate;
    if (pathname === "/api/v1/notifications/summary") return route.fulfill({ json: { unread_count: 0 } });
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/notifications");
  await expect(page.getByRole("tab", { name: "All" })).toBeVisible();
}

test("notification refresh uses the refresh glyph and exposes the in-flight state", async ({ page }) => {
  const state = {};
  await openNotifications(page, state);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const icon = refresh.locator("svg");
  await expect(refresh).toBeEnabled();
  await expect(icon).toHaveClass(/lucide-refresh-cw/);

  const gate = Promise.withResolvers();
  state.refreshGate = gate.promise;
  try {
    await refresh.click();
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    await expect(refresh).toBeDisabled();
    await expect(icon).toHaveCSS("animation-name", "notifications-refresh-spin");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(icon).toHaveCSS("animation-name", "none");
  } finally {
    gate.resolve();
  }
  await expect(refresh).toBeEnabled();
  await expect(refresh).toHaveAttribute("aria-busy", "false");
});

test("mobile tab selection glides with transform and remains visible with reduced motion", async ({ page }) => {
  await openNotifications(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const tabs = page.locator(".notification-filter-actions");
  const all = tabs.getByRole("tab", { name: "All" });
  const unread = tabs.getByRole("tab", { name: "Unread" });
  await tabs.evaluate((list) => {
    const observer = new MutationObserver(() => {
      const glider = list.querySelector(".ix-glider");
      if (glider) list.dataset.glideTransition = getComputedStyle(glider).transitionProperty;
    });
    observer.observe(list, { childList: true });
  });
  await unread.click();
  await expect(unread).toHaveAttribute("aria-selected", "true");
  await expect(tabs).toHaveAttribute("data-glide-transition", "transform");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(tabs.locator(".ix-glider")).toHaveCount(0);
  await unread.focus();
  await unread.press("ArrowLeft");
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute("aria-selected", "true");
  await expect(all).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(tabs).not.toHaveAttribute("data-gliding");
});

test("the Arabic sign-in return arrow is mirrored once", async ({ page }) => {
  await withoutServiceWorker(page);
  await page.route("**/api/v1/**", (route) => route.fulfill({
    status: 403, json: { error: { code: "not_authenticated", message: "Authentication required." } }
  }));
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "ar"));
  await page.goto("/#/reset-password?token=e2e-reset");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const back = page.getByRole("link", { name: "العودة إلى تسجيل الدخول" });
  await expect(back.locator("svg")).toHaveClass(/lucide-chevron-left/);
  await expect(back.locator("svg")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
});
