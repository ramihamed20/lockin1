import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

test("ContinuousA4Pdf does not spin requestAnimationFrame while pane is suspended", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/workspace/catalog/ContinuousA4Pdf.jsx"), "utf8");
  const start = source.indexOf("const applyWhenSettled = () =>");
  assert.notEqual(start, -1, "applyWhenSettled must exist");
  const block = source.slice(start, start + 500);
  assert.doesNotMatch(
    block,
    /scrollingRef\.current\s*\|\|\s*renderControllerRef\.current\.suspended/,
    "suspended panes must not busy-loop requestAnimationFrame"
  );
  assert.match(block, /if\s*\(renderControllerRef\.current\.suspended\)/);
  assert.match(block, /pendingPageGeometryRef\.current\.set/);
});

test("CatalogFocusWorkspace gates background sync polling on paneActive", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/pages/CatalogFocusWorkspace.jsx"), "utf8");
  const start = source.indexOf("const refreshServerState = async () =>");
  assert.notEqual(start, -1);
  const effectHeader = source.slice(Math.max(0, start - 120), start);
  assert.match(effectHeader, /if\s*\(!paneActive\)\s*return undefined;/);
});

test("catalogServerSync.refresh skips probe when push/drain is in flight or pending", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/workspace/catalog/catalogServerSync.js"), "utf8");
  const start = source.indexOf("async function refresh(");
  assert.notEqual(start, -1);
  const block = source.slice(start, start + 260);
  assert.match(block, /if\s*\(inFlight\s*\|\|\s*pending\)\s*return\s*\{\s*changed:\s*false\s*\}/);
});
