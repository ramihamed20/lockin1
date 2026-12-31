import { checkStudentLoading } from "./helpers/studentLoading.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.use({ serviceWorkers: "block" });
test.skip(process.env.VITE_WALLET_PILOT !== "true", "Requires an E2E build with the wallet pilot enabled");

async function mockWallet(page, locale) {
  const id = "only-confirmed-topup";
  const user = studentSession({ preferred_language: locale, policy_version: POLICY_VERSION, policy_accepted_at: "2026-12-01T10:00:00Z" });
  const state = { status: null, online: true, failRead: false, submissions: [], expires: new Date(Date.now() + 1800000).toISOString() };
  const created = new Date().toISOString();
  await page.addInitScript(language => {
    localStorage.setItem("lock-in.locale", language);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    window.testVibrations = [];
    navigator.vibrate = duration => window.testVibrations.push(duration);
  }, locale);
  await page.route("**/api/v1/**", async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") return route.fulfill({ json: { user } });
    if (pathname === "/api/v1/auth/csrf") return route.fulfill({ json: { csrf_token: "synthetic-csrf" } });
    if (pathname === "/api/v1/operations/session") return route.fulfill({ status: 403, json: {} });
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/catalog/products") return route.fulfill({ json: { results: [], checkout_available: true } });
    if (pathname !== "/api/v1/wallet-pilot") return route.fulfill({ json: { count: 0, results: [] } });
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      state.submissions.push(body);
      if (body.action === "purchase") return route.fulfill({ json: { invoice_number: "STG-1" } });
      state.status = "pending";
      return route.fulfill({ json: { status: state.status, topup_id: id, receiving_phone: "0920000001", auto_verify_expires_at: state.expires } });
    }
    if (state.failRead) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: {
      balance_millimes: state.status === "credited" ? "13000" : "12000",
      can_redeem: true, can_libyana_transfer: true, libyana_gateway_online: state.online,
      checkout_codes_enabled: true,
      checkout_quotes: [{ mode: "new", title: "Test plan", plan_id: "plan", price_id: "price", amount_millimes: "5000" }],
      entries: state.status === "credited" ? [{ id, direction: "credit", source: "transfer", amount_millimes: "1000", created_at: created }] : [],
      topups: state.status ? [{ id, channel: "libyana", status: state.status, amount_millimes: "1000", created_at: created, auto_verify_expires_at: state.expires }] : [],
    } });
  });
  return state;
}

