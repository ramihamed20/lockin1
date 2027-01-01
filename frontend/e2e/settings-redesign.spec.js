import { waitForStartupReady } from "./helpers/startupReady.js";
import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";
import { studentSession } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.use({ serviceWorkers: "block" });

async function server(page, locale) {
  await mockStudentApi(page);
  await page.addInitScript(locale => {
    localStorage.setItem("lock-in.locale", locale);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);
  const user = studentSession({ username: "lockin_student", full_name: "Lockin Student", preferred_language: locale, policy_version: POLICY_VERSION, policy_accepted_at: "2026-10-26T10:00:00Z" });
  const state = { confirmations: 0, deletionStatus: "not_requested", profileWrites: [], pageReads: [], revokes: [], emails: [], preferences: [{ category: "learning", channel: "push", enabled: true, available: true, required: false }, { category: "learning", channel: "in_app", enabled: true, available: true, required: false }, { category: "security", channel: "in_app", enabled: true, available: true, required: true }] };
  const sessions = [["phone", "Safari on iPhone", true], ["tablet", "Safari on iPad", false], ["laptop", "Chrome on Windows computer", false], ["unknown", "Another browser", false]].map(([id, device_label, is_current]) => ({ id, device_label, is_current, created_at: "2026-10-01T12:00:00Z", last_seen_at: "2026-10-26T16:00:00Z", expires_at: "2026-11-01T12:00:00Z" }));
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/v1/auth/csrf", route => route.fulfill({ json: { csrf_token: "synthetic-csrf" } }));
  await page.route("**/api/v1/account/**", async route => {
    const req = route.request(); const path = new URL(req.url()).pathname;
    if (path.endsWith("/connected-accounts")) return route.fulfill({ json: { email: {address: user.email, verified: true, has_password: true}, providers: {google: {configured: true, linked: true, email: user.email, can_unlink: true}, telegram: {configured: true, linked: false}}, passkeys: {count: 1} } });
    if (path.endsWith("/passkeys")) return route.fulfill({json: {passkeys: [{id: "passkey-1", device_label: "iPhone Passkey"}]}});
    if (path.endsWith("/sessions")) return route.fulfill({ json: { sessions: sessions.filter(session => !state.revokes.includes(session.id)) } });
    if (path.includes("/sessions/") && req.method() === "DELETE") { state.revokes.push(path.split("/").at(-1)); return route.fulfill({ status: 204 }); }
    if (path.endsWith("/deletion/confirm")) { state.confirmations += 1; state.deletionStatus = "confirmed"; return route.fulfill({ json: { status: "confirmed", request: { policy_version: "test" } } }); }
    if (path.endsWith("/deletion")) return route.fulfill({ json: { status: state.deletionStatus, request: null } });
    if (path.endsWith("/data-export")) return route.fulfill({ json: { account: { full_name: "Lockin Student" } } });
    if (path.endsWith("/email")) { state.emails.push(req.postDataJSON()); return route.fulfill({ json: { status: "confirmation_required" } }); }
    if (path.endsWith("/profile")) { state.profileWrites.push(req.postDataJSON()); return route.fulfill({ json: { user: { ...user, ...req.postDataJSON() } } }); }
    return route.fulfill({ json: { status: "updated" } });
  });
  await page.route("**/api/v1/payments?*", route => {
    const page = Number(new URL(route.request().url()).searchParams.get("page")); state.pageReads.push(page);
    return route.fulfill({ json: { count: 11, next: page === 1 ? "/api/v1/payments?page=2" : null, previous: page === 2 ? "/api/v1/payments?page=1" : null, results: [{ id: `payment-${page}`, amount_minor: 12500, currency: "LYD", currency_exponent: 3, method: "libyana", created_at: "2026-10-25T10:00:00Z", status: page === 1 ? "refunded" : "pending", refunded_amount_minor: page === 1 ? 12500 : 0, price_snapshot: { plan_title: page === 1 ? "Midterm plan" : "Year plan" }, manual_submission: { status: "approved" } }] } });
  });
  await page.route("**/api/v1/notifications/preferences", route => {
    if (route.request().method() === "PUT") state.preferences = route.request().postDataJSON().map(item => ({ ...item, available: true, required: item.category === "security" }));
    return route.fulfill({ json: state.preferences });
  });
  await page.route("**/api/v1/notifications/study-reminder", route => route.fulfill({ json: { enabled: false, time: "18:00", timezone: "Africa/Tripoli", locale, revision: 0 } }));
  return state;
}

for (const config of [{ name: "phone-ar", width: 320, height: 740, locale: "ar" }, { name: "phone-en", width: 390, height: 844, locale: "en" }, { name: "ipad-ar", width: 820, height: 1180, locale: "ar" }, { name: "ipad-landscape-ar", width: 1180, height: 820, locale: "ar" }, { name: "desktop-en", width: 1440, height: 1000, locale: "en" }]) {
  test.describe(`settings redesign ${config.name}`, () => {
    test.use({ viewport: { width: config.width, height: config.height }, hasTouch: true, serviceWorkers: "block" });
    test("search and section navigation are usable at this size", async ({ page }) => {
      await server(page, config.locale);
      await page.goto("/#/settings");
      await waitForStartupReady(page);
      const nav = page.locator(".settings-v2-nav");
      await expect(nav.getByRole("searchbox")).toBeVisible({ timeout: 15000 });
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-settings.png`, fullPage: true });
      const tiles = await nav.locator(".settings-v2-icon").evaluateAll(icons => icons.map(icon => ({
        size: icon.getBoundingClientRect().width,
        row: icon.closest("button").getBoundingClientRect().height,
        ink: getComputedStyle(icon.querySelector("svg")).color,
        fill: getComputedStyle(icon).backgroundColor
      })));
      expect(new Set(tiles.map(tile => tile.fill)).size).toBe(tiles.length);
      expect(tiles.every(tile => tile.row >= 60 && tile.size >= 38 && tile.ink === "rgb(255, 255, 255)")).toBe(true);
      await nav.getByRole("searchbox").fill("payment history");
      await expect(nav.locator("ul button")).toHaveCount(1);
      await nav.locator("ul button").click();
      await expect(page.locator("#settings-billing")).toBeVisible();
      await expect(page.locator("#settings-payment-history-heading")).toBeFocused();
      await expect(page).toHaveURL(/focus=payment-history/);
      if (config.width < 1100) {
        await page.locator(".settings-v2-back").click();
        await expect(nav.getByRole("searchbox")).toHaveValue("payment history");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
    test("devices show distinct silhouettes and revocation requires confirmation", async ({ page }) => {
      const state = await server(page, config.locale);
      await page.goto("/#/settings?section=devices");
      await waitForStartupReady(page);
      for (const type of ["phone", "tablet", "computer", "unknown"]) await expect(page.locator(`.settings-device-art[data-device-type="${type}"]`)).toHaveCount(1);
      await expect(page.locator(".settings-device.is-current")).toHaveCount(1);
      const tablet = page.locator(".settings-device").filter({ has: page.locator('[data-device-type="tablet"]') });
      await tablet.locator("summary").click();
      await tablet.getByRole("button").click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible(); expect(state.revokes).toEqual([]);
      await dialog.locator(".btn-danger").click();
      await expect.poll(() => state.revokes).toEqual(["tablet"]);
      await expect(page.locator('[data-device-type="tablet"]')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-devices.png`, fullPage: true });
    });
    test("payment history uses final refund status and visits the next server page", async ({ page }) => {
      const state = await server(page, config.locale);
      await page.goto("/#/settings?section=billing");
      await waitForStartupReady(page);
      await expect(page.locator(".settings-payment-status")).toHaveText(config.locale === "ar" ? "مستردة" : "Refunded");
      await page.locator(".settings-payment summary").click();
      await expect(page.locator(".settings-payment-detail")).toContainText("payment-1");
      await expect(page.locator(".settings-payment-detail")).toContainText(/12[.,]5/);
      await page.locator(".settings-payment-paging button").last().click();
      await expect(page.locator(".settings-payments")).toContainText("Year plan");
      expect(state.pageReads).toEqual([1, 2]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-payments.png`, fullPage: true });
    });
    test("student notification options are concise and server categories are hidden", async ({ page }) => {
      await server(page, config.locale);
      let preferenceRequests = 0;
      await page.route("**/api/v1/notifications/preferences", route => { preferenceRequests += 1; return route.fulfill({ json: [] }); });
      await page.goto("/#/settings?section=notifications");
      await waitForStartupReady(page);
      await expect(page.locator("#settings-notification-preferences")).toHaveCount(0);
      await expect(page.locator("#settings-reminder").getByRole("switch").first()).not.toBeChecked();
      await expect(page.locator("#settings-reminder").getByRole("switch")).toHaveCount(2);
      await expect(page.locator('#settings-reminder :is(details, select, input[type="time"], button[aria-pressed])')).toHaveCount(0);
      await expect(page.locator("#settings-device-push")).not.toContainText(/Send a test notification|إرسال إشعار تجريبي/);
      expect(preferenceRequests).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-notifications.png`, fullPage: true });
    });
    test("security cards navigate directly to password, email and passkey management", async ({ page }) => {
      await server(page, config.locale);
      await page.goto("/#/settings?section=security");
      await waitForStartupReady(page);
      const connected = page.locator("#settings-connected-accounts");
      await expect(connected.locator(".settings-provider-card")).toHaveCount(3);
      await expect(connected.locator('[data-provider="google"] .settings-method-status')).toHaveAttribute("data-tone", "active");
      await expect(connected.locator('[data-provider="telegram"] .settings-method-status')).toHaveAttribute("data-tone", "ready");
      await expect(connected.locator('[data-provider="passkeys"] .settings-method-status')).toHaveAttribute("data-tone", "active");
      await expect(connected.locator('[data-provider="email"] .settings-method-status')).toHaveAttribute("data-tone", "active");
      await expect(connected.locator(".settings-provider-card--email")).toHaveCount(0);
      await expect(connected.locator('[data-provider="email"] button[aria-haspopup="dialog"]')).toHaveCount(2);
      await expect(connected.locator(".settings-provider-icon--telegram svg")).toHaveCSS("width", "44px");
      await expect(connected.locator('[data-provider="passkeys"] .btn')).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      if (config.width < 1100) await expect(page.locator(".settings-v2-back")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-credentials.png`, animations: "disabled" });
      const buttonShapes = await connected.locator(".btn, .credential-links button").evaluateAll(buttons => buttons.map(button => ({
        radius: parseFloat(getComputedStyle(button).borderTopLeftRadius),
        height: button.getBoundingClientRect().height
      })));
      expect(buttonShapes.every(shape => shape.radius <= 12 && shape.height >= 44)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const email = page.locator("#settings-email");
      await connected.getByRole("button", { name: config.locale === "ar" ? "تغيير البريد الإلكتروني" : "Change email" }).click();
      await expect(email.locator('input[type="email"]')).toBeVisible();
      await expect(page).toHaveURL(/focus=email/);
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-security.png`, fullPage: true });
      await expect(email).toHaveRole("dialog");
      await page.keyboard.press("Escape");
      await expect(email).toHaveCount(0);
      await connected.getByRole("button", { name: config.locale === "ar" ? "إدارة" : "Manage", exact: true }).click();
      await expect(page.locator("#settings-passkeys-heading")).toBeVisible();
      await expect(page).toHaveURL(/focus=passkeys/);
      await expect(page.locator(".settings-square-action")).toHaveCount(2);
    });
    test("theme tiles replace app preview artwork and hide study character", async ({ page }) => {
      await server(page, config.locale);
      await page.goto("/#/settings?section=appearance");
      await waitForStartupReady(page);
      await expect(page.locator(".settings-theme-swatch")).toHaveCount(4);
      await expect(page.locator("#settings-themes img")).toHaveCount(0);
      await expect(page.locator("#settings-character")).toHaveCount(0);
      await expect(page.locator("#settings-owned-themes")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/settings-preview/${config.name}-appearance.png`, fullPage: true });
    });
    test("privacy exports data without opening deletion and security accepts an email change request", async ({ page }) => {
      const state = await server(page, config.locale);
      await page.goto("/#/settings?section=privacy");
      await waitForStartupReady(page);
      await expect(page.locator("#settings-deletion-form")).toHaveCount(0);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: config.locale === "ar" ? /تنزيل نسخة من بياناتك/ : /Download a copy of your data/ }).click();
      expect((await download).suggestedFilename()).toBe("lockin-personal-data.json");
      await expect(page.locator("#settings-deletion-form")).toHaveCount(0);
      await page.goto("/#/settings?section=security");
      await waitForStartupReady(page);
      const email = page.locator("#settings-email");
      const password = page.locator("#settings-password");
      await expect(password.locator("input")).toHaveCount(0);
      await expect(email.locator("input")).toHaveCount(0);
      const editPassword = page.locator(".credential-links button").last();
      await editPassword.click();
      await expect(password.locator("input")).toHaveCount(3);
      await password.locator("input").first().fill("discard-this-draft");
      await password.locator(".credential-cancel").click();
      await expect(password.locator("input")).toHaveCount(0);
      await editPassword.click();
      await expect(password.locator("input").first()).toHaveValue("");
      await page.keyboard.press("Escape");
      await page.locator(".credential-links button").first().click();
      await email.locator('input[type="email"]').fill("new@example.test");
      await email.locator('input[type="password"]').fill("synthetic-password");
      await email.locator("form").getByRole("button", { name: config.locale === "ar" ? /البريد/ : /email/i }).click();
      await expect(email.getByRole("status")).toBeVisible();
      expect(state.emails).toEqual([{ new_email: "new@example.test", current_password: "synthetic-password" }]);
      await expect(email.locator('input[type="password"]')).toHaveValue("");
    });
  });
}

// The settings sidebar and the detail column share a fixed desktop frame.
// Long sections must scroll inside the detail column instead of stretching the
// sidebar, including touch-enabled iPad landscape and the desktop breakpoint.
for (const viewport of [{ width: 1440, height: 900 }, { width: 1180, height: 820 }, { width: 1100, height: 720 }]) {
  test(`settings columns remain stable across short and long sections at ${viewport.width}px`, async ({ page }) => {
    await server(page, "en");
    await page.setViewportSize(viewport);
    await page.goto("/#/settings?section=account");
    await waitForStartupReady(page);

    const frame = page.locator(".settings-v2");
    const nav = frame.locator(".settings-v2-nav");
    const detail = frame.locator(".settings-v2-detail");
    await expect(nav).toBeVisible();
    await expect(detail).toBeVisible();
    const heights = await frame.evaluate(element => {
      const height = node => node.getBoundingClientRect().height;
      return {
        frame: height(element),
        sidebar: height(element.querySelector(".settings-v2-nav")),
        detail: height(element.querySelector(".settings-v2-detail"))
      };
    });
    expect(heights.frame).toBeGreaterThan(300);
    expect(Math.abs(heights.sidebar - heights.detail)).toBeLessThan(2);
    expect(await detail.evaluate(element => getComputedStyle(element).overflowY)).toBe("auto");

    for (const section of ["appearance", "devices", "billing", "notifications", "updates", "privacy", "account"]) {
      await page.evaluate(id => { window.location.hash = `#/settings?section=${id}`; }, section);
      await expect(frame).toHaveAttribute("data-active-section", section);
      await expect(page.locator(`#settings-${section}-heading`)).toBeVisible();
      const current = await frame.evaluate(element => {
        const height = node => node.getBoundingClientRect().height;
        return {
          frame: height(element),
          sidebar: height(element.querySelector(".settings-v2-nav")),
          detail: height(element.querySelector(".settings-v2-detail"))
        };
      });
      for (const name of Object.keys(heights)) {
        expect(Math.abs(current[name] - heights[name]), `${name} changed in ${section}`).toBeLessThan(1);
      }
    }

    // A long section scrolls inside its panel, without moving the left list.
    await page.evaluate(() => { window.location.hash = "#/settings?section=appearance"; });
    await expect(page.locator("#settings-appearance")).toBeVisible();
    const before = await nav.evaluate(element => element.scrollTop);
    await detail.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect(await nav.evaluate(element => element.scrollTop)).toBe(before);
    await expect(frame).toHaveAttribute("data-active-section", "appearance");
  });
}

