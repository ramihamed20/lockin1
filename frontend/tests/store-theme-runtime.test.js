import test from "node:test";
import assert from "node:assert/strict";
import { STORE_THEME_CATALOG } from "../src/lib/themes/storeThemeEngine.js";
import { applyStoreThemeToDocument } from "../src/lib/themes/storeThemeRuntime.js";

test("compact theme runtime preserves every legacy code-only palette", () => {
  for (const theme of STORE_THEME_CATALOG) {
    const values = new Map();
    const root = {
      dataset: {},
      style: {
        setProperty: (key, value) => values.set(key, value),
        removeProperty: (key) => values.delete(key)
      }
    };
    applyStoreThemeToDocument({ code: theme.code }, root);
    assert.equal(root.dataset.storeTheme, theme.code);
    assert.equal(root.dataset.theme, theme.color_scheme === "light" ? "day" : "night");
    assert.equal(values.get("--bg"), theme.palette.background);
    assert.equal(values.get("--accent"), theme.palette.accent);
    assert.equal(values.get("--text"), theme.palette.text);
  }
});
