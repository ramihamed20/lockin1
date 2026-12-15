import assert from "node:assert/strict";
import test from "node:test";
import { groupMaterialYears, materialYearKey, materialYearLabel, materialYearPath } from "../src/lib/materialYears.js";

test("year folders keep identical year codes in different universities separate", () => {
  const materials = [
    { slug: "a", cohort: { program_code: "dentistry-tripoli", cohort_code: "year-1" } },
    { slug: "b", cohort: { program_code: "dentistry-benghazi", cohort_code: "year-1" } },
    { slug: "c", cohort: { program_code: "dentistry-tripoli", cohort_code: "year-1" } },
    { slug: "d", cohort: { program_code: "human-medicine", cohort_code: "60" } },
    { slug: "e" }
  ];
  const years = groupMaterialYears(materials);
  assert.equal(years.length, 4);
  assert.deepEqual(years[0].materials.map(m => m.slug), ["a", "c"]);
  assert.equal(years[3].materials[0].slug, "e");
  assert.equal(new URL(materialYearPath(materials[1]), "https://example.test").searchParams.get("year"), materialYearKey(materials[1]));
  assert.match(materialYearLabel(materials[3].cohort), /Cohort 60/);
  assert.match(materialYearLabel(materials[0].cohort, true), /طرابلس/);
});
