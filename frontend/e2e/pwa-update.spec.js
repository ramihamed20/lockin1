import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";
import { WHATS_NEW } from "../src/lib/whatsNew.js";

/**
 * A new deployment reaches an open app through the real service worker.
 *
 * The first load installs the built worker. A "deployment" is then simulated
 * by serving a byte-different `/service-worker.js`, which is exactly what the
 * browser compares when it checks for an update.
 */

const SETTINGS = "/#/settings?section=updates";

/** What the server publishes for the deployment that is simulated below. */
const NEXT_RELEASE = {
  id: "9.9.9",
  version: "9.9.9",
  date: "2026-12-01",
  summary: { en: "Faster sheets and a calmer reader.", ar: "شيتات أسرع وقارئ أهدأ." },
  items: [{ icon: "sparkles", title: { en: "Calmer reader", ar: "قارئ أهدأ" }, body: { en: "The reader opens faster.", ar: "يفتح القارئ أسرع." } }]
};

async function prepare(page) {
  await page.addInitScript(() => {
    window.e2eWorkerStates = [];
    navigator.serviceWorker.ready.then((registration) => {
      const record = (event, worker) => window.e2eWorkerStates.push({ event, time: Date.now(), state: worker?.state, active: registration.active?.state, waiting: registration.waiting?.state, installing: registration.installing?.state });
      record("ready", registration.active);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        record("updatefound", worker);
        worker?.addEventListener("statechange", () => record("statechange", worker));
      });
    });
    try {
      window.localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      const loads = Number(window.sessionStorage.getItem("e2e-loads") || "0") + 1;
      window.sessionStorage.setItem("e2e-loads", String(loads));
    } catch { /* private mode */ }
  });
  await mockStudentApi(page);
}

async function openControlled(page) {
  await page.goto(`${edge.origin}${SETTINGS}`);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30_000 });
  await expect(page.getByTestId("app-version")).toHaveText(/^\d+\.\d+\.\d+$/);
}

async function discoverDeployment(page) {
  // An automatic check (triggered on startup or bringToFront) may already be
  // installing the newly deployed worker's precache. Give it full time to
  // settle instead of failing on Playwright's 5s default poll timeout.
  await expect.poll(
    () => page.locator(".app-updates-status").getAttribute("data-update-status"),
    { timeout: 30_000 }
  ).not.toBe("checking");
  const currentStatus = await page.locator(".app-updates-status").getAttribute("data-update-status");
  if (currentStatus !== "updateAvailable") {
    await page.locator("#settings-updates .settings-v2-action", { hasText: "Check for updates" }).evaluateAll((buttons) => {
      buttons.forEach((button) => button.click());
    });
  }
  await expect(page.locator(".app-updates-status")).toHaveAttribute("data-update-status", "updateAvailable", { timeout: 30_000 });
}

/**
 * A minimal edge in front of the built app. Playwright cannot route the
 * browser's own fetch of the worker script, so a "deployment" is made here:
 * after `deploy()`, `/service-worker.js` has new bytes. Headers follow
 * nginx/default.conf: the worker and HTML revalidate, hashed assets do not.
 */
