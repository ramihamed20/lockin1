import { expect, test } from "@playwright/test";
import { waitForStartupReady } from "./helpers/startupReady.js";

const COHORTS = [
  {
    id: "cohort-61",
    code: "61",
    name_en: "Human Medicine 61",
    name_ar: "الطب البشري 61",
    program: {
      id: "medicine",
      code: "human-medicine",
      name_en: "Human Medicine",
      name_ar: "الطب البشري"
    }
  }
];

async function mockAuthApi(page, { googleEnabled = true } = {}) {
  const calls = {
    passkeyOptions: [],
    resetVerify: [],
    resetConfirm: [],
    login: []
  };

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();

    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } })
      });
      return;
    }
    if (pathname === "/api/v1/auth/csrf") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ csrf_token: "test-csrf" })
      });
      return;
    }
    if (pathname === "/api/v1/auth/cohorts") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ cohorts: COHORTS })
      });
      return;
    }
    if (pathname === "/api/v1/auth/oauth/providers") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          providers: { google: googleEnabled, apple: false },
          google_client_id: googleEnabled ? "staging-client.apps.googleusercontent.com" : "",
          passkeys: true
        })
      });
      return;
    }
    if (pathname === "/api/v1/auth/login" && method === "POST") {
      calls.login.push(request.postDataJSON());
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "invalid_credentials", message: "The email or password is incorrect." }
        })
      });
      return;
    }
    if (pathname === "/api/v1/auth/passkeys/login/options" && method === "POST") {
      calls.passkeyOptions.push(request.postDataJSON());
      await new Promise((resolve) => setTimeout(resolve, 150));
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          challenge_id: "00000000-0000-0000-0000-000000000001",
          options: {
            challenge: "AAAAAAAAAAAAAAAAAAAAAA",
            rpId: "localhost",
            userVerification: "preferred"
          }
        })
      });
      return;
    }
    if (pathname === "/api/v1/auth/qr/start" && method === "POST") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          challenge_id: "00000000-0000-0000-0000-000000000002",
          qr_url: "https://staging.lockin.ly/qr-login#t=mock-token",
          expires_at: new Date(Date.now() + 120_000).toISOString(),
          expires_in: 120,
          poll_interval_ms: 2500
        })
      });
      return;
    }
    if (pathname.startsWith("/api/v1/auth/qr/status/")) {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "pending" })
      });
      return;
    }
    if (pathname === "/api/v1/auth/qr/cancel") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/grant") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ active: false })
      });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/request" && method === "POST") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "accepted", mode: "code", email_delivery: "queued" })
      });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/verify-code" && method === "POST") {
      calls.resetVerify.push(request.postDataJSON());
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "verified", email: "student@example.com", expires_in: 600 })
      });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/confirm" && method === "POST") {
      calls.resetConfirm.push(request.postDataJSON());
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "password_reset", user: null })
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  return calls;
}

