import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

test("App.jsx onUnauthorized revokes offline user scope and cached reader state", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/App.jsx"), "utf8");
  const start = source.indexOf("useEffect(() => onUnauthorized(");
  assert.notEqual(start, -1, "onUnauthorized effect must exist in App.jsx");
  const block = source.slice(start, start + 1400);
  assert.match(block, /forgetOfflineUser/, "onUnauthorized must invoke forgetOfflineUser");
  assert.match(block, /currentOfflineUserId/, "onUnauthorized must fall back to currentOfflineUserId");
});

test("offline coordinator revokes stored lease and paid downloads on 403 denial", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/offline/coordinator.js"), "utf8");
  const start = source.indexOf("if (leaseError)");
  assert.notEqual(start, -1, "leaseError branch must exist in coordinator.js");
  const block = source.slice(start, start + 700);
  assert.match(block, /leaseError\?\.status === 403/, "must check 403 lease denial");
  assert.match(block, /deleteScoped\(userId,\s*"lease"/, "must delete stored offline lease on 403");
  assert.match(block, /clearOfflineDownloads\(userId,\s*\{\s*logout:\s*true\s*\}\)/, "must clear paid downloads on 403");
});
