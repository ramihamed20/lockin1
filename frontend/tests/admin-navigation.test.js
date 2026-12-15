import assert from "node:assert/strict";
import test from "node:test";
import { departments, titles } from "../src/features/admin/navigation.js";
import { STUDIO_AREAS, adminEntryPath } from "../src/lib/studioAreas.js";
import { canAccessRoute } from "../src/lib/authz.js";

test("every studio area has a bilingual Admin 3 navigation entry", () => {
  const keys = departments.flatMap(([, , areas]) => areas);
  for (const [key] of STUDIO_AREAS) {
    assert.ok(keys.includes(key), "Missing navigation entry: " + key);
    assert.ok(titles[key]?.[0] && titles[key]?.[1], "Missing title: " + key);
  }
});

test("written and public-site routes enforce their own capabilities", () => {
  const user = { id: "operator", roles: ["student"] };
  for (const [area, capability] of [["written", "assessments.view"], ["public-site", "content.manage"]]) {
    const path = "/operations/admin/" + area;
    assert.equal(canAccessRoute(user, path, { capabilities: [capability] }), true);
    assert.equal(canAccessRoute(user, path, { capabilities: ["overview.view"] }), false);
  }
});

test("the student shell links to the first authorized Admin 3 area", () => {
  assert.equal(adminEntryPath(null), null);
  assert.equal(adminEntryPath({ capabilities: [] }), null);
  assert.equal(adminEntryPath({ capabilities: ["overview.view", "content.view"] }), "/operations/admin/overview");
  assert.equal(adminEntryPath({ capabilities: ["content.view"] }), "/operations/admin/content");
  assert.equal(adminEntryPath({ capabilities: ["assessments.view"] }), "/operations/admin/questions");
  assert.equal(adminEntryPath({ capabilities: ["configuration.view"] }), "/operations/admin/settings");
});
