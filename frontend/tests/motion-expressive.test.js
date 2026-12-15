import test from "node:test";
import assert from "node:assert/strict";
import {
  APPROVED_MOTION, expressiveSpring, routeOffsets, DASHBOARD_ROUTE_MOTION, navigationEntranceKeyframes,
  scheduleExpressiveFrame, cancelExpressiveFrame
} from "../src/lib/expressiveMotion.js";

test("the global preset uses the approved lab timescale, thresholds and unit mass", () => {
  assert.deepEqual(APPROVED_MOTION, { variant: "C", duration: 390, stiffness: 305, damping: 30, slow: false });
  const factor = 390 / 340;
  assert.deepEqual(expressiveSpring(), {
    mass: 1, stiffness: 305 / factor ** 2, damping: 30 / factor, restDelta: 0.018, restVelocity: 0.15
  });
  assert.deepEqual(routeOffsets(500, true), { enter: 410, exit: -110, enterOpacity: 1, exitOpacity: 0.92 });
  assert.deepEqual(routeOffsets(500, false, -1), { enter: 110, exit: -410, enterOpacity: 0.92, exitOpacity: 1 });
});

test("active tracks share a frame, and a cancelled track never paints", () => {
  const previous = globalThis.window;
  const raf = new Map();
  let sequence = 0;
  globalThis.window = {
    requestAnimationFrame(callback) { raf.set(++sequence, callback); return sequence; },
    cancelAnimationFrame(id) { raf.delete(id); }
  };
  try {
    const painted = [];
    scheduleExpressiveFrame(now => {
      painted.push(now);
      scheduleExpressiveFrame(next => painted.push(next));
    });
    const cancelled = scheduleExpressiveFrame(() => assert.fail("cancelled track painted"));
    scheduleExpressiveFrame(now => painted.push(now));
    cancelExpressiveFrame(cancelled);
    assert.equal(raf.size, 1);
    const tick = (id, time) => {
      const client = raf.get(id);
      raf.delete(id);
      client(time);
    };
    tick(1, 16);
    assert.deepEqual(painted, [16, 16]);
    assert.equal(raf.size, 1);
    tick(2, 32);
    assert.deepEqual(painted, [16, 16, 32]);
    assert.equal(raf.size, 0);
  } finally { globalThis.window = previous; }
});

