#!/usr/bin/env node
/**
 * Reproducible multi-browser, multi-trial Motion 5 benchmark & visual capture harness.
 *
 * Measures cold load, warm route navigation, steady-state continuous motion
 * (rapid HubTabs & navigation reversals), and idle stability across pinned
 * Chromium, Firefox, and WebKit engines.
 *
 * Usage:
 *   node scripts/benchmark-motion.mjs --tag=baseline --trials=5 --url=http://127.0.0.1:4173 --out=/tmp/motion-bench
 *   node scripts/benchmark-motion.mjs --tag=final --trials=5 --record --out=/tmp/motion-bench
 */
import { chromium, firefox, webkit } from "@playwright/test";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir } from "node:os";
import { join } from "node:path";

function parseArgs(argv) {
  const args = {
    tag: process.env.BENCH_TAG || "run",
    trials: Number(process.env.BENCH_TRIALS || 5),
    url: process.env.BASE_URL || "http://127.0.0.1:4173",
    out: process.env.BENCH_OUT || join(tmpdir(), "lockin-motion-bench"),
    browsers: (process.env.BENCH_BROWSERS || "chromium,firefox,webkit").split(",").map((s) => s.trim()).filter(Boolean),
    record: false
  };
  for (const raw of argv) {
    if (raw === "--record") args.record = true;
    else if (raw.startsWith("--tag=")) args.tag = raw.slice(6);
    else if (raw.startsWith("--trials=")) args.trials = Math.max(1, Number(raw.slice(9)) || 5);
    else if (raw.startsWith("--url=")) args.url = raw.slice(6);
    else if (raw.startsWith("--out=")) args.out = raw.slice(6);
    else if (raw.startsWith("--browsers=")) args.browsers = raw.slice(11).split(",").map((s) => s.trim()).filter(Boolean);
  }
  return args;
}

