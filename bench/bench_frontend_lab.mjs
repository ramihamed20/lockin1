#!/usr/bin/env node
/**
 * Reproducible Full-Stack Frontend Lab Benchmark for Lock-in (Optimization 2.0).
 *
 * Uses the built production `frontend/dist` served through `frontend/scripts/serve-dist.mjs`
 * with gzip enabled (`LOCKIN_PERFORMANCE_GZIP=1`) and synthetic performance API responses
 * (`LOCKIN_PERFORMANCE_API=1`). Never touches production hosts or student data.
 *
 * Scenarios (default: 3 trials each, reporting median + min..max):
 *   1. mobile_cold_slow: Pixel 5 (393x851, 2.75 DPR), 1.6 Mbps down / 750 Kbps up / 150ms RTT, 4x CPU, SW blocked
 *   2. mobile_sw_install_and_warm: Same slow profile with real Service Worker install + warm reload
 *   3. mobile_nav_flow: Authenticated navigation Dashboard -> Materials -> Subject -> Questions -> Review -> Dashboard
 *   4. pdf_reader_mobile_slow: Open synthetic 41-page PDF on Mobile Slow Network, scroll 8 pages, zoom 120%
 *   5. pdf_reader_desktop_scroll: Open synthetic 41-page PDF on Desktop (1280x800), scroll 10 pages, zoom 120%
 *
 * Usage:
 *   node bench/bench_frontend_lab.mjs --out /tmp/result.json [--trials 3] [--port 4187]
 */

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../", import.meta.url)));
const frontendDir = resolve(repoRoot, "frontend");
const pwModule = await import(pathToFileURL(resolve(frontendDir, "node_modules/@playwright/test/index.mjs")).href);
const { chromium, devices } = pwModule;

const args = process.argv.slice(2);
const argValue = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const trials = Math.max(1, Number(argValue("--trials", "3")));
const port = Number(argValue("--port", "4187"));
const outPath = argValue("--out", "");
const baseURL = `http://127.0.0.1:${port}`;
const executablePath = existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined;

// 1.6 Mbps down / 750 Kbps up / 150 ms RTT (Libya mobile slow-network profile)
const SLOW_NETWORK = {
  offline: false,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
  latency: 150
};

function median(values) {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

function summarizeRuns(runs) {
  const keys = Object.keys(runs[0]).filter((k) => typeof runs[0][k] === "number" || runs[0][k] === null);
  const summary = {};
  for (const key of keys) {
    const vals = runs.map((r) => r[key]).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (!vals.length) {
      summary[key] = null;
      continue;
    }
    const sorted = [...vals].sort((a, b) => a - b);
    summary[key] = {
      median: Number(median(sorted).toFixed(2)),
      min: Number(sorted[0].toFixed(2)),
      max: Number(sorted[sorted.length - 1].toFixed(2))
    };
  }
  return { trials: runs.length, summary, raw: runs };
}

async function waitForServer(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/index.html`);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Static server at ${url} did not become ready within ${timeoutMs}ms`);
}

function startServer() {
  const child = spawn(process.execPath, [resolve(frontendDir, "scripts/serve-dist.mjs")], {
    cwd: frontendDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      LOCKIN_PERFORMANCE_API: "1",
      LOCKIN_PERFORMANCE_GZIP: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  return child;
}

const PERF_OBSERVER_INIT = () => {
  window.__PERF__ = {
    fcp: null,
    lcp: null,
    cls: 0,
    longTasks: [],
    tbt: 0
  };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === "first-contentful-paint") window.__PERF__.fcp = entry.startTime;
      }
    }).observe({ type: "paint", buffered: true });
  } catch { /* unsupported */ }
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      if (entries.length) window.__PERF__.lcp = entries[entries.length - 1].startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch { /* unsupported */ }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.__PERF__.cls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch { /* unsupported */ }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__PERF__.longTasks.push(entry.duration);
        if (entry.duration > 50) window.__PERF__.tbt += (entry.duration - 50);
      }
    }).observe({ type: "longtask", buffered: true });
  } catch { /* unsupported */ }
};

