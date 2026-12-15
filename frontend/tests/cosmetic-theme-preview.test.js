import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio, DRAFT_THEME_PREVIEWS, previewPaletteVariables, validatePreviewPalette } from "../src/lib/cosmetics/themePreview.js";

const valid = DRAFT_THEME_PREVIEWS[0].palette;

test("contrast is symmetric and bounded by the WCAG black/white reference", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#ffffff", "#000000"), 21);
  assert.equal(contrastRatio("#000000", "#000000"), 1);
  assert.throws(() => contrastRatio("red", "#ffffff"), TypeError);
});

test("all twelve design seeds are unique, immutable and pass the preview contrast contract", () => {
  assert.equal(DRAFT_THEME_PREVIEWS.length, 12);
  assert.equal(new Set(DRAFT_THEME_PREVIEWS.map((theme) => theme.id)).size, 12);
  assert.ok(Object.isFrozen(DRAFT_THEME_PREVIEWS));
  for (const theme of DRAFT_THEME_PREVIEWS) {
    assert.ok(Object.isFrozen(theme));
    assert.ok(Object.isFrozen(theme.palette));
    assert.deepEqual(validatePreviewPalette(theme.palette), theme.palette);
  }
});

test("rejects missing, unsupported and unsafe CSS roles", () => {
  for (const input of [null, [], {}, { ...valid, extra: "#ffffff" }, { ...valid, accent: "url(https://example.com)" }, { ...valid, text: "#fff" }, { ...valid, text: "#ffffff80" }, { ...valid, accent: 42 }]) {
    assert.equal(validatePreviewPalette(input), null);
    assert.equal(previewPaletteVariables(input), null);
  }
});

test("rejects unreadable text, muted labels and button foregrounds", () => {
  for (const patch of [{ text: valid.surface }, { muted: valid.background }, { accent: valid.surface }, { onAccent: valid.accent }]) {
    assert.equal(validatePreviewPalette({ ...valid, ...patch }), null);
  }
});

test("exports only isolated preview variables and normalizes hex case without mutation", () => {
  const input = { ...valid, text: "#F4F4F5" };
  const result = previewPaletteVariables(input);
  assert.equal(input.text, "#F4F4F5");
  assert.equal(result["--cosmetic-preview-text"], "#f4f4f5");
  assert.equal(Object.keys(result).length, 6);
  assert.ok(Object.keys(result).every((key) => key.startsWith("--cosmetic-preview-")));
  assert.ok(Object.isFrozen(result));
});
