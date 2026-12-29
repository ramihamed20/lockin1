/**
 * Controlled, bounded k6 load-test suite for Lock-in isolated staging.
 *
 * NEVER run against production (`lockin.ly` / `www.lockin.ly`). The script aborts
 * immediately at init time if `TARGET_ORIGIN` is not on the strict staging/local
 * allowlist, and fails any request that redirects onto a production host.
 *
 * Usage:
 *   k6 run -e TARGET_ORIGIN=https://staging.lockin.ly \
 *          -e STUDENT_EMAIL=synth-student@staging.invalid \
 *          -e STUDENT_PASSWORD=... \
 *          bench/k6/staging-load.js
 */

import http from "k6/http";
import { check, group, sleep } from "k6";
import { Rate } from "k6/metrics";

const MAX_PUBLIC_VUS = 12;
const MAX_STUDENT_VUS = 12;
const MAX_STAGE_SECONDS = 120;

const DEFAULT_ALLOWED_ORIGINS = new Set([
  "https://staging.lockin.ly",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "http://127.0.0.1:8080",
  "http://localhost:8080",
]);

const BLOCKED_PROD_HOSTS = new Set(["lockin.ly", "www.lockin.ly"]);

function extractHost(urlString) {
  const match = String(urlString || "").match(/^https?:\/\/([^/:?#]+)/i);
  return match ? match[1].toLowerCase() : "";
}

function isProductionHost(host) {
  if (!host) return false;
  if (BLOCKED_PROD_HOSTS.has(host)) return true;
  if (host.endsWith(".lockin.ly") && host !== "staging.lockin.ly") return true;
  return false;
}

function parseBoundedInt(raw, fallback, min, max, label) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max} (got: ${raw}).`);
  }
  return parsed;
}

const TARGET_ORIGIN = (__ENV.TARGET_ORIGIN || "").replace(/\/+$/, "");
if (!TARGET_ORIGIN) {
  throw new Error(
    "TARGET_ORIGIN is required (e.g. https://staging.lockin.ly or http://127.0.0.1:8000)."
  );
}

const TARGET_HOST = extractHost(TARGET_ORIGIN);
if (!TARGET_HOST || !/^https?:\/\//i.test(TARGET_ORIGIN)) {
  throw new Error(`TARGET_ORIGIN must be a valid http(s) origin (got: ${TARGET_ORIGIN}).`);
}
if (isProductionHost(TARGET_HOST)) {
  throw new Error(`Refusing to run load test against production host: ${TARGET_HOST}`);
}

const extraAllowed = (__ENV.ALLOWED_STAGING_ORIGINS || "")
  .split(",")
  .map((item) => item.trim().replace(/\/+$/, ""))
  .filter(Boolean);
const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraAllowed]);
const isLoopback = TARGET_HOST === "127.0.0.1" || TARGET_HOST === "localhost";
if (!allowedOrigins.has(TARGET_ORIGIN) && !isLoopback) {
  throw new Error(
    `TARGET_ORIGIN "${TARGET_ORIGIN}" is not in the staging allowlist. Allowed: ${[...allowedOrigins].join(", ")}`
  );
}

const PUBLIC_VUS = parseBoundedInt(__ENV.PUBLIC_VUS, 4, 1, MAX_PUBLIC_VUS, "PUBLIC_VUS");
const STUDENT_VUS = parseBoundedInt(__ENV.STUDENT_VUS, 4, 1, MAX_STUDENT_VUS, "STUDENT_VUS");
const RAMP_SECONDS = parseBoundedInt(__ENV.RAMP_SECONDS, 10, 1, MAX_STAGE_SECONDS, "RAMP_SECONDS");
const HOLD_SECONDS = parseBoundedInt(__ENV.HOLD_SECONDS, 20, 1, MAX_STAGE_SECONDS, "HOLD_SECONDS");
const COOLDOWN_SECONDS = parseBoundedInt(
  __ENV.COOLDOWN_SECONDS,
  5,
  1,
  MAX_STAGE_SECONDS,
  "COOLDOWN_SECONDS"
);

const STUDENT_EMAIL = (__ENV.STUDENT_EMAIL || "").trim();
const STUDENT_PASSWORD = __ENV.STUDENT_PASSWORD || "";
const REQUIRE_AUTH = __ENV.REQUIRE_AUTH === "1";
const CHECK_STUDY_PLAN_V3 = __ENV.CHECK_STUDY_PLAN_V3 === "1";

if ((STUDENT_EMAIL && !STUDENT_PASSWORD) || (!STUDENT_EMAIL && STUDENT_PASSWORD)) {
  throw new Error("Both STUDENT_EMAIL and STUDENT_PASSWORD must be provided together.");
}
if (REQUIRE_AUTH && (!STUDENT_EMAIL || !STUDENT_PASSWORD)) {
  throw new Error(
    "REQUIRE_AUTH=1 requires explicit synthetic staging STUDENT_EMAIL and STUDENT_PASSWORD."
  );
}

const HAS_STUDENT_CREDS = Boolean(STUDENT_EMAIL && STUDENT_PASSWORD);
const errorRate = new Rate("lockin_error_rate");

const scenarios = {
  public_discovery: {
    executor: "ramping-vus",
    exec: "publicBrowsing",
    startVUs: 1,
    stages: [
      { duration: `${RAMP_SECONDS}s`, target: PUBLIC_VUS },
      { duration: `${HOLD_SECONDS}s`, target: PUBLIC_VUS },
      { duration: `${COOLDOWN_SECONDS}s`, target: 0 },
    ],
  },
};

if (HAS_STUDENT_CREDS) {
  scenarios.student_workflow = {
    executor: "ramping-vus",
    exec: "studentSession",
    startVUs: 1,
    stages: [
      { duration: `${RAMP_SECONDS}s`, target: STUDENT_VUS },
      { duration: `${HOLD_SECONDS}s`, target: STUDENT_VUS },
      { duration: `${COOLDOWN_SECONDS}s`, target: 0 },
    ],
  };
}

export const options = {
  maxRedirects: 2,
  scenarios,
  thresholds: {
    http_req_failed: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "10s" }],
    lockin_error_rate: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "10s" }],
    http_req_duration: ["p(50)<350", "p(95)<1500", "p(99)<3000"],
  },
};

function assertNotRedirectedToProd(res) {
  const finalHost = extractHost(res.url);
  if (isProductionHost(finalHost)) {
    throw new Error(`Aborted: response redirected to production host (${res.url}).`);
  }
  const locationHeader = res.headers && (res.headers.Location || res.headers.location);
  if (locationHeader && isProductionHost(extractHost(locationHeader))) {
    throw new Error(`Aborted: Location header targets production host (${locationHeader}).`);
  }
}

function safeJson(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}

export function publicBrowsing() {
  group("public_pages_and_discovery", () => {
    const publicChecks = [
      {
        path: "/api/v1/health/live",
        validate: (r) => r.status === 200 && safeJson(r)?.status === "ok",
      },
      {
        path: "/api/v1/health/ready",
        validate: (r) => r.status === 200 && safeJson(r)?.status === "ready",
      },
      {
        path: "/home/",
        validate: (r) => r.status === 200 && String(r.body || "").includes("<html"),
      },
      {
        path: "/pricing/",
        validate: (r) => r.status === 200 && String(r.body || "").includes("<html"),
      },
      {
        path: "/.well-known/search?q=dentistry",
        headers: { Accept: "text/markdown" },
        validate: (r) =>
          r.status === 200 &&
          String(r.headers["Content-Type"] || r.headers["content-type"] || "").includes(
            "text/markdown"
          ) &&
          String(r.body || "").includes("#"),
      },
    ];

    for (const item of publicChecks) {
      const res = http.get(`${TARGET_ORIGIN}${item.path}`, {
        headers: item.headers || {},
        tags: { endpoint: item.path.split("?")[0] },
      });
      assertNotRedirectedToProd(res);
      const ok = check(res, {
        [`${item.path} valid 200 body`]: (r) => item.validate(r),
      });
      errorRate.add(!ok);
    }
  });
  sleep(1);
}

// Per-VU session state: k6 resets its default cookie jar between iterations, so
// we capture the session cookie once per VU and pass it explicitly on subsequent
// iterations rather than hammering /api/v1/auth/login on every iteration.
let vuAuthenticated = false;
let vuSessionCookies = null;

function ensureVuAuthenticated() {
  if (vuAuthenticated && vuSessionCookies) return true;

  const csrfRes = http.get(`${TARGET_ORIGIN}/api/v1/auth/csrf`, {
    tags: { endpoint: "/api/v1/auth/csrf" },
  });
  assertNotRedirectedToProd(csrfRes);
  const csrfToken = csrfRes.cookies?.csrftoken?.[0]?.value || "";
  const loginRes = http.post(
    `${TARGET_ORIGIN}/api/v1/auth/login`,
    JSON.stringify({ email: STUDENT_EMAIL, password: STUDENT_PASSWORD }),
    {
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrfToken,
      },
      tags: { endpoint: "/api/v1/auth/login" },
    }
  );
  assertNotRedirectedToProd(loginRes);
  const cookies = {};
  for (const [name, list] of Object.entries(loginRes.cookies || {})) {
    if (Array.isArray(list) && list.length > 0 && list[0].value) {
      cookies[name] = list[0].value;
    }
  }
  const loggedIn = check(loginRes, {
    "login returns 200 with user payload": (r) =>
      r.status === 200 && Boolean(safeJson(r)?.user) && Object.keys(cookies).length > 0,
  });
  errorRate.add(!loggedIn);
  if (loggedIn) {
    vuAuthenticated = true;
    vuSessionCookies = cookies;
  }
  return loggedIn;
}

export function studentSession() {
  if (!HAS_STUDENT_CREDS) {
    throw new Error("studentSession invoked without STUDENT_EMAIL and STUDENT_PASSWORD.");
  }

  group("student_authenticated_workflow", () => {
    if (!ensureVuAuthenticated()) {
      sleep(2);
      return;
    }

    const readRoutes = [
      {
        path: "/api/v1/auth/session",
        validate: (r) => r.status === 200 && Boolean(safeJson(r)?.user),
      },
      {
        path: "/api/v1/catalog/materials",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      },
      {
        path: "/api/v1/catalog/workspaces/recent",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      },
      {
        path: "/api/v1/review-bank",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      },
      {
        path: "/api/v1/notifications/summary",
        validate: (r) => r.status === 200 && typeof safeJson(r)?.unread_count === "number",
      },
      {
        path: "/api/v1/written-questions",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      },
      {
        path: "/api/v1/search?q=dentistry",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      },
    ];

    if (CHECK_STUDY_PLAN_V3) {
      readRoutes.push({
        path: "/api/v1/study-plan/v3/today",
        validate: (r) => r.status === 200 && safeJson(r) !== null,
      });
    }

    for (const route of readRoutes) {
      const res = http.get(`${TARGET_ORIGIN}${route.path}`, {
        cookies: vuSessionCookies,
        tags: { endpoint: route.path.split("?")[0] },
      });
      assertNotRedirectedToProd(res);
      const ok = check(res, {
        [`${route.path} returns 200 with valid JSON`]: (r) => route.validate(r),
      });
      errorRate.add(!ok);
      sleep(0.25);
    }
  });
  sleep(1);
}
