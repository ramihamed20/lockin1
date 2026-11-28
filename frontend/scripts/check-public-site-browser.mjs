import assert from "node:assert/strict";
import { chromium, devices, firefox, webkit } from "@playwright/test";

const base = process.env.LOCKIN_PUBLIC_SITE_TEST_URL;
if (!base) throw new Error("Set LOCKIN_PUBLIC_SITE_TEST_URL to the candidate Nginx origin.");
const auth = process.env.LOCKIN_PUBLIC_SITE_TEST_USER
  ? { username: process.env.LOCKIN_PUBLIC_SITE_TEST_USER, password: process.env.LOCKIN_PUBLIC_SITE_TEST_PASSWORD || "" }
  : undefined;
const configs = [
  { engine: chromium, device: "Desktop Chrome" },
  { engine: chromium, device: "Pixel 7" },
  { engine: firefox, device: "Desktop Firefox" },
  { engine: webkit, device: "iPhone 13" },
  { engine: webkit, device: "iPad Pro 11" },
];
const routes = [
  "/", "/features/", "/pricing/", "/how-it-works/", "/dentistry/", "/medicine/",
  "/universities/", "/study-tools/", "/faq/", "/updates/", "/about/", "/contact/", "/card/"
];
const cases = routes.flatMap((route) => [route, route === "/" ? "/en/" : "/en" + route]);

for (const { engine, device } of configs) {
  if (process.env.LOCKIN_PUBLIC_SITE_TEST_BROWSER && engine.name() !== process.env.LOCKIN_PUBLIC_SITE_TEST_BROWSER) continue;
  const executablePath = engine === chromium ? process.env.LOCKIN_PUBLIC_SITE_CHROMIUM : undefined;
  const browser = await engine.launch({
    executablePath,
    ...(engine === chromium && process.env.LOCKIN_PUBLIC_SITE_TEST_LOCAL_TLS === "1"
      ? { args: ["--ignore-certificate-errors"] }
      : {})
  });
  try {
    const context = await browser.newContext({
      ...devices[device], baseURL: base, javaScriptEnabled: false,
      ignoreHTTPSErrors: process.env.LOCKIN_PUBLIC_SITE_TEST_LOCAL_TLS === "1", httpCredentials: auth,
      colorScheme: device === "Desktop Chrome" ? "light" : "dark"
    });
    const page = await context.newPage();
    for (const route of cases) {
      const response = await page.goto(route);
      assert.equal(response?.status(), 200, `${device} ${route}`);
      assert.equal(await page.locator("h1").count(), 1, route);
      assert.equal(await page.locator("html").getAttribute("dir"), route.startsWith("/en/") ? "ltr" : "rtl", route);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${device} overflow on ${route}`);
      if (route === "/" || route === "/en/") {
        const image = page.locator(".product-shot img");
        assert.ok(await image.evaluate((element) => element.complete && element.naturalWidth > 0));
        assert.ok(await page.locator('nav a[href$="/pricing/"]').count());
      }
    }
    assert.equal((await page.goto("/study-tools/unknown-public-tool/"))?.status(), 404);
    assert.equal((await page.goto("/en/study-tools/translation/"))?.status(), 200);
    await context.close();

    const interactive = await browser.newContext({
      ...devices[device], baseURL: base, reducedMotion: "reduce",
      ignoreHTTPSErrors: process.env.LOCKIN_PUBLIC_SITE_TEST_LOCAL_TLS === "1", httpCredentials: auth
    });
    const animation = await interactive.newPage();
    await animation.goto("/en/card/");
    await animation.getByRole("button", { name: /Play showcase|Play tour/ }).click();
    await animation.getByRole("button", { name: /Pause showcase|Stop tour/ }).waitFor();
    await animation.waitForFunction(() => (document.querySelector(".deck") || document.scrollingElement).scrollTop > 0, null, { timeout: 12500 });
    await animation.getByRole("button", { name: /Pause showcase|Stop tour/ }).click();
    await animation.getByRole("button", { name: /Play showcase|Play tour/ }).waitFor();

    const app = await interactive.newPage();
    await app.goto("/?source=legacy#/terms");
    await app.waitForURL(/\/index\.html\?source=legacy#\/terms$/);
    if (engine === chromium) {
      await app.evaluate(async () => {
        await navigator.serviceWorker.register("/service-worker.js");
        await navigator.serviceWorker.ready;
      });
      const offline = await interactive.newPage();
      await interactive.setOffline(true);
      assert.equal((await offline.goto("/#/terms"))?.status(), 200);
      assert.equal(await offline.locator("#root").count(), 1);
      assert.equal((await offline.goto("/card/"))?.status(), 200);
      await interactive.setOffline(false);
      await offline.goto("/");
      assert.equal(await offline.locator("main h1").count(), 1);
    }
    await interactive.close();
    console.log(`${device} (${engine.name()}): ${cases.length + 2} server-rendered routes, card playback, legacy hash link passed`);
  } finally {
    await browser.close();
  }
}