async function startEdge(upstreamOrigin) {
  let suffix = "";
  let nextRelease = null;
  let cardDeployment = null;
  const workerRequests = [];
  // Serve each immutable fixture response once from the upstream. Window
  // loading and real worker precaching share it instead of flooding the same
  // local preview with duplicate fetches under parallel workers.
  const assets = new Map();
  function asset(url) {
    if (!assets.has(url)) {
      const pending = (async () => {
        const upstream = await fetch(new URL(url, upstreamOrigin));
        return { body: Buffer.from(await upstream.arrayBuffer()), status: upstream.status, type: upstream.headers.get("content-type") || "application/octet-stream" };
      })().catch((error) => {
        assets.delete(url);
        throw error;
      });
      assets.set(url, pending);
    }
    return assets.get(url);
  }
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url || "/", "http://edge.local");
    const requestedDeployment = suffix;
    if (pathname === "/service-worker.js") workerRequests.push({ startedAt: Date.now(), deployed: Boolean(requestedDeployment) });
    if (pathname === "/release-notes.json" && requestedDeployment) {
      response.writeHead(nextRelease ? 200 : 404, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(nextRelease));
      return;
    }
    try {
      const isCard = ["/home/", "/en/home/", "/service-worker.js"].includes(pathname);
      const newAsset = cardDeployment && pathname.startsWith(`/card/release/${cardDeployment.next}/`);
      const assetURL = newAsset ? request.url.replace(cardDeployment.next, cardDeployment.current) : request.url || "/";
      const upstream = await asset(newAsset && pathname.endsWith("/visuals/annotation.webp")
        ? assetURL.replace("/visuals/annotation.webp", "/visuals/checkpoint-tablet.webp")
        : assetURL);
      let body = upstream.body;
      if (cardDeployment && isCard) {
        body = Buffer.from(body.toString().replaceAll(cardDeployment.current, cardDeployment.next));
      }
      if (newAsset && pathname.endsWith(".css")) {
        body = Buffer.concat([body, Buffer.from("\nhtml { --card-e2e-release: next; }")]);
      }
      if (newAsset && pathname.endsWith(".js")) {
        body = Buffer.concat([body, Buffer.from('\ndocument.documentElement.dataset.cardE2eRelease = "next";')]);
      }
      if (pathname === "/service-worker.js" && requestedDeployment) body = Buffer.concat([body, Buffer.from(requestedDeployment)]);
      response.writeHead(upstream.status, {
        "content-type": upstream.type,
        "cache-control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"
      });
      response.end(body);
    } catch {
      response.writeHead(502);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    workerRequests,
    deployCard(current) {
      const next = current === "0123456789abcdef" ? "fedcba9876543210" : "0123456789abcdef";
      cardDeployment = { current, next };
      return next;
    },
    deploy({ notes = false, silent = false } = {}) {
      nextRelease = silent ? { ...WHATS_NEW, silentUpdate: true } : notes ? NEXT_RELEASE : null;
      suffix = `\n// next deployment ${Date.now()}\n`;
    },
    close: () => new Promise((resolve) => {
      server.close(() => resolve(undefined));
      // Workers in the second window can still hold a precache connection.
      // All page assertions have finished; release these test-only sockets so
      // shutdown cannot consume the next test's timeout.
      server.closeAllConnections();
    })
  };
}

/** @type {Awaited<ReturnType<typeof startEdge>>} */
let edge;

