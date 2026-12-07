import assert from "node:assert/strict";
import test from "node:test";
import { effectiveMotion, motionPreference, motionRoute, routeDirection } from "../src/lib/motionPolicy.js";

test("full motion is fixed; only the operating system can request reduction", () => {
  for (const legacy of ["auto", "light", "reduced", "full", "invalid", null]) {
    assert.equal(motionPreference(legacy), "full");
    assert.equal(effectiveMotion(legacy, false), "full");
    assert.equal(effectiveMotion(legacy, true), "reduced");
  }
});

test("the prototype stops before sheet, PDF and operations routes", () => {
  assert.equal(motionRoute("/materials"), false);
  assert.equal(motionRoute("/materials/catalog/anatomy"), false);
  for (const route of ["/materials/catalog/", "/materials/catalog/anatomy/sheets/one", "/materials/extra/one/two/workspace", "/operations/admin/overview"]) {
    assert.equal(motionRoute(route), false, route);
  }
});

test("navigation direction follows history and mirrors in RTL", () => {
  assert.equal(routeDirection({ action: "POP", index: 2, previous: 3, rtl: false }), -1);
  assert.equal(routeDirection({ action: "POP", rtl: false }), 0);
  assert.equal(routeDirection({ action: "PUSH", rtl: true }), -1);
  assert.equal(routeDirection({ action: "REPLACE", rtl: true }), 0);
});
