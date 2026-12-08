import test from "node:test";
import assert from "node:assert/strict";
import { DRAFT_THEME_PREVIEWS } from "../src/lib/cosmetics/themePreview.js";
import { normalizePublishedThemes } from "../src/lib/cosmetics/publishedThemes.js";

const row = {
  id: "theme-1", version: 1, status: "active", title_en: "Galaxy",
  title_ar: "المجرة", palette: DRAFT_THEME_PREVIEWS[2].palette, ownership_id: null
};

test("valid localized theme data and malformed records", () => {
  assert.equal(normalizePublishedThemes({ results: [row] }, "ar")[0].name, "المجرة");
  assert.equal(normalizePublishedThemes({ results: [row, row,
    { ...row, id: "x", status: "retired" },
    { ...row, id: "y", palette: { ...row.palette, accent: "url(x)" } }
  ] }).length, 1);
  assert.equal(normalizePublishedThemes({ results: [
    { ...row, status: "retired", ownership_id: "owned-1" }
  ] })[0].ownershipId, "owned-1");
});
