import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { FREE_THEME_CATALOG, STORE_THEME_CATALOG } from "../src/lib/themes/storeThemeEngine.js";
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

async function mountStoreMock(page, { locale = "en", theme = "day" } = {}) {
  let balance = 1250;
  const owned = new Set(["midnight", "sandstone"]);
  let activeTheme = {
    source: "builtin",
    code: theme,
    title_en: theme === "day" ? "Day" : "Night",
    title_ar: theme === "day" ? "نهاري" : "ليلي",
    color_scheme: theme === "day" ? "light" : "dark",
    palette: FREE_THEME_CATALOG.find((t) => t.code === theme)?.palette || FREE_THEME_CATALOG[0].palette,
    auto_theme: false
  };

  const ledger = [
    { id: "led-1", amount: -750, balance_after: 1250, entry_type: "purchase", source: "theme_purchase", policy_version: 1, study_date: "2026-12-13" },
    { id: "led-2", amount: 50, balance_after: 2000, entry_type: "earn", source: "weekly_5day", policy_version: 1, study_date: "2026-12-13" },
    { id: "led-3", amount: 15, balance_after: 1950, entry_type: "earn", source: "reading_task", policy_version: 1, study_date: "2026-12-13" },
    { id: "led-4", amount: 10, balance_after: 1935, entry_type: "earn", source: "daily_login", policy_version: 1, study_date: "2026-12-12" }
  ];

  await withoutServiceWorker(page);
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem("lock-in.locale", locale);
    localStorage.setItem("lock-in.theme", theme);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, { locale, theme });

  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (payload, status = 200) => route.fulfill({ status, json: payload });
    if (await fulfillAccessContract(route, pathname)) return;

    if (pathname === "/api/v1/auth/session") {
      return json({
        user: studentSession({
          preferred_language: locale,
          theme_settings: { theme, character: "white", auto_theme: false },
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-10-26T12:00:00Z"
        })
      });
    }
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "store-csrf" });
    if (pathname === "/api/v1/offline/lease/") return json({ lease: signE2eLease("e2e-student") });
    if (pathname === "/api/v1/offline/manifest/") return json({ items: [], subjects: [], version: 1 });
    if (pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student" } }, 403);
    if (pathname === "/api/v1/store/summary") {
      return json({
        currency_name: "Lock Coin",
        balance,
        daily_cap: 80,
        weekly_5day_reward: 50,
        owned_theme_codes: Array.from(owned),
        active_theme: activeTheme,
        flags: { store_v1_enabled: true, lock_coin_rewards_enabled: true, paid_themes_enabled: true }
      });
    }
    if (pathname === "/api/v1/store/themes") {
      return json({
        currency_name: "Lock Coin",
        balance,
        store_v1_enabled: true,
        paid_themes_enabled: true,
        active_theme: activeTheme,
        free_themes: FREE_THEME_CATALOG.map((item) => ({ ...item, owned: true, active: activeTheme.source === "builtin" && activeTheme.code === item.code, price_coins: 0 })),
        themes: STORE_THEME_CATALOG.map((item) => {
          const isOwned = owned.has(item.code);
          const isActive = isOwned && activeTheme.source === "store" && activeTheme.code === item.code;
          return {
            ...item,
            id: `theme-uuid-${item.code}`,
            owned: isOwned,
            active: isActive,
            can_afford: balance >= item.price_coins,
            state: isActive ? "active" : isOwned ? "owned" : balance >= item.price_coins ? "available" : "insufficient_balance"
          };
        })
      });
    }
    if (pathname === "/api/v1/store/ledger") return json({ count: ledger.length, next: null, previous: null, results: ledger });
    if (pathname === "/api/v1/store/rules") {
      return json({
        currency_name: "Lock Coin",
        policy_version: 1,
        timezone: "Africa/Tripoli",
        daily_cap: 80,
        weekly_5day_reward: 50,
        rules: [
          { source: "daily_login", amount: 10, title_en: "Daily sign-in", title_ar: "تسجيل الدخول اليومي", limit_en: "Once per day", limit_ar: "مرة واحدة يوميًا" },
          { source: "reading_task", amount: 15, title_en: "Reading / Active Study task", title_ar: "مهمة قراءة / Active Study", limit_en: "Up to 45/day", limit_ar: "حتى 45 يوميًا" },
          { source: "weekly_5day", amount: 50, title_en: "5 study days in a week", title_ar: "5 أيام دراسة في الأسبوع", limit_en: "Once per week", limit_ar: "مرة واحدة أسبوعيًا" }
        ]
      });
    }
    if (pathname.startsWith("/api/v1/store/themes/") && pathname.endsWith("/purchase")) {
      const code = pathname.split("/")[5].replace("theme-uuid-", "");
      const item = STORE_THEME_CATALOG.find((t) => t.code === code);
      balance -= item.price_coins;
      owned.add(item.code);
      return json({
        purchase_id: `pur-${item.code}`,
        ownership_id: `own-${item.code}`,
        product_id: `theme-uuid-${item.code}`,
        code: item.code,
        title_en: item.title_en,
        title_ar: item.title_ar,
        price_coins: item.price_coins,
        balance,
        auto_applied: false
      }, 201);
    }
    if (pathname === "/api/v1/store/themes/apply") {
      const { theme_code } = route.request().postDataJSON();
      const item = STORE_THEME_CATALOG.find((t) => t.code === theme_code);
      if (item) {
        activeTheme = { source: "store", code: item.code, title_en: item.title_en, title_ar: item.title_ar, color_scheme: item.color_scheme, palette: item.palette, auto_theme: false };
      }
      return json({ active_theme: activeTheme });
    }
    return json({ results: [] });
  });
}

