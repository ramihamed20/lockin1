#!/usr/bin/env node
/**
 * Captures 18 high-res PNG screenshots + 2 interactive navigation walkthrough videos (.webm)
 * for the Lock-in Visual Refresh prototype, verifies 0px horizontal overflow on every screen,
 * and builds a self-contained gallery.html for GitHub Actions Artifacts.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] || path.join(__dirname, "output"));
const shotsDir = path.join(outDir, "screenshots");
const videoDir = path.join(outDir, "videos");

fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(videoDir, { recursive: true });

let chromium;
if (process.env.PLAYWRIGHT_MODULE) {
  ({ chromium } = await import(process.env.PLAYWRIGHT_MODULE));
} else {
  ({ chromium } = await import("playwright"));
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8"
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const filePath = path.join(__dirname, rel);
      if (!filePath.startsWith(__dirname) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

// Copy self-contained prototype files into artifact dir
for (const f of ["index.html", "refresh.css", "refresh-data.js"]) {
  fs.copyFileSync(path.join(__dirname, f), path.join(outDir, f));
}
fs.cpSync(path.join(__dirname, "assets"), path.join(outDir, "assets"), { recursive: true });

const SHOTS = [
  // Home — All 4 themes, AR/EN, Active/New, Desktop/iPad/Phone
  { name: "01-home-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=home&lang=ar&theme=night&mode=active", label: "الرئيسية · Desktop · AR · Night" },
  { name: "02-home-desktop-en-day.png", vp: { width: 1440, height: 900 }, q: "page=home&lang=en&theme=day&mode=active", label: "Home · Desktop · EN · Day" },
  { name: "03-home-desktop-ar-dawn.png", vp: { width: 1440, height: 900 }, q: "page=home&lang=ar&theme=dawn&mode=active", label: "الرئيسية · Desktop · AR · Dawn" },
  { name: "04-home-desktop-en-sunset.png", vp: { width: 1440, height: 900 }, q: "page=home&lang=en&theme=sunset&mode=active", label: "Home · Desktop · EN · Sunset" },
  { name: "05-home-desktop-new-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=home&lang=ar&theme=night&mode=new", label: "الرئيسية (طالب جديد) · Desktop · AR" },
  { name: "06-home-ipad-ar-night.png", vp: { width: 820, height: 1180 }, q: "page=home&lang=ar&theme=night&mode=active", label: "الرئيسية · iPad · AR · Night" },
  { name: "07-home-ipad-en-day.png", vp: { width: 820, height: 1180 }, q: "page=home&lang=en&theme=day&mode=active", label: "Home · iPad · EN · Day" },
  { name: "08-home-phone-ar-night.png", vp: { width: 390, height: 844 }, q: "page=home&lang=ar&theme=night&mode=active", label: "الرئيسية · Phone · AR · Night" },
  { name: "09-home-phone-en-day.png", vp: { width: 390, height: 844 }, q: "page=home&lang=en&theme=day&mode=active", label: "Home · Phone · EN · Day" },
  { name: "10-home-phone-new-ar-night.png", vp: { width: 390, height: 844 }, q: "page=home&lang=ar&theme=night&mode=new", label: "الرئيسية (طالب جديد) · Phone · AR" },
  // Independent Pages (proving clean separation!)
  { name: "11-materials-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=materials&lang=ar&theme=night&mode=active", label: "صفحة المواد المستقلة · Desktop · AR" },
  { name: "12-study-plan-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=study-plan&lang=ar&theme=night&mode=active", label: "صفحة خطتي 3.0 المستقلة · Desktop · AR" },
  { name: "13-questions-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=questions&lang=ar&theme=night&mode=active", label: "صفحة الأسئلة المستقلة · Desktop · AR" },
  { name: "14-review-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=review&lang=ar&theme=night&mode=active", label: "صفحة المراجعة المستقلة · Desktop · AR" },
  { name: "15-progress-desktop-ar-night.png", vp: { width: 1440, height: 900 }, q: "page=progress&lang=ar&theme=night&mode=active", label: "صفحة التقدم وXP المستقلة · Desktop · AR" },
  { name: "16-materials-phone-ar-night.png", vp: { width: 390, height: 844 }, q: "page=materials&lang=ar&theme=night&mode=active", label: "صفحة المواد · Phone · AR" }
];

const { server, url } = await startServer();
const launchOpts = { headless: true };
if (fs.existsSync("/usr/bin/google-chrome") && !process.env.CI) {
  launchOpts.executablePath = "/usr/bin/google-chrome";
}
const browser = await chromium.launch(launchOpts);
const overflowErrors = [];

try {
  // 1. Capture PNG screenshots
  for (const s of SHOTS) {
    const ctx = await browser.newContext({ viewport: s.vp, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${url}/index.html?${s.q}&capture=1`, { waitUntil: "networkidle", timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(220);
    const ov = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
    if (ov > 0) overflowErrors.push(`${s.name}: ${ov}px overflow`);
    await page.screenshot({ path: path.join(shotsDir, s.name) });
    await ctx.close();
    console.log(`Captured ${s.name} (overflow: ${ov}px)`);
  }

  // 2. Record Desktop Interactive Navigation Video (.webm)
  {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } }
    });
    const page = await ctx.newPage();
    await page.goto(`${url}/index.html?page=home&lang=ar&theme=night&mode=active&capture=1`, { waitUntil: "networkidle" }).catch(() => {});
    await page.waitForTimeout(1400);
    // Home -> Materials -> Subject Sheets -> Study Plan -> Questions -> Review -> Progress -> Theme switch -> Collapse -> Home
    await page.click('[data-nav="materials"]');
    await page.waitForTimeout(1200);
    await page.click('.mat-card');
    await page.waitForTimeout(1200);
    await page.click('[data-nav="study-plan"]');
    await page.waitForTimeout(1200);
    await page.click('[data-nav="questions"]');
    await page.waitForTimeout(1100);
    await page.click('[data-nav="review"]');
    await page.waitForTimeout(1100);
    await page.click('[data-nav="progress"]');
    await page.waitForTimeout(1100);
    await page.click('[data-nav="home"]');
    await page.waitForTimeout(900);
    await page.click('.theme-dot[data-t="day"]');
    await page.waitForTimeout(900);
    await page.click('.theme-dot[data-t="dawn"]');
    await page.waitForTimeout(900);
    await page.click('.theme-dot[data-t="night"]');
    await page.waitForTimeout(700);
    await page.click('[data-action="collapse"]');
    await page.waitForTimeout(900);
    const vPath = await page.video().path();
    await ctx.close();
    fs.renameSync(vPath, path.join(videoDir, "navigation-desktop-ar.webm"));
    console.log("Recorded videos/navigation-desktop-ar.webm");
  }

  // 3. Record Phone Interactive Navigation Video (.webm)
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      recordVideo: { dir: videoDir, size: { width: 390, height: 844 } }
    });
    const page = await ctx.newPage();
    await page.goto(`${url}/index.html?page=home&lang=ar&theme=night&mode=active&capture=1`, { waitUntil: "networkidle" }).catch(() => {});
    await page.waitForTimeout(1200);
    await page.click('[data-mnav="materials"]');
    await page.waitForTimeout(1100);
    await page.click('[data-mnav="questions"]');
    await page.waitForTimeout(1000);
    await page.click('[data-mnav="review"]');
    await page.waitForTimeout(1000);
    await page.click('[data-mnav="more"]');
    await page.waitForTimeout(1100);
    await page.click('.drawer-panel [data-nav="study-plan"]');
    await page.waitForTimeout(1100);
    await page.click('[data-mnav="home"]');
    await page.waitForTimeout(900);
    const vPath = await page.video().path();
    await ctx.close();
    fs.renameSync(vPath, path.join(videoDir, "navigation-phone-ar.webm"));
    console.log("Recorded videos/navigation-phone-ar.webm");
  }
} finally {
  await browser.close();
  server.close();
}

const galleryHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl" data-theme="night">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lock-in Visual Refresh — Screenshots & Navigation Videos</title>
  <link rel="stylesheet" href="./refresh.css" />
  <style>
    body { padding: 28px; max-width: 1360px; margin: 0 auto; }
    .g-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 24px; }
    .g-head h1 { margin: 0; font-size: 22px; }
    .vid-grid { display: grid; grid-template-columns: 1.6fr 0.7fr; gap: 18px; margin-bottom: 32px; }
    .vid-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 14px; }
    .vid-card h3 { margin: 0 0 10px; font-size: 14.5px; }
    .vid-card video { width: 100%; max-height: 460px; border-radius: 10px; background: #000; }
    .shot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .shot-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
    .shot-card img { width: 100%; height: 210px; object-fit: cover; object-position: top; display: block; }
    .shot-card div { padding: 10px 14px; font-size: 12.5px; font-weight: 600; }
    @media (max-width: 820px) { .vid-grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header class="g-head">
    <h1>Lock-in Visual Refresh — الصور وفيديو التنقل بين الصفحات</h1>
    <a class="btn-primary" href="./index.html">فتح النموذج التفاعلي ↗</a>
  </header>
  <section class="vid-grid">
    <div class="vid-card">
      <h3>فيديو التنقل التفاعلي — Desktop (الرئيسية ← المواد ← الشيتات ← خطتي ← الأسئلة ← المراجعة ← التقدم)</h3>
      <video controls autoplay muted loop playsinline src="./videos/navigation-desktop-ar.webm"></video>
    </div>
    <div class="vid-card">
      <h3>فيديو التنقل — Phone (390×844)</h3>
      <video controls autoplay muted loop playsinline src="./videos/navigation-phone-ar.webm"></video>
    </div>
  </section>
  <section class="shot-grid">
    ${SHOTS.map(s => `
      <a class="shot-card" href="./screenshots/${s.name}" target="_blank">
        <img src="./screenshots/${s.name}" alt="${s.label}" loading="lazy" />
        <div>${s.label}</div>
      </a>
    `).join("")}
  </section>
</body>
</html>`;

fs.writeFileSync(path.join(outDir, "gallery.html"), galleryHtml);
console.log(`\nDone! Generated 16 PNGs + 2 navigation videos + gallery.html in ${outDir}`);
if (overflowErrors.length > 0) {
  console.error("OVERFLOW ERRORS:\n" + overflowErrors.join("\n"));
  process.exit(1);
}
