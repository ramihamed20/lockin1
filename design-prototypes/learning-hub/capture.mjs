#!/usr/bin/env node
/**
 * Captures high-resolution screenshots of all 3 Lock-in Learning Hub concepts
 * across Desktop (1440x900), iPad (820x1180), and Phone (390x844),
 * covering Active & New Student states, Arabic RTL & English LTR, and all 4 themes.
 * Also asserts 0px horizontal overflow on every viewport and generates gallery.html.
 *
 * Usage:
 *   node design-prototypes/learning-hub/capture.mjs [outputDir]
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] || path.join(__dirname, "output"));
const shotsDir = path.join(outDir, "screenshots");

fs.mkdirSync(shotsDir, { recursive: true });

// Dynamically import Playwright from env override, global, or frontend/node_modules
let chromium;
if (process.env.PLAYWRIGHT_MODULE) {
  ({ chromium } = await import(process.env.PLAYWRIGHT_MODULE));
} else {
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    const pwPath = path.resolve(__dirname, "../../frontend/node_modules/playwright/index.mjs");
    if (fs.existsSync(pwPath)) {
      ({ chromium } = await import(pwPath));
    } else {
      const pwTest = path.resolve(__dirname, "../../frontend/node_modules/@playwright/test/index.mjs");
      ({ chromium } = await import(pwTest));
    }
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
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
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

const CONCEPTS = [
  { id: "concept-a", file: "concept-a-editorial-atlas.html", titleAr: "النموذج A — أطلس المعرفة (Editorial Atlas)", titleEn: "Concept A — Editorial Atlas" },
  { id: "concept-b", file: "concept-b-studio-desk.html", titleAr: "النموذج B — مكتب الدراسة (Studio Desk)", titleEn: "Concept B — Studio Desk" },
  { id: "concept-c", file: "concept-c-guided-flow.html", titleAr: "النموذج C — المسار الموجّه (Guided Flow)", titleEn: "Concept C — Guided Flow" }
];

const MATRIX = [
  // Desktop (1440x900) — all 4 themes + Active & New student + AR & EN
  { tag: "desktop-active-ar-night", viewport: { width: 1440, height: 900 }, lang: "ar", theme: "night", mode: "active", label: "Desktop · Active · AR · Night" },
  { tag: "desktop-active-en-day", viewport: { width: 1440, height: 900 }, lang: "en", theme: "day", mode: "active", label: "Desktop · Active · EN · Day" },
  { tag: "desktop-active-ar-dawn", viewport: { width: 1440, height: 900 }, lang: "ar", theme: "dawn", mode: "active", label: "Desktop · Active · AR · Dawn" },
  { tag: "desktop-active-en-sunset", viewport: { width: 1440, height: 900 }, lang: "en", theme: "sunset", mode: "active", label: "Desktop · Active · EN · Sunset" },
  { tag: "desktop-new-ar-night", viewport: { width: 1440, height: 900 }, lang: "ar", theme: "night", mode: "new", label: "Desktop · New Student · AR · Night" },
  // iPad (820x1180)
  { tag: "ipad-active-ar-night", viewport: { width: 820, height: 1180 }, lang: "ar", theme: "night", mode: "active", label: "iPad · Active · AR · Night" },
  { tag: "ipad-active-en-dawn", viewport: { width: 820, height: 1180 }, lang: "en", theme: "dawn", mode: "active", label: "iPad · Active · EN · Dawn" },
  // Phone (390x844)
  { tag: "phone-active-ar-night", viewport: { width: 390, height: 844 }, lang: "ar", theme: "night", mode: "active", label: "Phone · Active · AR · Night" },
  { tag: "phone-active-en-day", viewport: { width: 390, height: 844 }, lang: "en", theme: "day", mode: "active", label: "Phone · Active · EN · Day" },
  { tag: "phone-new-ar-night", viewport: { width: 390, height: 844 }, lang: "ar", theme: "night", mode: "new", label: "Phone · New Student · AR · Night" }
];

// Copy interactive prototype files into outDir so the uploaded artifact is 100% self-contained
for (const f of ["index.html", "concept-a-editorial-atlas.html", "concept-b-studio-desk.html", "concept-c-guided-flow.html", "shared-data.js", "shared-themes.css", "UX_RESEARCH_AND_IA.md"]) {
  fs.copyFileSync(path.join(__dirname, f), path.join(outDir, f));
}
fs.cpSync(path.join(__dirname, "assets"), path.join(outDir, "assets"), { recursive: true });

const { server, url } = await startServer();
const launchOpts = { headless: true };
if (fs.existsSync("/usr/bin/google-chrome") && !process.env.CI) {
  launchOpts.executablePath = "/usr/bin/google-chrome";
}
const browser = await chromium.launch(launchOpts);

const manifest = [];
const overflowErrors = [];

try {
  for (const concept of CONCEPTS) {
    for (const item of MATRIX) {
      const context = await browser.newContext({ viewport: item.viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const targetUrl = `${url}/${concept.file}?lang=${item.lang}&theme=${item.theme}&mode=${item.mode}&capture=1`;
      await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(250);

      const overflow = await page.evaluate(() => {
        return Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      });
      if (overflow > 0) {
        overflowErrors.push(`${concept.id}/${item.tag}: ${overflow}px horizontal overflow`);
      }

      const fileName = `${concept.id}--${item.tag}.png`;
      await page.screenshot({ path: path.join(shotsDir, fileName), fullPage: false });
      manifest.push({
        conceptId: concept.id,
        conceptTitleAr: concept.titleAr,
        conceptTitleEn: concept.titleEn,
        conceptFile: concept.file,
        tag: item.tag,
        label: item.label,
        lang: item.lang,
        theme: item.theme,
        mode: item.mode,
        viewport: `${item.viewport.width}x${item.viewport.height}`,
        overflowPx: overflow,
        image: `screenshots/${fileName}`
      });
      await context.close();
      console.log(`Captured ${fileName} (overflow: ${overflow}px)`);
    }
  }
} finally {
  await browser.close();
  server.close();
}

fs.writeFileSync(path.join(shotsDir, "manifest.json"), JSON.stringify(manifest, null, 2));

const galleryHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl" data-theme="night">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lock-in Learning Hub — Visual Gallery (30 PNG Previews)</title>
  <link rel="stylesheet" href="./shared-themes.css" />
  <style>
    body { padding: 24px; max-width: 1420px; margin: 0 auto; }
    .g-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 24px; }
    .g-head h1 { margin: 0; font-size: 22px; }
    .g-section { margin-bottom: 36px; }
    .g-section h2 { margin: 0 0 14px; font-size: 18px; color: var(--accent); }
    .g-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
    .g-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
    .g-card img { width: 100%; height: 220px; object-fit: cover; object-position: top; display: block; background: var(--bg); }
    .g-card-body { padding: 11px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; }
    .g-card-body span { color: var(--muted); }
  </style>
</head>
<body>
  <header class="g-head">
    <h1>Lock-in Learning Hub — معرض الصور (3 نماذج × 10 لقطات)</h1>
    <div style="display:flex;gap:8px">
      <a class="btn-accent" href="./index.html">العودة للنماذج التفاعلية ↗</a>
    </div>
  </header>
  ${CONCEPTS.map(c => `
    <section class="g-section">
      <h2>${c.titleAr}</h2>
      <div class="g-grid">
        ${manifest.filter(m => m.conceptId === c.id).map(m => `
          <a class="g-card" href="./${m.image}" target="_blank">
            <img src="./${m.image}" alt="${m.label}" loading="lazy" />
            <div class="g-card-body">
              <strong>${m.label}</strong>
              <span class="num">${m.viewport}</span>
            </div>
          </a>
        `).join("")}
      </div>
    </section>
  `).join("")}
</body>
</html>`;

fs.writeFileSync(path.join(outDir, "gallery.html"), galleryHtml);

console.log(`\nDone! Captured ${manifest.length} screenshots into ${outDir}`);
if (overflowErrors.length > 0) {
  console.error("HORIZONTAL OVERFLOW DETECTED:\n" + overflowErrors.join("\n"));
  process.exit(1);
}