async function mountRankedMock(page, { locale = "en", theme = "day" } = {}) {
  let profile = { included: true, display_mode: "initials" };
  await withoutServiceWorker(page);
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem("lock-in.locale", locale);
    localStorage.setItem("lock-in.theme", theme);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, { locale, theme });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (payload, status = 200) => route.fulfill({ status, json: payload });
    if (await fulfillAccessContract(route, url.pathname)) return;
    if (url.pathname === "/api/v1/auth/session") {
      return json({
        user: studentSession({
          preferred_language: locale,
          theme_settings: { theme, character: "white", auto_theme: false },
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-10-26T12:00:00Z"
        })
      });
    }
    if (url.pathname === "/api/v1/auth/csrf") return json({ csrf_token: "ranked-csrf" });
    if (url.pathname === "/api/v1/offline/lease/") return json({ lease: signE2eLease("e2e-student") });
    if (url.pathname === "/api/v1/offline/manifest/") return json({ items: [], subjects: [], version: 1 });
    if (url.pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student" } }, 403);
    if (url.pathname === "/api/v1/progression/rankings/profile") {
      if (request.method() === "PUT") profile = request.postDataJSON();
      return json(profile);
    }
    if (url.pathname === "/api/v1/progression/rankings/live") {
      const period = url.searchParams.get("period") || "weekly";
      const mult = period === "monthly" ? 3 : period === "all_time" ? 7 : 1;
      const entries = [
        { entry_key: "p1", position: 1, score: 750 * mult, display_name: "A. L.", is_me: false },
        { entry_key: "p2", position: 2, score: 650 * mult, display_name: "M. S.", is_me: false },
        { entry_key: "p3", position: 3, score: 400 * mult, display_name: "N. A.", is_me: false },
        ...(profile.included ? [{ entry_key: "self", position: 4, score: 300 * mult, display_name: "E2E Student", is_me: true }] : []),
        { entry_key: "p5", position: 5, score: 275 * mult, display_name: "H. M.", is_me: false },
        { entry_key: "p6", position: 6, score: 220 * mult, display_name: "S. R.", is_me: false }
      ];
      return json({
        period,
        generated_at: "2026-12-31T12:00:00Z",
        period_end: period === "all_time" ? null : "2027-01-04T00:00:00+02:00",
        cohort_required: false,
        cohort_name: locale === "ar" ? "طب الأسنان · السنة الثانية · طرابلس" : "Dentistry · Year 2 · Tripoli",
        participant_count: 8,
        points_to_next_rank: profile.included ? 100 * mult : null,
        own_entry: profile.included ? entries.find((e) => e.is_me) : null,
        entries
      });
    }
    return json({ count: 0, results: [] });
  });
}

