import assert from "node:assert/strict";
import { test } from "node:test";
import { commerceNavigationItems, navItems, railExtraItems, bottomNavPaths } from "../src/lib/constants.js";

test("wallet-enabled navigation uses My wallet as the only finance destination", () => {
  const items = commerceNavigationItems(true);
  assert.deepEqual(items.map(item => item.path), ["/wallet"]);
  assert.equal(items[0].labelKey, "route.wallet");
});

test("wallet-disabled navigation retains Plans without a broken wallet link", () => {
  assert.deepEqual(commerceNavigationItems(false).map(item => item.path), ["/subscription"]);
  for (const items of [navItems, railExtraItems]) {
    const store = items.findIndex(item => item.path === "/store");
    assert.equal(items[store + 1].path, "/subscription");
    assert.equal(items.filter(item => item.path === "/wallet").length, 0);
  }
  assert.ok(!bottomNavPaths.includes("/wallet"));
});