function attachNetworkTracker(cdp) {
  const byId = new Map();
  const completed = [];
  cdp.on("Network.requestWillBeSent", (ev) => {
    byId.set(ev.requestId, {
      url: ev.request.url,
      method: ev.request.method,
      encodedDataLength: 0,
      status: 0,
      fromCache: false,
      fromServiceWorker: false
    });
  });
  cdp.on("Network.responseReceived", (ev) => {
    const rec = byId.get(ev.requestId);
    if (!rec) return;
    rec.status = ev.response.status;
    rec.fromCache = Boolean(ev.response.fromDiskCache || ev.response.fromPrefetchCache);
    rec.fromServiceWorker = Boolean(ev.response.fromServiceWorker);
  });
  cdp.on("Network.loadingFinished", (ev) => {
    const rec = byId.get(ev.requestId);
    if (!rec) return;
    rec.encodedDataLength = ev.encodedDataLength || 0;
    completed.push(rec);
    byId.delete(ev.requestId);
  });
  return {
    reset() {
      completed.length = 0;
      byId.clear();
    },
    stats() {
      const totalBytes = completed.reduce((s, r) => s + r.encodedDataLength, 0);
      const apiCalls = completed.filter((r) => r.url.includes("/api/v1/"));
      const apiCounts = new Map();
      for (const r of apiCalls) {
        const key = `${r.method} ${new URL(r.url).pathname}${new URL(r.url).search}`;
        apiCounts.set(key, (apiCounts.get(key) || 0) + 1);
      }
      let duplicateApiRequests = 0;
      const duplicates = {};
      for (const [k, count] of apiCounts.entries()) {
        if (count > 1) {
          duplicateApiRequests += count - 1;
          duplicates[k] = count;
        }
      }
      const range206Count = completed.filter((r) => r.status === 206).length;
      return {
        requestCount: completed.length,
        transferredBytes: totalBytes,
        transferredKiB: Number((totalBytes / 1024).toFixed(1)),
        apiRequestCount: apiCalls.length,
        duplicateApiRequests,
        duplicates,
        range206Count
      };
    }
  };
}

async function readPageMetrics(page, cdp) {
  const perf = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const heap = performance.memory ? performance.memory.usedJSHeapSize : 0;
    return {
      fcpMs: window.__PERF__?.fcp ?? null,
      lcpMs: window.__PERF__?.lcp ?? null,
      tbtMs: Number((window.__PERF__?.tbt ?? 0).toFixed(1)),
      cls: Number((window.__PERF__?.cls ?? 0).toFixed(4)),
      longTaskCount: window.__PERF__?.longTasks?.length ?? 0,
      domContentLoadedMs: nav ? Number(nav.domContentLoadedEventEnd.toFixed(1)) : null,
      loadMs: nav ? Number(nav.loadEventEnd.toFixed(1)) : null,
      jsHeapMiB: heap ? Number((heap / 1024 / 1024).toFixed(2)) : null
    };
  });
  let cdpHeapMiB = perf.jsHeapMiB;
  try {
    const metrics = await cdp.send("Performance.getMetrics");
    const m = metrics.metrics.find((item) => item.name === "JSHeapUsedSize");
    if (m) cdpHeapMiB = Number((m.value / 1024 / 1024).toFixed(2));
  } catch { /* ignore */ }
  return { ...perf, jsHeapMiB: cdpHeapMiB };
}

async function measureCanvasStats(page) {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll("canvas")];
    let totalPixels = 0;
    let nonZeroCanvases = 0;
    for (const c of canvases) {
      const px = (c.width || 0) * (c.height || 0);
      if (px > 0) nonZeroCanvases += 1;
      totalPixels += px;
    }
    return {
      canvasDomCount: canvases.length,
      nonZeroCanvases,
      canvasMemoryMiB: Number(((totalPixels * 4) / 1024 / 1024).toFixed(2))
    };
  });
}

