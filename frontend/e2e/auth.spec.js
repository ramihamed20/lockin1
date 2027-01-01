import { waitForStartupReady } from "./helpers/startupReady.js";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

const COHORTS = [
  { id: "cohort-61", code: "61", name_en: "Human Medicine 61", name_ar: "الطب البشري 61", program: { id: "medicine", code: "human-medicine", name_en: "Human Medicine", name_ar: "الطب البشري" } },
  { id: "cohort-60", code: "60", name_en: "Human Medicine 60", name_ar: "الطب البشري 60", program: { id: "medicine", code: "human-medicine", name_en: "Human Medicine", name_ar: "الطب البشري" } },
  { id: "cohort-tripoli-dentistry-2", code: "year-2", name_en: "Tripoli Dentistry — Year 2", name_ar: "طب أسنان طرابلس سنة ثانية", program: { id: "dentistry-tripoli", code: "dentistry-tripoli", name_en: "Dentistry — Tripoli", name_ar: "طب الأسنان طرابلس" } },
  { id: "cohort-tripoli-dentistry-1", code: "year-1", name_en: "Tripoli Dentistry — Year 1", name_ar: "طب أسنان طرابلس سنة أولى", program: { id: "dentistry-tripoli", code: "dentistry-tripoli", name_en: "Dentistry — Tripoli", name_ar: "طب الأسنان طرابلس" } },
  { id: "cohort-zawiya-dentistry-2", code: "year-2", name_en: "Zawiya Dentistry — Year 2", name_ar: "طب أسنان زاوية سنة ثانية", program: { id: "dentistry-zawiya", code: "dentistry-zawiya", name_en: "Dentistry — Zawiya", name_ar: "طب الأسنان زاوية" } },
  { id: "cohort-benghazi-dentistry-2", code: "year-2", name_en: "Benghazi Dentistry — Year 2", name_ar: "طب أسنان بنغازي سنة ثانية", program: { id: "dentistry-benghazi", code: "dentistry-benghazi", name_en: "Dentistry — Benghazi", name_ar: "طب الأسنان بنغازي" } },
  { id: "cohort-tripoli-dentistry-3", code: "year-3", name_en: "Tripoli Dentistry — Year 3", name_ar: "طب أسنان طرابلس سنة ثالثة", program: { id: "dentistry-tripoli", code: "dentistry-tripoli", name_en: "Dentistry — Tripoli", name_ar: "طب الأسنان طرابلس" } },
  { id: "cohort-tripoli-preparatory", code: "preparatory", name_en: "Preparatory Medical Sciences — Tripoli", name_ar: "تمهيدي علوم طبية طرابلس", program: { id: "medical-sciences-tripoli", code: "medical-sciences-tripoli", name_en: "Medical Sciences — Tripoli", name_ar: "علوم طبية طرابلس" } }
];

function userPayload(overrides = {}) {
  return {
    id: "auth-student",
    email: "student@example.test",
    full_name: "Auth Student",
    preferred_language: "en",
    cohort: COHORTS[0],
    status: "active",
    is_email_verified: true,
    onboarding_required: false,
    required_profile_fields: [],
    roles: ["student"],
    date_joined: "2026-01-01T00:00:00Z",
    ...overrides
  };
}

async function mockAuth(page, { sessionUser = null, profileUser = null, logoutStatus = 200, logoutDelay = 0, verifyResponse = null, loginDelay = 0, cohortFailures = 0, sessionFailures = 0, sessionFailureStatus = 503, isDisconnected = () => false, loginRejects = false, registerFieldErrors = null, verifyRejects = "", googleEnabled = true, registerFailures = 0, registerDelay = 0, verifyErrorCode = "invalid_or_expired_token", verifyErrorStatus = 400, deliveryState = "queued", resetRequestFailure = "", resetConfirmError = null } = {}) {
  const captured = { registration: null, registrations: 0, profile: null, sessionRequests: 0, oauthStarts: [], logouts: 0, logins: 0, resends: 0, verifications: [] };
  let cohortRequests = 0;
  await page.route("https://accounts.google.com/**", async (route) => {
    await route.fulfill({ contentType: "text/html", body: "<title>Google</title>Provider consent screen" });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/v1/auth/session") {
      captured.sessionRequests += 1;
      if (isDisconnected()) {
        await route.abort("internetdisconnected");
        return;
      }
      if (captured.sessionRequests <= sessionFailures) {
        await route.fulfill({ status: sessionFailureStatus, contentType: "application/json", body: JSON.stringify({ error: { code: "service_unavailable", message: "upstream connect error to db-prod-3" } }) });
        return;
      }
      if (sessionUser) await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: sessionUser }) });
      else await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    if (pathname === "/api/v1/auth/csrf") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ csrf_token: "auth-csrf" }) });
      return;
    }
    if (pathname === "/api/v1/auth/cohorts") {
      cohortRequests += 1;
      if (cohortRequests <= cohortFailures) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "service_unavailable", message: "Temporarily unavailable" } }) });
        return;
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ cohorts: COHORTS }) });
      return;
    }
    if (pathname === "/api/v1/auth/oauth/providers") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ providers: { google: googleEnabled, apple: true } }) });
      return;
    }
    if (pathname === "/api/v1/auth/oauth/google/start" && request.method() === "POST") {
      captured.oauthStarts.push(request.postDataJSON());
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ authorization_url: "https://accounts.google.com/o/oauth2/v2/auth?state=signed-state" }) });
      return;
    }
    if (pathname === "/api/v1/auth/login" && request.method() === "POST") {
      captured.logins += 1;
      if (loginDelay) await new Promise((resolve) => setTimeout(resolve, loginDelay));
      if (loginRejects) {
        // Django answers a rejected sign-in with 403 and no field of its own.
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid_credentials", message: "The email or password is incorrect.", fields: null } }) });
        return;
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload() }) });
      return;
    }
    if (pathname === "/api/v1/auth/resend-verification" && request.method() === "POST") {
      captured.resends += 1;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "accepted", retry_after_seconds: 60, email_delivery: deliveryState }) });
      return;
    }
    if (pathname === "/api/v1/auth/register" && request.method() === "POST") {
      captured.registration = request.postDataJSON();
      captured.registrations += 1;
      if (registerDelay) await new Promise((resolve) => setTimeout(resolve, registerDelay));
      if (captured.registrations <= registerFailures) {
        await route.abort("connectionreset");
        return;
      }
      if (registerFieldErrors) {
        // DRF states the detail in `fields` and leaves `message` a placeholder.
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid", message: "The request could not be completed.", fields: registerFieldErrors } }) });
        return;
      }
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ status: "verification_required", email_delivery: deliveryState }) });
      return;
    }
    if (pathname === "/api/v1/auth/logout" && request.method() === "POST") {
      captured.logouts += 1;
      if (logoutDelay) await new Promise((resolve) => setTimeout(resolve, logoutDelay));
      if (logoutStatus !== 200) {
        await route.fulfill({ status: logoutStatus, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "We could not sign you out." } }) });
        return;
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "signed_out" }) });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset" && request.method() === "POST") {
      captured.resetRequests = (captured.resetRequests || 0) + 1;
      if (resetRequestFailure === "abort" && captured.resetRequests === 1) {
        await route.abort("internetdisconnected");
        return;
      }
      if (resetRequestFailure === "html502" && captured.resetRequests === 1) {
        // A proxy error page: HTML, no JSON envelope, no error code.
        await route.fulfill({ status: 502, contentType: "text/html", body: "<html><body>502 Bad Gateway</body></html>" });
        return;
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "accepted", email_delivery: deliveryState }) });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/verify-code" && request.method() === "POST") {
      const submitted = request.postDataJSON();
      captured.resetVerifications = [...(captured.resetVerifications || []), submitted];
      if (submitted.code !== "123456") {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "verification_code_incorrect", message: "Incorrect verification code." } })
        });
        return;
      }
      captured.resetGrantActive = { active: true, email: submitted.email || "student@example.test", expires_in: 600 };
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "verified", email: captured.resetGrantActive.email, expires_in: 600 })
      });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/grant") {
      if (request.method() === "DELETE") {
        captured.resetGrantActive = { active: false };
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "cleared" }) });
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(captured.resetGrantActive || { active: false })
      });
      return;
    }
    if (pathname === "/api/v1/auth/password-reset/confirm" && request.method() === "POST") {
      captured.resetConfirms = (captured.resetConfirms || 0) + 1;
      if (resetConfirmError) {
        await route.fulfill({ status: resetConfirmError.status, contentType: "application/json", body: JSON.stringify({ error: { code: resetConfirmError.code, message: "server prose", fields: resetConfirmError.fields || null } }) });
        return;
      }
      captured.resetGrantActive = { active: false };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "password_reset" }) });
      return;
    }
    if (pathname === "/api/v1/auth/verify-email" && request.method() === "POST") {
      const submitted = request.postDataJSON();
      captured.verifications.push(submitted);
      if (verifyRejects && submitted.code !== verifyRejects) {
        await route.fulfill({
          status: verifyErrorStatus,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: verifyErrorCode, message: "This code is invalid or has expired." } })
        });
        return;
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(verifyResponse || { status: "verified", user: null }) });
      return;
    }
    if (pathname === "/api/v1/account/profile" && request.method() === "PATCH") {
      captured.profile = request.postDataJSON();
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: profileUser || userPayload({ cohort: COHORTS[0] }) }) });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    if (await fulfillAccessContract(route, pathname)) return;
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used in auth tests" } }) });
  });
  return captured;
}

