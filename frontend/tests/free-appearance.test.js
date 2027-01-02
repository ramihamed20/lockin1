import test from "node:test";
import assert from "node:assert/strict";
import { CUSTOM_APPEARANCE_CATALOG, freeAppearanceTheme } from "../src/lib/themes/appearanceCatalog.js";
import { STORE_THEME_CATALOG } from "../src/lib/themes/storeThemeEngine.js";
import { readAccountThemeCache, writeAccountThemeCache, readBootCachedTheme } from "../src/lib/themes/storeThemeState.js";
import { applyStoreThemeToDocument } from "../src/lib/themes/storeThemeRuntime.js";

test("all fifteen existing appearance designs are selectable without currency, ownership or a price", () => {
  assert.equal(CUSTOM_APPEARANCE_CATALOG.length, 15);
  for (const item of CUSTOM_APPEARANCE_CATALOG) {
    const theme = freeAppearanceTheme(item.code);
    assert.equal(theme.source, "appearance");
    assert.deepEqual(theme.palette, STORE_THEME_CATALOG.find(x => x.code === item.code).palette);
    for (const field of ["price_coins", "owned", "balance", "can_afford"]) assert.equal(field in theme, false);
  }
  assert.equal(freeAppearanceTheme("unknown"), null);
});

test("free appearance is persisted per account and restored without a payment API", () => {
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  }};
  try {
    const selected = freeAppearanceTheme("arctic");
    writeAccountThemeCache("a", { activeTheme: selected, pendingThemeCode: null });
    assert.equal(readAccountThemeCache("b"), null);
    const root = { dataset: {}, style: { setProperty() {}, removeProperty() {} } };
    assert.deepEqual(readBootCachedTheme(root), selected);
    applyStoreThemeToDocument(selected, root);
    assert.equal(root.dataset.theme, "day");
    assert.equal(root.dataset.storeTheme, "arctic");
    writeAccountThemeCache("a", { activeTheme: { source: "builtin", code: "night" } });
    assert.equal(readBootCachedTheme(root), null);
  } finally {
    delete globalThis.window;
  }
});
