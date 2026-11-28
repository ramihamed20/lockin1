import assert from "node:assert/strict";
import test from "node:test";
import { departments, titles } from "../src/features/admin/navigation.js";
import { STUDIO_AREAS } from "../src/lib/studioAreas.js";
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
