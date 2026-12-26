import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("student PWA precache excludes public card/release marketing assets while keeping core shell and runtime caching", async () => {
  const [viteConfig, swSource] = await Promise.all([
    readFile(new URL("../vite.config.js", import.meta.url), "utf8"),
    readFile(new URL("../src/service-worker.js", import.meta.url), "utf8")
  ]);

  assert.doesNotMatch(
    viteConfig,
    /card\/release\/\*\*\/\*\.\{/,
    "public marketing assets under card/release/** must stay out of the authenticated student PWA precache"
  );
  assert.match(viteConfig, /"index\.html"/);
  assert.match(viteConfig, /"manifest\.webmanifest"/);
  assert.match(viteConfig, /"assets\/\*\.js"/);
  assert.match(viteConfig, /"assets\/\*\.css"/);

  // Lazy-loaded routes and public card assets remain served & runtime-cached on demand.
  assert.match(swSource, /precacheAndRoute\(appEntries/);
  assert.match(swSource, /codeAssetCache/);
  assert.match(swSource, /publicAssetDirectory\s*=\s*\/\^\(\?:assets\|avatars\|card\|icons\|static\)\\\//);
});
