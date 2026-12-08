import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio } from "../src/lib/cosmetics/themePreview.js";
import { DECORATION_KINDS, DECORATION_PRESETS, initialDecorationSelection, resolveDecoration } from "../src/lib/cosmetics/decorationPresets.js";

test("18 local decoration designs have unique ids, accessible text and complete names", () => {
  const ids = new Set();
  for (const kind of DECORATION_KINDS) {
    assert.equal(DECORATION_PRESETS[kind].length, 6);
    for (const item of DECORATION_PRESETS[kind]) {
      assert.equal(item.kind, kind);
      assert.ok(item.ar && item.en);
      assert.ok(!ids.has(item.id));
      ids.add(item.id);
      assert.ok(Object.isFrozen(item));
      assert.ok(contrastRatio("#ffffff", item.base) >= 4.5);
      assert.ok(contrastRatio(item.accent, item.base) >= 3);
      assert.equal(resolveDecoration(kind, item.id), item);
    }
  }
  assert.equal(ids.size, 18);
});

test("invalid ids and unknown categories never supply arbitrary styles", () => {
  assert.equal(resolveDecoration("__proto__", "x"), null);
  assert.equal(resolveDecoration("timer", "url(x)").id, "classic-timer");
  const draft = initialDecorationSelection();
  draft.frame = "other";
  assert.equal(initialDecorationSelection().frame, "gold-ring");
});
