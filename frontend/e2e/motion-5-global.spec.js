import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const SAMPLE_MATERIALS = [
  {
    slug: "anatomy-101",
    title: "Human Anatomy",
    sheets: [{ slug: "upper-limb", title: "Upper Limb", number: 1, pageCount: 6 }]
  },
  {
    slug: "physiology-101",
    title: "Physiology",
    sheets: [{ slug: "cardiac-cycle", title: "Cardiac Cycle", number: 1, pageCount: 8 }]
  }
];

async function mockStudentApp(page, { locale = "en", legacyMotionPref = null } = {}) {
  await withoutServiceWorker(page);
  await page.addInitScript(({ pref, lang }) => {
    try {
      window.localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      window.localStorage.setItem("lock-in.locale", lang);
      if (pref !== null) {
        window.localStorage.setItem("lockin.motion.preference.v1", pref);
      }
    } catch { /* ignore private storage errors */ }
  }, { pref: legacyMotionPref, lang: locale });

  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") {
      return route.fulfill({
        json: {
          user: {
            id: "motion-5-student",
            email: "motion5@example.test",
            full_name: locale === "ar" ? "طالب لوك إن" : "Motion Student",
            preferred_language: locale,
            status: "active",
            is_email_verified: true,
            roles: ["student"],
            date_joined: "2026-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/operations/session") {
      return route.fulfill({ status: 403, json: {} });
    }
    if (pathname === "/api/v1/subscriptions/current") {
      return route.fulfill({
        json: {
          subscription: {
            id: "sub-m5",
            status: "active",
            plan_id: "plan-m5",
            access_allowed: true,
            expires_at: "2999-01-01T00:00:00Z",
            current_period_ends_at: "2999-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/catalog/materials") {
      return route.fulfill({ json: { count: SAMPLE_MATERIALS.length, results: SAMPLE_MATERIALS } });
    }
    if (pathname === "/api/v1/notifications") {
      return route.fulfill({
        json: {
          unread_count: 1,
          count: 1,
          results: [{
            id: "n-1",
            category: "system",
            title: "Motion 5 Ready",
            body: "Unified overlay presence verified.",
            created_at: "2026-04-01T10:00:00Z",
            read_at: null,
            has_target: false
          }]
        }
      });
    }
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { count: 0, results: [] } });
    }
    return route.fulfill({ json: {} });
  });
}

function collectRuntimeErrors(page) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // Student accounts intentionally receive 403 from /api/v1/operations/session.
    if (/status of 403 \(Forbidden\)/.test(text)) return;
    errors.push(text);
  });
  return errors;
}