async function authMetrics(page) {
  return page.evaluate(() => {
    const logo = document.querySelector(".auth-v2-brand")?.getBoundingClientRect();
    const language = document.querySelector(".auth-v2-language")?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dir: document.documentElement.dir,
      logoLeft: logo?.left ?? -1,
      languageRight: language ? window.innerWidth - language.right : -1,
      physicalOrder: Boolean(logo && language && logo.left < language.left)
    };
  });
}

test.beforeAll(async () => { await mkdir("output/playwright", { recursive: true }); });

test("login remains polished and usable across phone, iPad, landscape, desktop, and standalone PWA", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, "standalone", { configurable: true, value: true }); localStorage.setItem("lock-in.locale", "en"); });
  await mockAuth(page);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
  // Google is the only federated option, even though the mock still offers Apple.
  await expect(page.getByRole("button", { name: /Apple/i })).toHaveCount(0);

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 375, height: 812 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    const metrics = await authMetrics(page);
    expect(metrics.overflow).toBe(0);
    expect(metrics.physicalOrder).toBe(true);
    const googleBox = await page.getByRole("button", { name: "Continue with Google" }).boundingBox();
    expect(googleBox.height).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "output/playwright/auth-login-phone.png", fullPage: true });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.screenshot({ path: "output/playwright/auth-login-ipad-portrait.png", fullPage: true });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.screenshot({ path: "output/playwright/auth-login-ipad-landscape.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 420 });
  await page.getByLabel("Password", { exact: true }).focus();
  await page.getByLabel("Password", { exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => page.getByLabel("Password", { exact: true }).evaluate((field) => {
    const bounds = field.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= (window.visualViewport?.height || window.innerHeight);
  })).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: "output/playwright/auth-login-desktop.png", fullPage: true });
});

// The report was that the interface visibly jumped the moment typing started.
// A field that is already fully on screen must not be scrolled at all when it
// receives focus — any motion there is not "revealing an occluded field", it
// is an artifact of scroll geometry (e.g. an oversized `scroll-padding`)
// forcing the browser to scroll further than the gesture needs.
test("focusing an already-visible field never scrolls the page", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();

  // A phone viewport with a keyboard already occluding the lower part of the
  // screen (the "content resizes" shape some browsers use), so every field is
  // exactly as visible as it will ever be at this width.
  await page.setViewportSize({ width: 390, height: 524 });
  for (const label of ["Email", "Password"]) {
    await page.evaluate(() => window.scrollTo(0, 0));
    const field = page.getByLabel(label, { exact: true });
    const visibleBefore = await field.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= window.innerHeight;
    });
    await field.focus();
    await field.evaluate((element) => element.scrollIntoView({ block: "nearest" }));
    await page.waitForTimeout(80);
    const scrollY = await page.evaluate(() => window.scrollY);
    if (visibleBefore) expect({ label, scrollY }).toEqual({ label, scrollY: 0 });
  }
});

test("college, specialty, and year selection recover when the cohort request initially fails", async ({ page }) => {
  await mockAuth(page, { cohortFailures: 1 });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  const college = page.getByRole("combobox", { name: "College" });
  const specialty = page.getByRole("combobox", { name: "Specialty" });
  const cohort = page.getByRole("combobox", { name: "Year / batch" });
  await expect(page.getByText("We couldn’t load the available programs and classes.")).toBeVisible();
  await expect(college).toBeDisabled();
  await expect(specialty).toBeDisabled();
  await expect(cohort).toBeDisabled();

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(college.getByRole("option", { name: "Tripoli" })).toBeAttached();
  await expect(college).toBeEnabled();
  await expect(page.getByText("We couldn’t load the available programs and classes.")).toHaveCount(0);
  // Each step stays closed until the previous path dimension is selected.
  await expect(specialty).toBeDisabled();
  await expect(cohort).toBeDisabled();

  await college.selectOption("tripoli");
  await specialty.selectOption("human-medicine");
  await expect(cohort).toBeEnabled();
  await cohort.selectOption("cohort-61");
  await expect(cohort).toHaveValue("cohort-61");

  // Switching specialty clears a year that no longer belongs to it.
  await specialty.selectOption("dentistry");
  await expect(cohort).toHaveValue("");
  await expect(cohort.getByRole("option", { name: "Human Medicine 61" })).toHaveCount(0);
  await expect(cohort.getByRole("option", { name: "Tripoli Dentistry — Year 2" })).toBeAttached();
  await expect(cohort.getByRole("option", { name: "Tripoli Dentistry — Year 3" })).toHaveCount(0);
});

test("Arabic uses RTL content while the logo and language control keep physical corners", async ({ page }) => {
  await mockAuth(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");
  await page.getByRole("combobox", { name: "Language" }).selectOption("ar");
  await expect(page.getByRole("heading", { name: "تسجيل الدخول إلى Lock-in" })).toBeVisible();
  const metrics = await authMetrics(page);
  expect(metrics).toMatchObject({ overflow: 0, dir: "rtl", physicalOrder: true });
  expect(Math.abs(metrics.logoLeft - metrics.languageRight)).toBeLessThan(4);
  await expect(page.locator(".auth-v2-brand")).toBeVisible();
  await page.locator(".auth-v2-topbar").screenshot({ path: "output/playwright/auth-header-arabic.png" });
  await page.screenshot({ path: "output/playwright/auth-login-arabic.png", fullPage: true });
});

test("registration requires and sends the selected college, specialty, and year path", async ({ page }) => {
  const captured = await mockAuth(page, { loginDelay: 6000 });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  const college = page.getByRole("combobox", { name: "College" });
  const specialty = page.getByRole("combobox", { name: "Specialty" });
  const cohort = page.getByRole("combobox", { name: "Year / batch" });
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  // The account screen asked for nothing from the server.
  expect(captured.registrations).toBe(0);
  await expect(college.getByRole("option", { name: "Tripoli" })).toBeAttached();
  await college.selectOption("tripoli");
  await specialty.selectOption("human-medicine");
  await expect(cohort.getByRole("option", { name: "Human Medicine 61" })).toBeAttached();
  await expect(cohort.getByRole("option", { name: "Human Medicine 60" })).toBeAttached();
  // Classes belonging to another program must never leak into the list.
  await expect(cohort.getByRole("option", { name: "Tripoli Dentistry — Year 2" })).toHaveCount(0);
  await cohort.selectOption("cohort-61");
  await page.locator(".auth-v2-policy input").check();
  await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());
  await expect.poll(() => captured.registration?.cohort_id).toBe("cohort-61");
  // One request carries both screens, exactly as the single form used to.
  expect(captured.registration).toMatchObject({ full_name: "New Student", email: "new@example.test", password: "Lock-in-test-pass-2026", password_confirm: "Lock-in-test-pass-2026", accept_policies: true });
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();

  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Lock-in-test-pass-2026");
  const submit = page.locator(".auth-v2-primary");
  const before = await submit.boundingBox();
  await submit.evaluate((button) => button.click());
  await expect(submit).toBeDisabled();
  const during = await submit.boundingBox();
  expect(during.height).toBe(before.height);
  expect(during.y).toBe(before.y);
});

test("social onboarding asks only for the missing study path", async ({ page }) => {
  const incomplete = userPayload({ cohort: null, onboarding_required: true, required_profile_fields: ["cohort"] });
  const captured = await mockAuth(page, { sessionUser: incomplete });
  await page.goto("/?oauth=success&provider=google#/");
  await expect(page.getByRole("heading", { name: "Complete your account" })).toBeVisible();
  // The path is chosen explicitly, and nothing already supplied by
  // the provider is asked for again.
  await expect(page.getByLabel("College")).toBeVisible();
  await expect(page.getByLabel("Specialty")).toBeVisible();
  await expect(page.getByLabel("Year / batch")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveCount(0);
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
  await page.getByLabel("College").selectOption("tripoli");
  await page.getByLabel("Specialty").selectOption("human-medicine");
  await page.getByLabel("Year / batch").selectOption("cohort-61");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.poll(() => captured.profile?.cohort_id).toBe("cohort-61");
});

test("forgot-password flow keeps its generic recovery response", async ({ page }) => {
  await mockAuth(page);
  await page.goto("/#/");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByRole("button", { name: "Send reset code" }).click();
  // Generic either way -- nothing says whether the address has an account.
  await expect(page.getByText(/If this email is eligible, enter the 6-digit recovery code/)).toBeVisible();
});

test("the static signature hands off once when the first route is ready", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await mockAuth(page);
  const session = Promise.withResolvers();
  await page.route("**/api/v1/auth/session", async (route) => {
    await session.promise;
    await route.fallback();
  });

  await page.goto("/#/", { waitUntil: "domcontentloaded" });
  const intro = page.locator("#startup-intro");
  try {
    await expect(intro).toHaveAttribute("data-motion", "still");
    await expect(intro.locator(".signature-mark")).toHaveCount(1);
    await expect(page.locator("[data-startup-pending]")).toBeAttached();
    await expect(page.locator("#root .startup-shell")).toHaveCount(0);
  } finally {
    session.resolve();
  }
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await expect(intro).toHaveCount(0);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(intro).toHaveCount(0);
});

