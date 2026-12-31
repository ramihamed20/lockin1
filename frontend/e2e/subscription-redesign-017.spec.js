import { expect, test } from "@playwright/test";
import { studentSession } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });
test.skip(process.env.VITE_WALLET_PILOT !== "true", "Requires an E2E build with the wallet pilot enabled (Staging mode)");

const ACTIVE_PRE_MIDTERM = {
  id: "sub-pre-midterm",
  status: "active",
  access_allowed: true,
  plan_code: "dentistry_pre_midterm",
  plan_title: "Pre-midterm",
  current_period_ends_at: "2027-01-25T23:59:59Z",
  expires_at: "2027-01-25T23:59:59Z",
  cancel_at_period_end: false
};

async function setupSubscriptionsMock(page, { locale = "en", theme = "day" } = {}) {
  const user = studentSession({
    preferred_language: locale,
    policy_version: POLICY_VERSION,
    policy_accepted_at: "2026-12-01T10:00:00Z",
    theme_settings: { mode: theme, theme }
  });
  const submissions = [];
  await page.addInitScript(({ language, mode }) => {
    localStorage.setItem("lock-in.locale", language);
    localStorage.setItem("lock-in.theme", mode);
    localStorage.setItem("lock-in.theme-settings", JSON.stringify({ theme: mode }));
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
    document.documentElement.dataset.theme = mode;
  }, { language: locale, mode: theme });

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (body, status = 200) => route.fulfill({ status, json: body });

    if (pathname === "/api/v1/auth/session") return json({ user });
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "staging-csrf" });
    if (pathname === "/api/v1/operations/session") return json({}, 403);
    if (pathname === "/api/v1/subscriptions/current") return json({ subscription: ACTIVE_PRE_MIDTERM });
    if (pathname === "/api/v1/entitlements/me") return json({ results: [] });
    if (pathname === "/api/v1/catalog/products") {
      return json({ checkout_available: true, manual_payment_available: true, results: [] });
    }
    if (pathname === "/api/v1/payments") {
      return json({
        count: 1,
        results: [
          {
            id: "pay-2026-001",
            method: "wallet",
            status: "succeeded",
            amount_minor: 35000,
            currency: "LYD",
            currency_exponent: 3,
            created_at: "2026-12-15T10:00:00Z",
            price_snapshot: { plan_title: "Pre-midterm" }
          }
        ]
      });
    }
    if (pathname === "/api/v1/refunds/claims") {
      if (req.method() === "POST") {
        return json({
          id: "rf-2026-001",
          received_at: "2026-12-31T12:00:00Z",
          due_at: "2027-01-02T12:00:00Z"
        }, 201);
      }
      return json({ count: 0, results: [] });
    }
    if (pathname === "/api/v1/payments/lockin-codes/preview" && req.method() === "POST") {
      const body = req.postDataJSON();
      return json({
        code: body.code,
        kind: "discount",
        discount_percent: 50,
        restricted_plan_id: null,
        restricted_plan_title: null
      });
    }
    if (pathname === "/api/v1/wallet-pilot") {
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        submissions.push(body);
        return json({ invoice_number: "STG-2027-001" });
      }
      return json({
        balance_millimes: "68000",
        can_redeem: true,
        can_libyana_transfer: true,
        libyana_gateway_online: true,
        checkout_codes_enabled: true,
        checkout_quotes: [
          {
            mode: "renewal",
            title: "Full year",
            plan_id: "plan-final",
            plan_code: "benghazi_dentistry_final",
            price_id: "price-final",
            amount_millimes: "60000",
            term_ends_at: "2027-08-06T23:59:59Z",
            subscription_id: "sub-pre-midterm",
            expected_revision: "1"
          },
          {
            mode: "renewal",
            title: "Midterm",
            plan_id: "plan-midterm",
            plan_code: "benghazi_dentistry_midterm",
            price_id: "price-midterm",
            amount_millimes: "35000",
            term_ends_at: "2027-04-30T23:59:59Z",
            subscription_id: "sub-pre-midterm",
            expected_revision: "1"
          },
          {
            mode: "renewal_installments",
            title: "Full year",
            plan_id: "plan-final",
            plan_code: "benghazi_dentistry_final",
            price_id: "price-final",
            amount_millimes: "20000",
            total_millimes: "60000",
            schedule_millimes: ["20000", "10000", "10000", "10000", "10000"],
            term_ends_at: "2027-08-06T23:59:59Z",
            subscription_id: "sub-pre-midterm",
            expected_revision: "1"
          }
        ],
        entries: [],
        topups: [],
        refund_claims: []
      });
    }
    return json({ count: 0, results: [] });
  });

  return { submissions };
}

