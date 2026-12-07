import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { applyInert, createMotionController, mergeRefs } from "../src/lib/motion.js";
import { motionTokens } from "../src/lib/motionPolicy.js";

const frontendRoot = resolve(fileURLToPath(new URL("../", import.meta.url)));

function walkFiles(dir, extension) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, extension));
    else if (entry.name.endsWith(extension)) results.push(full);
  }
  return results;
}

test("no legacy data-lockin-motion light/auto selectors remain in frontend CSS", () => {
  const cssFiles = [
    ...walkFiles(join(frontendRoot, "src"), ".css"),
    ...walkFiles(join(frontendRoot, "public"), ".css")
  ];
  const offenders = [];
  for (const file of cssFiles) {
    const source = readFileSync(file, "utf8");
    if (/data-lockin-motion\s*=\s*["'](?:light|auto)["']/.test(source)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], `Found legacy light/auto motion selectors in: ${offenders.join(", ")}`);
});

test("deprecated MotionPreferences component is removed and vite build parity is preserved", () => {
  assert.equal(existsSync(join(frontendRoot, "src/components/motion/MotionPreferences.jsx")), false);
  const viteConfig = readFileSync(join(frontendRoot, "vite.config.js"), "utf8");
  assert.match(viteConfig, /const motionEnabled = env\.LOCKIN_MOTION_PREVIEW !== "0";/);
  assert.match(viteConfig, /const motionShowcase = env\.LOCKIN_MOTION_SHOWCASE === "1"/);
  assert.match(viteConfig, /"assets\/MotionShowcase-\*"/);
});

test("CSS tokens.css and JS motionTokens share a single source of truth", () => {
  const css = readFileSync(join(frontendRoot, "src/styles/tokens.css"), "utf8");
  const readMs = (name) => {
    const match = css.match(new RegExp(`${name}:\\s*(\\d+)ms;`));
    assert.ok(match, `Missing ${name} in tokens.css`);
    return Number(match[1]);
  };
  assert.equal(readMs("--motion-press-duration"), motionTokens.press);
  assert.equal(readMs("--motion-release-duration"), motionTokens.release);
  assert.equal(readMs("--motion-micro-duration"), motionTokens.micro);
  assert.equal(readMs("--motion-control-duration"), motionTokens.control);
  assert.equal(readMs("--motion-popover-duration"), motionTokens.popoverEnter);
  assert.equal(readMs("--motion-popover-exit-duration"), motionTokens.popoverExit);
  assert.equal(readMs("--motion-tab-duration"), motionTokens.tab);
  assert.equal(readMs("--motion-panel-duration"), motionTokens.panelEnter);
  assert.equal(readMs("--motion-sheet-duration"), motionTokens.sheet);
  assert.equal(readMs("--motion-page-duration"), motionTokens.route);
  assert.equal(readMs("--motion-exit-duration"), motionTokens.panelExit);
});

test("mergeRefs fans out cleanly to callback refs and ref objects", () => {
  const objectRef = { current: null };
  let callbackNode = null;
  const combined = mergeRefs(objectRef, (node) => { callbackNode = node; }, null, undefined);
  const target = { id: "overlay" };
  combined(target);
  assert.equal(objectRef.current, target);
  assert.equal(callbackNode, target);
  combined(null);
  assert.equal(objectRef.current, null);
  assert.equal(callbackNode, null);
});

test("applyInert synchronizes DOM inert property and releases trapped focus", () => {
  let blurred = false;
  class FakeHTMLElement {
    constructor() {
      this.inert = false;
      this.children = [];
    }
    contains(candidate) {
      return candidate === this || this.children.includes(candidate);
    }
    blur() {
      blurred = true;
    }
  }
  const previousHTMLElement = globalThis.HTMLElement;
  const previousDocument = globalThis.document;
  try {
    globalThis.HTMLElement = /** @type {any} */ (FakeHTMLElement);
    const parent = new FakeHTMLElement();
    const child = new FakeHTMLElement();
    parent.children.push(child);
    globalThis.document = /** @type {any} */ ({ activeElement: child });

    applyInert(/** @type {any} */ (parent), true);
    assert.equal(parent.inert, true);
    assert.equal(blurred, true);

    applyInert(/** @type {any} */ (parent), false);
    assert.equal(parent.inert, false);
  } finally {
    globalThis.HTMLElement = previousHTMLElement;
    globalThis.document = previousDocument;
  }
});

test("createMotionController cancels superseding animations and disposes cleanly", () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  try {
    globalThis.document = /** @type {any} */ ({ hidden: false });
    globalThis.window = /** @type {any} */ ({ matchMedia: () => ({ matches: false }) });

    const cancelled = [];
    let count = 0;
    const element = {
      isConnected: true,
      animate() {
        const id = ++count;
        return {
          finished: new Promise(() => {}),
          cancel() {
            cancelled.push(id);
          }
        };
      }
    };

    const controller = createMotionController();
    assert.ok(controller.play(/** @type {any} */ (element), [{ opacity: 0 }, { opacity: 1 }], { duration: 200 }));
    assert.deepEqual(cancelled, []);
    // Superseding animation on same element cancels #1 immediately.
    assert.ok(controller.play(/** @type {any} */ (element), [{ opacity: 0.5 }, { opacity: 1 }], { duration: 150 }));
    assert.deepEqual(cancelled, [1]);

    // Dispose cancels remaining active animation and ignores subsequent play calls.
    controller.dispose();
    assert.deepEqual(cancelled, [1, 2]);
    assert.equal(controller.play(/** @type {any} */ (element), [{ opacity: 0 }, { opacity: 1 }], { duration: 100 }), null);
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
  }
});

test("every keyframe referenced in motion-system.css has a matching @keyframes definition", () => {
  const css = readFileSync(join(frontendRoot, "src/styles/motion-system.css"), "utf8");
  const defined = new Set([...css.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)].map((m) => m[1]));
  const referenced = [
    ...[...css.matchAll(/animation:\s*([a-zA-Z0-9_-]+)/g)].map((m) => m[1]),
    ...[...css.matchAll(/animation-name:\s*([a-zA-Z0-9_-]+)/g)].map((m) => m[1])
  ].filter((name) => name !== "none");
  const missing = referenced.filter((name) => !defined.has(name));
  assert.deepEqual(missing, [], `Undefined keyframes referenced in motion-system.css: ${missing.join(", ")}`);
});

