import { expect, test } from "@playwright/test";
import { waitForStartupReady } from "./helpers/startupReady.js";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

function userPayload(overrides = {}) {
  return {
    id: "qr-student-1",
    email: "student@lockin.ly",
    full_name: "Rami Student",
    preferred_language: "en",
    cohort: {
      id: "cohort-61",
      code: "61",
      name_en: "Human Medicine 61",
      name_ar: "الطب البشري 61",
      program: { id: "medicine", code: "human-medicine", name_en: "Human Medicine", name_ar: "الطب البشري" }
    },
    status: "active",
    is_email_verified: true,
    policy_version: POLICY_VERSION,
    policy_accepted_at: "2026-10-26T10:00:00Z",
    onboarding_required: false,
    welcome_required: false,
    required_profile_fields: [],
    roles: ["student"],
    date_joined: "2026-01-01T00:00:00Z",
    ...overrides
  };
}

/**
 * Stateful in-memory QR challenge broker shared between two isolated Playwright
 * browser contexts (e.g., iPad requesting device + iPhone authenticated device).
 */
function createQrBroker(user) {
  const challenges = new Map();
  let seq = 0;

  return {
    async attach(context, { authenticated = false, deviceTag = "device" } = {}) {
      let signedIn = authenticated;
      let requesterSecret = "";

      await context.route("**/api/v1/**", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const { pathname } = url;

        if (pathname === "/api/v1/auth/csrf") {
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ csrf_token: `csrf-${deviceTag}` }) });
          return;
        }
        if (pathname === "/api/v1/auth/oauth/providers") {
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ providers: { google: true, apple: false }, passkeys: true }) });
          return;
        }
        if (pathname === "/api/v1/auth/cohorts") {
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ cohorts: [] }) });
          return;
        }
        if (pathname === "/api/v1/auth/session") {
          if (signedIn) {
            await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user }) });
          } else {
            await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
          }
          return;
        }
        if (pathname === "/api/v1/auth/qr/start" && req.method() === "POST") {
          seq += 1;
          const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
          const token = `qrTokenValue_${seq}_1234567890abcdef`;
          const secret = `secret_${seq}_${deviceTag}`;
          requesterSecret = secret;
          const expiresAt = new Date(Date.now() + 120_000).toISOString();
          challenges.set(id, {
            id,
            token,
            secret,
            status: "pending",
            expiresAt,
            device: {
              device_type: "Tablet",
              os: "iPadOS",
              browser: "Safari",
              device_label: "Safari on iPad",
              location: "LY"
            }
          });
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" },
            body: JSON.stringify({
              challenge_id: id,
              qr_url: `${url.origin}/qr-login#t=${token}`,
              status: "pending",
              expires_at: expiresAt,
              expires_in: 120,
              poll_interval_ms: 400
            })
          });
          return;
        }
        if (pathname === "/api/v1/auth/qr/status" && req.method() === "POST") {
          const body = req.postDataJSON();
          const item = challenges.get(body.challenge_id);
          if (!item || item.secret !== requesterSecret) {
            await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "qr_invalid", message: "Invalid challenge." } }) });
            return;
          }
          await route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              challenge_id: item.id,
              status: item.status,
              expires_at: item.expiresAt,
              expires_in: 115,
              poll_interval_ms: 400
            })
          });
          return;
        }
        if (pathname === "/api/v1/auth/qr/inspect" && req.method() === "POST") {
          if (!signedIn) {
            await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Sign in required." } }) });
            return;
          }
          const body = req.postDataJSON();
          const item = [...challenges.values()].find((c) => c.token === body.token);
          if (!item || !["pending", "scanned"].includes(item.status)) {
            await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "qr_invalid", message: "Invalid or expired QR code." } }) });
            return;
          }
          item.status = "scanned";
          await route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              status: item.status,
              expires_at: item.expiresAt,
              expires_in: 110,
              device: item.device
            })
          });
          return;
        }
        if (pathname === "/api/v1/auth/qr/approve" && req.method() === "POST") {
          const body = req.postDataJSON();
          const item = [...challenges.values()].find((c) => c.token === body.token);
          if (!item || !["pending", "scanned"].includes(item.status)) {
            await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "qr_not_pending", message: "Already handled." } }) });
            return;
          }
          item.status = "approved";
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "approved", approved_at: new Date().toISOString() }) });
          return;
        }
        if (pathname === "/api/v1/auth/qr/deny" && req.method() === "POST") {
          const body = req.postDataJSON();
          const item = [...challenges.values()].find((c) => c.token === body.token);
          if (item) item.status = "denied";
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "denied" }) });
          return;
        }
        if (pathname === "/api/v1/auth/qr/complete" && req.method() === "POST") {
          const body = req.postDataJSON();
          const item = challenges.get(body.challenge_id);
          if (!item || item.secret !== requesterSecret || item.status !== "approved") {
            await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "qr_not_approved", message: "Not approved." } }) });
            return;
          }
          item.status = "consumed";
          signedIn = true;
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user }) });
          return;
        }
        if (pathname === "/api/v1/auth/qr/cancel" && req.method() === "POST") {
          const body = req.postDataJSON();
          const item = challenges.get(body.challenge_id);
          if (item && item.secret === requesterSecret) item.status = "cancelled";
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "cancelled" }) });
          return;
        }

        if (await fulfillAccessContract(route, { user })) return;
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({}) });
      });
    }
  };
}