test("the animated signature completes before the ready route is revealed and replays on reload", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "en");
    let completed = false;
    document.addEventListener("animationend", (event) => {
      if (event.animationName === "signature-reflect" && event.target instanceof Element && event.target.matches("#startup-intro .signature-reflection")) completed = true;
    }, true);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target instanceof HTMLElement && record.target.id === "startup-intro") {
          document.documentElement.dataset.signatureCompletedBeforeExit = String(completed);
          observer.disconnect();
          break;
        }
      }
    });
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["data-exit"] });
  });
  await mockAuth(page);

  for (const reload of [false, true]) {
    if (reload) await page.reload({ waitUntil: "domcontentloaded" });
    else await page.goto("/#/", { waitUntil: "domcontentloaded" });

    const intro = page.locator("#startup-intro");
    const root = page.locator("#root");
    const heading = root.getByRole("heading", { name: "Log in to Lock-in", includeHidden: true });
    await expect(heading).toBeVisible();
    // The original final reflection must finish before the crossfade begins.
    await expect(page.locator("html")).toHaveAttribute("data-signature-completed-before-exit", "true");
    await expect(root).toHaveJSProperty("inert", false);
    await page.getByLabel("Email").fill("student@example.test");
    await expect(page.getByLabel("Email")).toHaveValue("student@example.test");
    await expect(intro).toHaveCount(0);
  }
});

test("a transient session failure recovers on its own without asking the reader", async ({ page }) => {
  const captured = await mockAuth(page, { sessionUser: userPayload(), sessionFailures: 2 });
  await page.goto("/#/");
  // Two backed-off retries land inside the automatic budget, so the reader is
  // kept informed and is never asked to take an action.
  const shell = page.locator(".startup-shell, [data-startup-pending]");
  await expect(shell).toContainText(/Reconnecting|Opening your study room/, { timeout: 10_000 });
  await expect(shell.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(shell).toHaveCount(0, { timeout: 20_000 });
  expect(captured.sessionRequests).toBe(3);
});

test("a persistent session failure stops retrying and offers a retry that works", async ({ page }) => {
  // Four failed attempts spend 5.3s of deliberate backoff before this test
  // reaches its first assertion, and it then boots the application twice.
  test.setTimeout(60_000);
  // One initial attempt plus the three automatic retries all fail.
  const captured = await mockAuth(page, { sessionUser: userPayload(), sessionFailures: 4 });
  await page.goto("/#/");
  const shell = page.locator(".startup-shell");
  // Scoped to the startup shell. Once the session recovers, the application
  // renders and its own access check offers an unrelated "Try again", so a
  // page-wide locator stops describing the boot failure this test is about.
  const retry = shell.getByRole("button", { name: "Try again" });
  // The retry action can briefly paint before the passive effect starts its
  // first automatic backoff. Assert the exhausted budget before using it.
  await expect.poll(() => captured.sessionRequests, { timeout: 20_000 }).toBe(4);
  await expect(retry).toBeVisible({ timeout: 20_000 });
  expect(captured.sessionRequests).toBe(4);

  // The 5xx body named an internal host; the reader is never shown it.
  await expect(shell).toContainText("The server is having trouble right now.");
  await expect(shell).not.toContainText("db-prod-3");
  await expect(shell).not.toContainText("upstream");

  await retry.click();
  await expect(retry).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator(".startup-shell, [data-startup-pending]")).toHaveCount(0, { timeout: 20_000 });
  expect(captured.sessionRequests).toBe(5);
});

test("an offline start explains itself and recovers when the connection returns", async ({ page }) => {
  let disconnected = true;
  await page.addInitScript(() => {
    window.__forcedOffline = true;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => !window.__forcedOffline });
  });
  const captured = await mockAuth(page, { sessionUser: userPayload(), isDisconnected: () => disconnected });
  await page.goto("/#/");

  const shell = page.locator(".startup-shell");
  await expect(shell).toContainText("You appear to be offline", { timeout: 20_000 });
  await expect(shell).toContainText("this device");
  // Retrying while offline would only burn the budget, so exactly one attempt was made.
  await page.waitForTimeout(1_200);
  expect(captured.sessionRequests).toBe(1);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  disconnected = false;
  await page.evaluate(() => {
    window.__forcedOffline = false;
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.locator(".startup-shell, [data-startup-pending]")).toHaveCount(0, { timeout: 20_000 });
  expect(captured.sessionRequests).toBe(2);
});

test("the standalone PWA rechecks its session on foreground after a network handoff", async ({ page }) => {
  let disconnected = true;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    localStorage.setItem("lock-in.locale", "en");
  });
  const captured = await mockAuth(page, { sessionUser: userPayload(), isDisconnected: () => disconnected });
  await page.route("**/api/v1/health/live", (route) => disconnected
    ? route.abort("internetdisconnected")
    : route.fulfill({ json: { status: "ok", service: "lockin-api" } }));
  await page.goto("/#/");
  const shell = page.locator(".startup-shell");
  await expect(shell).toContainText("You appear to be offline");
  expect(captured.sessionRequests).toBe(1);

  disconnected = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".startup-shell, [data-startup-pending]")).toHaveCount(0);
  expect(captured.sessionRequests).toBe(2);
});

// Registration hands the reader a code screen. These cover what that screen is
// for: the six digits, how they are submitted, and what a wrong one does.
async function signUpToCodeScreen(page) {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);
  await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
}

test("the code screen is filled the way a phone fills one, and verifies itself", async ({ page }) => {
  const verified = userPayload({ is_email_verified: true });
  const captured = await mockAuth(page, { verifyResponse: { status: "verified", user: verified } });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);

  const field = page.locator("#auth-code");
  // What iOS and Android need to offer the code from the message.
  await expect(field).toHaveAttribute("autocomplete", "one-time-code");
  await expect(field).toHaveAttribute("inputmode", "numeric");
  // Deliberately no maxlength: it would clip a pasted "123 456" to six
  // characters before the field could strip the space out of it.
  await expect(field).not.toHaveAttribute("maxlength", /.*/);
  await expect(field).toBeFocused();
  // The address it went to is on screen, so the reader knows where to look.
  await expect(page.getByText("new@example.test")).toBeVisible();

  // A code pasted with the spaces a mail client adds still arrives as digits,
  // and the sixth digit submits it without anyone pressing anything.
  await field.fill("123 456");
  await expect.poll(() => captured.verifications).toEqual([{ email: "new@example.test", code: "123456" }]);
  const arrival = page.locator(".auth-v2-arrival");
  await expect(arrival).toHaveText("Signed in!");
  await expect(arrival).toHaveCount(0);
  await expect(page.locator("#auth-code")).toHaveCount(0);
});

test("a wrong code is reported on the field and the box is cleared to retype", async ({ page }) => {
  await mockAuth(page, { verifyRejects: "123456" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);

  await page.locator("#auth-code").fill("999999");

  await expect(page.locator("#auth-code-error")).toHaveText(/wrong or has expired/);
  await expect(page.locator("#auth-code")).toHaveAttribute("aria-invalid", "true");
  // Cleared and focused: the next attempt is typed, not edited.
  await expect(page.locator("#auth-code")).toHaveValue("");
  await expect(page.locator("#auth-code")).toBeFocused();
  await expect(page.locator(".auth-v2-arrival")).toHaveCount(0);
  await page.locator("#auth-code").fill("1");
  await expect(page.locator("#auth-code-error")).toHaveCount(0);
});

test("the resend button waits out its minute before it can be pressed", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);

  const resend = page.getByRole("button", { name: /Resend code in \d+s/ });
  await expect(resend).toBeVisible();
  await expect(resend).toBeDisabled();
  // Nothing was re-sent while the countdown was running.
  expect(captured.resends).toBe(0);
});

test("email verification no longer has a link route to land on", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  // An old email in someone's inbox must not strand them on a dead screen: the
  // route is gone, so the app shows the sign-in form it shows for any unknown
  // path, and the code screen is one press away from there.
  await page.goto("/#/verify-email?token=an-old-mailed-token");

  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Verify your email" })).toHaveCount(0);
});

