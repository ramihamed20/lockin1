import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isTrustedOAuthAuthorizationUrl } from "../src/api/accounts.js";

test("Telegram OIDC authorization URL origin allowlist blocks untrusted redirects", () => {
  assert.equal(
    isTrustedOAuthAuthorizationUrl(
      "telegram",
      "https://oauth.telegram.org/auth?client_id=12345&response_type=code&code_challenge_method=S256"
    ),
    true
  );
  assert.equal(
    isTrustedOAuthAuthorizationUrl("telegram", "http://oauth.telegram.org/auth?client_id=12345"),
    false
  );
  assert.equal(
    isTrustedOAuthAuthorizationUrl("telegram", "https://evil.example/auth?client_id=12345"),
    false
  );
  assert.equal(
    isTrustedOAuthAuthorizationUrl("telegram", "javascript:alert(1)"),
    false
  );
  assert.equal(
    isTrustedOAuthAuthorizationUrl("google", "https://accounts.google.com/o/oauth2/v2/auth"),
    true
  );
});

test("AuthPage integrates Telegram OIDC button, official icon, legal notice, and pending signup", () => {
  const authPage = readFileSync(new URL("../src/components/auth/AuthPage.jsx", import.meta.url), "utf8");
  assert.match(authPage, /function TelegramIcon\(/);
  assert.match(authPage, /const showTelegram = providers\.telegram === true/);
  assert.match(authPage, /onClick=\{\(\) => beginSocial\("telegram"\)\}/);
  assert.match(authPage, /t\("auth\.continueTelegram"\)/);
  assert.match(authPage, /aria-describedby="auth-social-consent"/);
  assert.match(authPage, /outcome === "signup_pending" && provider === "telegram"/);
  assert.match(authPage, /TelegramPendingSignupForm/);
  assert.match(authPage, /email_verification_required: "auth\.oauthEmailVerificationRequired"/);
  assert.match(authPage, /identity_already_linked: "auth\.oauthIdentityAlreadyLinked"/);
});

test("Settings Security & Devices integrates ConnectedAccountsCard with Telegram linking/unlinking", () => {
  const settingsPage = readFileSync(new URL("../src/pages/Settings.jsx", import.meta.url), "utf8");
  const card = readFileSync(
    new URL("../src/components/settings/ConnectedAccountsCard.jsx", import.meta.url),
    "utf8"
  );
  assert.match(settingsPage, /ConnectedAccountsCard/);
  assert.match(settingsPage, /telegram_link/);
  assert.match(card, /accountsApi\.getConnectedAccounts/);
  assert.match(card, /accountsApi\.startTelegramLink/);
  assert.match(card, /accountsApi\.unlinkTelegram/);
  assert.match(card, /recent_auth_required/);
  assert.match(card, /last_auth_method/);
  assert.doesNotMatch(card, /settings\.telegramSharePhone|setRequestPhone/);
  assert.match(card, /requestPhone: false/);
  assert.match(card, /<CredentialDialog/);
  assert.match(card, /id="settings-connected-reauth"/);
  assert.doesNotMatch(card, /settings-inline-reauth/);
});

test("Telegram OIDC English and Arabic translations are complete and aligned", () => {
  const i18n = readFileSync(new URL("../src/lib/i18n.js", import.meta.url), "utf8");
  const requiredKeys = [
    "auth.continueTelegram",
    "auth.telegramUnavailable",
    "auth.telegramSignupTitle",
    "auth.telegramSignupSubtitle",
    "auth.telegramSignupAction",
    "auth.telegramVerifiedBadge",
    "auth.telegramPendingExpired",
    "auth.oauthEmailVerificationRequired",
    "auth.oauthIdentityAlreadyLinked",
    "settings.connectedAccounts",
    "settings.connectedEmail",
    "settings.connectedGoogle",
    "settings.connectedTelegram",
    "settings.connectedPasskeys",
    "settings.telegramLinkAction",
    "settings.telegramUnlinkAction",
    "settings.telegramLastMethodHint",
    "settings.telegramSharePhone",
    "settings.telegramRecentAuthRequired",
    "settings.telegramLinkSuccess",
    "settings.telegramLinkCancelled",
    "settings.telegramLinkError",
    "settings.telegramLinkAlreadyUsed",
    "settings.telegramUnlinkSuccess"
  ];
  for (const key of requiredKeys) {
    const matches = i18n.match(new RegExp(`"${key.replaceAll(".", "\\.")}":\\s*"[^"]+"`, "g")) || [];
    assert.equal(matches.length, 2, `Expected both English and Arabic entries for ${key}`);
  }
});
