import assert from "node:assert/strict";
import test from "node:test";
import {
  effectiveMotion,
  isMaterialCatalogRoute,
  isProtectedWorkspaceRoute,
  MOTION_ENABLED,
  MOTION_PREFS,
  motionPreference,
  motionRoute,
  motionTokens,
  routeDirection
} from "../src/lib/motionPolicy.js";

test("full motion is fixed; only the operating system can request reduction", () => {
  assert.equal(MOTION_ENABLED, true);
  assert.deepEqual(MOTION_PREFS, ["full"]);
  for (const legacy of ["auto", "light", "reduced", "full", "invalid", null, undefined]) {
    assert.equal(motionPreference(legacy), "full");
    assert.equal(effectiveMotion(legacy, false), "full");
    assert.equal(effectiveMotion(legacy, true), "reduced");
  }
});

test("Motion 5 covers student and admin routes while explicitly protecting PDF/canvas workspaces", () => {
  for (const route of [
    "/",
    "/dashboard",
    "/materials",
    "/materials/catalog/anatomy",
    "/materials/catalog/anatomy/sheets/one",
    "/questions",
    "/review",
    "/study-plan",
    "/progress",
    "/profile",
    "/settings",
    "/notifications",
    "/subscription",
    "/wallet",
    "/operations/admin/overview"
  ]) {
    assert.equal(motionRoute(route), true, `expected route motion enabled: ${route}`);
    assert.equal(isProtectedWorkspaceRoute(route), false, `expected non-workspace route: ${route}`);
  }

  for (const protectedRoute of [
    "/materials/catalog/anatomy/sheets/one/workspace",
    "/materials/catalog/anatomy/mine/sheet-1/workspace",
    "/materials/catalog/anatomy/sheets/one/summary",
    "/materials/extra/one/two/workspace",
    "/whiteboards/wb-1/workspace",
    "/paper-workspace",
    "/motion-showcase"
  ]) {
    assert.equal(motionRoute(protectedRoute), false, `expected protected workspace excluded: ${protectedRoute}`);
    assert.equal(isProtectedWorkspaceRoute(protectedRoute), true, `expected protected workspace: ${protectedRoute}`);
  }
});

test("navigation direction follows history and mirrors in RTL", () => {
  assert.equal(routeDirection({ action: "PUSH", rtl: false }), 1);
  assert.equal(routeDirection({ action: "POP", index: 2, previous: 3, rtl: false }), -1);
  assert.equal(routeDirection({ action: "POP", index: 3, previous: 2, rtl: false }), 1);
  assert.equal(routeDirection({ action: "POP", rtl: false }), 0);
  assert.equal(routeDirection({ action: "PUSH", rtl: true }), -1);
  assert.equal(routeDirection({ action: "POP", index: 2, previous: 3, rtl: true }), 1);
  assert.equal(routeDirection({ action: "REPLACE", rtl: true }), 0);
});

test("semantic motion tokens stay calibrated within snappy interactive budgets", () => {
  assert.ok(motionTokens.press >= 70 && motionTokens.press <= 110);
  assert.ok(motionTokens.popoverEnter >= 180 && motionTokens.popoverEnter <= 260);
  assert.ok(motionTokens.popoverExit >= 130 && motionTokens.popoverExit <= 200);
  assert.ok(motionTokens.tab >= 220 && motionTokens.tab <= 320);
  assert.ok(motionTokens.route >= 230 && motionTokens.route <= 340);
  assert.ok(motionTokens.groupLimit <= 4);
});

test("materials and sheets directory routes use pop-in/fade-out only and exclude workspaces", () => {
  for (const route of [
    "/materials",
    "/materials/",
    "/materials/catalog/anatomy",
    "/materials/catalog/anatomy/sheets/one",
    "/materials/catalog/anatomy/mine"
  ]) {
    assert.equal(isMaterialCatalogRoute(route), true, `expected material catalog pop route: ${route}`);
  }
  for (const route of [
    "/",
    "/dashboard",
    "/questions",
    "/materials/catalog/anatomy/sheets/one/workspace",
    "/materials/catalog/anatomy/sheets/one/summary",
    "/materials/catalog/anatomy/mine/sheet-1/workspace"
  ]) {
    assert.equal(isMaterialCatalogRoute(route), false, `expected non-pop route: ${route}`);
  }
});