test("the Google button states its consent and carries it from login and from create-account", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");

  const consent = page.locator("#auth-social-consent");
  await expect(consent).toContainText("By continuing with Google, you agree to Lock-in’s");
  await expect(consent.getByRole("link", { name: "Terms" })).toBeVisible();
  await expect(consent.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
  const google = page.getByRole("button", { name: "Continue with Google" });
  // The notice is announced with the button, not merely printed beside it.
  await expect(google).toHaveAttribute("aria-describedby", "auth-social-consent");

  await google.click();
  await expect.poll(() => captured.oauthStarts.length).toBe(1);
  expect(captured.oauthStarts[0]).toMatchObject({ intent: "login", accept_policies: true });
  // The hand-off actually leaves for the provider; let it land before the next
  // navigation, so returning to the app is not racing a pending one.
  await page.waitForURL(/accounts\.google\.com/);

  // The same button on the create-account screen, with the separate checkbox
  // left untouched: the notice is the acceptance for this route.
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.locator(".auth-v2-policy input")).not.toBeChecked();
  await expect(page.locator("#auth-social-consent")).toBeVisible();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect.poll(() => captured.oauthStarts.length).toBe(2);
  expect(captured.oauthStarts[1]).toMatchObject({ intent: "register", accept_policies: true });
  await page.waitForURL(/accounts\.google\.com/);
});

// A backend that still reports signup_required means the acceptance never
// arrived, so the reader is sent to the screen that states the policies in
// full rather than being left on a dead end.
test("a Google sign-in reported as needing signup moves the reader to the create-account screen", async ({ page }) => {
  await mockAuth(page);
  await page.goto("/?oauth=error&provider=google&oauth_error=signup_required#/");

  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByText("There is no Lock-in account for that Google address yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
});

// The reported failure: Google offered the name "Rami ha", the reader chose the
// username "ra33", and the product went on showing the provider's name. The
// username the reader picks is the identity Lock-in displays, on its own.
test("the username chosen at Google onboarding is the only name the product shows", async ({ page }) => {
  const needsUsername = userPayload({
    full_name: "",
    username: "",
    cohort: COHORTS[0],
    onboarding_required: true,
    username_required: true,
    required_profile_fields: []
  });
  const onboarded = userPayload({ full_name: "ra33", username: "ra33" });
  const captured = await mockAuth(page, { sessionUser: needsUsername, profileUser: onboarded });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/?oauth=success&provider=google#/");
  await waitForStartupReady(page);

  // Only the username is asked for. The provider's name is not offered back to
  // the reader to confirm, because it is not their Lock-in identity.
  await expect(page.getByRole("heading", { name: "Choose your username" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveCount(0);
  await expect(page.getByText("Rami ha")).toHaveCount(0);

  await page.getByRole("textbox", { name: "Username" }).fill("ra33");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // The request carries the username alone -- no name field rides along to be
  // joined with it on the way in.
  await expect.poll(() => captured.profile).toEqual({ username: "ra33", preferred_language: "en" });

  await page.getByRole("button", { name: "Open profile menu" }).click();
  const shownName = page.locator("#account-menu-name");
  // The menu avatar has a fixed layout footprint, even for large images.
  await expect.poll(() => page.locator(".account-menu-avatar").evaluate((avatar) => avatar.getBoundingClientRect().width)).toBeLessThanOrEqual(34);
  await expect(shownName).toBeVisible();
  await expect(shownName).toHaveText("ra33");
  await expect(page.getByText("Rami ha")).toHaveCount(0);
  await expect(page.getByText("Rami ha ra33")).toHaveCount(0);
});

// Signing out ends work in progress, so it is confirmed first.
test("logging out asks first, and cancelling keeps the reader signed in", async ({ page }) => {
  const captured = await mockAuth(page, { sessionUser: userPayload() });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/#/");

  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.locator(".account-menu-signout").click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Log out of Lock-in?");
  await expect(dialog).toContainText("You will need to sign in again");
  // Asking is not doing.
  expect(captured.logouts).toBe(0);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => ({
    overflow: document.body.style.overflow,
    touchAction: document.body.style.touchAction
  }))).toEqual({ overflow: "", touchAction: "" });
  // Cancelling calls nothing and leaves the session exactly as it was.
  expect(captured.logouts).toBe(0);
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toHaveCount(0);

  // Escape is the same answer as Cancel.
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.locator(".account-menu-signout").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("");
  expect(captured.logouts).toBe(0);
});

test("confirming logs out exactly once, however many times the button is pressed", async ({ page }) => {
  const captured = await mockAuth(page, { sessionUser: userPayload(), logoutDelay: 900 });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");

  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.locator(".account-menu-signout").click();
  const dialog = page.getByRole("alertdialog");
  // Addressed by role in the dialog, because the label changes while busy.
  const confirm = dialog.locator(".btn-danger");
  await expect(confirm).toHaveText("Log out");
  await confirm.click();

  // While the request is in flight the dialog refuses every exit, so a second
  // press cannot reach the API and the action cannot be abandoned half-way.
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveText("Logging out…");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  // Native clicks on a disabled button are ignored. Playwright's click still
  // waits for enabled state with force, which would wait out this entire test.
  await confirm.evaluate((button) => button.click());
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible({ timeout: 15_000 });
  expect(captured.logouts).toBe(1);
});

test("a failed logout keeps the reader signed in and says why", async ({ page }) => {
  const captured = await mockAuth(page, { sessionUser: userPayload(), logoutStatus: 403 });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");

  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.locator(".account-menu-signout").click();
  await page.getByRole("alertdialog").locator(".btn-danger").click();

  // The existing error behaviour is untouched: the notice appears and the
  // session is unchanged. The dialog closes so it cannot hide the notice.
  await expect(page.getByText("We could not sign you out.")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toHaveCount(0);
  expect(captured.logouts).toBe(1);
});

for (const config of [
  { locale: "en", width: 1180, height: 820, label: "Log out", cancel: "Cancel" },
  { locale: "ar", width: 390, height: 844, label: "تسجيل الخروج", cancel: "إلغاء" }
]) {
  test(`Settings logout is the final action and uses the existing confirmation (${config.locale})`, async ({ page }, testInfo) => {
    const captured = await mockAuth(page, { sessionUser: userPayload({ preferred_language: config.locale }) });
    await page.addInitScript(locale => localStorage.setItem("lock-in.locale", locale), config.locale);
    await page.setViewportSize({ width: config.width, height: config.height });
    await page.goto("/#/settings");
    const nav = page.locator(".settings-v2-nav");
    const logout = nav.getByRole("button", { name: config.label, exact: true });
    await expect(logout).toBeVisible();
    await expect(nav.locator("button").last()).toHaveClass("settings-logout");
    await expect(logout).toHaveCSS("background-color", "rgb(217, 38, 56)");
    await expect(logout).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(logout.locator("svg")).toHaveCSS("color", "rgb(255, 255, 255)");
    await logout.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`settings-logout-${config.locale}.png`), animations: "disabled" });
    await logout.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    expect(captured.logouts).toBe(0);
    await dialog.getByRole("button", { name: config.cancel }).click();
    await expect(dialog).toHaveCount(0);
    expect(captured.logouts).toBe(0);
    await logout.click();
    await dialog.locator(".btn-danger").click();
    await expect.poll(() => captured.logouts).toBe(1);
    await expect(nav).toHaveCount(0);
  });
}

test("the logout confirmation reads correctly in Arabic", async ({ page }) => {
  await mockAuth(page, { sessionUser: userPayload({ preferred_language: "ar" }) });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "ar"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");

  await page.getByRole("button", { name: "فتح قائمة الملف الشخصي" }).click();
  await page.locator(".account-menu-signout").click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("تسجيل الخروج من Lock-in؟");
  await expect(dialog.getByRole("button", { name: "إلغاء" })).toBeVisible();
  // No message key leaks through, and the dialog fits the phone viewport.
  await expect(dialog).not.toContainText("auth.logoutConfirm");
  const box = await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(390);
});

// The reported friction: the mailed link verified the account and then sent the
// reader to a login form for the account they had just proved is theirs.
test("a verified code lands the reader in the app, not on a login form", async ({ page }) => {
  const verified = userPayload({ is_email_verified: true });
  let sessionUser = null;
  await mockAuth(page, {
    verifyResponse: { status: "verified", user: verified },
    get sessionUser() { return sessionUser; }
  });
  // The session endpoint answers as anonymous until verification creates one.
  await page.route("**/api/v1/auth/session", async (route) => {
    if (!sessionUser) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: sessionUser }) });
  });
  await page.route("**/api/v1/account/profile", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: sessionUser || verified }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);

  sessionUser = verified;
  await page.locator("#auth-code").fill("123456");

  // Landed in the authenticated app: no sign-in form, nothing left to press.
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toHaveCount(0);
});

test("a correct code for an account that may not sign in says exactly that", async ({ page }) => {
  await mockAuth(page, { verifyResponse: { status: "verified", user: null } });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);

  await page.locator("#auth-code").fill("123456");

  await expect(page.getByText("Your email is verified, but this account cannot log in right now.")).toBeVisible();
});