test("a desktop-mode iPad changes only its current session illustration", async ({ page }) => {
  await server(page, "ar");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 });
  });
  await page.goto("/#/settings?section=devices");
  await waitForStartupReady(page);
  await expect(page.locator('.settings-device.is-current [data-device-type="tablet"]')).toHaveCount(1);
  await expect(page.locator('[data-device-type="computer"]')).toHaveCount(1);
});


test("deletion links open privacy and consume confirmation only once", async ({ page }) => {
  const state = await server(page, "ar");
  await page.goto("/#/settings?section=account&token=synthetic-confirmation");
  await waitForStartupReady(page);
  await expect(page.locator("#settings-privacy")).toBeVisible();
  await expect(page).not.toHaveURL(/token=/);
  await expect(page.locator("#settings-deletion-form")).toBeVisible();
  expect(state.confirmations).toBe(1);
  await page.reload();
  await expect(page.locator("#settings-privacy")).toBeVisible();
  expect(state.confirmations).toBe(1);
});

test("payment history can retry a failed read without depending on catalogue availability", async ({ page }) => {
  const state = await server(page, "en");
  let fails = true;
  await page.route("**/api/v1/payments?*", async route => {
    if (fails) { fails = false; return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "Temporarily unavailable" } } }); }
    await route.fallback();
  });
  await page.goto("/#/settings?section=billing");
  await waitForStartupReady(page);
  const history = page.locator(".settings-payments");
  await expect(history.getByRole("button")).toBeVisible();
  await history.getByRole("button").click();
  await expect(history.locator(".settings-payment")).toHaveCount(1);
  expect(state.pageReads).toEqual([1]);
  await expect(page.locator("#settings-billing")).not.toContainText("No active plan");
});

