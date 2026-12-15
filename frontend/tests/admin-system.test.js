import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { adminControlApi } from "../src/api/adminControl.js";
import { __testing } from "../src/api/client.js";
import { canAccessRoute } from "../src/lib/authz.js";

const USER_ID = "00000000-0000-4000-8000-000000000301";
const PAYMENT_ID = "00000000-0000-4000-8000-000000000302";
const SUBSCRIPTION_ID = "00000000-0000-4000-8000-000000000303";
const CAMPAIGN_ID = "00000000-0000-4000-8000-000000000304";

const originalFetch = globalThis.fetch;
const originalDocument = globalThis.document;
const originalLocalStorage = globalThis.localStorage;

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function setup() {
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
  globalThis.document = { cookie: "csrftoken=csrf-value" };
  __testing.reset();
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.document = originalDocument;
  globalThis.localStorage = originalLocalStorage;
  __testing.reset();
});

test("admin-control client uses only Django paths, CSRF, pagination, and idempotent mutations", async () => {
  setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url: String(url), method: options.method, body, csrf: headers.get("X-CSRFToken"), idempotency: headers.get("Idempotency-Key") });
    if (String(url).includes("/purchases?")) return response({ count: 0, next: null, previous: null, results: [] });
    if (String(url).includes("/subscriptions?")) return response({ count: 0, next: null, previous: null, results: [] });
    if (String(url).endsWith("/refunds")) return response({ id: "refund" }, 201);
    if (String(url).endsWith("/actions")) return response({ id: SUBSCRIPTION_ID, status: "suspended" });
    if (String(url).endsWith("/dispatch")) return response({ id: CAMPAIGN_ID, status: "completed" });
    throw new Error(`Unexpected request ${options.method} ${url}`);
  };

  await adminControlApi.purchases({ page: 2, pageSize: 25, query: "student@example.test", status: "succeeded" });
  await adminControlApi.subscriptions({ page: 1, pageSize: 25, query: "student@example.test", status: "active" });
  await adminControlApi.refund(PAYMENT_ID, { amountMinor: 1500, refundReason: "Verified duplicate payment." });
  await adminControlApi.subscriptionAction(SUBSCRIPTION_ID, { action: "suspend", reason: "Verified account access issue." });
  await adminControlApi.dispatchCampaign(CAMPAIGN_ID, "Send the approved operational notice.");

  assert.equal(calls[0].url, "/api/v1/operations/admin/purchases?page=2&page_size=25&q=student%40example.test&status=succeeded");
  assert.equal(calls[1].url, "/api/v1/operations/admin/subscriptions?page=1&page_size=25&q=student%40example.test&status=active");
  assert.deepEqual(calls[2].body, { amount_minor: 1500, reason: "Verified duplicate payment." });
  assert.deepEqual(calls[3].body, { action: "suspend", reason: "Verified account access issue." });
  assert.deepEqual(calls[4].body, { reason: "Send the approved operational notice." });
  assert.equal(calls.slice(2).every((call) => call.csrf === "csrf-value"), true);
  assert.match(calls[2].idempotency, /^[\da-f-]{36}$/i);
  assert.match(calls[3].idempotency, /^[\da-f-]{36}$/i);
  assert.equal(calls[4].idempotency, null);
});

test("operations console navigation fails closed without the overview capability", () => {
  const user = { id: USER_ID, roles: ["student"] };
  assert.equal(canAccessRoute(user, "/operations/admin/overview", { capabilities: ["users.view"] }), false);
  assert.equal(canAccessRoute(user, "/operations/admin/overview", { capabilities: ["overview.view"] }), true);
});

for (const list of ["users", "purchases", "subscriptions"]) {
  test(`admin ${list} cancels an obsolete read without losing the error contract`, async () => {
    setup();
    let started;
    const fetchStarted = new Promise((resolve) => { started = resolve; });
    globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
      started();
      options.signal.addEventListener("abort", () => reject(new globalThis.DOMException("Cancelled", "AbortError")), { once: true });
    });
    const controller = new AbortController();
    const pending = adminControlApi[list]({ query: "alice", signal: controller.signal });
    await fetchStarted;
    controller.abort();
    await assert.rejects(pending, (error) => error.code === "aborted");
  });
}