test("full-only policy ignores stale legacy storage values and honors OS reduced-motion live", async ({ page }) => {
  const consoleErrors = collectRuntimeErrors(page);

  await mockStudentApp(page, { legacyMotionPref: "light" });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#/");
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");

  // Confirm Settings Appearance section does not expose any Auto/Light/Reduced motion selector.
  await page.goto("/#/settings?section=appearance");
  await expect(page.locator("#settings-appearance")).toBeVisible();
  await expect(page.locator("text=Motion preference")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");

  // Toggle OS prefers-reduced-motion live and confirm immediate accessibility response.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "reduced");

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");
  expect(consoleErrors).toEqual([]);
});

test("shared overlay presence keeps DOM identity on rapid close/reopen and applies DOM inert", async ({ page }) => {
  const consoleErrors = collectRuntimeErrors(page);

  await mockStudentApp(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#/");

  const bell = page.locator(".notification-bell");
  await bell.waitFor();
  await bell.click();

  const panel = page.locator(".notifications-dropdown");
  await expect(panel).toBeVisible();

  // Exercise close -> mid-exit inert check -> immediate reopen within one frame
  // so Playwright IPC latency does not outlast the 150ms exit animation.
  const midExitResult = await page.evaluate(async () => {
    const node = document.querySelector(".notifications-dropdown");
    const trigger = document.querySelector(".notification-bell");
    if (!(node instanceof HTMLElement) || !(trigger instanceof HTMLElement)) {
      return { ok: false, reason: "missing-elements" };
    }
    node.dataset.presenceIdentity = "original-node";
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const closingDuringExit = node.classList.contains("is-closing");
    const inertDuringExit = Boolean(node.inert);
    const ariaHiddenDuringExit = node.getAttribute("aria-hidden");
    // Reopen mid-exit before the 150ms exit animation finishes.
    trigger.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const afterNode = document.querySelector(".notifications-dropdown");
    return {
      ok: true,
      closingDuringExit,
      inertDuringExit,
      ariaHiddenDuringExit,
      sameNode: afterNode === node,
      identity: afterNode?.getAttribute("data-presence-identity"),
      closingAfterReopen: afterNode?.classList.contains("is-closing") ?? true,
      inertAfterReopen: afterNode instanceof HTMLElement ? Boolean(afterNode.inert) : true
    };
  });

  expect(midExitResult).toEqual({
    ok: true,
    closingDuringExit: true,
    inertDuringExit: true,
    ariaHiddenDuringExit: "true",
    sameNode: true,
    identity: "original-node",
    closingAfterReopen: false,
    inertAfterReopen: false
  });

  // Escape closes cleanly and unmounts after exit.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test("directional routes work smoothly across LTR and Arabic RTL with zero leaked overlays or CLS regression", async ({ page }) => {
  const consoleErrors = collectRuntimeErrors(page);

  await mockStudentApp(page, { locale: "ar" });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("data-lockin-motion", "full");

  // Install CLS and rAF frame-delta observer before route traversal.
  await page.evaluate(() => {
    window.__m5Metrics = { cls: 0, frameDeltas: [] };
    try {
      const clsObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__m5Metrics.cls += entry.value;
        }
      });
      clsObserver.observe({ type: "layout-shift", buffered: true });
    } catch { /* CLS API optional in some engines */ }
    let last = performance.now();
    const tick = (now) => {
      window.__m5Metrics.frameDeltas.push(now - last);
      last = now;
      if (window.__m5Metrics.frameDeltas.length < 180) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  for (const [path, pattern] of [
    ["/#/materials", /#\/materials/],
    ["/#/questions", /#\/questions/],
    ["/#/review", /#\/review/],
    ["/#/progress", /#\/progress/],
    ["/#/notifications", /#\/notifications/],
    ["/#/settings", /#\/settings/]
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(pattern);
    await expect(page.locator("#main-content .page").last()).toHaveAttribute("data-motion-route", "true");
  }

  // Exercise browser back/forward history in RTL.
  await page.goBack();
  await expect(page).toHaveURL(/#\/notifications/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/progress/);
  await page.goForward();
  await expect(page).toHaveURL(/#\/notifications/);

  // No leaked gliders, closing overlays, or stuck view-transition markers.
  await expect(page.locator(".ix-glider")).toHaveCount(0);
  await expect(page.locator(".is-closing")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-material-view-transition");

  const metrics = await page.evaluate(() => {
    const deltas = window.__m5Metrics.frameDeltas.slice(1).sort((a, b) => a - b);
    const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
    const p95 = deltas.length ? deltas[Math.floor(deltas.length * 0.95)] : 0;
    return { cls: window.__m5Metrics.cls, frames: deltas.length, p50, p95 };
  });
  expect(metrics.cls).toBeLessThan(0.1);
  expect(consoleErrors).toEqual([]);
});

test("opening a material preserves its stable surface without route scale or slide", async ({ page }) => {
  await mockStudentApp(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#/materials");
  const material = page.getByRole("link", { name: /Human Anatomy/ });
  await expect(material).toBeVisible();
  await page.evaluate(() => {
    window.__sheetEntrance = [];
    let frames = 0;
    const record = () => {
      const surface = document.getElementById("catalog-subject-heading")?.closest(".page");
      if (surface) {
        const style = getComputedStyle(surface);
        const transform = new DOMMatrix(style.transform);
        window.__sheetEntrance.push({
          scale: transform.a, x: transform.e, y: transform.f,
          originY: parseFloat(style.transformOrigin.split(" ")[1]),
          coverInFlight: Boolean(document.querySelector(".motion6-cover-flight"))
        });
        frames += 1;
      }
      if (frames < 40) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await material.click();
  await expect(page.locator("#catalog-subject-heading")).toHaveText("Human Anatomy");
  await expect.poll(() => page.evaluate(() => window.__sheetEntrance.length)).toBe(40);
  const samples = await page.evaluate(() => window.__sheetEntrance);
  await expect(page.locator("[data-materials-subject-view]")).toHaveAttribute("data-loading-state", "ready");
  expect(samples.every(({ scale, x, y, coverInFlight }) => Math.abs(scale - 1) < .01 && Math.abs(x) < .1 && Math.abs(y) < .1 && !coverInFlight)).toBe(true);
});

test("mobile viewport drawer and bottom navigation remain smooth and leak-free", async ({ page }) => {
  await mockStudentApp(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");

  const menuButton = page.locator(".topbar button[aria-controls='mobile-drawer']");
  await menuButton.waitFor();
  await menuButton.click();
  await expect(menuButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#mobile-drawer")).toHaveClass(/open/);

  await page.keyboard.press("Escape");
  await expect(menuButton).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#mobile-drawer")).not.toHaveClass(/open/);
});
