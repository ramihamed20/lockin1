import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { signE2eLease } from "./fixtures/offlineLease.js";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const CAPTURE_DIR = process.env.CAPTURE_DIR || "";

async function snap(page, name, fullPage = false) {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.waitForFunction(() => {
    const overlays = document.querySelectorAll("[class*='startup'], [id*='startup'], [class*='splash'], [data-motion-launch]");
    return Array.from(overlays).every((el) => getComputedStyle(el).opacity === "0" || getComputedStyle(el).display === "none");
  }, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${CAPTURE_DIR}/${name}.png`, fullPage });
}

function isoDaysAgo(daysAgo, hour = 14) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 30, 0, 0);
  return date.toISOString();
}

async function mountProfileNotificationsMock(page, { locale = "en", theme = "day", emptyNotifications = false } = {}) {
  const isAr = locale === "ar";
  const account = {
    id: "review-s92a1f",
    full_name: isAr ? "نور أحمد" : "Nour Ahmed",
    name: isAr ? "نور أحمد" : "Nour Ahmed",
    email: "nour@example.test",
    preferred_language: locale,
    status: "active",
    is_email_verified: true,
    roles: ["student"],
    date_joined: "2026-09-18T10:00:00Z",
    avatar: { kind: "default", default_id: "cat-male-tuxedo" },
    cohort: {
      id: "tripoli-dentistry-y2",
      code: "year-2",
      name_en: "Dentistry · Year 2 · Tripoli",
      name_ar: "طب الأسنان · السنة الثانية · طرابلس",
      program: {
        code: "dentistry-tripoli",
        name_en: "Dentistry",
        name_ar: "طب الأسنان",
        college_name_en: "Tripoli",
        college_name_ar: "طرابلس"
      }
    }
  };

  const notifications = emptyNotifications ? [] : [
    {
      id: "n-today-1",
      title: isAr ? "شيت جديد" : "New study sheet",
      body: isAr ? "تمت إضافة شيت Anatomy of the Skull إلى موادك." : "Anatomy of the Skull is ready in Materials.",
      category: "learning",
      has_target: true,
      read_at: null,
      created_at: isoDaysAgo(0, 14)
    },
    {
      id: "n-yesterday-1",
      title: isAr ? "وصلت لهدفك الدراسي" : "Weekly goal achieved",
      body: isAr ? "أكملت خمسة أيام من الدراسة هذا الأسبوع." : "You studied on five days this week.",
      category: "achievement",
      has_target: false,
      read_at: null,
      created_at: isoDaysAgo(1, 13)
    },
    {
      id: "n-earlier-1",
      title: isAr ? "مراجعتك جاهزة" : "Review is ready",
      body: isAr ? "عندك 12 سؤال يحتاج مراجعة." : "You have 12 questions to review.",
      category: "learning",
      has_target: true,
      read_at: null,
      created_at: isoDaysAgo(3, 12)
    },
    {
      id: "n-earlier-2",
      title: isAr ? "تم تفعيل اشتراكك" : "Subscription activated",
      body: isAr ? "تقدر تواصل الدراسة في Lock-in." : "Your Lock-in access is ready.",
      category: "billing",
      has_target: true,
      read_at: isoDaysAgo(4, 11),
      created_at: isoDaysAgo(4, 10)
    }
  ];

  const ledger = Array.from({ length: 24 }, (_, idx) => ({
    id: `xp-${idx}`,
    occurred_at: isoDaysAgo(idx * 2, 16),
    points: 25
  }));

  await withoutServiceWorker(page);
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem("lock-in.locale", locale);
    localStorage.setItem("lock-in.theme", theme);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, { locale, theme });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const json = (payload, status = 200) => route.fulfill({ status, json: payload });
    if (await fulfillAccessContract(route, pathname)) return;

    if (pathname === "/api/v1/auth/session") {
      return json({
        user: studentSession({
          ...account,
          theme_settings: { theme, character: "white", auto_theme: false },
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-10-26T12:00:00Z"
        })
      });
    }
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "pn-csrf" });
    if (pathname === "/api/v1/offline/lease/") return json({ lease: signE2eLease(account.id) });
    if (pathname === "/api/v1/offline/manifest/") return json({ items: [], subjects: [], version: 1 });
    if (pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student" } }, 403);

    if (pathname === "/api/v1/accounts/profile" || pathname === "/api/v1/account/profile") {
      return json({ user: account });
    }
    if (pathname === "/api/v1/progress/dashboard" || pathname === "/api/v1/learning/dashboard") {
      return json({ review_due: Array.from({ length: 12 }, (_, i) => ({ id: `r-${i}` })), total_study_time: isAr ? "14 ساعة" : "14h 20m" });
    }
    if (pathname === "/api/v1/progression/xp" || pathname === "/api/v1/progression/xp/summary") {
      return json({ level: 7, level_progress: 480, level_target: 650, total_points: 2480 });
    }
    if (pathname === "/api/v1/progression/xp/ledger") {
      return json({ count: ledger.length, results: ledger });
    }
    if (pathname === "/api/v1/progression/streak" || pathname === "/api/v1/progression/streaks/summary") {
      return json({ current_days: 5, longest_days: 14 });
    }
    if (pathname === "/api/v1/progression/rankings/current") {
      return json({ definition: { title: isAr ? "الترتيب الأسبوعي" : "Weekly ranking" }, own_entry: { position: 4, score: 2480 } });
    }

    if (pathname === "/api/v1/notifications/summary") {
      return json({ revision: 1, unread_count: notifications.filter((n) => !n.read_at).length });
    }
    if (pathname === "/api/v1/notifications") {
      const unread = searchParams.get("unread") === "true";
      return json({ results: unread ? notifications.filter((n) => !n.read_at) : notifications, next: null });
    }
    if (pathname === "/api/v1/notifications/read-all") {
      notifications.forEach((n) => { n.read_at = new Date().toISOString(); });
      return json({ updated: notifications.length });
    }
    if (/^\/api\/v1\/notifications\/[^/]+\/open$/.test(pathname)) {
      return json({ route: "/materials" });
    }
    return json({ count: 0, results: [] });
  });
}

test("Profile 0.1.7 (EN, Day, Mobile): navy student card, stats & Edit Profile modal", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/profile");
  await expect(page.getByTestId("profile-student-card")).toBeVisible();
  await expect(page.getByTestId("profile-stats-grid")).toBeVisible();
  await snap(page, "profile-en-day-mobile", true);

  await page.getByTestId("profile-edit-btn").click();
  await expect(page.getByTestId("profile-edit-modal")).toBeVisible();
  await snap(page, "profile-edit-en-day-mobile");
});

test("Profile 0.1.7 (AR, Night, iPad): RTL navy student card & stats", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "ar", theme: "night" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/profile");
  await expect(page.getByTestId("profile-student-card")).toBeVisible();
  await snap(page, "profile-ar-night-ipad");
});

test("Profile 0.1.7 (EN, Day, Desktop): full layout", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/profile");
  await expect(page.getByTestId("profile-student-card")).toBeVisible();
  await snap(page, "profile-en-day-desktop");
});

test("Notifications 0.1.7 (EN, Day, Mobile): Today/Yesterday/Earlier groups & Bell popover", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/notifications");
  await expect(page.locator('[data-group="today"] h2')).toHaveText("Today");
  await expect(page.locator('[data-group="yesterday"] h2')).toHaveText("Yesterday");
  await expect(page.locator('[data-group="earlier"] h2')).toHaveText("Earlier");
  await snap(page, "notifications-en-day-mobile", true);

  await page.locator(".notification-bell").click();
  await expect(page.locator(".notifications-dropdown")).toBeVisible();
  await snap(page, "notifications-bell-en-day-mobile");
});

test("Notifications 0.1.7 (AR, Night, iPad): RTL temporal grouping", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "ar", theme: "night" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/notifications");
  await expect(page.locator('[data-group="today"] h2')).toHaveText("اليوم");
  await expect(page.locator('[data-group="yesterday"] h2')).toHaveText("أمس");
  await expect(page.locator('[data-group="earlier"] h2')).toHaveText("سابقًا");
  await snap(page, "notifications-ar-night-ipad");
});

test("Notifications 0.1.7 (AR, Day, Mobile): Empty state", async ({ page }) => {
  await mountProfileNotificationsMock(page, { locale: "ar", theme: "day", emptyNotifications: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/notifications");
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
  await snap(page, "notifications-empty-ar-day-mobile");
});