test("choosing an app icon stays local and survives reloading settings", async ({ page }) => {
  const state = await server(page, "en");
  await page.goto("/#/settings?section=app-icon");
  await waitForStartupReady(page);
  const options = page.locator("#settings-app-icon").getByRole("radio");
  await options.last().click();
  await expect(options.last()).toHaveAttribute("aria-checked", "true");
  expect(state.profileWrites).toEqual([]);
  await page.reload();
  await expect(options.last()).toHaveAttribute("aria-checked", "true");
  expect(state.profileWrites).toEqual([]);
});

for (const [locale, width, height] of [["ar", 390, 844], ["en", 1024, 768]]) {
  test(`companion has its own settings section in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await server(page, locale);
    await page.route("**/api/v1/progression/xp", route => route.fulfill({ json: { level: 3, total_points: 500, level_progress: 40, level_target: 100 } }));
    await page.goto("/#/settings");
    await waitForStartupReady(page);
    await page.locator(".settings-v2-nav").getByRole("button", { name: locale === "ar" ? "رفيق الدراسة" : "Study companion", exact: true }).click();
    await expect(page).toHaveURL(/section=companion/);
    await expect(page.locator("#settings-companion-heading")).toBeFocused();
    const card = page.locator("#settings-companion .profile-companion-card");
    await expect(card).toBeVisible();
    await expect(card.getByRole("progressbar")).toHaveAttribute("value", "40");
    await card.getByRole("button", { name: "Starsea", exact: true }).click();
    await expect(card.getByRole("button", { name: "Starsea", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(card.getByRole("button", { name: "Starsea", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto("/#/settings?section=account");
    await waitForStartupReady(page);
    await expect(page.locator("#settings-account")).toBeVisible();
    await expect(page.locator(".profile-companion-card")).toHaveCount(0);
    await page.goto("/#/profile");
    await waitForStartupReady(page);
    await expect(page.getByTestId("profile-student-card")).toBeVisible();
    await expect(page.locator(".profile-companion-card")).toHaveCount(0);
  });
}

test("settings wait for the last device read and skip loading for ready content", async ({ page }) => {
  await server(page, "en");
  await page.setViewportSize({ width: 1280, height: 820 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/v1/account/sessions", async route => {
    await gate;
    await route.fallback();
  });
  const passkeys = page.waitForResponse(response => response.url().endsWith("/account/passkeys"));
  await page.goto("/#/settings?section=devices&focus=passkeys");
  await waitForStartupReady(page);
  await passkeys;
  const detail = page.locator(".settings-v2-detail");
  const skeleton = detail.locator(":scope > .loading-panel--settings");
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('[data-layout="devices"] .sk-row-device')).toHaveCount(2);
  await expect(page.locator("#settings-devices")).toBeHidden();
  release();
  await expect(page.locator("#settings-passkeys-heading")).toBeFocused();
  await expect(skeleton).toHaveCount(0);
  await expect(detail.locator(".settings-panel-content")).toHaveCSS("animation-name", "settings-v2-push");

  await detail.evaluate(node => {
    new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(child => child.matches?.(".loading-panel")))) {
        node.dataset.sawLoading = "yes";
      }
    }).observe(node, { childList: true, subtree: true });
  });
  await page.locator(".settings-v2-nav .settings-v2-icon--account").click();
  await expect(page.locator("#settings-account")).toBeVisible();
  await expect(detail).not.toHaveAttribute("data-saw-loading", "yes");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(detail.locator(".settings-panel-content")).toHaveCSS("animation-name", "none");
});

test("credential links retain text contrast in all built-in themes and a direct link opens the editor", async ({ page }) => {
  await server(page, "ar");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#/settings?section=security&focus=email");
  await waitForStartupReady(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator(".credential-cancel").click();
  await expect(page).not.toHaveURL(/focus=email/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["day", "night", "dawn", "sunset"]) {
    const contrast = await page.locator(".credential-links button").first().evaluate((button, theme) => {
      document.documentElement.dataset.theme = theme;
      const context = document.createElement("canvas").getContext("2d");
      function luminance(color) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map(byte => {
          const value = byte / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const style = getComputedStyle(button);
      const text = luminance(style.color);
      const background = luminance(style.backgroundColor);
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    }, theme);
    expect(contrast, theme).toBeGreaterThanOrEqual(4.5);
  }
});

test("opening billing from the mobile list keeps a fast response from flashing", async ({ page }) => {
  await server(page, "en");
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/#/settings");
  await waitForStartupReady(page);
  const detail = page.locator(".settings-v2-detail");
  await detail.evaluate(node => {
    const observer = new MutationObserver(() => {
      const loader = node.querySelector('[data-layout="billing"]');
      if (loader && !node.dataset.start) {
        node.dataset.start = performance.now();
        node.dataset.opacity = getComputedStyle(loader.parentElement).opacity;
      }
      if (!loader && node.dataset.start) {
        node.dataset.duration = performance.now() - Number(node.dataset.start);
        observer.disconnect();
      }
    });
    observer.observe(node, { childList: true, subtree: true });
  });
  await page.locator(".settings-v2-nav .settings-v2-icon--billing").first().click();
  await expect(page.locator("#settings-billing")).toBeVisible();
  await expect(detail).toHaveAttribute("data-opacity", "1");
  expect(Number(await detail.getAttribute("data-duration"))).toBeGreaterThanOrEqual(280);
});

for (const { locale, width, height } of [
  { locale: "en", width: 1180, height: 820 },
  { locale: "ar", width: 390, height: 844 }
]) {
  test(`Telegram linking never requests the phone and reauthentication uses the credential dialog (${locale})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await server(page, locale);
    const requests = [];
    await page.route("**/api/v1/account/connected-accounts/telegram/link/start", async route => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (!body.current_password) return route.fulfill({ status: 403, json: { error: { code: "recent_auth_required", message: "Confirm your identity" } } });
      return route.fulfill({ json: { authorization_url: "https://oauth.telegram.org/auth?client_id=12345" } });
    });
    await page.route("https://oauth.telegram.org/**", route => route.fulfill({ contentType: "text/html", body: "<h1>Test authorization page</h1>" }));
    await page.goto("/#/settings?section=security");
    await waitForStartupReady(page);
    const card = page.locator('[data-provider="telegram"]');
    await expect(card.locator('input[type="checkbox"]')).toHaveCount(0);
    await card.getByRole("button", { name: locale === "ar" ? "ربط Telegram" : "Link Telegram" }).click();
    const dialog = page.locator("#settings-connected-reauth");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveRole("dialog");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(card.locator('input[type="password"]')).toHaveCount(0);
    const input = dialog.locator('input[type="password"]');
    await expect(input).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath(`telegram-reauth-${locale}.png`), animations: "disabled" });
    expect(requests).toEqual([{ preferred_language: locale, current_password: "", request_phone: false }]);
    await input.fill("fixture-password-only");
    await Promise.all([
      page.waitForURL("https://oauth.telegram.org/**"),
      dialog.locator('button[type="submit"]').click()
    ]);
    expect(requests).toEqual([
      { preferred_language: locale, current_password: "", request_phone: false },
      { preferred_language: locale, current_password: "fixture-password-only", request_phone: false }
    ]);
  });
}