/** Data Offline Mode owns, which an update must leave alone. */
async function seedOfflineData(page) {
  await page.evaluate(async () => {
    const cache = await caches.open("lock-in-private-offline-v1-e2e-update");
    await cache.put("/offline-item", new Response("downloaded pdf"));
    window.localStorage.setItem("e2e-offline-marker", "kept");
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("e2e-update-db", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("items");
      request.onsuccess = () => {
        const tx = request.result.transaction("items", "readwrite");
        tx.objectStore("items").put("annotation", "page-1");
        tx.oncomplete = () => { request.result.close(); resolve(undefined); };
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  });
}

async function readOfflineData(page) {
  return page.evaluate(async () => {
    const cache = await caches.open("lock-in-private-offline-v1-e2e-update");
    const cached = await cache.match("/offline-item");
    const record = await new Promise((resolve) => {
      const request = indexedDB.open("e2e-update-db", 1);
      request.onsuccess = () => {
        const get = request.result.transaction("items").objectStore("items").get("page-1");
        get.onsuccess = () => { request.result.close(); resolve(get.result); };
        get.onerror = () => resolve(null);
      };
      request.onerror = () => resolve(null);
    });
    return {
      cache: cached ? await cached.text() : null,
      record,
      marker: window.localStorage.getItem("e2e-offline-marker")
    };
  });
}

test.describe("PWA updates", () => {
  // These integration cases install and precache real workers before testing
  // a deployment, sometimes in two windows. Allow both lifecycle phases.
  test.setTimeout(60_000);
  test.skip(({ browserName }) => browserName !== "chromium", "Runs on the Chromium project with its real service worker.");
  test.beforeEach(async ({ baseURL }) => { edge = await startEdge(new URL(baseURL || "http://127.0.0.1:4173").origin); });
  test.afterEach(async ({ context }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      const registrations = [];
      for (const page of context.pages()) {
        registrations.push(await page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return { controller: navigator.serviceWorker.controller?.state, active: registration?.active?.state, waiting: registration?.waiting?.state, installing: registration?.installing?.state, events: window.e2eWorkerStates };
        }).catch(() => ({ closed: true })));
      }
      await testInfo.attach("worker-lifecycle", { body: JSON.stringify({ requests: edge?.workerRequests, registrations }, null, 2), contentType: "application/json" });
    }
    await edge?.close();
  });

  test("Settings shows the build and reports the latest version", async ({ page }) => {
    await prepare(page);
    await openControlled(page);
    await expect(page.getByTestId("app-build")).not.toHaveText("");
    await page.getByRole("button", { name: "Check for updates" }).click();
    await expect(page.getByText("You're using the latest version")).toBeVisible();
    await expect(page.getByText("Last checked: Just now")).toBeVisible();
  });

  test("offline, a manual check asks for a connection instead of claiming the latest version", async ({ page, context }) => {
    await prepare(page);
    await openControlled(page);
    await context.setOffline(true);
    await page.getByRole("button", { name: "Check for updates" }).click();
    await expect(page.getByText("Unable to check while offline")).toBeVisible();
    await expect(page.getByText("Connect to the internet to check for updates.")).toBeVisible();
    await expect(page.getByText("You're using the latest version")).toHaveCount(0);
    await context.setOffline(false);
  });

  test("a new deployment is found, Later defers it, and Update now applies it with one reload", async ({ page, context }) => {
    await prepare(page);
    await openControlled(page);
    await seedOfflineData(page);
    edge.deploy();

    await discoverDeployment(page);
    const prompt = page.locator(".pwa-update-prompt");
    await expect(prompt).toContainText("New Lock-in update available");

    await prompt.getByRole("button", { name: "Later" }).click();
    await expect(prompt).toHaveCount(0);
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting))).toBe(true);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads"))).toBe("1");

    const reloaded = page.waitForEvent("load");
    await page.locator("#settings-updates").getByRole("button", { name: "Update now" }).click();
    await reloaded;
    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads")), "exactly one reload").toBe("2");
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting))).toBe(false);
    await expect(page.locator(".pwa-update-prompt")).toHaveCount(0);

    expect(await readOfflineData(page)).toEqual({ cache: "downloaded pdf", record: "annotation", marker: "kept" });
  });

  test("the update notification explains the release, and Settings explains it before updating", async ({ page }) => {
    await prepare(page);
    await openControlled(page);
    edge.deploy({ notes: true });

    await discoverDeployment(page);
    const prompt = page.locator(".pwa-update-prompt");
    await expect(prompt).toContainText("Lock-in 9.9.9 is available");
    await expect(prompt).toContainText("Faster sheets and a calmer reader.");
    await expect(page.locator(".app-updates-status")).toContainText("Lock-in 9.9.9 is available");

    // Settings: the explanation comes first; Later leaves everything as it was.
    await page.locator("#settings-updates").getByRole("button", { name: "Update now" }).click();
    const explainer = page.getByRole("dialog", { name: "Lock-in 9.9.9 is ready" });
    await expect(explainer).toContainText("Calmer reader");
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads"))).toBe("1");
    await explainer.getByRole("button", { name: "Later" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads"))).toBe("1");

    // Confirming applies the update with one reload.
    await page.locator("#settings-updates").getByRole("button", { name: "Update now" }).click();
    const reloaded = page.waitForEvent("load");
    await page.getByRole("dialog", { name: "Lock-in 9.9.9 is ready" }).getByRole("button", { name: "Update now" }).click();
    await reloaded;
    await expect(page.getByTestId("app-version")).toHaveText(/^\d+\.\d+\.\d+$/);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads")), "exactly one reload").toBe("2");
  });

  test("updating from the notification applies at once", async ({ page }) => {
    await prepare(page);
    await openControlled(page);
    edge.deploy({ notes: true });

    await discoverDeployment(page);
    const prompt = page.locator(".pwa-update-prompt");
    await expect(prompt).toContainText("Lock-in 9.9.9 is available");

    const reloaded = page.waitForEvent("load");
    await prompt.getByRole("button", { name: "Update now" }).click();
    await reloaded;
    await expect(page.getByTestId("app-version")).toHaveText(/^\d+\.\d+\.\d+$/);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads")), "exactly one reload").toBe("2");
  });

  test("a silent release waits for open tabs to close and leaves manual updates available", async ({ page, context }) => {
    await page.addInitScript((seenId) => {
      localStorage.setItem("lock-in.whats-new.e2e", "1");
      // This account has already read the currently installed announcement.
      localStorage.setItem("lock-in.whats-new.seen:viewport-student", seenId);
    }, WHATS_NEW.id);
    await prepare(page);
    await openControlled(page);
    await expect(page.getByRole("dialog", { name: "What's new" })).toHaveCount(0);

    edge.deploy({ silent: true });
    const releaseResponse = page.waitForResponse(response => response.url().endsWith("/release-notes.json"));
    await discoverDeployment(page);
    expect((await (await releaseResponse).json()).silentUpdate).toBe(true);
    await expect(page.locator(".pwa-update-prompt")).toHaveCount(0);
    await expect(page.locator("#settings-updates").getByRole("button", { name: "Update now" })).toBeVisible();
    expect(await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return { waiting: registration?.waiting?.state, loads: sessionStorage.getItem("e2e-loads") };
    })).toEqual({ waiting: "installed", loads: "1" });

    await page.close();
    const reopened = await context.newPage();
    await prepare(reopened);
    await openControlled(reopened);
    await expect.poll(() => reopened.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(registration?.waiting);
    })).toBe(false);
    await expect(reopened.locator(".pwa-update-prompt")).toHaveCount(0);
    await expect(reopened.getByRole("dialog", { name: "What's new" })).toHaveCount(0);
    await reopened.getByRole("button", { name: "What's new" }).click();
    await expect(reopened.getByRole("dialog", { name: "What's new" })).toBeVisible();
  });

  test("a check button held while an update arrives never applies it", async ({ page }) => {
    await prepare(page);
    await openControlled(page);
    await page.getByRole("button", { name: "Check for updates" }).focus();
    await page.keyboard.down("Space");
    edge.deploy();
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
    await expect(page.locator(".app-updates-status")).toHaveAttribute("data-update-status", "updateAvailable", { timeout: 30_000 });
    await page.keyboard.up("Space");
    await expect(page.locator(".app-updates-status")).toHaveAttribute("data-update-status", "updateAvailable");
    expect(await page.evaluate(() => sessionStorage.getItem("e2e-loads"))).toBe("1");
  });

  test("updating in one window never reloads another", async ({ page, context }) => {
    // Two windows and a real service worker can overlap a full navigation.
    // Allow the browser to settle, but never waive the one-reload assertion.
    test.setTimeout(90_000);
    await prepare(page);
    await openControlled(page);
    const other = await context.newPage();
    await prepare(other);
    await openControlled(other);
    // Establish the old deployment in both windows before publishing new
    // bytes. Otherwise an initial automatic update request can be coalesced
    // with the deliberate new-release check by Chromium's shared registration.
    await other.getByRole("button", { name: "Check for updates" }).click();
    await expect(other.locator(".app-updates-status")).toHaveAttribute("data-update-status", "upToDate", { timeout: 30_000 });
    await expect(page.locator(".app-updates-status")).not.toHaveAttribute("data-update-status", "checking", { timeout: 30_000 });
    // Opening the second Chromium tab puts the first in the background.
    // Playwright can still dispatch a click there without focusing it, but
    // Chromium may throttle its activation timers and cause a false failure.
    // A person must foreground the tab before clicking Update now. Keep the
    // other tab open so the multi-client lifecycle is still exercised.
    // Publish before foregrounding: the focus/visibility-triggered check must
    // request the new worker, rather than racing an old-deployment fetch.
    edge.deploy();
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");

    await discoverDeployment(page);
    // Make sure both the waiting worker and the release policy are resolved.
    // This fixture deliberately serves no release notes, so Update now must
    // apply directly rather than race a release-policy request.
    await expect(page.locator(".pwa-update-prompt")).toContainText("New Lock-in update available");
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state)).toBe("installed");
    // A service-worker takeover can navigate between event subscription and
    // Playwright's load notification under CI load. The actual contract is
    // exactly one app bootstrap in this window, not an incidental load event.
    await page.locator("#settings-updates").getByRole("button", { name: "Update now" }).click();
    await expect.poll(async () => {
      try {
        return await page.evaluate(() => sessionStorage.getItem("e2e-loads"));
      } catch (error) {
        // page.evaluate briefly loses its execution context while the worker
        // replaces this document. That is progress, not a failed assertion.
        if (/Execution context was destroyed|Cannot find context with specified id/i.test(String(error))) return null;
        throw error;
      }
    }, { timeout: 45_000 }).toBe("2");

    await expect(other.locator(".pwa-update-prompt")).toContainText("Lock-in was updated");
    expect(await other.evaluate(() => sessionStorage.getItem("e2e-loads")), "the other window kept its page").toBe("1");
  });
});