test("anchored workspace popovers use composable translate/scale so CSS centering transform is preserved", async () => {
  const { createExpressivePresence } = await import("../src/lib/expressivePresence.js");
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = {
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
    matchMedia() { return { matches: false }; }
  };
  globalThis.document = { documentElement: { dir: "rtl" }, hidden: false };
  try {
    const attrs = new Map();
    const style = { transform: "translateX(-50%)", translate: "", scale: "", opacity: "" };
    const node = {
      dataset: { motion6Overlay: "popover" },
      style,
      classList: { contains: (cls) => cls === "lockin-tool-inspector" },
      matches: (selector) => selector.includes("lockin-tool-inspector") || selector.includes("popover"),
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k)
    };
    const controller = createExpressivePresence(node);
    assert.ok(controller, "expected expressive presence controller for anchored popover");
    assert.equal(style.transform, "translateX(-50%)", "transform must remain untouched");
    assert.match(style.translate, /0px -8px/);
    assert.match(style.scale, /0\.96 0\.96/);
    controller.dispose();
    assert.equal(style.transform, "translateX(-50%)");
    assert.equal(style.translate, "");
    assert.equal(style.scale, "");
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test("zoom sensitivity stays controlled and workspace source preserves post-zoom scroll and popover position", async () => {
  const fs = await import("node:fs");
  const { WORKSPACE_ZOOM } = await import("../src/workspace/config.js");
  assert.ok(WORKSPACE_ZOOM.wheelSensitivity <= 0.0004, `expected controlled wheelSensitivity, got ${WORKSPACE_ZOOM.wheelSensitivity}`);
  const wheelStep = Math.exp(Math.min(120, WORKSPACE_ZOOM.wheelMaximumDelta) * WORKSPACE_ZOOM.wheelSensitivity);
  assert.ok(wheelStep > 1.02 && wheelStep < 1.08, "a conventional wheel step must be responsive without jumping");
  const workspace = fs.readFileSync(new URL("../src/pages/CatalogFocusWorkspace.jsx", import.meta.url), "utf8");
  assert.match(workspace, /function flushPendingZoom\(/);
  assert.match(workspace, /if \(stage && pinch\.active\)/);
  assert.match(workspace, /"data-motion6-overlay": "popover"/);
  const css = fs.readFileSync(new URL("../src/styles/motion-expressive.css", import.meta.url), "utf8");
  assert.match(css, /\[data-motion6-route-enter\]/);
  assert.match(css, /\.workspace-v2-toolbar/);
});



test("primary navigation uses a fixed, monotonic compositor entrance with an exact rest endpoint", () => {
  const frames = navigationEntranceKeyframes();
  assert.equal(DASHBOARD_ROUTE_MOTION.enterDuration, 300);
  assert.equal(frames.length, 37);
  assert.equal(frames[0].offset, 0);
  assert.equal(frames[0].opacity, 0);
  assert.equal(frames.at(-1).offset, 1);
  assert.equal(frames.at(-1).opacity, 1);
  assert.equal(frames.at(-1).transform, "translate3d(0,0px,0) scale(1)");
  assert.ok(frames.every((frame, index) => index === 0 || frame.opacity >= frames[index - 1].opacity));
});

test("all primary and expanded menu destinations share the same route policy", async () => {
  const { usesStudentRouteEntrance, isAdminNavigationRoute } = await import("../src/lib/navigationRoute.js");
  for (const path of ["/", "/dashboard", "/materials", "/questions", "/review", "/progress", "/store", "/wallet", "/subscription", "/notifications", "/settings", "/paper-workspace", "/materials/summaries", "/study-plan", "/bookmarks", "/analysis", "/achievements", "/ranked", "/community", "/lock-in", "/moderation"]) {
    assert.equal(usesStudentRouteEntrance(path), true, path);
  }
  assert.equal(usesStudentRouteEntrance("/materials/"), true);
  assert.equal(usesStudentRouteEntrance("/materials/catalog/anatomy/sheets/one/workspace"), false);
  assert.equal(usesStudentRouteEntrance("/questions/categories/normal"), true);
  assert.equal(usesStudentRouteEntrance("/operations/admin/overview"), false);
  assert.equal(isAdminNavigationRoute("/operations/admin/overview"), true);
});

test("catalog entrances keep their vertical position and settle at identity", () => {
  const frames = navigationEntranceKeyframes(true);
  assert.equal(frames[0].transform, "translate3d(0,0px,0) scale(0.96)");
  assert.equal(frames.at(-1).transform, "translate3d(0,0px,0) scale(1)");
  assert.ok(frames.every(frame => frame.transform.startsWith("translate3d(0,0px,0)")));
  assert.ok(frames.every((frame, index) => index === 0 || frame.opacity >= frames[index - 1].opacity));
});

test("production Motion 6 is enabled independently of staging-only controls", async () => {
  const fs = await import("node:fs");
  const config = fs.readFileSync(new URL("../vite.config.js", import.meta.url), "utf8");
  assert.ok(config.includes("__LOCKIN_MOTION6_PRODUCTION__: JSON.stringify(/^[0-9a-f]{40}$/i.test(appVersion))"));
  assert.ok(config.includes("__LOCKIN_MOTION6_STAGING__: JSON.stringify(/^staging-[0-9a-f]{40}$/i.test(appVersion))"));
  const globals = ["__LOCKIN_MOTION6_PRODUCTION__", "__LOCKIN_MOTION6_STAGING__", "window"];
  const previous = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  try {
    globalThis.__LOCKIN_MOTION6_PRODUCTION__ = true;
    globalThis.__LOCKIN_MOTION6_STAGING__ = false;
    globalThis.window = { localStorage: { getItem: () => "5.2" } };
    const production = await import("../src/lib/motionVariant.js?production-rollout");
    assert.equal(production.EXPRESSIVE_MOTION, true);
    assert.equal(production.STAGING_MOTION6, false);
    assert.equal(production.setStagingMotionVersion("5.2"), false);
    globalThis.__LOCKIN_MOTION6_PRODUCTION__ = false;
    globalThis.__LOCKIN_MOTION6_STAGING__ = true;
    const stagingRollback = await import("../src/lib/motionVariant.js?staging-rollback");
    assert.equal(stagingRollback.EXPRESSIVE_MOTION, false);
    assert.equal(stagingRollback.STAGING_MOTION6, true);
    globalThis.window = { localStorage: { getItem: () => null } };
    const staging = await import("../src/lib/motionVariant.js?staging-rollout");
    assert.equal(staging.EXPRESSIVE_MOTION, true);
  } finally {
    globals.forEach((key, index) => {
      if (previous[index]) Object.defineProperty(globalThis, key, previous[index]);
      else delete globalThis[key];
    });
  }
});