test.describe("0.1.7 Authentication Improvements & Hardening", () => {
  test("login screen copy, placeholders, forgot-password position, eye icon, and Google consent", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("lock-in.locale", "en");
    });
    await mockAuthApi(page, { googleEnabled: true });
    await page.goto("/login");
    await waitForStartupReady(page);

    await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();

    const emailInput = page.locator("#auth-email");
    const passwordInput = page.locator("#auth-password");
    await expect(emailInput).toHaveAttribute("placeholder", "You@example.com");
    await expect(passwordInput).toHaveAttribute("placeholder", "Enter your password");

    // Forgot password? must be below the password input.
    const forgotBtn = page.getByRole("button", { name: "Forgot password?" });
    await expect(forgotBtn).toBeVisible();
    const pwBox = await passwordInput.boundingBox();
    const forgotBox = await forgotBtn.boundingBox();
    expect(pwBox && forgotBox && forgotBox.y > pwBox.y + pwBox.height - 2).toBeTruthy();

    // Password visibility toggle reflects actual state (hidden -> eye-off, visible -> eye).
    const toggle = page.locator(".auth-v2-password-toggle");
    await expect(passwordInput).toHaveAttribute("type", "password");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(passwordInput).toHaveAttribute("type", "text");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Google button + concise legal statement with clickable Terms & Privacy links.
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    const consent = page.locator("#auth-social-consent");
    await expect(consent).toHaveText("By continuing with Google, you agree to Lock-in’s Terms and Privacy Policy.");
    await expect(consent.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "#/terms");
    await expect(consent.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "#/privacy");
  });

  test("passkey works with populated email field without spinner and QR shows Settings > Devices instructions", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("lock-in.locale", "en");
      function MockPublicKeyCredential() {}
      MockPublicKeyCredential.isConditionalMediationAvailable = async () => false;
      Object.defineProperty(window, "PublicKeyCredential", {
        configurable: true,
        value: MockPublicKeyCredential
      });
      if (!navigator.credentials) {
        Object.defineProperty(navigator, "credentials", { configurable: true, value: {} });
      }
      navigator.credentials.get = async () => {
        const err = new Error("User cancelled");
        err.name = "NotAllowedError";
        throw err;
      };
    });
    const calls = await mockAuthApi(page, { googleEnabled: true });
    await page.goto("/#/login");
    await waitForStartupReady(page);

    // Populate email with non-email text; Passkey must still start cleanly without clearing it.
    await page.locator("#auth-email").fill("not-an-email-yet");
    const passkeyBtn = page.locator(".auth-v2-passkey-button");
    await expect(passkeyBtn).toBeVisible();
    await passkeyBtn.click();
    await expect(passkeyBtn.locator(".auth-v2-spinner")).toHaveCount(0);
    await expect.poll(() => calls.passkeyOptions.length).toBeGreaterThan(0);

    // QR modal displays Settings > Devices instructions.
    await page.locator(".auth-v2-qr-button").click();
    await expect(page.locator("#auth-qr-desc")).toContainText("Settings > Devices");
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("registration, login, and forgot-password forms are strictly isolated", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("lock-in.locale", "en");
    });
    await mockAuthApi(page);
    await page.goto("/#/login");
    await waitForStartupReady(page);

    await page.locator("#auth-email").fill("leaked@example.com");
    await page.locator("#auth-password").fill("SecretPass123!");

    // Switch to Sign up: email and password must NOT leak.
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page.locator("#auth-email")).toHaveValue("");
    await expect(page.locator("#auth-password")).toHaveValue("");

    // Step 1 validation prevents advancing to Step 2 until valid.
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#auth-name-error")).toBeVisible();
    await expect(page.locator("#auth-email-error")).toBeVisible();
    await expect(page.locator("#auth-password-error")).toBeVisible();

    // Switch back to Login -> Forgot password: email must NOT leak.
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.locator("#auth-email").fill("login-only@example.com");
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(page.locator("#auth-email")).toHaveValue("");
  });

  test("forgot password OTP screen has no Back to login, rectangular buttons, and tapping outside OTP does not redirect", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("lock-in.locale", "en");
    });
    await mockAuthApi(page);
    await page.goto("/#/forgot-password");
    await waitForStartupReady(page);

    // Back to login is a proper rectangular button on the email screen.
    const backBtn = page.getByRole("button", { name: "Back to login" });
    await expect(backBtn).toBeVisible();
    await expect(backBtn).toHaveClass(/auth-v2-secondary/);

    await page.locator("#auth-email").fill("student@example.com");
    await page.getByRole("button", { name: "Send reset code" }).click();

    // OTP screen: Back to login removed; Resend & Use another email are rectangular buttons.
    await expect(page.locator("#auth-reset-code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to login" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Resend code/ })).toHaveClass(/auth-v2-secondary/);
    await expect(page.getByRole("button", { name: "Use another email" })).toHaveClass(/auth-v2-secondary/);

    // Tapping outside the OTP input must NOT redirect back to the email entry screen.
    await page.locator("#auth-v2-title").click();
    await page.mouse.click(10, 10);
    await expect(page.locator("#auth-reset-code")).toBeVisible();

    // Entering 6 digits advances to Reset Password screen.
    await page.locator("#auth-reset-code").fill("123456");
    await expect(page.locator("#auth-reset-password")).toBeVisible();
    await expect(page.locator("#auth-reset-confirm")).toBeVisible();
  });

  test("switching EN <-> AR immediately re-translates visible server errors and preserves LTR email alignment", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("lock-in.locale", "en");
    });
    await mockAuthApi(page);
    await page.goto("/login");
    await waitForStartupReady(page);

    await page.locator("#auth-email").fill("student@example.com");
    await page.locator("#auth-password").fill("WrongPass123!");
    await page.getByRole("button", { name: "Log in", exact: true }).click();

    await expect(page.locator("#auth-password-error")).toHaveText("The email or password is incorrect.");

    // Switch language to Arabic while error is visible.
    await page.locator(".auth-v2-language select").selectOption("ar");
    await expect(page.locator("main.auth-v2")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("#auth-password-error")).toHaveText("البريد الإلكتروني أو كلمة المرور غير صحيحة.");

    // Email input stays LTR and left-aligned in Arabic mode.
    const emailInput = page.locator("#auth-email");
    await expect(emailInput).toHaveAttribute("dir", "ltr");
    const emailAlign = await emailInput.evaluate((el) => getComputedStyle(el).textAlign);
    expect(emailAlign).toBe("left");

    // Switch back to English: error immediately updates back to English.
    await page.locator(".auth-v2-language select").selectOption("en");
    await expect(page.locator("main.auth-v2")).toHaveAttribute("dir", "ltr");
    await expect(page.locator("#auth-password-error")).toHaveText("The email or password is incorrect.");
  });
});