test("both Card editions work offline before their first visit and switch releases together", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const cardEdge = await startEdge(new URL(baseURL).origin);
  const context = await browser.newContext({ reducedMotion: "reduce" });
  try {
    const app = await context.newPage();
    // Install the real build without loading either Card or any detail image.
    await app.goto(cardEdge.origin + "/release-notes.json");
    await app.evaluate(() => navigator.serviceWorker.register("/service-worker.js").then(() => true));
    await app.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await seedOfflineData(app);

    const first = await context.newPage();
    const second = await context.newPage();
    const tokenOn = (page) => page.locator('meta[name="lock-in-card-release"]').getAttribute("content");
    const openCard = (page, route) => page.goto(cardEdge.origin + route);
    const assertAssets = async (page, token) => {
      const images = await page.locator('img[src*="/card/release/"]').evaluateAll(async (elements) => {
        const sources = elements.map((element) => element.src);
        await Promise.all(sources.map(async (source) => {
          const image = new Image();
          image.src = source;
          await image.decode();
        }));
        return sources;
      });
      expect(images.length).toBeGreaterThan(3);
      expect(images.every((source) => source.includes(`/card/release/${token}/`))).toBe(true);
      await expect(page.locator('link[rel="stylesheet"]')).toHaveAttribute("href", new RegExp(token));
      await expect(page.locator("script[src]")).toHaveAttribute("src", new RegExp(token));
    };

    await context.setOffline(true);
    await openCard(first, "/home/");
    const current = await tokenOn(first);
    expect(current).toMatch(/^[a-f0-9]{16}$/);
    await expect(first.locator(".feature-details")).toHaveCount(9);
    await first.locator("#pomodoro summary").click();
    await expect(first.locator("#pomodoro details")).toHaveAttribute("open", "");
    await assertAssets(first, current);
    const annotationSrc = (page) => page.locator('img[src$="/visuals/annotation.webp"]').getAttribute("src");
    const widthOf = async (page) => page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalWidth;
    }, await annotationSrc(page));
    const annotationWidth = await widthOf(first);
    await openCard(second, "/en/home/#reader");
    expect(await tokenOn(second)).toBe(current);
    await expect(second.locator("#reader")).toHaveAttribute("data-current", "");
    await assertAssets(second, current);

    await context.setOffline(false);
    const next = cardEdge.deployCard(current);
    await app.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await expect.poll(() => app.evaluate(async () =>
      Boolean((await navigator.serviceWorker.getRegistration())?.waiting)), { timeout: 30_000 }).toBe(true);
    expect(await tokenOn(first)).toBe(current);
    await app.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(undefined), { once: true });
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      });
    });

    await context.setOffline(true);
    expect(await tokenOn(second)).toBe(current);
    const previousAsset = await second.locator('img[src*="/card/release/"]').first().getAttribute("src");
    expect(await second.evaluate(async (path) =>
      (await fetch(path, { cache: "reload" })).ok, previousAsset)).toBe(true);
    for (const [page, route] of [[first, "/home/"], [second, "/en/home/"]]) {
      await openCard(page, route);
      expect(await tokenOn(page)).toBe(next);
      await assertAssets(page, next);
      await expect(page.locator("html")).toHaveAttribute("data-card-e2e-release", "next");
      await expect(page.locator("html")).toHaveCSS("--card-e2e-release", "next");
    }
    expect(await widthOf(first)).not.toBe(annotationWidth);
    expect(await readOfflineData(app)).toEqual({
      cache: "downloaded pdf", record: "annotation", marker: "kept"
    });
    await context.setOffline(false);
    await openCard(first, "/home/?src=qr");
    expect(await tokenOn(first)).toBe(next);
  } finally {
    await context.close();
    await cardEdge.close();
  }
});
