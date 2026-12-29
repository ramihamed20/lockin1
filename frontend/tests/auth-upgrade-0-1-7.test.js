import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { authModeFromPath, isSafePostAuthRoute, normalizeOtpDigits } from "../src/lib/webauthn.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("normalizeOtpDigits converts Arabic-Indic and Extended Arabic-Indic numerals and strips separators", () => {
  assert.equal(normalizeOtpDigits("١٢٣ ٤٥٦"), "123456");
  assert.equal(normalizeOtpDigits("۰۱۲۳۴۵۶۷۸۹", 6), "012345");
  assert.equal(normalizeOtpDigits("Code: ٩٨٧-٦٥٤!"), "987654");
});

test("authModeFromPath resolves direct auth routes", () => {
  assert.equal(authModeFromPath("/login"), "login");
  assert.equal(authModeFromPath("/signup"), "signup");
  assert.equal(authModeFromPath("/register"), "signup");
  assert.equal(authModeFromPath("/forgot-password"), "forgot");
  assert.equal(authModeFromPath("/materials"), "");
});

test("isSafePostAuthRoute rejects open redirects and auth-only routes while allowing study paths", () => {
  assert.equal(isSafePostAuthRoute("/materials/catalog/anatomy"), true);
  assert.equal(isSafePostAuthRoute("/subscription?plan=term"), true);
  assert.equal(isSafePostAuthRoute("//evil.example/phish"), false);
  assert.equal(isSafePostAuthRoute("https://evil.example"), false);
  assert.equal(isSafePostAuthRoute("/login"), false);
  assert.equal(isSafePostAuthRoute("/signup"), false);
  assert.equal(isSafePostAuthRoute("/"), false);
});

test("AuthPage supports Passkeys, Google One Tap/FedCM, OTP reset, password-manager attributes, and keeps Apple disabled", () => {
  const authPage = fs.readFileSync(path.join(frontendRoot, "src/components/auth/AuthPage.jsx"), "utf8");
  assert.match(authPage, /autoComplete=\{mode === "login" \? "username webauthn"/);
  assert.match(authPage, /name="one-time-code"/);
  assert.match(authPage, /PasswordResetCodeStep/);
  assert.match(authPage, /PasswordResetNewPasswordStep/);
  assert.match(authPage, /SuccessCheckStage/);
  assert.match(authPage, /verifyPasswordResetCode/);
  assert.match(authPage, /getPasswordResetGrant/);
  assert.match(authPage, /use_fedcm_for_prompt:\s*true/);
  assert.match(authPage, /beginPasskeyLogin/);
  assert.match(authPage, /auth\.exploreLockin/);
  assert.doesNotMatch(authPage, /beginSocial\("apple"\)/);
});

test("prefetchSignInData warms up the HttpOnly CSRF token on cold start", () => {
  const apiLib = fs.readFileSync(path.join(frontendRoot, "src/lib/api.js"), "utf8");
  assert.match(apiLib, /ensureCsrfToken\(\)/);
});