test("Passwordless Telegram linking explains reauthentication without an unusable password input", async ({ page }) => {
  await server(page, "en");
  await page.route("**/api/v1/account/connected-accounts", route => route.fulfill({ json: {
    email: { address: "student@example.test", verified: true, has_password: false },
    providers: { google: { configured: true, linked: true, can_unlink: true }, telegram: { configured: true, linked: false } },
    passkeys: { count: 0 }
  } }));
  await page.route("**/api/v1/account/connected-accounts/telegram/link/start", route => route.fulfill({
    status: 403, json: { error: { code: "recent_auth_required", message: "Confirm your identity" } }
  }));
  await page.goto("/#/settings?section=security");
  await waitForStartupReady(page);
  const card = page.locator('[data-provider="telegram"]');
  await card.getByRole("button", { name: "Link Telegram" }).click();
  const dialog = page.locator("#settings-connected-reauth");
  await expect(dialog.getByRole("alert")).toContainText("Sign in again using your existing sign-in method");
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("connected account labels stay within their cards on narrow settings panels", async ({ page }, testInfo) => {
  await server(page, "en");
  for (const width of [1180, 320, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/#/settings?section=security");
    await waitForStartupReady(page);
    await expect(page.locator('[data-provider="google"]')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`settings-security-${width}.png`), animations: "disabled" });
    const metrics = await page.locator(".settings-provider-card--social").evaluateAll(cards => cards.map(card => ({
      provider: card.getAttribute("data-provider"), width: card.clientWidth, scrollWidth: card.scrollWidth,
      statuses: [...card.querySelectorAll(".settings-method-status")].map(status => {
        const style = getComputedStyle(status);
        return { text: status.textContent, wrap: style.overflowWrap, word: style.wordBreak, width: status.clientWidth, scrollWidth: status.scrollWidth };
      })
    })));
    expect(metrics.every(card => card.scrollWidth <= card.width + 1 && card.statuses.every(status =>
      status.wrap === "normal" && status.word === "normal" && status.scrollWidth <= status.width + 1
    )), JSON.stringify(metrics)).toBe(true);
  }
});

test("device QR scanner camera fallback stays usable on phone and opens confirmation", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await server(page, "en");
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => { throw new Error("camera unavailable"); } });
  });
  await page.route("**/api/v1/auth/qr/inspect", route => route.fulfill({ json: {
    status: "scanned", expires_at: new Date(Date.now() + 120000).toISOString(),
    device: { device_type: "Tablet", os: "iPadOS", browser: "Safari" }
  } }));
  await page.goto("/#/settings?section=devices");
  await waitForStartupReady(page);
  await page.getByRole("button", { name: "Scan QR code" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".auth-qr-camera-fallback")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("qr-scanner-fallback.png"), animations: "disabled" });
  await dialog.locator("#qr-paste-input").fill("https://lockin.ly/qr-login#t=qrTokenValue_fixture_1234567890");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("button", { name: "Approve sign-in" })).toBeVisible();
  await expect(dialog.getByText("iPadOS")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("qr-scanner-review.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

for (const { locale, width, height } of [
  { locale: "ar", width: 390, height: 844 },
  { locale: "en", width: 1180, height: 820 }
]) {
  test(`credential dialogs support backdrop click, drag-down dismissal, and enter/exit motion (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await server(page, locale);
    await page.route("**/api/v1/account/connected-accounts/telegram/link/start", route =>
      route.fulfill({ status: 403, json: { error: { code: "recent_auth_required", message: "Confirm your identity" } } })
    );
    await page.goto("/#/settings?section=security");
    await waitForStartupReady(page);

    const waitSettled = async (dialogLocator) => {
      await expect(dialogLocator).toBeVisible();
      await dialogLocator.evaluate(async (node) => {
        const anims = node.getAnimations?.() || [];
        await Promise.allSettled(anims.map((anim) => anim.finished));
      });
      await expect.poll(async () => {
        const box = await dialogLocator.locator(".credential-dialog-grabber").boundingBox();
        return box ? box.y >= 0 && box.y < height - 40 : false;
      }).toBe(true);
    };

    const dragDown = async (dialogLocator, deltaY) => {
      await waitSettled(dialogLocator);
      const grabber = dialogLocator.locator(".credential-dialog-grabber");
      const box = await grabber.boundingBox();
      expect(box).not.toBeNull();
      const startX = box.x + box.width / 2;
      const startY = box.y + box.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      for (const fraction of [0.25, 0.5, 0.75, 1]) {
        await page.mouse.move(startX, startY + deltaY * fraction, { steps: 3 });
      }
      await page.mouse.up();
    };

    // 1. Change email dialog: animated entrance, click outside dismisses with exit state.
    await page.locator(".credential-links button").first().click();
    const email = page.locator("#settings-email");
    await waitSettled(email);
    const backdrop = page.locator(".credential-backdrop");
    await expect(backdrop).toBeVisible();
    // Pointer down inside the input and release outside must not accidentally dismiss.
    const emailInput = email.locator('input[type="email"]');
    const inputBox = await emailInput.boundingBox();
    await page.mouse.move(inputBox.x + 12, inputBox.y + 12);
    await page.mouse.down();
    await page.mouse.move(12, 12);
    await page.mouse.up();
    await expect(email).toBeVisible();
    // Genuine click outside triggers exit animation before unmounting.
    const sawClosingState = page.evaluate(() => new Promise((resolve) => {
      const target = document.querySelector(".credential-backdrop");
      if (!target) { resolve(false); return; }
      const observer = new MutationObserver(() => {
        if (target.classList.contains("is-closing") || target.hasAttribute("data-exiting")) {
          observer.disconnect();
          resolve(true);
        }
      });
      observer.observe(target, { attributes: true, attributeFilter: ["class", "data-exiting"] });
      setTimeout(() => { observer.disconnect(); resolve(false); }, 1500);
    }));
    await page.mouse.click(12, 12);
    expect(await sawClosingState).toBe(true);
    await expect(email).toHaveCount(0);

    // 2. Change password dialog: short drag springs back, full drag down dismisses.
    await page.locator(".credential-links button").last().click();
    const password = page.locator("#settings-password");
    await dragDown(password, 24);
    await expect(password).toBeVisible();
    await dragDown(password, 180);
    await expect(password).toHaveCount(0);

    // 3. Telegram re-authentication dialog: drag down and backdrop click dismiss cleanly.
    const telegramCard = page.locator('[data-provider="telegram"]');
    await telegramCard.getByRole("button", { name: locale === "ar" ? "ربط Telegram" : "Link Telegram" }).click();
    const reauth = page.locator("#settings-connected-reauth");
    await dragDown(reauth, 180);
    await expect(reauth).toHaveCount(0);
    await telegramCard.getByRole("button", { name: locale === "ar" ? "ربط Telegram" : "Link Telegram" }).click();
    await waitSettled(reauth);
    await page.mouse.click(12, 12);
    await expect(reauth).toHaveCount(0);
  });
}

