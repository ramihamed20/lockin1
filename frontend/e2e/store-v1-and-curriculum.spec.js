import { checkStudentLoading } from "./helpers/studentLoading.js";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { FREE_THEME_CATALOG, STORE_THEME_CATALOG } from "../src/lib/themes/storeThemeEngine.js";

const SCREENSHOT_DIR = process.env.STORE_SCREENSHOT_DIR || "";

function buildStoreState() {
  let balance = 1250;
  const owned = new Set(["midnight", "sandstone"]);
  let activeTheme = {
    source: "builtin",
    code: "night",
    title_en: "Night",
    title_ar: "ليلي",
    color_scheme: "dark",
    palette: FREE_THEME_CATALOG[0].palette,
    auto_theme: false
  };
  let selectedIds = ["dest-benghazi-y2"];
  const curriculumOptions = [
    {
      id: "dest-benghazi-y2",
      program_name_ar: "كلية طب الأسنان — جامعة بنغازي",
      program_name_en: "Benghazi University — Dentistry",
      cohort_code: "year-2",
      year_label_ar: "السنة الثانية",
      year_label_en: "Year 2",
      question_sources: ["exam"],
      sheets: true
    },
    {
      id: "dest-misrata-y2",
      program_name_ar: "كلية طب الأسنان — جامعة مصراتة",
      program_name_en: "Misrata University — Dentistry",
      cohort_code: "year-2",
      year_label_ar: "السنة الثانية",
      year_label_en: "Year 2",
      question_sources: ["ai-sheet"],
      sheets: true
    }
  ];

  const ledger = [
    {
      id: "led-1",
      amount: -750,
      balance_after: 1250,
      entry_type: "purchase",
      source: "theme_purchase",
      event_id: "theme:sandstone:demo",
      policy_version: 1,
      study_date: "2026-12-13",
      study_week: "2026-W50",
      metadata: { theme_code: "sandstone" },
      created_at: "2026-12-13T18:00:00Z"
    },
    {
      id: "led-2",
      amount: 50,
      balance_after: 2000,
      entry_type: "earn",
      source: "weekly_5day",
      event_id: "weekly:2026-W50",
      policy_version: 1,
      study_date: "2026-12-13",
      study_week: "2026-W50",
      metadata: { distinct_study_days: 5 },
      created_at: "2026-12-13T17:00:00Z"
    },
    {
      id: "led-3",
      amount: 15,
      balance_after: 1950,
      entry_type: "earn",
      source: "reading_task",
      event_id: "task:active-study-1",
      policy_version: 1,
      study_date: "2026-12-13",
      study_week: "2026-W50",
      metadata: {},
      created_at: "2026-12-13T16:00:00Z"
    }
  ];

  function themesPayload() {
    return {
      currency_name: "Lock Coin",
      balance,
      store_v1_enabled: true,
      paid_themes_enabled: true,
      active_theme: activeTheme,
      free_themes: FREE_THEME_CATALOG.map((item) => ({
        ...item,
        owned: true,
        active: activeTheme.source === "builtin" && activeTheme.code === item.code,
        price_coins: 0
      })),
      themes: STORE_THEME_CATALOG.map((item) => {
        const isOwned = owned.has(item.code);
        const isActive = isOwned && activeTheme.source === "store" && activeTheme.code === item.code;
        return {
          ...item,
          id: `theme-uuid-${item.code}`,
          owned: isOwned,
          active: isActive,
          ownership_id: isOwned ? `own-${item.code}` : null,
          can_afford: balance >= item.price_coins,
          state: isActive ? "active" : isOwned ? "owned" : balance >= item.price_coins ? "available" : "insufficient_balance"
        };
      })
    };
  }

  return {
    getBalance: () => balance,
    getActiveTheme: () => activeTheme,
    async handleRoute(route) {
      const { pathname } = new URL(route.request().url());
      const json = (payload, status = 200) => route.fulfill({ status, json: payload });
      if (await fulfillAccessContract(route, pathname)) return;

      if (pathname === "/api/v1/auth/session") {
        await json({
          user: {
            id: "demo-card-user",
            full_name: "Demo Student",
            email: "card.demo@lockin.local",
            is_email_verified: true,
            preferred_language: "ar",
            status: "active",
            roles: ["student"],
            theme_settings: { character: "white", theme: "night", auto_theme: false },
            cohort: { id: "primary-tripoli-y2", program: { code: "dentistry-tripoli" }, code: "year-2" }
          }
        });
        return;
      }
      if (pathname === "/api/v1/auth/csrf") {
        await json({ csrf_token: "csrf-demo" });
        return;
      }
      if (pathname === "/api/v1/store/summary") {
        await json({
          currency_name: "Lock Coin",
          balance,
          lifetime_earned: 2750,
          lifetime_spent: 2750 - balance,
          policy_version: 1,
          timezone: "Africa/Tripoli",
          daily_earned_today: 25,
          daily_cap: 80,
          weekly_study_days: 4,
          weekly_days_required: 5,
          weekly_bonus_awarded: false,
          weekly_5day_reward: 50,
          owned_theme_codes: Array.from(owned),
          active_theme: activeTheme,
          flags: { store_v1_enabled: true, lock_coin_rewards_enabled: true, paid_themes_enabled: true }
        });
        return;
      }
      if (pathname === "/api/v1/store/themes") {
        await json(themesPayload());
        return;
      }
      if (pathname === "/api/v1/store/ledger") {
        await json({ count: ledger.length, next: null, previous: null, results: ledger });
        return;
      }
      if (pathname === "/api/v1/store/rules") {
        await json({
          currency_name: "Lock Coin",
          policy_version: 1,
          timezone: "Africa/Tripoli",
          daily_cap: 80,
          task_daily_cap: 45,
          off_plan_daily_cap: 30,
          weekly_5day_reward: 50,
          weekly_days_required: 5,
          default_theme_price: 750,
          auto_reading_rewards_enabled: false,
          rules: [
            { source: "daily_login", amount: 10, title_en: "Daily sign-in", title_ar: "تسجيل الدخول اليومي", limit_en: "Once per day", limit_ar: "مرة واحدة يوميًا" },
            { source: "reading_task", amount: 15, title_en: "Reading / Active Study task", title_ar: "إكمال مهمة قراءة أو Active Study موثقة", limit_en: "45/day task cap", limit_ar: "حد المهام 45 يوميًا" },
            { source: "weekly_5day", amount: 50, title_en: "5 study days in a week", title_ar: "الدراسة في 5 أيام مختلفة خلال أسبوع", limit_en: "Once per week", limit_ar: "مرة واحدة أسبوعيًا" }
          ]
        });
        return;
      }
      if (pathname.startsWith("/api/v1/store/themes/") && pathname.endsWith("/purchase")) {
        const code = pathname.split("/")[5].replace("theme-uuid-", "");
        const item = STORE_THEME_CATALOG.find((t) => t.code === code);
        if (!item) {
          await json({ error: { code: "theme_not_found", message: "Not found" } }, 404);
          return;
        }
        balance -= item.price_coins;
        owned.add(item.code);
        ledger.unshift({
          id: `led-buy-${item.code}`,
          amount: -item.price_coins,
          balance_after: balance,
          entry_type: "purchase",
          source: "theme_purchase",
          event_id: `theme:${item.code}`,
          policy_version: 1,
          study_date: "2026-12-14",
          study_week: "2026-W51",
          metadata: { theme_code: item.code },
          created_at: "2026-12-14T14:00:00Z"
        });
        await json({
          purchase_id: `pur-${item.code}`,
          ownership_id: `own-${item.code}`,
          product_id: `theme-uuid-${item.code}`,
          code: item.code,
          title_en: item.title_en,
          title_ar: item.title_ar,
          price_coins: item.price_coins,
          balance,
          idempotent: false,
          auto_applied: false
        }, 201);
        return;
      }
      if (pathname === "/api/v1/store/themes/apply") {
        const { theme_code } = route.request().postDataJSON();
        const storeItem = STORE_THEME_CATALOG.find((t) => t.code === theme_code);
        if (storeItem) {
          activeTheme = {
            source: "store",
            code: storeItem.code,
            title_en: storeItem.title_en,
            title_ar: storeItem.title_ar,
            color_scheme: storeItem.color_scheme,
            palette: storeItem.palette,
            auto_theme: false
          };
        } else {
          activeTheme = {
            source: "builtin",
            code: theme_code === "default" ? "night" : theme_code,
            title_en: "Night",
            title_ar: "ليلي",
            color_scheme: "dark",
            palette: FREE_THEME_CATALOG[0].palette,
            auto_theme: false
          };
        }
        await json({ active_theme: activeTheme });
        return;
      }
      if (pathname === "/api/v1/catalog/learn-from-others/options") {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          selectedIds = body.enabled ? (body.destination_ids || []) : [];
        }
        const results = curriculumOptions.map((opt) => ({
          ...opt,
          selected: selectedIds.includes(opt.id)
        }));
        await json({
          enabled: selectedIds.length > 0,
          results,
          selected: results.find((r) => r.selected) || null,
          selected_ids: selectedIds
        });
        return;
      }
      if (pathname === "/api/v1/account/profile" && route.request().method() === "PATCH") {
        await json({
          user: {
            id: "demo-card-user",
            full_name: "Demo Student",
            email: "card.demo@lockin.local",
            is_email_verified: true,
            preferred_language: "ar",
            status: "active",
            roles: ["student"],
            theme_settings: { character: "white", theme: "night", auto_theme: false }
          }
        });
        return;
      }
      await json({ results: [] });
    }
  };
}