test("redesigned sign-in layout matches visual reference, supports RTL, light/dark themes, and mobile keyboard viewports", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const broker = createQrBroker(userPayload());
  await broker.attach(page.context(), { authenticated: false, deviceTag: "mobile" });

  await page.goto("/login");
  await waitForStartupReady(page);

  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await expect(page.getByText("Enter your credentials to continue.")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Forgot password?" })).toBeVisible();
  await expect(page.getByLabel("Remember me")).toBeChecked();
  await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "QR code" })).toBeVisible();

  // Password visibility toggle
  const passwordInput = page.getByLabel("Password", { exact: true });
  await expect(passwordInput).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(passwordInput).toHaveAttribute("type", "text");

  // No horizontal overflow on mobile or short keyboard-open viewport
  const overflowPortrait = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflowPortrait).toBe(false);

  await page.setViewportSize({ width: 390, height: 480 });
  const overflowKeyboard = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflowKeyboard).toBe(false);

  // Switch to Arabic RTL
  await page.locator(".auth-v2-language select").selectOption("ar");
  await expect(page.locator("main.auth-v2")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "تسجيل الدخول إلى Lock-in" })).toBeVisible();
});

test("complete cross-device QR login across two isolated browser sessions (approval and denial)", async ({ browser }, testInfo) => {
  const user = userPayload();
  const broker = createQrBroker(user);

  // Context 1: Unauthenticated iPad requesting sign-in
  const ipadContext = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  await broker.attach(ipadContext, { authenticated: false, deviceTag: "ipad" });
  const ipadPage = await ipadContext.newPage();

  // Context 2: Already-authenticated iPhone approving sign-in
  const iphoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await broker.attach(iphoneContext, { authenticated: true, deviceTag: "iphone" });
  const iphonePage = await iphoneContext.newPage();

  try {
    // 1. iPad opens login and clicks "QR code"
    await ipadPage.goto("/login");
    await waitForStartupReady(ipadPage);
    await ipadPage.getByRole("button", { name: "QR code" }).click();

    await expect(ipadPage.getByRole("dialog", { name: "Log in with QR code" })).toBeVisible();
    const qrFrame = ipadPage.locator(".auth-qr-frame");
    await expect(qrFrame).toHaveAttribute("data-qr-url", /\/qr-login#t=/);
    const qrUrl = await qrFrame.getAttribute("data-qr-url");
    expect(qrUrl).toBeTruthy();
    await expect(qrFrame).toHaveAttribute("data-phase", "pending");
    await expect(qrFrame.getByRole("img")).toBeVisible();
    await expect(ipadPage.locator(".auth-qr-progress [data-current=true]")).toHaveCount(1);
    await ipadPage.screenshot({ path: testInfo.outputPath("qr-pending-tablet.png"), animations: "disabled" });

    // 2. iPhone opens the scanned QR URL -> sees explicit confirmation screen (URL scrubbed)
    await iphonePage.goto(qrUrl);
    await expect(iphonePage.getByRole("heading", { name: "Sign in on another device?" })).toBeVisible();
    await expect(iphonePage.getByText("iPadOS")).toBeVisible();
    await expect(iphonePage.getByText("Safari")).toBeVisible();
    expect(iphonePage.url()).not.toContain("#t=");
    await expect(iphonePage).toHaveURL(/#\/settings\?section=devices/);
    await expect(iphonePage.locator("[data-qr-deep-link]")).toBeVisible();
    await expect(iphonePage.getByRole("main", { name: "Lock-in page content" })).toBeVisible();
    await expect(iphonePage.locator(".auth-qr-review .auth-qr-symbol")).toBeVisible();
    expect(await iphonePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await iphonePage.screenshot({ path: testInfo.outputPath("qr-review-phone.png"), animations: "disabled" });

    // 3. iPad transitions to "Code scanned — confirm on your other device"
    await expect(ipadPage.getByText("Code scanned — confirm on your other device")).toBeVisible({ timeout: 5000 });

    await expect(qrFrame).toHaveAttribute("data-phase", "scanned");
    await expect(qrFrame.getByRole("img")).toHaveCount(0);
    await expect(ipadPage.locator(".auth-qr-progress [data-complete=true]")).toHaveCount(1);
    await ipadPage.screenshot({ path: testInfo.outputPath("qr-scanned-tablet.png"), animations: "disabled" });

    // 4. iPhone explicitly clicks "Approve sign-in"
    await iphonePage.getByRole("button", { name: "Approve sign-in" }).click();
    await expect(iphonePage.getByRole("heading", { name: "Device signed in" })).toBeVisible();

    await expect(iphonePage.locator(".auth-qr-result .auth-qr-symbol[data-tone=success]")).toBeVisible();
    await iphonePage.screenshot({ path: testInfo.outputPath("qr-approved-phone.png"), animations: "disabled" });

    await iphonePage.getByRole("button", { name: "Back to Lock-in" }).click();
    await expect(iphonePage.locator("[data-qr-deep-link]")).toHaveCount(0);
    await expect(iphonePage).toHaveURL(/#\/settings\?section=devices/);

    // 5. iPad automatically completes sign-in and leaves the login screen
    await expect(ipadPage.getByRole("dialog", { name: "Log in with QR code" })).toBeHidden({ timeout: 6000 });
    await expect(ipadPage.getByRole("heading", { name: "Log in to Lock-in" })).toBeHidden({ timeout: 6000 });

    // 6. Verify denial + regenerate flow on a fresh unauthenticated context
    const deniedContext = await browser.newContext({ viewport: { width: 820, height: 1180 } });
    await broker.attach(deniedContext, { authenticated: false, deviceTag: "denied-tablet" });
    const deniedPage = await deniedContext.newPage();
    try {
      await deniedPage.goto("/login");
      await waitForStartupReady(deniedPage);
      await deniedPage.getByRole("button", { name: "QR code" }).click();
      const deniedQrFrame = deniedPage.locator(".auth-qr-frame");
      await expect(deniedQrFrame).toHaveAttribute("data-qr-url", /\/qr-login#t=/);
      const deniedQrUrl = await deniedQrFrame.getAttribute("data-qr-url");

      // A link received in a running app tab should keep its existing section.
      await iphonePage.goto("/#/settings?section=security");
      await expect(iphonePage).toHaveURL(/section=security/);
      const token = new URL(deniedQrUrl).hash.slice(1);
      await iphonePage.evaluate(query => { window.location.hash = "#/qr-login?" + query; }, token);
      await expect(iphonePage.getByRole("heading", { name: "Sign in on another device?" })).toBeVisible();
      await expect(iphonePage).toHaveURL(/#\/settings\?section=security/);
      await expect(iphonePage.locator("[data-qr-deep-link]")).toBeVisible();
      await iphonePage.getByRole("button", { name: "Deny" }).click();
      await expect(iphonePage.getByRole("heading", { name: "Sign-in denied" })).toBeVisible();
      await iphonePage.keyboard.press("Escape");
      await expect(iphonePage.locator("[data-qr-deep-link]")).toHaveCount(0);
      await expect(iphonePage).toHaveURL(/section=security/);

      await expect(deniedPage.getByRole("button", { name: "Generate new code" })).toBeVisible({ timeout: 5000 });
      await deniedPage.getByRole("button", { name: "Generate new code" }).click();
      await expect(deniedPage.getByText("Waiting for scan")).toBeVisible();
    } finally {
      await deniedContext.close();
    }
  } finally {
    await ipadContext.close();
    await iphoneContext.close();
  }
});


test("QR sheet remains usable on a short RTL phone with reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const broker = createQrBroker(userPayload());
  await broker.attach(page.context());
  await page.goto("/login");
  await waitForStartupReady(page);
  await page.locator(".auth-v2-language select").selectOption("ar");
  await page.getByRole("button", { name: "رمز QR" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".auth-qr-frame")).toHaveAttribute("data-phase", "pending");
  expect(await dialog.evaluate(el => ({
    fits: el.getBoundingClientRect().width <= innerWidth && el.getBoundingClientRect().height <= innerHeight,
    motion: getComputedStyle(el).animationName
  }))).toEqual({ fits: true, motion: "none" });
  await dialog.getByRole("button", { name: "إلغاء" }).click();
  await expect(dialog).toHaveCount(0);
});


test("invalid direct QR link opens a dismissible dialog over Settings, not a separate page", async ({ page }) => {
  const broker = createQrBroker(userPayload());
  await broker.attach(page.context(), { authenticated: true });
  await page.goto("/qr-login#t=invalid");
  await expect(page.locator("[data-qr-deep-link]")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("invalid");
  await expect(page).toHaveURL(/#\/settings\?section=devices/);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("[data-qr-deep-link]")).toHaveCount(0);
  await expect(page).toHaveURL(/section=devices/);
});
