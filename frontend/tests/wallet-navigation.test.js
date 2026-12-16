import assert from "node:assert/strict";
import { test } from "node:test";
import { commerceNavigationItems, navItems, railExtraItems, bottomNavPaths } from "../src/lib/constants.js";

test("wallet-enabled navigation keeps Plans and My wallet as separate destinations", () => {
  const items = commerceNavigationItems(true);
  assert.deepEqual(items.map(item => item.path), ["/subscription", "/wallet"]);
  assert.equal(items[1].labelKey, "route.wallet");
  assert.notEqual(items[0].icon, items[1].icon);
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
