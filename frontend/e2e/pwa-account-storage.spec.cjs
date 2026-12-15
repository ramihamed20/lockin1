const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

// Serve only these fixtures. IndexedDB and Cache Storage belong to the real browser.
test("push ownership and private asset policy survive an account switch", async ({ page, context }) => {
  await context.route("**/*", (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!name) return route.fulfill({ contentType: "text/html", body: "<title>Isolated test</title>" });
    if (["pushStorage.js", "pushMessage.js", "cachePolicy.js"].includes(name)) {
      return route.fulfill({
        contentType: "text/javascript",
        body: fs.readFileSync(path.join(__dirname, "../src/pwa", name))
      });
    }
    if (name === "asset") return route.fulfill({ headers: { "Cache-Control": "private" }, body: "fixture" });
    return route.abort();
  });

  await page.goto("https://local.test/");
  const result = await page.evaluate(async () => {
    const { readPushBinding, writePushBinding, clearPushBinding } = await import("/pushStorage.js");
    const { notificationFromPush } = await import("/pushMessage.js");
    const { allowsRuntimeResponse } = await import("/cachePolicy.js");
    const message = {
      binding: "first", title: "Fixture", body: "private",
      id: crypto.randomUUID(), expires_at: new Date(Date.now() + 60000).toISOString()
    };
    await writePushBinding({ userId: "a", binding: "first" });
    const delivered = Boolean(notificationFromPush(message, await readPushBinding()));
    await writePushBinding({ userId: "b", binding: "second" });
    await clearPushBinding("a");
    const current = await readPushBinding();
    await clearPushBinding("b");
    const cache = await caches.open("temporary");
    await cache.put("/asset", await fetch("/asset"));
    const hit = await cache.match("/asset");
    return {
      delivered, owner: current.userId, staleNotice: notificationFromPush(message, current),
      afterLogout: await readPushBinding(), type: hit.type, shared: allowsRuntimeResponse(hit)
    };
  });
  expect(result).toEqual({
    delivered: true, owner: "b", staleNotice: null, afterLogout: null, type: "basic", shared: false
  });
});