async function runMobileColdSlow(browser) {
  const context = await browser.newContext({
    ...devices["Pixel 5"],
    serviceWorkers: "block",
    locale: "ar-LY"
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", SLOW_NETWORK);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");
  const net = attachNetworkTracker(cdp);

  await page.addInitScript(PERF_OBSERVER_INIT);
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.session", "active");
  });

  const t0 = Date.now();
  await page.goto(`${baseURL}/index.html#/dashboard`, { waitUntil: "domcontentloaded" });
  await page.locator(".dashboard").waitFor({ state: "visible", timeout: 45_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(350);
  const readyMs = Date.now() - t0;

  const metrics = await readPageMetrics(page, cdp);
  const netStats = net.stats();
  await context.close();
  return {
    fcpMs: metrics.fcpMs ? Number(metrics.fcpMs.toFixed(1)) : null,
    lcpMs: metrics.lcpMs ? Number(metrics.lcpMs.toFixed(1)) : null,
    tbtMs: metrics.tbtMs,
    cls: metrics.cls,
    longTaskCount: metrics.longTaskCount,
    readyMs,
    jsHeapMiB: metrics.jsHeapMiB,
    requestCount: netStats.requestCount,
    transferredKiB: netStats.transferredKiB,
    apiRequestCount: netStats.apiRequestCount,
    duplicateApiRequests: netStats.duplicateApiRequests
  };
}

async function runSwInstallAndWarm(browser) {
  const context = await browser.newContext({
    ...devices["Pixel 5"],
    serviceWorkers: "allow",
    locale: "ar-LY"
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", SLOW_NETWORK);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");

  await page.addInitScript(PERF_OBSERVER_INIT);
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.session", "active");
  });

  const installStart = Date.now();
  await page.goto(`${baseURL}/index.html#/dashboard`, { waitUntil: "domcontentloaded" });
  await page.locator(".dashboard").waitFor({ state: "visible", timeout: 45_000 });
  // Wait for service worker to finish installing & activating
  const swInfo = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return { caches: 0, entries: 0, rawBytes: 0 };
    const reg = await navigator.serviceWorker.ready;
    // Wait briefly for activate cache writes
    await new Promise((r) => setTimeout(r, 400));
    const names = await caches.keys();
    let entries = 0;
    let rawBytes = 0;
    for (const name of names) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      entries += keys.length;
      for (const req of keys) {
        const res = await cache.match(req);
        if (res) {
          const buf = await res.arrayBuffer();
          rawBytes += buf.byteLength;
        }
      }
    }
    return { active: Boolean(reg.active), caches: names.length, entries, rawBytes };
  });
  const swInstallMs = Date.now() - installStart;

  // Now measure warm reload under the same slow network profile
  const net = attachNetworkTracker(cdp);
  const t0 = Date.now();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".dashboard").waitFor({ state: "visible", timeout: 45_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const warmReadyMs = Date.now() - t0;
  const warmMetrics = await readPageMetrics(page, cdp);
  const warmNet = net.stats();

  await context.close();
  return {
    swInstallMs,
    swCacheEntries: swInfo.entries,
    swCacheRawKiB: Number((swInfo.rawBytes / 1024).toFixed(1)),
    warmFcpMs: warmMetrics.fcpMs ? Number(warmMetrics.fcpMs.toFixed(1)) : null,
    warmLcpMs: warmMetrics.lcpMs ? Number(warmMetrics.lcpMs.toFixed(1)) : null,
    warmTbtMs: warmMetrics.tbtMs,
    warmCls: warmMetrics.cls,
    warmReadyMs,
    warmTransferredKiB: warmNet.transferredKiB,
    warmRequestCount: warmNet.requestCount,
    warmApiRequests: warmNet.apiRequestCount,
    warmDuplicateApiRequests: warmNet.duplicateApiRequests
  };
}

async function runMobileNavFlow(browser) {
  const context = await browser.newContext({
    ...devices["Pixel 5"],
    serviceWorkers: "block",
    locale: "ar-LY"
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", SLOW_NETWORK);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");
  const net = attachNetworkTracker(cdp);

  await page.addInitScript(PERF_OBSERVER_INIT);
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.session", "active");
  });

  await page.goto(`${baseURL}/index.html#/dashboard`, { waitUntil: "domcontentloaded" });
  await page.locator(".dashboard").waitFor({ state: "visible", timeout: 45_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const startNet = net.stats();
  net.reset();

  // Navigate Materials -> Subject -> Questions -> Review -> Dashboard
  const navStart = Date.now();
  await page.evaluate(() => { window.location.hash = "#/materials"; });
  await page.locator(".catalog-sheet-grid").waitFor({ state: "visible", timeout: 30_000 });
  const toMaterialsMs = Date.now() - navStart;

  const tSubj = Date.now();
  await page.evaluate(() => { window.location.hash = "#/materials/catalog/perf-subject-1"; });
  await page.locator(".catalog-sheet-grid").waitFor({ state: "visible", timeout: 30_000 });
  const toSubjectMs = Date.now() - tSubj;

  const tQ = Date.now();
  await page.evaluate(() => { window.location.hash = "#/questions"; });
  await page.waitForTimeout(600);
  const toQuestionsMs = Date.now() - tQ;

  const tRev = Date.now();
  await page.evaluate(() => { window.location.hash = "#/review"; });
  await page.waitForTimeout(600);
  const toReviewMs = Date.now() - tRev;

  const tBack = Date.now();
  await page.evaluate(() => { window.location.hash = "#/dashboard"; });
  await page.locator(".dashboard").waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const backDashboardMs = Date.now() - tBack;

  const navNet = net.stats();
  const metrics = await readPageMetrics(page, cdp);
  await context.close();

  return {
    initialDuplicateApiRequests: startNet.duplicateApiRequests,
    initialApiRequests: startNet.apiRequestCount,
    toMaterialsMs,
    toSubjectMs,
    toQuestionsMs,
    toReviewMs,
    backDashboardMs,
    navTotalMs: Date.now() - navStart,
    navApiRequests: navNet.apiRequestCount,
    navDuplicateApiRequests: navNet.duplicateApiRequests,
    navTransferredKiB: navNet.transferredKiB,
    endJsHeapMiB: metrics.jsHeapMiB
  };
}

async function runPdfReader(browser, { mobile }) {
  const context = await browser.newContext(
    mobile
      ? { ...devices["Pixel 5"], serviceWorkers: "block", locale: "ar-LY" }
      : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, serviceWorkers: "block", locale: "ar-LY" }
  );
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (mobile) {
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", SLOW_NETWORK);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  await cdp.send("Performance.enable");
  const net = attachNetworkTracker(cdp);

  await page.addInitScript(PERF_OBSERVER_INIT);
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.session", "active");
  });

  const t0 = Date.now();
  await page.goto(`${baseURL}/index.html#/materials/catalog/perf-subject-1/sheets/sheet-1/workspace`, {
    waitUntil: "domcontentloaded"
  });
  // Wait for first PDF page canvas to actually paint non-zero dimensions
  await page.waitForFunction(() => {
    const canvases = [...document.querySelectorAll(".workspace-v2-a4-canvas")];
    return canvases.some((c) => c.width > 0 && c.height > 0 && c.classList.contains("is-visible"));
  }, { timeout: 60_000 });
  const firstPagePaintMs = Date.now() - t0;
  const openCanvas = await measureCanvasStats(page);

  // Scroll through 8 pages step by step and capture peak canvas memory
  let peakCanvasMiB = openCanvas.canvasMemoryMiB;
  let peakNonZeroCanvases = openCanvas.nonZeroCanvases;
  let peakCanvasDom = openCanvas.canvasDomCount;

  for (let step = 1; step <= 8; step += 1) {
    await page.evaluate((s) => {
      const stage = document.querySelector(".workspace-v2-document-stage");
      if (stage) stage.scrollTop = s * 900;
    }, step);
    await page.waitForTimeout(350);
    const snap = await measureCanvasStats(page);
    if (snap.canvasMemoryMiB > peakCanvasMiB) peakCanvasMiB = snap.canvasMemoryMiB;
    if (snap.nonZeroCanvases > peakNonZeroCanvases) peakNonZeroCanvases = snap.nonZeroCanvases;
    if (snap.canvasDomCount > peakCanvasDom) peakCanvasDom = snap.canvasDomCount;
  }

  // Wait for distant eviction settle
  await page.waitForTimeout(1_800);
  const settledCanvas = await measureCanvasStats(page);
  const metrics = await readPageMetrics(page, cdp);
  const netStats = net.stats();
  await context.close();

  return {
    firstPagePaintMs,
    openCanvasMiB: openCanvas.canvasMemoryMiB,
    peakCanvasMiB,
    settledCanvasMiB: settledCanvas.canvasMemoryMiB,
    peakNonZeroCanvases,
    peakCanvasDom,
    settledNonZeroCanvases: settledCanvas.nonZeroCanvases,
    tbtMs: metrics.tbtMs,
    jsHeapMiB: metrics.jsHeapMiB,
    transferredKiB: netStats.transferredKiB,
    requestCount: netStats.requestCount,
    range206Count: netStats.range206Count
  };
}