// After a sign-out the reader must not be able to walk back into the account.
// NOTE: Playwright drives history, not the iOS edge-swipe gesture. On iOS that
// gesture is the same history traversal underneath, but the real device
// behaviour -- and the bfcache restore it can trigger -- still needs the manual
// check recorded in docs. These tests cover the mechanism, not the gesture.
test("going back after logout never shows the account again", async ({ page }) => {
  let signedIn = true;
  await mockAuth(page, { sessionUser: userPayload() });
  await page.route("**/api/v1/auth/session", async (route) => {
    if (!signedIn) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload() }) });
  });
  await page.route("**/api/v1/auth/logout", async (route) => {
    signedIn = false;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "signed_out" }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  // Build real protected history to walk back through.
  await page.goto("/#/profile");
  await expect(page).toHaveTitle(/Profile/);
  await page.goto("/#/settings");
  await expect(page).toHaveTitle(/Settings/);

  await page.getByRole("button", { name: "Open profile menu" }).click();
  const accountMenu = page.getByRole("menu");
  await expect(accountMenu).toBeVisible();
  await accountMenu.getByRole("menuitem", { name: /Log out/ }).click();
  await page.getByRole("alertdialog").locator(".btn-danger").click();
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible({ timeout: 15_000 });

  // Walk the protected stack backwards. Three entries were pushed and the
  // sign-out replaced the last, so two remain behind it; going further would
  // leave the application entirely and stop describing this behaviour.
  for (let step = 0; step < 2; step += 1) {
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveCount(0);
    await expect(page.getByText("Auth Student")).toHaveCount(0);
    await expect(page.getByText("student@example.test")).toHaveCount(0);
  }
});

test("a restored session is rechecked as soon as authenticated UI commits", async ({ page }) => {
  await mockAuth(page, { sessionUser: userPayload() });
  let checks = 0;
  await page.route("**/api/v1/auth/session", async (route) => {
    checks += 1;
    await route.fulfill({ status: checks === 1 ? 200 : 403, contentType: "application/json", body: JSON.stringify(checks === 1 ? { user: userPayload() } : { error: { code: "not_authenticated", message: "Authentication required." } }) });
  });
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "en");
    const observer = new MutationObserver(() => {
      if (!document.querySelector(".app-shell")) return;
      observer.disconnect();
      // A DOM observer runs after commit but before deferred passive effects.
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible({ timeout: 15_000 });
  expect(checks).toBeGreaterThan(1);
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveCount(0);
});

test("a restored page with an ended session re-checks and lands on sign-in", async ({ page }) => {
  let signedIn = true;
  await mockAuth(page, { sessionUser: userPayload() });
  let sessionChecks = 0;
  await page.route("**/api/v1/auth/session", async (route) => {
    sessionChecks += 1;
    if (!signedIn) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload() }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  const before = sessionChecks;

  // The session ends elsewhere (another device, an expiry), then this document
  // comes back from the back/forward cache with its old React state intact.
  signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

  // The restored user object is not trusted: the server is asked, and the
  // account never paints again.
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveCount(0);
  expect(sessionChecks).toBeGreaterThan(before);
});

test("a restored page with a valid session keeps the mounted workspace and its UI state", async ({ page }) => {
  let sessionChecks = 0;
  await mockAuth(page, { sessionUser: userPayload() });
  await page.route("**/api/v1/auth/session", async (route) => {
    sessionChecks += 1;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload() }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(page.locator(".account-menu")).toBeVisible();
  const before = sessionChecks;
  const shellId = await page.locator(".app-shell").evaluate((node) => {
    node.dataset.restoreProbe = "preserved";
    return node.dataset.restoreProbe;
  });

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect.poll(() => sessionChecks).toBeGreaterThan(before);

  await expect(page.locator(".app-shell")).toHaveAttribute("data-restore-probe", shellId);
  await expect(page.locator(".account-menu")).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);
});

test("a restore while signed out costs no extra session request", async ({ page }) => {
  let sessionChecks = 0;
  await mockAuth(page);
  await page.route("**/api/v1/auth/session", async (route) => {
    sessionChecks += 1;
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  const before = sessionChecks;

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await page.waitForTimeout(400);

  // Nothing protected is on screen, so there is nothing to re-verify.
  expect(sessionChecks).toBe(before);
  // An ordinary (non-restore) pageshow is likewise free.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
  await page.waitForTimeout(200);
  expect(sessionChecks).toBe(before);
});

test("back navigation still works normally across public pages", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await page.goto("/#/terms");
  await expect(page.getByRole("heading", { name: /Terms/i }).first()).toBeVisible();
  await page.goto("/#/privacy");
  await expect(page.getByRole("heading", { name: /Privacy/i }).first()).toBeVisible();

  // Going back walks the public history normally -- no loop, no trapping.
  await page.goBack();
  await expect(page.getByRole("heading", { name: /Terms/i }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: /Terms/i }).first()).toBeVisible();
});

// A session revoked on the server (or signed out on another device) used to
// drop the reader on the sign-in screen with no explanation.
test("a session revoked mid-visit explains itself and lets the reader back in", async ({ page }) => {
  let signedIn = true;
  await mockAuth(page, { sessionUser: userPayload() });
  await page.route("**/api/v1/auth/session", async (route) => {
    if (!signedIn) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload() }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  await page.goto("/#/");
  await waitForStartupReady(page);
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();

  // The server ends the session, and the next restore re-checks it.
  signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Your session has ended. Please sign in again to continue.")).toBeVisible();
  // No protected data survives alongside the explanation.
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveCount(0);
  await expect(page.getByText("student@example.test")).toHaveCount(0);

  // Signing back in works, and the notice does not follow the reader.
  signedIn = true;
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Lock-in-test-pass-2026");
  await page.locator(".auth-v2-primary").click();
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Your session has ended.")).toHaveCount(0);
});

test("an anonymous first visit is never told its session expired", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));

  // The session endpoint answers 403 for every anonymous load by design.
  await page.goto("/#/");

  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await expect(page.getByText("Your session has ended.")).toHaveCount(0);
  // Moving between the public screens does not conjure the notice either.
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByText("Your session has ended.")).toHaveCount(0);
});

test("the session-expired notice reads correctly in Arabic", async ({ page }) => {
  let signedIn = true;
  await mockAuth(page, { sessionUser: userPayload({ preferred_language: "ar" }) });
  await page.route("**/api/v1/auth/session", async (route) => {
    if (!signedIn) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "not_authenticated", message: "Authentication required." } }) });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: userPayload({ preferred_language: "ar" }) }) });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "ar"));
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto("/#/");
  await expect(page.getByRole("button", { name: "فتح قائمة الملف الشخصي" })).toBeVisible();
  signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

  const notice = page.locator(".auth-v2-session-notice");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText("انتهت جلستك");
  // Right-to-left is preserved and the phone viewport does not overflow.
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

// Every message the form can show has to arrive beside the box the reader must
// change, with the caret already in it. A banner alone -- worse, a generic one
// -- leaves them hunting through a form they cannot see all of on a phone.
async function fillAccountStep(page, overrides = {}) {
  const values = { name: "New Student", email: "new@example.test", password: "Lock-in-test-pass-2026", confirm: "Lock-in-test-pass-2026", ...overrides };
  await page.getByLabel("Full name").fill(values.name);
  await page.getByLabel("Email").fill(values.email);
  await page.getByLabel("Password", { exact: true }).fill(values.password);
  await page.getByLabel("Confirm password").fill(values.confirm);
}

async function continueToStudyProfile(page) {
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeVisible();
}

async function fillValidSignup(page, overrides = {}) {
  await fillAccountStep(page, overrides);
  await continueToStudyProfile(page);
  await page.getByRole("combobox", { name: "College" }).selectOption("tripoli");
  await page.getByRole("combobox", { name: "Specialty" }).selectOption("human-medicine");
  await page.getByRole("combobox", { name: "Year / batch" }).selectOption("cohort-61");
  if (overrides.accept !== false) await page.locator(".auth-v2-policy input").check();
}

