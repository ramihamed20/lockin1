import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { __testing, clearCsrfToken, ensureCsrfToken, request } from "../src/api/client.js";
import { normalizeAuthError } from "../src/lib/authValidation.js";
import { messageCatalog, translate } from "../src/lib/i18n.js";

function withGlobals(overrides, fn) {
  const previous = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value
    });
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, descriptor] of previous.entries()) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    });
}

function jsonResponse(status, body, headers = {}) {
  const payload = JSON.stringify(body);
  const headerMap = new Headers({ "content-type": "application/json", ...headers });
  const make = () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: headerMap,
    json: async () => JSON.parse(payload),
    text: async () => payload,
    clone: () => make()
  });
  return make();
}

test("ensureCsrfToken prefers the live csrftoken cookie over a stale cached token", async () => {
  __testing.reset();
  let cookieJar = "csrftoken=initial-token";
  await withGlobals(
    {
      document: {
        get cookie() {
          return cookieJar;
        }
      },
      navigator: { onLine: true }
    },
    async () => {
      assert.equal(await ensureCsrfToken(), "initial-token");
      // Simulate Django rotating the csrftoken cookie on login or OAuth callback.
      cookieJar = "csrftoken=rotated-token";
      assert.equal(await ensureCsrfToken(), "rotated-token");
    }
  );
  __testing.reset();
});

test("request refreshes CSRF token and retries once on 403 CSRF failure", async () => {
  __testing.reset();
  clearCsrfToken();
  const seenCalls = [];
  let cookieJar = "csrftoken=stale-token";

  const mockFetch = async (url, init = {}) => {
    const path = String(url);
    const csrfHeader = init.headers instanceof Headers ? init.headers.get("X-CSRFToken") : "";
    seenCalls.push({ path, method: init.method || "GET", csrfHeader });
    if (path.endsWith("/auth/csrf")) {
      cookieJar = "csrftoken=fresh-token";
      return jsonResponse(200, { csrf_token: "fresh-token" });
    }
    if (csrfHeader === "stale-token") {
      return jsonResponse(403, {
        error: { code: "csrf_failed", message: "CSRF Failed: CSRF token incorrect." }
      });
    }
    return jsonResponse(200, { authorization_url: "https://accounts.google.com/o/oauth2/v2/auth?state=ok" });
  };

  await withGlobals(
    {
      document: {
        get cookie() {
          return cookieJar;
        }
      },
      navigator: { onLine: true },
      fetch: mockFetch
    },
    async () => {
      const result = await request("/auth/oauth/google/start", {
        method: "POST",
        body: { intent: "login" }
      });
      assert.match(result.authorization_url, /^https:\/\/accounts\.google\.com/);
      assert.equal(seenCalls.length, 3);
      assert.equal(seenCalls[0].csrfHeader, "stale-token");
      assert.ok(seenCalls[1].path.endsWith("/auth/csrf"));
      assert.equal(seenCalls[2].csrfHeader, "fresh-token");
    }
  );
  __testing.reset();
});

test("request does not retry non-CSRF 403 permission errors", async () => {
  __testing.reset();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return jsonResponse(403, {
      error: { code: "permission_denied", message: "You do not have permission." }
    });
  };

  await withGlobals(
    {
      document: { cookie: "csrftoken=valid-token" },
      navigator: { onLine: true },
      fetch: mockFetch
    },
    async () => {
      await assert.rejects(
        () => request("/account/policies", { method: "POST", body: {} }),
        (error) => error.status === 403 && error.code === "permission_denied"
      );
      assert.equal(calls, 1);
    }
  );
  __testing.reset();
});

test("normalizeAuthError provides localized Arabic and English messages for OAuth and rate-limit failures", () => {
  for (const locale of ["en", "ar"]) {
    const t = (key, params) => translate(locale, key, params);
    const rateLimited = normalizeAuthError({ status: 429, code: "too_many_attempts", message: "Request failed (429)." }, { t, mode: "login" });
    assert.equal(rateLimited.message, t("auth.errorTooManyAttempts"));

    const unavailable = normalizeAuthError({ status: 503, code: "oauth_not_configured", message: "Not configured" }, { t, mode: "login" });
    assert.equal(unavailable.message, t("auth.oauthConfiguration"));

    const network = normalizeAuthError({ status: 0, code: "network_error", message: "Network error" }, { t, mode: "login" });
    assert.equal(network.message, t("auth.errorNetwork"));

    const timeout = normalizeAuthError({ status: 0, code: "timeout", message: "Timed out" }, { t, mode: "login" });
    assert.equal(timeout.message, t("auth.errorTimeout"));
  }
});

test("AuthPage recovers from stuck OAuth hand-offs and normalizes OAuth start errors", () => {
  const source = readFileSync(new URL("../src/components/auth/AuthPage.jsx", import.meta.url), "utf8");
  assert.match(source, /visibilitychange/);
  assert.match(source, /auth\.oauthStuck/);
  assert.match(source, /setErrorState\(\{\s*kind:\s*"server",\s*mode,\s*raw:\s*nextError\s*\}\)/);
  assert.match(source, /normalizeAuthError\(errorState\.raw,\s*\{\s*t,\s*mode:\s*errorState\.mode \|\| mode\s*\}\)/);
  assert.match(source, /const sent = await resendVerification\(email\);[\s\S]*?if \(sent\) \{[\s\S]*?setVerificationPending\(true\);/);

  const en = messageCatalog("en");
  const ar = messageCatalog("ar");
  assert.ok(en["auth.oauthStuck"]);
  assert.ok(ar["auth.oauthStuck"]);
  assert.notEqual(en["auth.oauthStuck"], ar["auth.oauthStuck"]);
});