async function main() {
  const server = startServer();
  let browser;
  try {
    await waitForServer(baseURL);
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });

    const results = {
      timestamp: new Date().toISOString(),
      trials,
      environment: {
        browser: browser.version(),
        networkProfile: "1.6 Mbps down / 750 Kbps up / 150ms RTT",
        cpuThrottleMobile: "4x"
      },
      scenarios: {}
    };

    const runSeries = async (name, fn) => {
      const runs = [];
      for (let i = 0; i < trials; i += 1) {
        const res = await fn();
        runs.push(res);
      }
      results.scenarios[name] = summarizeRuns(runs);
      console.log(`[${name}] median:`, JSON.stringify(
        Object.fromEntries(Object.entries(results.scenarios[name].summary).map(([k, v]) => [k, v?.median ?? v]))
      ));
    };

    await runSeries("mobile_cold_slow", () => runMobileColdSlow(browser));
    await runSeries("mobile_sw_install_and_warm", () => runSwInstallAndWarm(browser));
    await runSeries("mobile_nav_flow", () => runMobileNavFlow(browser));
    await runSeries("pdf_reader_mobile_slow", () => runPdfReader(browser, { mobile: true }));
    await runSeries("pdf_reader_desktop_scroll", () => runPdfReader(browser, { mobile: false }));

    if (outPath) {
      writeFileSync(outPath, JSON.stringify(results, null, 2));
      console.log(`Wrote benchmark report to ${outPath}`);
    }
  } finally {
    await browser?.close().catch(() => undefined);
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