for (const device of [
  { name: "phone", width: 390, height: 844 },
  { name: "iPad", width: 768, height: 1024 },
  { name: "laptop", width: 1440, height: 900 }
]) {
  test(`create-account errors land on their own field and take the caret, on ${device.name}`, async ({ page }) => {
    const captured = await mockAuth(page);
    await page.setViewportSize({ width: device.width, height: device.height });
    await page.goto("/#/");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByText("Step 1 of 2")).toBeVisible();

    // An empty account screen: every missing field on it says so, the first one
    // is focused, and the study path -- not shown yet -- is not judged.
    await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());
    await expect(page.locator("#auth-name-error")).toHaveText("This field is required.");
    await expect(page.locator("#auth-email-error")).toHaveText("This field is required.");
    await expect(page.locator("#auth-password-error")).toHaveText("This field is required.");
    await expect(page.locator("#auth-college-error")).toHaveCount(0);
    await expect(page.locator("#auth-name")).toBeFocused();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    // Nothing was sent: the form answered on its own.
    expect(captured.registrations).toBe(0);

    // Fixing one field clears that message and nothing else.
    await page.getByLabel("Full name").fill("New Student");
    await expect(page.locator("#auth-name-error")).toHaveCount(0);
    await expect(page.locator("#auth-email-error")).toBeVisible();

    // A malformed address is named as such, next to the address.
    await fillAccountStep(page, { email: "new@@example" });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#auth-email-error")).toHaveText(/valid email address/);
    await expect(page.locator("#auth-email")).toBeFocused();

    // A password under the rule is caught before the reader moves on.
    await fillAccountStep(page, { password: "short1", confirm: "short1" });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#auth-password-error")).toHaveText("Use at least 8 characters.");
    await expect(page.locator("#auth-password")).toBeFocused();

    // Two different passwords are reported on the second box.
    await fillAccountStep(page, { confirm: "Lock-in-test-pass-2027" });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#auth-confirm-error")).toHaveText("Passwords do not match.");
    await expect(page.locator("#auth-confirm")).toBeFocused();

    // The focused field is on screen, and the form never scrolls sideways.
    const visible = await page.locator("#auth-confirm").evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= window.innerHeight;
    });
    expect(visible).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    // A valid account screen moves on -- and still sends nothing.
    await page.getByLabel("Confirm password").fill("Lock-in-test-pass-2026");
    await continueToStudyProfile(page);
    await expect(page.getByText("Step 2 of 2")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeFocused();
    expect(captured.registrations).toBe(0);

    // An empty study path: the college and the agreement are asked for.
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("#auth-college-error")).toHaveText("This field is required.");
    await expect(page.locator("#auth-policies-error")).toBeVisible();
    await expect(page.locator("#auth-college")).toBeFocused();
    // The closed selects say what opens them.
    await expect(page.getByRole("combobox", { name: "Specialty" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Specialty" }).locator("option").first()).toHaveText("Choose a college first");
    expect(captured.registrations).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `output/playwright/auth-signup-step2-${device.name}.png`, fullPage: true });
  });
}

test("going back between the two screens keeps everything typed and sends nothing", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("New Student");
  await expect(page.getByLabel("Email")).toHaveValue("new@example.test");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("Lock-in-test-pass-2026");
  await expect(page.getByLabel("Confirm password")).toHaveValue("Lock-in-test-pass-2026");

  // Enter on the account screen moves on; it never creates the account.
  await page.getByLabel("Confirm password").press("Enter");
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Year / batch" })).toHaveValue("cohort-61");
  await expect(page.locator(".auth-v2-policy input")).toBeChecked();
  expect(captured.registrations).toBe(0);

  // Switching language mid-form keeps both screens' answers.
  await page.getByRole("combobox", { name: "Language" }).selectOption("ar");
  await expect(page.getByRole("heading", { name: "جهّز ملفك الدراسي" })).toBeVisible();
  await expect(page.getByText("الخطوة 2 من 2")).toBeVisible();
  await expect(page.locator("#auth-cohort")).toHaveValue("cohort-61");
  await page.getByRole("button", { name: "رجوع" }).click();
  await expect(page.getByRole("heading", { name: "أنشئ حسابك" })).toBeVisible();
  await expect(page.locator("#auth-email")).toHaveValue("new@example.test");
  await expect(page.locator("#auth-password")).toHaveValue("Lock-in-test-pass-2026");
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  expect(captured.registrations).toBe(0);

  // Nothing typed is kept anywhere but the page.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href);
  expect(stored).not.toContain("Lock-in-test-pass-2026");
  expect(stored).not.toContain("new@example.test");
});

test("a validation message follows the reader into the other language", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#auth-name-error")).toHaveText("This field is required.");
  await page.getByRole("combobox", { name: "Language" }).selectOption("ar");
  await expect(page.locator("#auth-name-error")).toHaveText("هذا الحقل مطلوب.");
});

test("an account is created once, however many times the last button is pressed", async ({ page }) => {
  const captured = await mockAuth(page, { registerDelay: 4200 });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);
  const before = await page.locator("#auth-cohort").inputValue();
  const submit = page.locator(".auth-v2-primary");
  await submit.evaluate((button) => { button.click(); button.click(); button.click(); });
  await expect(submit).toBeDisabled();
  await expect(submit).toContainText("Creating your account…");
  // The button stays gold while it works -- it is busy, not unavailable.
  expect(await submit.evaluate((button) => getComputedStyle(button).opacity)).toBe("1");
  // Back, the choices and the agreement are all held while the request runs.
  await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();
  await expect(page.locator(".auth-v2-policy input")).toBeDisabled();
  await expect(page.locator("#auth-cohort")).toHaveValue(before);
  // A slow request says so once, after a moment, without moving the button.
  const box = await submit.boundingBox();
  await expect(page.getByText("Still working — this can take a few seconds.")).toBeVisible({ timeout: 6000 });
  expect((await submit.boundingBox()).y).toBe(box.y);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible({ timeout: 8000 });
  expect(captured.registrations).toBe(1);
});

test("the browser's Back and Forward move between the two screens, and a reload starts safely", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  await page.getByRole("combobox", { name: "College" }).selectOption("tripoli");

  // Back returns to the account screen with everything still typed; the page
  // and the route stay where they were.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("new@example.test");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("Lock-in-test-pass-2026");
  expect(new URL(page.url()).hash).toBe("#/");

  // Forward goes back to the study path, choices kept.
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "College" })).toHaveValue("tripoli");

  // The on-screen Back is the same history step, so it never stacks entries:
  // after it, the browser's Back leaves the create-account flow, not a loop.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("New Student");

  // A reload on the second screen comes back to the first: the typed account
  // is gone with the page, and the study path is never shown over an empty one.
  await continueToStudyProfile(page);
  await page.reload();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  expect(captured.registrations).toBe(0);
});

test("messages appear only when the reader asks to move on, never while typing", async ({ page }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();

  // Typing a half address, leaving the box, and moving through the form says
  // nothing yet.
  await page.getByLabel("Email").fill("new@");
  await page.getByLabel("Password", { exact: true }).focus();
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByLabel("Confirm password").focus();
  await expect(page.locator(".auth-v2 .form-hint.danger")).toHaveCount(0);
  await expect(page.locator(".auth-v2 [aria-invalid='true']")).toHaveCount(0);

  // Continue answers for the screen in view.
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#auth-email-error")).toBeVisible();
  // Fixing a field takes its message away as soon as it is edited.
  await page.getByLabel("Email").fill("new@example.test");
  await expect(page.locator("#auth-email-error")).toHaveCount(0);

  // Arriving on the study path shows a clean screen: nothing is wrong yet.
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  await expect(page.locator(".auth-v2 .form-hint.danger")).toHaveCount(0);
  await expect(page.locator(".auth-v2 .form-alert")).toHaveCount(0);
});

test("the policy links open beside the form and leave everything typed in place", async ({ page, context }) => {
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  await page.getByRole("combobox", { name: "College" }).selectOption("tripoli");

  const terms = page.locator(".auth-v2-policy").getByRole("link", { name: "Terms" });
  await expect(terms).toHaveAttribute("target", "_blank");
  await expect(terms).toHaveAttribute("rel", /noopener/);
  const [popup] = await Promise.all([context.waitForEvent("page"), terms.click()]);
  await popup.close();
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "College" })).toHaveValue("tripoli");
  await expect(page.locator("#auth-password")).toHaveValue("Lock-in-test-pass-2026");
});