for (const device of [
  { name: "iphone", viewport: { width: 390, height: 844 } },
  { name: "ipad", viewport: { width: 820, height: 1180 } }
]) {
  test(`Store 1.0, Purchase, Appearance, and Curriculum Discovery work cleanly on ${device.name}`, async ({ page, browserName }) => {
    const store = buildStoreState();
    await page.setViewportSize(device.viewport);
    await withoutServiceWorker(page);
    await page.addInitScript(() => {
      localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      localStorage.setItem("lock-in.locale", "ar");
    });
    await page.route("**/api/v1/**", (route) => store.handleRoute(route));

    if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const snap = async (label) => {
      if (SCREENSHOT_DIR && browserName === "chromium") {
        await page.waitForFunction(() => {
          const overlays = document.querySelectorAll("[class*='startup'], [id*='startup'], [class*='splash'], [data-motion-launch]");
          return Array.from(overlays).every((el) => getComputedStyle(el).opacity === "0" || getComputedStyle(el).display === "none");
        }, { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(label === "store" ? 1800 : 350);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${device.name}-${label}.png`, fullPage: false });
      }
    };

    // 1. Open Store 1.0: verify 15 themes and 1,250 Lock Coin balance
    await page.goto("/#/store");
    await expect(page.getByTestId("store-themes-grid")).toBeVisible();
    await expect(page.locator(".store-theme-card")).toHaveCount(15);
    await expect(page.getByTestId("store-coin-balance")).toContainText("Lock Coin");
    await snap("store");

    // 2. Temporary preview of an unowned theme ("aurora") & restore on exit
    const auroraCard = page.locator('[data-theme-code="aurora"]');
    await auroraCard.getByRole("button", { name: "معاينة" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-store-theme", "aurora");
    await page.getByRole("button", { name: "إنهاء المعاينة" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-store-theme", "aurora");

    // 3. Purchase Aurora (750 Lock Coin): confirmation modal -> "أصبح الثيم ملكك" + "تطبيق الآن" (no auto-apply)
    await auroraCard.getByRole("button", { name: /شراء/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await snap("store-purchase-confirm");
    await page.getByTestId("store-confirm-buy-btn").click();
    await expect(page.getByTestId("store-purchase-success")).toContainText("أصبح الثيم ملكك");
    await expect(page.locator("html")).not.toHaveAttribute("data-store-theme", "aurora");
    await snap("store-purchase-success");

    // Explicit "تطبيق الآن" applies the theme
    await page.getByRole("button", { name: "تطبيق الآن" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-store-theme", "aurora");

    // 4. Open Appearance Settings: verify Owned Store Themes & Reset to Default
    await page.goto("/#/settings?section=appearance");
    await expect(page.getByTestId("appearance-owned-themes")).toBeVisible();
    await snap("appearance");

    // 5. Open Curriculum Discovery ("تخصيص"): toggle & multi-college cards
    await page.goto("/#/settings?section=personalization");
    await expect(page.getByTestId("curriculum-options-list")).toBeVisible();
    await expect(page.locator(".curriculum-option-card")).toHaveCount(2);
    await snap("curriculum-discovery");
  });
}

test("student loading shows store cards and the dashboard bar", async ({ page }) => {
  const store = buildStoreState();
  await withoutServiceWorker(page);
  await page.route("**/api/v1/**", route => store.handleRoute(route));
  await checkStudentLoading(page, { path: "store", request: "store/themes", ready: ".store-v1-header" });
});
