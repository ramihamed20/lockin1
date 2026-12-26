"""Controlled, bounded k6 load-test suite for Lock-in isolated staging.

NEVER run against production (`lockin.ly` / `www.lockin.ly`). The script aborts
immediately if `TARGET_ORIGIN` points to a production host.

Usage:
  k6 run -e TARGET_ORIGIN=https://staging.lockin.ly \
         -e STUDENT_EMAIL=synth-student@staging.invalid \
         -e STUDENT_PASSWORD=... \
         bench/k6/staging-load.js
"""

import http from "k6/http";
import { check, group, sleep } from "k6";
import { Rate } from "k6/metrics";

const TARGET_ORIGIN = (__ENV.TARGET_ORIGIN || "").replace(/\/+$/, "");
const BLOCKED_PROD_HOSTS = new Set(["lockin.ly", "www.lockin.ly"]);

if (!TARGET_ORIGIN) {
  throw new Error("TARGET_ORIGIN is required (e.g. https://staging.lockin.ly or http://127.0.0.1:8000).");
}
const parsedHost = TARGET_ORIGIN.replace(/^https?:\/\//i, "").split(/[/:]/)[0].toLowerCase();
if (BLOCKED_PROD_HOSTS.has(parsedHost)) {
  throw new Error(`Refusing to run load test against production host: ${parsedHost}`);
}

const errorRate = new Rate("lockin_error_rate");

export const options = {
  scenarios: {
    public_discovery: {
      executor: "ramping-vus",
      exec: "publicBrowsing",
      startVUs: 1,
      stages: [
        { duration: "20s", target: Number(__ENV.PUBLIC_VUS || 6) },
        { duration: "40s", target: Number(__ENV.PUBLIC_VUS || 6) },
        { duration: "15s", target: 0 },
      ],
    },
    student_workflow: {
      executor: "ramping-vus",
      exec: "studentSession",
      startVUs: 1,
      stages: [
        { duration: "20s", target: Number(__ENV.STUDENT_VUS || 8) },
        { duration: "40s", target: Number(__ENV.STUDENT_VUS || 8) },
        { duration: "15s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "15s" }],
    lockin_error_rate: [{ threshold: "rate<0.02", abortOnFail: true, delayAbortEval: "15s" }],
    http_req_duration: [
      "p(50)<350",
      "p(95)<1500",
      "p(99)<3000",
    ],
  },
};

export function publicBrowsing() {
  group("public_pages_and_search", () => {
    for (const path of ["/api/v1/health/live", "/api/v1/health/ready", "/home/", "/pricing/", "/api/v1/public/search?q=dentistry"]) {
      const res = http.get(`${TARGET_ORIGIN}${path}`, { tags: { endpoint: path.split("?")[0] } });
      const ok = check(res, { "status is 200": (r) => r.status === 200 });
      errorRate.add(!ok);
    }
  });
  sleep(1);
}

export function studentSession() {
  const email = __ENV.STUDENT_EMAIL || "";
  const password = __ENV.STUDENT_PASSWORD || "";
  if (!email || !password) {
    // Fallback to unauthenticated health + public search when no synthetic credentials are provided.
    const res = http.get(`${TARGET_ORIGIN}/api/v1/health/ready`, { tags: { endpoint: "/api/v1/health/ready" } });
    errorRate.add(res.status !== 200);
    sleep(1);
    return;
  }

  group("student_auth_and_study", () => {
    const csrfRes = http.get(`${TARGET_ORIGIN}/api/v1/auth/csrf`, { tags: { endpoint: "/api/v1/auth/csrf" } });
    const csrfToken = csrfRes.cookies?.csrftoken?.[0]?.value || "";
    const loginRes = http.post(
      `${TARGET_ORIGIN}/api/v1/auth/login`,
      JSON.stringify({ email, password }),
      {
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken },
        tags: { endpoint: "/api/v1/auth/login" },
      }
    );
    const loggedIn = check(loginRes, { "login ok": (r) => r.status === 200 });
    errorRate.add(!loggedIn);
    if (!loggedIn) {
      sleep(2);
      return;
    }

    const readRoutes = [
      "/api/v1/auth/session",
      "/api/v1/catalog/materials",
      "/api/v1/catalog/workspaces/recent",
      "/api/v1/study-plans/v3/today",
      "/api/v1/review-bank",
      "/api/v1/notifications/summary",
      "/api/v1/written-questions",
    ];
    for (const path of readRoutes) {
      const res = http.get(`${TARGET_ORIGIN}${path}`, { tags: { endpoint: path } });
      const ok = check(res, { "read 200/403": (r) => r.status === 200 || r.status === 403 });
      errorRate.add(!ok);
      sleep(0.3);
    }
  });
  sleep(1);
}
