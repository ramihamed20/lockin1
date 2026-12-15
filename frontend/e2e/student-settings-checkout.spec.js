import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

const destinations = [
  { id: "benghazi", program_name_ar: "جامعة بنغازي", program_name_en: "Benghazi", sheets: true, question_sources: ["exam"] },
  { id: "zawiya", program_name_ar: "جامعة الزاوية", program_name_en: "Zawiya", sheets: true, question_sources: ["exam"] },
];

async function studentApi(page, handlers) {
  const user = studentSession({ preferred_language: "ar", policy_version: POLICY_VERSION, policy_accepted_at: "2026-12-01T10:00:00Z" });
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  });
  await page.route("**/api/v1/**", async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") return route.fulfill({ json: { user } });
    if (pathname === "/api/v1/auth/csrf") return route.fulfill({ json: { csrf_token: "synthetic-csrf" } });
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (await fulfillAccessContract(route, pathname)) return;
    if (handlers[pathname]) return handlers[pathname](route);
    return route.fulfill({ json: { count: 0, results: [] } });
  });
}

test("a student selects other colleges and persists the curriculum selection", async ({ page }) => {
  let selectedIds = [];
  await studentApi(page, {
    "/api/v1/catalog/learn-from-others/options": route => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        selectedIds = body.enabled ? body.destination_ids : [];
      }
      return route.fulfill({ json: { results: destinations, selected_ids: selectedIds, selected: destinations.find(item => item.id === selectedIds[0]) ?? null } });
    },
  });
  await page.goto("/#/settings?section=personalization");
  const enable = page.getByRole("switch", { name: "عرض مناهج الكليات الأخرى" });
  await expect(enable).not.toBeChecked();
  const zawiya = page.locator(".curriculum-option-card").filter({ hasText: "جامعة الزاوية" });
  const benghazi = page.locator(".curriculum-option-card").filter({ hasText: "جامعة بنغازي" });
  await zawiya.getByRole("button", { name: "إظهار", exact: true }).click();
  await expect(enable).toBeChecked();
  await expect.poll(() => selectedIds).toEqual(["zawiya"]);
  await benghazi.getByRole("button", { name: "إظهار", exact: true }).click();
  await expect.poll(() => selectedIds).toEqual(["zawiya", "benghazi"]);
  await page.reload();
  await expect(zawiya.getByRole("button", { name: "إخفاء", exact: true })).toBeVisible();
  await expect(benghazi.getByRole("button", { name: "إخفاء", exact: true })).toBeVisible();
  await zawiya.getByRole("button", { name: "إخفاء", exact: true }).click();
  await expect.poll(() => selectedIds).toEqual(["benghazi"]);
  await enable.click();
  await expect(enable).not.toBeChecked();
  await expect.poll(() => selectedIds).toEqual([]);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`wallet skeleton and stable payment layout at ${viewport.width}px`, async ({ page }) => {
    test.skip(process.env.VITE_WALLET_PILOT !== "true", "Requires an E2E build with the wallet pilot enabled");
    await page.setViewportSize(viewport);
    const gate = Promise.withResolvers();
    await studentApi(page, {
      "/api/v1/catalog/products": route => route.fulfill({ json: { results: [], checkout_available: true } }),
      "/api/v1/wallet-pilot": async route => {
        await gate.promise;
        return route.fulfill({ json: {
          balance_millimes: "20000", checkout_codes_enabled: true, entries: [],
          checkout_quotes: [{ mode: "new", title: "اشتراك الاختبار", plan_id: "plan", price_id: "price", amount_millimes: "5000" }],
        } });
      },
    });
    await page.goto("/#/wallet");
    await expect(page.getByRole("status").filter({ hasText: "جارٍ تحميل المحفظة" })).toBeAttached();
    await expect(page.locator(".wallet-skeleton-amount")).toBeVisible();
    gate.resolve();
    await expect(page.locator(".wallet-amount")).toBeVisible();
    await expect(page.locator(".wallet-skeleton-amount")).toHaveCount(0);
    await page.getByRole("link", { name: "الاشتراكات", exact: true }).last().click();
    await page.getByRole("button", { name: /اشتراك الاختبار/ }).click();
    const checkout = page.locator(".subscription-wallet-checkout");
    const dimensions = () => checkout.evaluate(element => {
      const { x, width } = element.getBoundingClientRect();
      const formHeight = element.querySelector(".checkout-form").getBoundingClientRect().height;
      return { x, width, formHeight, overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    const before = await dimensions();
    expect(before.overflow).toBeLessThanOrEqual(1);
    await page.getByRole("radio", { name: /كروت ورموز/ }).check();
    await expect(page.getByRole("textbox", { name: /الكرت أو الكود/ })).toBeVisible();
    expect(await dimensions()).toEqual(before);
    await page.getByRole("radio", { name: /المحفظة والكروت/ }).check();
    await expect(page.getByRole("textbox", { name: /المبلغ من المحفظة/ })).toBeVisible();
    expect(await dimensions()).toEqual(before);
  });
}