test("confirmed transfer updates the wallet, celebrates once and resumes subscription checkout", async ({ page }) => {
  const state = await mockWallet(page, "en");
  await page.goto("/#/subscription");
  await page.getByRole("button", { name: "Choose Test plan" }).click();
  await expect(page.getByRole("radio", { name: /^Wallet Your available balance/ })).toBeChecked();
  await page.getByRole("link", { name: /Libyana balance transfer/ }).click();
  await page.getByLabel("Sender SIM number").fill("0940000002");
  await page.getByLabel("Amount in LYD (1–50)").fill("1");
  await page.getByRole("button", { name: "Create test top-up request" }).click();
  await expect(page.getByText("0920000001", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.submissions).toEqual([{ action: "request", channel: "libyana", sender_phone: "0940000002", amount_millimes: "1000" }]);

  state.online = false;
  await expect(page.getByText(/gateway is offline/)).toBeVisible({ timeout: 10000 });
  await expect(page.getByText("0920000001", { exact: true })).toHaveCount(0);
  state.status = "credited";
  const success = page.getByRole("dialog", { name: "Wallet topped up successfully!" });
  await expect(success).toBeVisible({ timeout: 10000 });
  await expect(success.getByText("+1.000 LYD")).toBeVisible();
  await expect(success.locator(".wallet-success-balance")).toHaveText("New balance: 13.000 LYD");
  await expect(page.locator(".wallet-amount")).toHaveText("13.000 LYD");
  await expect(page.locator(".wallet-list").last().getByText("+1.000 LYD")).toHaveCount(1);
  if (/^staging-[0-9a-f]{40}$/i.test(process.env.VITE_APP_VERSION || "")) {
    await expect(success.locator(".wallet-success-particle")).toHaveCount(7);
    expect(await page.evaluate(() => window.testVibrations)).toEqual([12]);
  }
  await success.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Choose how to pay" })).toBeFocused();
  await page.getByRole("button", { name: "Review invoice" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Confirm payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment complete" })).toBeVisible();
  expect(state.submissions[1]).toMatchObject({ action: "purchase", amount_millimes: "5000" });

  await page.goto("/#/wallet");
  await expect(page.locator(".wallet-amount")).toHaveText("13.000 LYD");
  await page.getByRole("button", { name: "Refresh balance" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Arabic reduced-motion wallet shows expiry, a confirmed credit and no repeat", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await mockWallet(page, "ar");
  state.status = "pending";
  state.expires = new Date(Date.now() - 60000).toISOString();
  await page.goto("/#/wallet");
  await expect(page.getByText(/انتهت نافذة التحقق التلقائي/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  state.status = "review";
  await expect(page.getByText("طلب الشحن قيد المراجعة")).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  state.status = "credited";
  const success = page.getByRole("dialog", { name: "تم شحن محفظتك بنجاح!" });
  await expect(success).toHaveAttribute("dir", "rtl", { timeout: 10000 });
  await expect(success.getByText("خطوة أقرب إلى هدفك الدراسي.")).toBeVisible();
  await expect(success.locator(".wallet-success-balance")).toHaveText("رصيدك الجديد: 13.000 د.ل");
  await expect(success.locator(".wallet-success-particle")).toHaveCount(0);
  expect(await page.evaluate(() => window.testVibrations)).toEqual([]);
  await success.getByRole("button", { name: "متابعة" }).click();
  await expect(success).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".wallet-amount")).toHaveText("13.000 د.ل");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("failed status read keeps the previous balance and cancellation never celebrates", async ({ page }) => {
  const state = await mockWallet(page, "en");
  state.status = "pending";
  await page.goto("/#/wallet");
  await expect(page.getByText("Waiting for the exact amount from your sender number.")).toBeVisible();
  state.failRead = true;
  await expect(page.getByRole("alert").filter({ hasText: "Unable to update the status" })).toBeVisible({ timeout: 12000 });
  await expect(page.locator(".wallet-amount")).toHaveText("12.000 LYD");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  state.failRead = false;
  state.status = "cancelled";
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Top-up request cancelled.")).toBeVisible();
  await expect(page.locator(".wallet-amount")).toHaveText("12.000 LYD");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("compact wallet plan choice shows the server price and opens payment at phone width", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const state = await mockWallet(page, "en");
  await page.goto("/#/subscription");
  const choice = page.getByRole("button", { name: "Choose Test plan", exact: true });
  await expect(choice).toBeVisible({ timeout: 20000 });
  await expect(choice).toContainText("5 LYD");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator("#startup-intro")).not.toBeVisible({ timeout: 15000 });
  await page.screenshot({ path: testInfo.outputPath("wallet-compact-plan.png"), fullPage: true });
  await choice.click();
  await expect(page.getByRole("heading", { name: "Choose how to pay" })).toBeFocused();
  await expect(page.getByRole("radio", { name: /^Wallet Your available balance/ })).toBeChecked();
  await page.getByRole("button", { name: "Review invoice" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Confirm payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment complete" })).toBeVisible();
  expect(state.submissions[0]).toMatchObject({ action: "purchase", amount_millimes: "5000" });
});

test("wallet keeps its balance placeholder until the summary arrives", async ({ page }) => {
  await mockWallet(page, "en");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/v1/wallet-pilot", async route => {
    await gate;
    await route.fallback();
  });
  await page.goto("/#/wallet");
  await expect(page.locator(".loading-panel--wallet .sk-balance")).toBeVisible();
  await expect(page.locator(".wallet-student")).toHaveCount(0);
  release();
  await expect(page.locator(".wallet-student .wallet-hero")).toBeVisible();
  await expect(page.locator(".loading-panel--wallet")).toHaveCount(0);
});

test("student loading shows wallet history and the dashboard bar", async ({ page }) => {
  await mockWallet(page, "ar");
  await checkStudentLoading(page, { path: "wallet", request: "wallet-pilot", ready: ".wallet-hero" });
});