for (const viewport of [
  { name: "320", width: 320, height: 568 },
  { name: "375", width: 375, height: 667 },
  { name: "390", width: 390, height: 844 },
  { name: "ipad-portrait", width: 768, height: 1024 },
  { name: "ipad-landscape", width: 1024, height: 768 }
]) {
  test(`the study-path screen fits and stays usable at ${viewport.name}`, async ({ page }) => {
    await mockAuth(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const locale of ["en", "ar"]) {
      await page.goto("about:blank");
      await page.addInitScript((value) => localStorage.setItem("lock-in.locale", value), locale);
      await page.goto("/#/");
      await page.locator(".auth-v2-switch button").click();
      // By id: the labels are in the language under test.
      await page.locator("#auth-name").fill("New Student");
      await page.locator("#auth-email").fill("new@example.test");
      await page.locator("#auth-password").fill("Lock-in-test-pass-2026");
      await page.locator("#auth-confirm").fill("Lock-in-test-pass-2026");
      await page.locator(".auth-v2-primary").click();
      await expect(page.locator(".auth-v2-step:not([hidden]) #auth-college")).toBeVisible();
      await page.locator("#auth-college").selectOption("tripoli");
      await page.locator("#auth-specialty").selectOption("dentistry");

      const metrics = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const back = rect(".auth-v2-secondary");
        const create = rect(".auth-v2-actions .auth-v2-primary");
        const selects = [...document.querySelectorAll(".auth-v2-step:not([hidden]) select")].map((element) => element.getBoundingClientRect());
        const createLabel = document.querySelector(".auth-v2-actions .auth-v2-primary span:last-child");
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          sameRow: Math.abs(back.top - create.top) < 1,
          backHeight: back.height,
          createHeight: create.height,
          createWidth: create.width,
          labelFits: createLabel.scrollWidth <= createLabel.clientWidth + 1,
          selectHeights: selects.map((box) => box.height),
          selectWidthsMatch: selects.every((box) => Math.abs(box.width - selects[0].width) < 1),
          dir: document.documentElement.dir,
          backFirstInReadingOrder: document.documentElement.dir === "rtl" ? back.left > create.left : back.left < create.left
        };
      });
      const label = `${locale} ${viewport.name}`;
      expect(metrics.overflow, label).toBe(0);
      expect(metrics.sameRow, label).toBe(true);
      expect(metrics.backHeight, label).toBeGreaterThanOrEqual(48);
      expect(metrics.createHeight, label).toBe(metrics.backHeight);
      expect(metrics.createWidth, label).toBeGreaterThan(140);
      expect(metrics.labelFits, label).toBe(true);
      expect(metrics.selectWidthsMatch, label).toBe(true);
      for (const height of metrics.selectHeights) expect(height, label).toBeGreaterThanOrEqual(48);
      expect(metrics.dir, label).toBe(locale === "ar" ? "rtl" : "ltr");
      expect(metrics.backFirstInReadingOrder, label).toBe(true);
      await page.screenshot({ path: `output/playwright/auth-step2-${viewport.name}-${locale}.png`, fullPage: true });
    }
  });
}

test("the keyboard alone completes the account screen, with a visible ring on every stop", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.getByLabel("Full name").focus();
  await page.keyboard.type("New Student");
  await page.keyboard.press("Tab");
  await page.keyboard.type("new@example.test");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Lock-in-test-pass-2026");
  // The visibility toggle is a stop of its own, with a ring.
  await page.keyboard.press("Tab");
  await expect(page.locator(".auth-v2-password-toggle").first()).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Lock-in-test-pass-2026");
  // A focused field is marked by its gold edge and soft ring, not a second outline.
  const field = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return { outline: style.outlineStyle, shadow: style.boxShadow };
  });
  expect(field.outline).toBe("none");
  expect(field.shadow).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeFocused();
  // The primary action, reached by keyboard, shows the ring.
  await page.locator(".auth-v2-actions .auth-v2-primary").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)).not.toBe("none");
  expect(captured.registrations).toBe(0);
});

test("with reduced motion the steps change without sliding", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillAccountStep(page);
  await continueToStudyProfile(page);
  const duration = await page.locator(".auth-v2-step:not([hidden])").evaluate((element) => getComputedStyle(element).animationDuration);
  expect(parseFloat(duration)).toBeLessThan(0.001);
});

test("a lost connection keeps both screens filled in and the retry works", async ({ page }) => {
  const captured = await mockAuth(page, { registerFailures: 1 });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.locator(".auth-v2 .form-alert.error")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Set up your study profile" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Year / batch" })).toHaveValue("cohort-61");
  await expect(page.locator(".auth-v2-policy input")).toBeChecked();
  await expect(page.locator("#auth-password")).toHaveValue("Lock-in-test-pass-2026");

  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  expect(captured.registrations).toBe(2);
});

test("an address the server refuses sends the reader back to the account screen", async ({ page }) => {
  await mockAuth(page, { registerFieldErrors: { email: ["Enter a valid email address."] } });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.locator("#auth-email-error")).toHaveText(/valid email address/);
  await expect(page.locator("#auth-email")).toBeFocused();
  // The study path the reader chose is still waiting on the next screen.
  await expect(page.locator("#auth-cohort")).toHaveValue("cohort-61");
});

test("Google switched off on this deployment is shown as unavailable, not broken", async ({ page }) => {
  const captured = await mockAuth(page, { googleEnabled: false });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();

  const google = page.getByRole("button", { name: "Continue with Google" });
  await expect(google).toHaveCount(0);
  // No consent is described when Google sign-in is omitted.
  await expect(page.locator("#auth-social-consent")).toHaveCount(0);
  expect(captured.oauthStarts).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

  // The visible form must be interactive, not held inert by the startup signature.
  await expect(page.locator("#root")).toHaveJSProperty("inert", false);
  // Email and password still sign in.
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Lock-in-test-pass-2026");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("Lock-in-test-pass-2026");
  await page.getByRole("button", { name: "Log in" }).first().click();
  await expect.poll(() => captured.logins).toBe(1);
});

test("the two-step form fits every width from a small phone to a wide desktop, in both directions", async ({ page }) => {
  await mockAuth(page);
  for (const locale of ["en", "ar"]) {
    await page.goto("about:blank");
    await page.addInitScript((value) => localStorage.setItem("lock-in.locale", value), locale);
    await page.goto("/#/");
    await page.locator(".auth-v2-switch button").click();
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 844, height: 390 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
      { width: 2560, height: 1440 }
    ]) {
      await page.setViewportSize(viewport);
      const metrics = await page.evaluate(() => {
        const column = document.querySelector(".auth-v2-card-inner").getBoundingClientRect();
        const controls = [...document.querySelectorAll(".auth-v2-step:not([hidden]) input:not([type=checkbox]), .auth-v2-primary")].map((element) => element.getBoundingClientRect().height);
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          columnWidth: column.width,
          centred: Math.abs((column.left + column.right) / 2 - window.innerWidth / 2) < 2,
          shortestControl: Math.min(...controls)
        };
      });
      expect(metrics.overflow, `${locale} ${viewport.width}`).toBe(0);
      expect(metrics.columnWidth, `${locale} ${viewport.width}`).toBeLessThanOrEqual(520);
      expect(metrics.centred, `${locale} ${viewport.width}`).toBe(true);
      // Ignore sub-millipixel floating-point transform/measurement noise only.
      expect(Math.round(metrics.shortestControl * 1000) / 1000, `${locale} ${viewport.width}`).toBeGreaterThanOrEqual(48);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `output/playwright/auth-signup-step1-${locale}.png`, fullPage: true });
  }
});

test("a password the server refuses is explained on the password, not as a bare failure", async ({ page }) => {
  await mockAuth(page, { registerFieldErrors: { password: ["This password is too common.", "This password is entirely numeric."] } });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page, { password: "12345678", confirm: "12345678" });
  await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());

  await expect(page.locator("#auth-password-error")).toHaveText(/too common.*as well as numbers/s);
  await expect(page.locator("#auth-password")).toBeFocused();
  // DRF's placeholder never reaches the reader.
  await expect(page.getByText("The request could not be completed.")).toHaveCount(0);
  // The password lives on the account screen, so that is where the reader is
  // taken -- and everything else they typed is still there, the study path
  // included, waiting on the screen after it.
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("New Student");
  await expect(page.locator("#auth-cohort")).toHaveValue("cohort-61");
});

test("a created account ends the form and asks for the code instead", async ({ page }) => {
  await mockAuth(page);
  await page.goto("/#/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await fillValidSignup(page);
  await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());

  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await expect(page.getByText("new@example.test")).toBeVisible();
  // The create-account form is gone, so it cannot be submitted a second time.
  await expect(page.getByLabel("Confirm password")).toHaveCount(0);
  await page.getByRole("button", { name: "Use another email" }).click();
  await expect(page.getByLabel("Confirm password")).toBeVisible();
});

test("a rejected sign-in marks the password, keeps the typing, and offers verification", async ({ page }) => {
  const captured = await mockAuth(page, { loginRejects: true });
  await page.goto("/#/");
  await waitForStartupReady(page);
  // The session check remounts the form; typing before it settles is lost.
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("wrong-password-here");
  await page.locator(".auth-v2-form").evaluate((form) => form.requestSubmit());

  await expect(page.locator("#auth-password-error")).toHaveText("The email or password is incorrect.");
  await expect(page.locator("#auth-password")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveValue("student@example.test");
  // The commonest cause the server may not name out loud: an unverified email.
  // Asking for a code sends one and opens the screen that takes it.
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect.poll(() => captured.resends).toBe(1);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
});

test("reduced motion skips the sign-in animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockAuth(page);
  await page.goto("/#/");
  await waitForStartupReady(page);
  await page.locator("#auth-email").fill("student@example.test");
  await page.locator("#auth-password").fill("Lock-in-test-pass-2026");
  await page.locator(".auth-v2-primary").click();
  await expect(page.locator("#auth-email")).toHaveCount(0);
  await expect(page.locator(".auth-v2-arrival")).toHaveCount(0);
});

