import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = resolve(here, "staging-load.js");
const source = readFileSync(scriptPath, "utf8");

test("staging-load.js has valid JavaScript syntax (no Python triple quotes)", () => {
  assert.doesNotMatch(source, /"""/, "Must not contain Python triple-quoted comments");
  // Replace k6 ES module imports/exports with syntactically valid JS statements to parse with Function.
  const stripped = source
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export\s+(const|function)\s+/gm, "$1 ");
  assert.doesNotThrow(() => new Function("__ENV", stripped), "staging-load.js must parse as valid JS");
});

test("staging-load.js enforces production refusal, allowlist, VU bounds, and redirect protection", () => {
  assert.match(source, /BLOCKED_PROD_HOSTS/);
  assert.match(source, /DEFAULT_ALLOWED_ORIGINS/);
  assert.match(source, /MAX_PUBLIC_VUS/);
  assert.match(source, /MAX_STUDENT_VUS/);
  assert.match(source, /assertNotRedirectedToProd/);
  assert.match(source, /REQUIRE_AUTH/);
});

test("staging-load.js does not accept 403 as student success or silently fall back to health checks", () => {
  assert.doesNotMatch(source, /status\s*===\s*403/, "Must not accept HTTP 403 as successful student read");
  assert.doesNotMatch(source, /Fallback to unauthenticated health/, "Must not silently fall back to health checks");
  assert.match(source, /vuAuthenticated/, "Must authenticate once per VU rather than every iteration");
});

test("staging-load.js uses verified Lock-in API routes", () => {
  assert.doesNotMatch(source, /\/api\/v1\/study-plans\/v3\/today/, "Typo route study-plans must not exist");
  assert.doesNotMatch(source, /\/api\/v1\/public\/search/, "Non-existent /api/v1/public/search must not exist");
  assert.match(source, /\/\.well-known\/search\?q=dentistry/);
  assert.match(source, /\/api\/v1\/study-plan\/v3\/today/);
  assert.match(source, /\/api\/v1\/search\?q=dentistry/);
});