test("Store 0.1.7 (AR, Day, iPad): 3D coin hero and clean theme cards", async ({ page }) => {
  await mountStoreMock(page, { locale: "ar", theme: "day" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/store");
  await expect(page.locator('[data-store-art="lock-coin-hero"]')).toBeVisible();
  await expect(page.locator(".store-theme-card")).toHaveCount(15);
  await expect(page.locator(".store-theme-desc")).toHaveCount(0);
  await snap(page, "store-themes-ar-day-ipad");
});

test("Store 0.1.7 (EN, Night, Desktop): 3-column theme grid", async ({ page }) => {
  await mountStoreMock(page, { locale: "en", theme: "night" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/store");
  await expect(page.locator(".store-theme-card")).toHaveCount(15);
  await snap(page, "store-themes-en-night-desktop");
});

test("Store 0.1.7 (EN, Day, Mobile): themes, preview dock, confirm, result, and history", async ({ page }) => {
  await mountStoreMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/store");
  await expect(page.locator(".store-theme-card")).toHaveCount(15);
  await snap(page, "store-themes-en-day-mobile");

  const auroraCard = page.locator('[data-theme-code="aurora"]');
  await auroraCard.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByTestId("store-preview-bar")).toBeVisible();
  await snap(page, "store-preview-en-day-mobile");

  await page.getByTestId("store-preview-bar").getByRole("button", { name: /Buy/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "store-confirm-en-day-mobile");

  await page.getByTestId("store-confirm-buy-btn").click();
  await expect(page.getByTestId("store-purchase-success")).toBeVisible();
  await expect(page.locator('[data-store-art="purchase-success"]')).toBeVisible();
  await snap(page, "store-result-en-day-mobile");
  await page.getByRole("button", { name: "Later" }).click();

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator(".store-ledger-row").first()).toBeVisible();
  await snap(page, "store-history-en-day-mobile");
});

test("Store 0.1.7 (AR, Night, Mobile): simplified Earn tab", async ({ page }) => {
  await mountStoreMock(page, { locale: "ar", theme: "night" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/store?tab=rules");
  await expect(page.locator(".store-rule-row").first()).toBeVisible();
  await snap(page, "store-earn-ar-night-mobile");
});

test("Ranked 0.1.7 (EN, Day, Mobile): blue hero, 3D medals podium, list & privacy settings modal", async ({ page }) => {
  await mountRankedMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/ranked");
  await expect(page.locator('[data-ranked-art="trophy"]')).toBeVisible();
  await expect(page.locator('[data-ranked-medal="1"]')).toBeVisible();
  await expect(page.locator('[data-ranked-medal="2"]')).toBeVisible();
  await expect(page.locator('[data-ranked-medal="3"]')).toBeVisible();
  await expect(page.locator(".rank-list-row.is-me")).toBeVisible();
  await snap(page, "ranked-main-en-day-mobile", true);

  await page.getByTestId("ranked-settings-btn").click();
  await expect(page.getByTestId("ranked-privacy-section")).toBeVisible();
  await snap(page, "ranked-settings-privacy-en-day-mobile");
});

test("Ranked 0.1.7 (AR, Night, iPad): RTL podium, list & ranking rules modal", async ({ page }) => {
  await mountRankedMock(page, { locale: "ar", theme: "night" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/ranked");
  await expect(page.getByTestId("ranked-podium")).toBeVisible();
  await snap(page, "ranked-main-ar-night-ipad");

  await page.getByTestId("ranked-settings-btn").click();
  await page.getByRole("tab", { name: "قواعد الترتيب" }).click();
  await expect(page.getByTestId("ranked-rules-section")).toBeVisible();
  await snap(page, "ranked-settings-rules-ar-night-ipad");
});

test("Ranked 0.1.7 (EN, Day, Desktop): This Month view", async ({ page }) => {
  await mountRankedMock(page, { locale: "en", theme: "day" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/ranked");
  await page.getByRole("tab", { name: "This month", exact: true }).click();
  await expect(page.locator(".rank-list-row.is-me")).toContainText("900");
  await snap(page, "ranked-month-en-day-desktop");
});

test("Ranked 0.1.7 (AR, Day, Mobile): All Time view", async ({ page }) => {
  await mountRankedMock(page, { locale: "ar", theme: "day" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/ranked");
  await page.getByRole("tab", { name: "الإجمالي", exact: true }).click();
  await expect(page.locator(".rank-list-row.is-me")).toContainText("2,100");
  await snap(page, "ranked-alltime-ar-day-mobile");
});