test("full Subscriptions installment flow, unified plan names, clean amounts, consent, receipt download and refunds (EN Light)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { submissions } = await setupSubscriptionsMock(page, { locale: "en", theme: "day" });
  await page.goto("/#/subscription");

  // Step 1: Hero, Available plans, clean amounts, enlarged 3D art, clear installments CTA
  const currentCard = page.locator(".checkout-current");
  await expect(currentCard).toBeVisible({ timeout: 20000 });
  await expect(currentCard).toContainText("Pre-midterm");
  await expect(currentCard).toContainText("Expires on");
  await expect(currentCard).toContainText("2027");
  await expect(page.locator('[data-subscription-art="hero-doc"]')).toBeVisible();

  await expect(page.getByRole("heading", { name: "Available plans", exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Available to pay now");
  await expect(page.locator(".checkout-balance-pill")).toContainText("68 LYD");
  await expect(page.locator(".checkout-balance-pill")).not.toContainText("68.000");

  const planArtBox = await page.locator('[data-subscription-art="plan-book"]').first().boundingBox();
  expect(planArtBox.width).toBeGreaterThanOrEqual(56);

  const installmentCard = page.locator(".checkout-plan-installment");
  await expect(installmentCard).toBeVisible();
  await expect(installmentCard).toContainText("Final");
  await expect(installmentCard).toContainText("20 LYD");
  await expect(installmentCard).toContainText("60 LYD");
  await expect(installmentCard).not.toContainText(".000");
  await expect(installmentCard).toContainText("Select installments");

  // Discount & subscription code disclosure works
  const codeDisclosure = page.locator(".checkout-code-disclosure");
  await codeDisclosure.locator("summary").click();
  await page.getByRole("textbox", { name: "Lock-in code" }).fill("LOCKIN-50-TEST");
  await page.getByRole("button", { name: "Apply code" }).click();
  await expect(codeDisclosure).toContainText("50%");
  await codeDisclosure.locator("summary").click();

  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  // Step 2: Payment & Invoice summary
  await installmentCard.click();
  await expect(page.getByRole("heading", { name: "Choose how to pay" })).toBeFocused();
  const invoice = page.locator(".checkout-invoice");
  // Unified plan name ("Final", not raw "Full year")
  await expect(invoice.locator(".checkout-invoice-plan")).toHaveText("Final");
  await expect(invoice).toContainText("Subscription total");
  await expect(invoice).toContainText("60 LYD");
  await expect(invoice).toContainText("Remaining amount");
  await expect(invoice).toContainText("40 LYD");
  await expect(invoice).toContainText("Due today");
  await expect(invoice).toContainText("20 LYD");
  await expect(invoice).not.toContainText(".000");

  // All payment methods preserved
  await expect(page.getByRole("radio", { name: /^Wallet Your available balance/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Cards and codes/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Wallet and cards/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Libyana balance transfer/ })).toBeVisible();

  // Step 3: Review with installment schedule (amounts + dates) & required policy consent
  await page.getByRole("button", { name: "Review invoice" }).click();
  await expect(page.getByRole("heading", { name: "Review your payment" })).toBeFocused();
  await expect(page.locator(".checkout-invoice .checkout-invoice-plan")).toHaveText("Final");

  const scheduleTiles = page.locator(".checkout-form .checkout-schedule-tile");
  await expect(scheduleTiles).toHaveCount(5);
  await expect(scheduleTiles.nth(0)).toContainText("20 LYD");
  await expect(scheduleTiles.nth(0)).toContainText("Now");
  await expect(scheduleTiles.nth(1)).toContainText("10 LYD");
  await expect(scheduleTiles.nth(1)).toContainText("2027");

  const confirmBtn = page.getByRole("button", { name: "Confirm payment" });
  await expect(confirmBtn).toBeDisabled();
  await expect(page.locator('.checkout-policy-consent a[href="#/terms"]')).toBeVisible();
  await expect(page.locator('.checkout-policy-consent a[href="#/refunds"]')).toBeVisible();
  await expect(page.locator('.checkout-policy-consent a[href="#/privacy"]')).toBeVisible();
  await page.locator(".checkout-policy-consent input[type='checkbox']").check();
  await expect(confirmBtn).toBeEnabled();
  await confirmBtn.click();

  // Step 4: Payment complete with 3D illustration, concise copy, unified plan name, and receipt download
  await expect(page.getByRole("heading", { name: "Payment complete" })).toBeVisible();
  await expect(page.locator('[data-subscription-art="payment-success"]')).toBeVisible();
  await expect(page.locator(".checkout-success")).toContainText("Your subscription is now active.");
  await expect(page.locator(".checkout-receipt-card .checkout-invoice-plan")).toHaveText("Final");
  await expect(page.locator(".checkout-receipt-card")).toContainText("STG-2027-001");
  await expect(page.locator(".checkout-receipt-card")).not.toContainText(".000");

  expect(submissions[0]).toMatchObject({
    action: "renewal_installments",
    amount_millimes: "20000",
    schedule_millimes: ["20000", "10000", "10000", "10000", "10000"]
  });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download receipt" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("lockin-receipt-STG-2027-001.html");

  // Refunds view check
  await page.getByRole("button", { name: "Refunds" }).click();
  await expect(page.getByRole("heading", { name: "Refunds & installment cancellation" })).toBeVisible();
  await expect(page.locator(".refund-policy-callout")).toContainText("48 hours");
  await expect(page.locator('.refund-policy-callout a[href="#/refunds"]')).toBeVisible();
  await expect(page.locator(".refund-legal-note")).toContainText("study work stays saved");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

for (const combo of [
  { name: "phone-ar-light", locale: "ar", theme: "day", width: 390, height: 844 },
  { name: "ipad-portrait-en-dark", locale: "en", theme: "night", width: 820, height: 1180 },
  { name: "ipad-landscape-ar-dark", locale: "ar", theme: "night", width: 1180, height: 820 },
  { name: "desktop-en-dark", locale: "en", theme: "night", width: 1440, height: 900 }
]) {
  test(`Subscriptions visual & layout integrity on ${combo.name}`, async ({ page }) => {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    await setupSubscriptionsMock(page, { locale: combo.locale, theme: combo.theme });
    await page.goto("/#/subscription");

    const root = page.locator(".subscription-wallet-checkout");
    await expect(root).toBeVisible({ timeout: 20000 });
    await expect(root).toHaveAttribute("dir", combo.locale === "ar" ? "rtl" : "ltr");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Proceed through Payment and Review with zero horizontal overflow
    await page.locator(".checkout-plan-installment").click();
    await expect(page.locator(".checkout-invoice")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await page.locator(".checkout-step-footer .btn-primary").click();
    await expect(page.locator(".checkout-policy-consent")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`switching payment methods keeps checkout form stable at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setupSubscriptionsMock(page, { locale: "ar", theme: "day" });
    await page.goto("/#/subscription");
    await page.locator(".checkout-plan-card").first().click();
    await expect(page.getByRole("heading", { name: "اختر طريقة الدفع" })).toBeVisible();
    const form = page.locator(".checkout-form");
    const before = await form.evaluate((el) => ({
      width: Math.round(el.getBoundingClientRect().width),
      height: Math.round(el.getBoundingClientRect().height),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }));
    expect(before.overflow).toBeLessThanOrEqual(1);
    await page.getByRole("radio", { name: /كروت ورموز/ }).check();
    await expect(page.getByRole("textbox", { name: /الكرت أو الكود/ })).toBeVisible();
    const afterCodes = await form.evaluate((el) => ({
      width: Math.round(el.getBoundingClientRect().width),
      height: Math.round(el.getBoundingClientRect().height),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }));
    expect(afterCodes).toEqual(before);
    await page.getByRole("radio", { name: /المحفظة والكروت/ }).check();
    await expect(page.getByRole("textbox", { name: /المبلغ من المحفظة/ })).toBeVisible();
    const afterSplit = await form.evaluate((el) => ({
      width: Math.round(el.getBoundingClientRect().width),
      height: Math.round(el.getBoundingClientRect().height),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }));
    expect(afterSplit).toEqual(before);
  });
}

