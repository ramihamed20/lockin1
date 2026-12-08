import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio } from "../src/lib/cosmetics/themePreview.js";
import { EXTRA_KINDS, EXTRA_PRESETS, resolveExtra, initialExtraSelection } from "../src/lib/cosmetics/extraPresets.js";
test("29 unique fixed previews have readable colours and labels", () => {
  const ids = new Set();
  for (const kind of EXTRA_KINDS) for (const item of EXTRA_PRESETS[kind]) {
    assert.ok(!ids.has(item.id)); ids.add(item.id);
    assert.equal(item.kind, kind);
    assert.ok(item.ar && item.en && Object.isFrozen(item));
    assert.ok(contrastRatio(item.accent, item.base) >= 3);
    assert.ok(contrastRatio("#ffffff", item.base) >= 4.5);
    assert.equal(resolveExtra(kind, item.id), item);
  }
  assert.equal(ids.size, 29);
});
test("unknown ids cannot choose arbitrary assets; reset is independent", () => {
  assert.equal(resolveExtra("__proto__", "x"), null);
  assert.equal(resolveExtra("companion", "https://invalid.test/x").id, "boy");
  const draft = initialExtraSelection(); draft.companion = "girl";
  assert.equal(initialExtraSelection().companion, "boy");
});