test("one sign-in at a time, however many times the button is pressed", async ({ page }) => {
  const captured = await mockAuth(page, { loginDelay: 1500 });
  await page.goto("/#/");
  await waitForStartupReady(page);
  await expect(page.getByRole("heading", { name: "Log in to Lock-in" })).toBeVisible();
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Lock-in-test-pass-2026");
  const submit = page.locator(".auth-v2-primary");
  await submit.evaluate((button) => { button.click(); button.click(); button.click(); });
  await expect(submit).toBeDisabled();
  await expect(submit).toContainText("Please wait…");
  await expect.poll(() => captured.logins).toBe(1);
});

// --- Error feedback: every failure says what happened and what to do next ---

for (const [code, status, text] of [
  ["invalid_verification_code", 400, "Incorrect verification code. Check the code and try again."],
  ["verification_code_expired", 400, "This verification code has expired. Request a new code to continue."],
  ["verification_code_replaced", 400, "This code was replaced by a newer one."],
  ["verification_attempts_exceeded", 400, "Too many incorrect attempts for this code."],
  ["too_many_attempts", 429, "Too many attempts. Wait a few minutes, then try again."]
]) {
  test(`a refused code (${code}) explains itself beside the box`, async ({ page }) => {
    await mockAuth(page, { verifyRejects: "123456", verifyErrorCode: code, verifyErrorStatus: status });
    await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
    await signUpToCodeScreen(page);
    await page.locator("#auth-code").fill("999999");
    const shown = page.locator("#auth-code-error, .auth-v2-code .form-alert.error");
    await expect(shown.first()).toContainText(text);
    // Never the server's own sentence.
    await expect(page.getByText("This code is invalid or has expired.")).toHaveCount(0);
  });
}

test("a code for an address that is already verified points the reader to sign in", async ({ page }) => {
  await mockAuth(page, { verifyRejects: "123456", verifyErrorCode: "email_already_verified", verifyErrorStatus: 409 });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);
  await page.locator("#auth-code").fill("999999");
  await expect(page.locator(".auth-v2-code .form-alert.error")).toHaveText("This email is already verified. Log in to continue.");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("the code screen never claims delivery, and says when mail is slow", async ({ page }) => {
  await mockAuth(page, { deliveryState: "delayed" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await signUpToCodeScreen(page);
  await expect(page.getByText("We’re sending a 6-digit code to")).toBeVisible();
  await expect(page.getByText(/We sent/)).toHaveCount(0);
  // The same screen for a new address and one that already has an account.
  await expect(page.getByText("If this email already has an account, we’ll email you a way to log in instead of a code.")).toBeVisible();
  await expect(page.locator(".auth-v2-delivery-note")).toHaveText("Email delivery is slightly delayed.");
});

test("the code screen reads truthfully in Arabic too", async ({ page }) => {
  await mockAuth(page, { verifyRejects: "123456", verifyErrorCode: "verification_code_expired" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "ar"));
  await page.goto("/#/");
  await page.locator(".auth-v2-switch button").click();
  await page.locator("#auth-name").fill("طالب جديد");
  await page.locator("#auth-email").fill("new@example.test");
  await page.locator("#auth-password").fill("Lock-in-test-pass-2026");
  await page.locator("#auth-confirm").fill("Lock-in-test-pass-2026");
  await page.locator(".auth-v2-primary").click();
  await page.locator("#auth-college").selectOption("tripoli");
  await page.locator("#auth-specialty").selectOption("human-medicine");
  await page.locator("#auth-cohort").selectOption("cohort-61");
  await page.locator(".auth-v2-policy input").check();
  await page.locator(".auth-v2-primary").click();
  await expect(page.getByText("نرسل الآن رمزًا من 6 أرقام إلى")).toBeVisible();
  await page.locator("#auth-code").fill("999999");
  await expect(page.locator("#auth-code-error")).toHaveText("انتهت صلاحية رمز التحقق. اطلب رمزًا جديدًا للمتابعة.");
  // The address stays left-to-right inside the right-to-left screen.
  expect(await page.locator(".auth-v2-sent-address").evaluate((element) => getComputedStyle(element).direction)).toBe("ltr");
});

test("forgot password survives a dropped connection, keeping the address", async ({ page }) => {
  const captured = await mockAuth(page, { resetRequestFailure: "abort" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill("student@example.test");
  const send = page.getByRole("button", { name: "Send reset code" });
  await send.click();
  await expect(page.locator(".auth-v2 .form-alert.error")).toHaveText("Unable to connect. Check your internet connection and try again.");
  await expect(page.getByLabel("Email")).toHaveValue("student@example.test");
  // Not stuck: the button is back and the retry goes through.
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/If this email is eligible/)).toBeVisible();
  expect(captured.resetRequests).toBe(2);
});

test("a proxy's error page is reported in words, not as 'Request failed (502)'", async ({ page }) => {
  await mockAuth(page, { resetRequestFailure: "html502" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "ar"));
  await page.goto("/#/");
  await page.locator(".auth-v2-forgot-link").click();
  await page.locator("#auth-email").fill("student@example.test");
  await page.locator(".auth-v2-primary").click();
  await expect(page.locator(".auth-v2 .form-alert.error")).toHaveText("Lock-in غير متاح مؤقتًا. حاول مرة أخرى بعد قليل.");
  await expect(page.getByText(/Request failed/)).toHaveCount(0);
});

test("a slow mail queue is mentioned after a reset request, without saying anything about the account", async ({ page }) => {
  await mockAuth(page, { deliveryState: "delayed" });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill("anyone@example.test");
  await page.getByRole("button", { name: "Send reset code" }).click();
  await expect(page.getByText(/If this email is eligible/)).toBeVisible();
  await expect(page.locator(".auth-v2-delivery-note")).toBeVisible();
});

for (const [code, text] of [
  ["reset_link_used", "This reset link has already been used."],
  ["reset_link_expired", "This reset link has expired. Request a new one from “Forgot password?”."],
  ["invalid_reset_token", "This reset link isn’t valid. Request a new one from “Forgot password?”."]
]) {
  test(`a reset link that cannot be used (${code}) says why`, async ({ page }) => {
    await mockAuth(page, { resetConfirmError: { status: 400, code } });
    await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
    await page.goto("/#/reset-password?token=mailed-reset-token");
    await waitForStartupReady(page);
  // The page strips the token from the address as soon as it has it; type after that.
  await expect(page).not.toHaveURL(/token=/);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill("Brand-new-pass-2026");
    await page.getByLabel("Confirm new password").fill("Brand-new-pass-2026");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.locator(".auth-v2 .form-alert.error")).toContainText(text);
    // What was typed is kept for a retry after a fresh link.
    await expect(page.getByLabel("New password", { exact: true })).toHaveValue("Brand-new-pass-2026");
  });
}

test("a weak new password on the reset page is explained on that box", async ({ page }) => {
  await mockAuth(page, { resetConfirmError: { status: 400, code: "invalid", fields: { new_password: ["This password is too common."] } } });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/reset-password?token=mailed-reset-token");
  await waitForStartupReady(page);
  // The page strips the token from the address as soon as it has it; type after that.
  await expect(page).not.toHaveURL(/token=/);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill("password123");
  await page.getByLabel("Confirm new password").fill("password123");
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.locator("#reset-password-error")).toHaveText(/too common\. Choose one that is harder to guess/);
});

test("3-step password recovery verifies OTP on server, survives refresh via grant, and shows password fields only on step 3", async ({ page }) => {
  const captured = await mockAuth(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  await page.goto("/#/forgot-password");
  await waitForStartupReady(page);
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();

  // Step 1: request reset code
  await page.getByLabel("Email").fill("student@example.test");
  await page.getByRole("button", { name: "Send reset code" }).click();

  // Step 2: standalone verification code screen (no password fields yet)
  await expect(page.locator("#auth-reset-code")).toBeVisible();
  await expect(page.locator("#auth-reset-password")).toHaveCount(0);

  // Wrong code stays on Step 2 with inline error
  await page.locator("#auth-reset-code").fill("000000");
  await expect(page.locator(".auth-v2 [role='alert']")).toContainText(/Incorrect verification code/i);
  await expect(page.locator("#auth-reset-password")).toHaveCount(0);

  // Arabic-Indic numerals are normalized and verified on server, then auto-advance to Step 3
  await page.locator("#auth-reset-code").fill("١٢٣٤٥٦");
  await expect(page.locator("#auth-reset-password")).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#auth-reset-code")).toHaveCount(0);
  expect(captured.resetVerifications.at(-1)).toEqual({ email: "student@example.test", code: "123456" });

  // Page refresh restores Step 3 from the server-side grant without React state or localStorage
  await page.reload();
  await waitForStartupReady(page);
  await expect(page.locator("#auth-reset-password")).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#auth-reset-confirm")).toBeVisible();

  // Step 3: set new password and confirm
  await page.locator("#auth-reset-password").fill("Brand-new-pass-2026");
  await page.locator("#auth-reset-confirm").fill("Brand-new-pass-2026");
  await page.getByRole("button", { name: "Reset password & log in" }).click();
  await expect.poll(() => captured.resetConfirms).toBe(1);
});
