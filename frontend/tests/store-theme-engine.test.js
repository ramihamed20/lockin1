import test from "node:test";
import assert from "node:assert/strict";
import {
  FREE_THEME_CATALOG,
  STORE_THEME_CATALOG,
  STORE_THEME_PRICE,
  deriveThemeCssVars,
  readAccountThemeCache,
  writeAccountThemeCache,
  clearActiveAccountThemePointer
} from "../src/lib/themes/storeThemeEngine.js";

test("Store 1.0 catalog defines exactly 15 purchasable themes at 750 Lock Coin and 4 free themes", () => {
  assert.equal(STORE_THEME_PRICE, 750);
  assert.equal(STORE_THEME_CATALOG.length, 15);
  assert.equal(FREE_THEME_CATALOG.length, 4);

  const codes = new Set(STORE_THEME_CATALOG.map((item) => item.code));
  assert.equal(codes.size, 15);

  for (const theme of STORE_THEME_CATALOG) {
    assert.equal(theme.price_coins, 750);
    assert.ok(theme.title_en.length > 0);
    assert.equal(theme.title_ar, theme.title_en);
    assert.ok(["dark", "light"].includes(theme.color_scheme));
    const vars = deriveThemeCssVars(theme.palette, theme.color_scheme);
    for (const token of ["--bg", "--surface", "--surface-2", "--border", "--text", "--muted", "--accent", "--on-accent"]) {
      assert.ok(vars[token], `Missing CSS token ${token} for ${theme.code}`);
    }
  }
});

test("Account-scoped theme cache isolates accounts and clears pointer on sign-out", () => {
  const storage = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key)
    }
  };

  writeAccountThemeCache("user-a", {
    activeTheme: { source: "store", code: "midnight" },
    ownedThemeCodes: ["midnight", "sandstone"]
  });
  writeAccountThemeCache("user-b", {
    activeTheme: { source: "builtin", code: "day" },
    ownedThemeCodes: []
  });

  assert.equal(readAccountThemeCache("user-a")?.activeTheme?.code, "midnight");
  assert.equal(readAccountThemeCache("user-b")?.activeTheme?.code, "day");

  clearActiveAccountThemePointer();
  assert.equal(storage.get("lock-in.theme.active-account"), undefined);
  delete globalThis.window;
});
