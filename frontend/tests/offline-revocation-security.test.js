import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { shouldRevokeOfflineContent } from "../src/offline/coordinator.js";
import { isRetainedOfflineWork } from "../src/offline/profile.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("shouldRevokeOfflineContent distinguishes entitlement 403s from auth, CSRF, and transient errors", () => {
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "offline_access_denied", message: "Access required" }), true);
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "offline_access_expired", message: "Expired" }), true);
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "subscription_required", message: "Subscription required" }), true);
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "permission_denied", message: "Current Lock-in study access is required." }), true);

  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "not_authenticated", message: "Authentication required" }), false);
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "csrf_failed", message: "CSRF check failed" }), false);
  assert.equal(shouldRevokeOfflineContent({ status: 403, code: "permission_denied", message: "CSRF token missing or incorrect." }), false);
  assert.equal(shouldRevokeOfflineContent({ status: 401, code: "not_authenticated", message: "Unauthorized" }), false);
  assert.equal(shouldRevokeOfflineContent({ status: 503, message: "Service unavailable" }), false);
  assert.equal(shouldRevokeOfflineContent(null), false);
});

test("isRetainedOfflineWork preserves unsynchronized student operations, answers, and annotations while evicting leases and downloads", () => {
  assert.equal(isRetainedOfflineWork("operation:op-1"), true);
  assert.equal(isRetainedOfflineWork("queue:op-1"), true);
  assert.equal(isRetainedOfflineWork("answer:q-1"), true);
  assert.equal(isRetainedOfflineWork("review-answer:r-1"), true);
  assert.equal(isRetainedOfflineWork("as-run:run-1"), true);
  assert.equal(isRetainedOfflineWork("knowledge:doc-1:artifact:a-1"), true);

  assert.equal(isRetainedOfflineWork("lease"), false);
  assert.equal(isRetainedOfflineWork("profile"), false);
  assert.equal(isRetainedOfflineWork("download:sheet-1"), false);
  assert.equal(isRetainedOfflineWork("content:sheet-1:questions"), false);
});

test("App.jsx onUnauthorized revokes offline user scope and cached reader state", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/App.jsx"), "utf8");
  const start = source.indexOf("useEffect(() => onUnauthorized(");
  assert.notEqual(start, -1, "onUnauthorized effect must exist in App.jsx");
  const block = source.slice(start, start + 1400);
  assert.match(block, /forgetOfflineUser/, "onUnauthorized must invoke forgetOfflineUser");
  assert.match(block, /currentOfflineUserId/, "onUnauthorized must fall back to currentOfflineUserId");
});

test("offline coordinator preserves sync-grace lease when pending work remains after 403 denial", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/offline/coordinator.js"), "utf8");
  const start = source.indexOf("if (leaseError)");
  assert.notEqual(start, -1, "leaseError branch must exist in coordinator.js");
  const block = source.slice(start, start + 700);
  assert.match(block, /shouldRevokeOfflineContent\(leaseError\)/);
  assert.match(block, /if\s*\(flushed\.remaining\.length === 0\)/);
  assert.match(block, /deleteScoped\(userId,\s*"lease"/);
});
