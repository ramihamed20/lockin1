import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio, DRAFT_THEME_PREVIEWS } from "../src/lib/cosmetics/themePreview.js";
import { paletteContrastReport, resolveScopedTheme } from "../src/lib/cosmetics/scopedTheme.js";

test("all twelve themes resolve bounded semantic tokens with readable raised surfaces", () => {
  for (const { palette } of DRAFT_THEME_PREVIEWS) {
    const tokens = resolveScopedTheme(palette);
    assert.ok(tokens);
    assert.ok(Object.isFrozen(tokens));
    assert.equal(tokens["--accent"], palette.accent);
    assert.equal(tokens["--bg"], palette.background);
    assert.equal(paletteContrastReport(palette).filter((row) => row.passes).length, 7);
    for (const surface of ["--surface", "--surface-2", "--surface-3", "--accent-soft"]) {
      for (const text of ["--text", "--muted", "--accent"]) {
        assert.ok(contrastRatio(tokens[text], tokens[surface]) >= 4.5);
      }
    }
    assert.ok(!Object.hasOwn(tokens, "--workspace-stage"));
  }
});

test("unsafe drafts never produce semantic tokens", () => {
  const base = DRAFT_THEME_PREVIEWS[0].palette;
  for (const palette of [null, {}, { ...base, accent: "url(x)" }, { ...base, text: base.surface }, { ...base, extra: "#ffffff" }]) {
    assert.equal(resolveScopedTheme(palette), null);
  }
  assert.ok(paletteContrastReport(null).every((row) => !row.passes && row.ratio === null));
});

test("editing a draft cannot mutate a preset and invalid contrast is reported", () => {
  const original = DRAFT_THEME_PREVIEWS[0].palette;
  const draft = { ...original, accent: original.background };
  assert.equal(resolveScopedTheme(draft), null);
  assert.ok(paletteContrastReport(draft).some((row) => !row.passes));
  assert.notEqual(original.accent, draft.accent);
  assert.ok(resolveScopedTheme(original));
});