test("Content Studio uses the content capability rather than the overview capability", () => {
  const user = { id: USER_ID, roles: ["student"] };
  assert.equal(canAccessRoute(user, "/operations/admin/content", { capabilities: ["content.view"] }), true);
  assert.equal(canAccessRoute(user, "/operations/admin/content", { capabilities: ["overview.view"] }), false);
});

test("Admin workspace owns a single main heading", async () => {
  const layout = await readFile(new URL("../src/features/admin/AdminLayout.jsx", import.meta.url), "utf8");
  assert.equal(layout.match(/<h1>/g)?.length, 1);
});

test("student directory filters stay server-side", async () => {
  setup();
  let calledUrl = "";
  globalThis.fetch = async (url) => {
    calledUrl = String(url);
    return response({ count: 0, next: null, previous: null, results: [] });
  };

  await adminControlApi.users({ query: "founder", status: "active", role: "creator", ordering: "full_name" });

  assert.equal(calledUrl, "/api/v1/operations/users?page=1&page_size=25&q=founder&status=active&role=creator&ordering=full_name");
});

test("configuration changes use Django's versioned PATCH contract and content access remains capability-gated", async () => {
  setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method, body: JSON.parse(options.body) });
    return response({ key: "platform.maintenance_mode", value: true, version: 2 });
  };

  await adminControlApi.updateConfiguration("platform.maintenance_mode", {
    value: true,
    expectedVersion: 1,
    changeReason: "Schedule a verified maintenance window."
  });

  assert.deepEqual(calls[0], {
    url: "/api/v1/operations/configuration/platform.maintenance_mode",
    method: "PATCH",
    body: { value: true, expected_version: 1, reason: "Schedule a verified maintenance window." }
  });
  const user = { id: USER_ID, roles: ["student"] };
  assert.equal(canAccessRoute(user, "/creator/content", { capabilities: ["content.view"] }), true);
  assert.equal(canAccessRoute(user, "/creator/content", { capabilities: ["assessments.view"] }), false);
});

test("question checks distinguish repeated prompts from a different answer key", async () => {
  const { questionAudit } = await import("../src/features/admin/content/questionAudit.js");
  const row = { sheet_id: "s", question_type: "single_choice", question: " Why  B? ", choices: [{ text: "B", is_correct: true }] };
  const audit = questionAudit([row, { ...row, question: "why b?", choices: [{text: "C", is_correct: true}] }, {...row, sheet_id: "other"}]);
  assert.equal(audit.duplicates.length, 1);
  assert.equal(audit.duplicates[0].answers.size, 2);
  assert.equal(audit.missingPage, 3);
});

test("exam admin uses scoped Django endpoints and audited writes", async () => {
  setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method, body: options.body ? JSON.parse(options.body) : null, csrf: new Headers(options.headers).get("X-CSRFToken") });
    return response({ id: USER_ID, results: [], placements: [] });
  };
  const fields = { title: "Midterms", status: "draft" };
  const exam = { exam_type: "theory", scheduled_on: "2027-01-15", sheet_ids: [], include_future_sheets: true };
  await adminControlApi.examPeriods();
  await adminControlApi.saveExamPeriod(null, fields, "Approved calendar");
  await adminControlApi.examPeriod(USER_ID);
  await adminControlApi.saveExamPeriod(USER_ID, fields, "Updated calendar");
  await adminControlApi.examSubject(USER_ID, PAYMENT_ID);
  await adminControlApi.saveExamSubject(USER_ID, PAYMENT_ID, exam, "Approved syllabus");
  const base = "/api/v1/operations/admin/study-plan/exam-periods";
  assert.deepEqual(calls.map(call => call.url), [base, base, base + "/" + USER_ID, base + "/" + USER_ID, base + "/" + USER_ID + "/subjects/" + PAYMENT_ID, base + "/" + USER_ID + "/subjects/" + PAYMENT_ID]);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[3].method, "PUT");
  assert.equal(calls[5].method, "PUT");
  assert.deepEqual(calls[5].body, { ...exam, reason: "Approved syllabus" });
  assert.equal([calls[1], calls[3], calls[5]].every(call => call.csrf === "csrf-value"), true);
});