function getGitSha() {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

async function mockApi(page, locale = "en") {
  await page.addInitScript((lang) => {
    try {
      localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      localStorage.setItem("lock-in.locale", lang);
      // Deliberately plant a legacy preference to verify Full Motion cannot be downgraded.
      localStorage.setItem("lockin.motion.preference.v1", "light");
    } catch {
      // Ignore restricted storage contexts.
    }
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      return route.fulfill({
        json: {
          user: {
            id: "motion-bench",
            email: "motion@example.test",
            full_name: locale === "ar" ? "طالب لوك إن" : "Motion Student",
            preferred_language: locale,
            status: "active",
            is_email_verified: true,
            roles: ["student"],
            date_joined: "2026-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/operations/session") {
      return route.fulfill({ status: 403, json: {} });
    }
    if (pathname === "/api/v1/subscriptions/current") {
      return route.fulfill({
        json: {
          subscription: {
            id: "sub-bench",
            status: "active",
            plan_id: "plan-bench",
            access_allowed: true,
            expires_at: "2999-01-01T00:00:00Z",
            current_period_ends_at: "2999-01-01T00:00:00Z"
          }
        }
      });
    }
    if (pathname === "/api/v1/catalog/materials") {
      return route.fulfill({
        json: {
          count: 2,
          results: [
            { slug: "anatomy-101", title: "Human Anatomy", sheets: [{ slug: "upper-limb", title: "Upper Limb", number: 1, pageCount: 6 }] },
            { slug: "physiology-101", title: "Physiology", sheets: [{ slug: "cardiac-cycle", title: "Cardiac Cycle", number: 1, pageCount: 8 }] }
          ]
        }
      });
    }
    return route.fulfill({ json: { count: 0, results: [] } });
  });
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return Number(sorted[idx].toFixed(2));
}

function summarizeDeltas(rawDeltas) {
  const deltas = rawDeltas.filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b);
  if (!deltas.length) {
    return { frames: 0, p50: 0, p95: 0, p99: 0, max: 0, pctOver1_5x: 0, pctOver2x: 0, stallsOver50ms: 0 };
  }
  const over25 = deltas.filter((d) => d > 25).length;
  const over33 = deltas.filter((d) => d > 33.4).length;
  const over50 = deltas.filter((d) => d > 50).length;
  return {
    frames: deltas.length,
    p50: quantile(deltas, 0.5),
    p95: quantile(deltas, 0.95),
    p99: quantile(deltas, 0.99),
    max: Number(deltas[deltas.length - 1].toFixed(2)),
    pctOver1_5x: Number(((over25 / deltas.length) * 100).toFixed(1)),
    pctOver2x: Number(((over33 / deltas.length) * 100).toFixed(1)),
    stallsOver50ms: over50
  };
}

function statSummary(values) {
  const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!valid.length) return { median: null, q1: null, q3: null, iqr: null, min: null, max: null };
  const median = quantile(valid, 0.5);
  const q1 = quantile(valid, 0.25);
  const q3 = quantile(valid, 0.75);
  return {
    median,
    q1,
    q3,
    iqr: Number((q3 - q1).toFixed(2)),
    min: Number(valid[0].toFixed(2)),
    max: Number(valid[valid.length - 1].toFixed(2))
  };
}

async function runSingleTrial(browser, scenario, baseURL, captureOpts = null) {
  const contextOptions = {
    viewport: scenario.viewport,
    serviceWorkers: "block"
  };
  if (captureOpts?.videoDir) {
    contextOptions.recordVideo = { dir: captureOpts.videoDir, size: scenario.viewport };
  }
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await mockApi(page, scenario.locale);

  // Phase 1: Cold load (kept strictly separate from warm/steady phases)
  const coldStart = performance.now();
  await page.goto(`${baseURL}/#/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main-content", { timeout: 15000 });
  const coldLoadMs = Number((performance.now() - coldStart).toFixed(1));
  await page.waitForTimeout(350);

  const motionAttr = await page.getAttribute("html", "data-lockin-motion");
  const dirAttr = await page.getAttribute("html", "dir");
  const hasViewTransition = await page.evaluate(() => typeof document.startViewTransition === "function");

  await page.evaluate(() => {
    window.__m52 = {
      cls: null,
      longTasks: null,
      longTaskTotalMs: null,
      phase: "idle",
      phases: { warmNav: [], steadyMove: [], idle: [] },
      running: true
    };
    try {
      window.__m52.cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__m52.cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: false });
    } catch {
      window.__m52.cls = null;
    }
    try {
      window.__m52.longTasks = 0;
      window.__m52.longTaskTotalMs = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__m52.longTasks += 1;
          window.__m52.longTaskTotalMs += entry.duration;
        }
      }).observe({ type: "longtask", buffered: false });
    } catch {
      window.__m52.longTasks = null;
      window.__m52.longTaskTotalMs = null;
    }
    let last = performance.now();
    const tick = (now) => {
      const dt = now - last;
      last = now;
      const bucket = window.__m52.phases[window.__m52.phase];
      if (bucket) bucket.push(dt);
      if (window.__m52.running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // Phase 2: Warm navigation across main student routes + back navigation
  await page.evaluate(() => { window.__m52.phase = "warmNav"; });
  for (const route of ["/#/materials", "/#/questions", "/#/review", "/#/progress", "/#/settings?section=appearance"]) {
    await page.goto(`${baseURL}${route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(260);
  }
  await page.goBack();
  await page.waitForTimeout(260);

  // Phase 3: Steady movement — rapid HubTabs switching & mid-flight reversals
  await page.evaluate(() => { window.__m52.phase = "steadyMove"; });
  const tabs = page.locator(".hub-tabs a, .hub-tabs button");
  const tabCount = await tabs.count();
  const filmstripPaths = [];
  if (tabCount >= 2) {
    for (let i = 0; i < 6; i += 1) {
      await tabs.nth((i + 1) % tabCount).click().catch(() => {});
      if (captureOpts?.filmstripDir && i < 3) {
        await page.waitForTimeout(35);
        const framePath = join(captureOpts.filmstripDir, `${scenario.name}-step-${i + 1}.png`);
        await page.screenshot({ path: framePath, fullPage: false });
        filmstripPaths.push(framePath);
        await page.waitForTimeout(60);
      } else {
        await page.waitForTimeout(95);
      }
    }
    await page.waitForTimeout(280);
  } else {
    await page.waitForTimeout(500);
  }

  if (captureOpts?.screenshotPath) {
    await page.screenshot({ path: captureOpts.screenshotPath, fullPage: false });
  }

  // Phase 4: Idle stability check (zero lingering gliders/exit states/background churn)
  await page.evaluate(() => { window.__m52.phase = "idle"; });
  await page.waitForTimeout(350);

  const raw = await page.evaluate(() => {
    window.__m52.running = false;
    const activeAnimations = typeof document.getAnimations === "function"
      ? document.getAnimations().filter((a) => a.playState === "running").length
      : null;
    return {
      warmNav: window.__m52.phases.warmNav.slice(1),
      steadyMove: window.__m52.phases.steadyMove.slice(1),
      idle: window.__m52.phases.idle.slice(1),
      cls: window.__m52.cls === null ? null : Number(window.__m52.cls.toFixed(4)),
      longTasks: window.__m52.longTasks,
      longTaskTotalMs: window.__m52.longTaskTotalMs === null ? null : Number(window.__m52.longTaskTotalMs.toFixed(1)),
      leakedGliders: document.querySelectorAll(".ix-glider").length,
      leakedClosing: document.querySelectorAll(".is-closing, [data-exiting]").length,
      activeAnimationsAtIdle: activeAnimations
    };
  });

  // Verify live OS reduced-motion accessibility switching (allow async MQL delivery)
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(
    () => document.documentElement.getAttribute("data-lockin-motion") === "reduced",
    null,
    { timeout: 1000 }
  ).catch(() => {});
  const reducedAttr = await page.getAttribute("html", "data-lockin-motion");

  let videoPath = null;
  const video = page.video();
  await context.close();
  if (video) {
    try {
      videoPath = await video.path();
    } catch {
      videoPath = null;
    }
  }

  return {
    coldLoadMs,
    motionAttr,
    reducedAttr,
    dirAttr,
    hasViewTransition,
    pageErrors,
    warmNav: summarizeDeltas(raw.warmNav),
    steadyMove: summarizeDeltas(raw.steadyMove),
    idle: summarizeDeltas(raw.idle),
    cls: raw.cls,
    longTasks: raw.longTasks,
    longTaskTotalMs: raw.longTaskTotalMs,
    leakedGliders: raw.leakedGliders,
    leakedClosing: raw.leakedClosing,
    activeAnimationsAtIdle: raw.activeAnimationsAtIdle,
    videoPath,
    filmstripPaths
  };
}

function aggregate(trialsList) {
  return {
    trials: trialsList.length,
    coldLoadMs: statSummary(trialsList.map((t) => t.coldLoadMs)),
    warmNavP50: statSummary(trialsList.map((t) => t.warmNav.p50)),
    warmNavP95: statSummary(trialsList.map((t) => t.warmNav.p95)),
    warmNavStallsTotal: trialsList.reduce((sum, t) => sum + t.warmNav.stallsOver50ms, 0),
    steadyMoveP50: statSummary(trialsList.map((t) => t.steadyMove.p50)),
    steadyMoveP95: statSummary(trialsList.map((t) => t.steadyMove.p95)),
    steadyMoveP99: statSummary(trialsList.map((t) => t.steadyMove.p99)),
    steadyMovePctOver1_5x: statSummary(trialsList.map((t) => t.steadyMove.pctOver1_5x)),
    steadyMoveStallsTotal: trialsList.reduce((sum, t) => sum + t.steadyMove.stallsOver50ms, 0),
    idleP50: statSummary(trialsList.map((t) => t.idle.p50)),
    idleStallsTotal: trialsList.reduce((sum, t) => sum + t.idle.stallsOver50ms, 0),
    clsMax: trialsList.every((t) => t.cls === null) ? null : Math.max(...trialsList.map((t) => t.cls ?? 0)),
    longTasks: statSummary(trialsList.map((t) => t.longTasks)),
    longTaskTotalMs: statSummary(trialsList.map((t) => t.longTaskTotalMs)),
    pageErrorsTotal: trialsList.reduce((sum, t) => sum + t.pageErrors.length, 0),
    leakedGlidersMax: Math.max(...trialsList.map((t) => t.leakedGliders)),
    leakedClosingMax: Math.max(...trialsList.map((t) => t.leakedClosing)),
    activeAnimationsAtIdleMax: trialsList.every((t) => t.activeAnimationsAtIdle === null)
      ? null
      : Math.max(...trialsList.map((t) => t.activeAnimationsAtIdle ?? 0)),
    motionAttr: trialsList[0]?.motionAttr,
    reducedAttr: trialsList[0]?.reducedAttr,
    dirAttr: trialsList[0]?.dirAttr,
    hasViewTransition: trialsList[0]?.hasViewTransition
  };
}

const ALL_SCENARIOS = [
  { name: "chromium-desktop-ltr", browser: "chromium", engine: chromium, viewport: { width: 1440, height: 900 }, locale: "en" },
  { name: "chromium-desktop-rtl", browser: "chromium", engine: chromium, viewport: { width: 1440, height: 900 }, locale: "ar" },
  { name: "chromium-mobile-rtl", browser: "chromium", engine: chromium, viewport: { width: 390, height: 844 }, locale: "ar" },
  { name: "chromium-ipad-ltr", browser: "chromium", engine: chromium, viewport: { width: 1024, height: 768 }, locale: "en" },
  { name: "firefox-desktop-ltr", browser: "firefox", engine: firefox, viewport: { width: 1280, height: 860 }, locale: "en" },
  { name: "webkit-desktop-ltr", browser: "webkit", engine: webkit, viewport: { width: 1280, height: 860 }, locale: "en" }
];

const args = parseArgs(process.argv.slice(2));
mkdirSync(args.out, { recursive: true });
const videoDir = args.record ? join(args.out, `${args.tag}-videos`) : null;
const filmstripDir = args.record ? join(args.out, `${args.tag}-filmstrips`) : null;
if (videoDir) mkdirSync(videoDir, { recursive: true });
if (filmstripDir) mkdirSync(filmstripDir, { recursive: true });

const selectedScenarios = ALL_SCENARIOS.filter((s) => args.browsers.includes(s.browser));
const report = {
  tag: args.tag,
  gitSha: getGitSha(),
  timestamp: new Date().toISOString(),
  trials: args.trials,
  baseURL: args.url,
  environment: {
    node: process.version,
    platform: `${platform()} ${release()}`,
    cpuCount: cpus().length
  },
  results: []
};

for (const sc of selectedScenarios) {
  const browser = await sc.engine.launch({ headless: true });
  try {
    const version = browser.version();
    const runs = [];
    for (let i = 0; i < args.trials; i += 1) {
      const captureOpts = i === 0
        ? {
            screenshotPath: join(args.out, `${args.tag}-${sc.name}.png`),
            videoDir,
            filmstripDir
          }
        : null;
      runs.push(await runSingleTrial(browser, sc, args.url, captureOpts));
    }
    report.results.push({
      scenario: sc.name,
      browser: sc.browser,
      browserVersion: version,
      viewport: sc.viewport,
      locale: sc.locale,
      summary: aggregate(runs),
      rawTrials: runs
    });
  } catch (error) {
    report.results.push({
      scenario: sc.name,
      browser: sc.browser,
      error: String(error?.message || error)
    });
  } finally {
    await browser.close();
  }
}

const outPath = join(args.out, `${args.tag}.json`);
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  tag: report.tag,
  gitSha: report.gitSha,
  outPath,
  results: report.results.map((r) => ({
    scenario: r.scenario,
    browserVersion: r.browserVersion,
    coldLoadMedianMs: r.summary?.coldLoadMs?.median,
    warmP50: r.summary?.warmNavP50?.median,
    warmP95: r.summary?.warmNavP95?.median,
    warmStalls: r.summary?.warmNavStallsTotal,
    steadyP50: r.summary?.steadyMoveP50?.median,
    steadyP95: r.summary?.steadyMoveP95?.median,
    steadyP95IQR: r.summary?.steadyMoveP95?.iqr,
    steadyP99: r.summary?.steadyMoveP99?.median,
    steadyStalls: r.summary?.steadyMoveStallsTotal,
    idleP50: r.summary?.idleP50?.median,
    clsMax: r.summary?.clsMax,
    longTasksMedian: r.summary?.longTasks?.median,
    leakedGlidersMax: r.summary?.leakedGlidersMax,
    leakedClosingMax: r.summary?.leakedClosingMax,
    pageErrorsTotal: r.summary?.pageErrorsTotal,
    motionAttr: r.summary?.motionAttr,
    reducedAttr: r.summary?.reducedAttr,
    error: r.error
  }))
}, null, 2));
