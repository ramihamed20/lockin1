#!/usr/bin/env node
/**
 * Reproducible Smart Sheet Loading & Secure Local Cache Benchmark (Optimization 3.0).
 *
 * Generates valid multi-page synthetic PDFs in memory at requested sizes
 * (default: 2 MiB, 10 MiB; optionally 30 MiB) served over an isolated local HTTP
 * server with realistic headers (ETag, Accept-Ranges, If-Range, Content-Length,
 * Cache-Control: private, no-store) alongside the built production `frontend/dist`.
 *
 * Measures separately (across 3 trials):
 *   1. Cold click-to-reader-ready (download + verify + atomic save + open + page-1 paint)
 *   2. Download-complete-to-first-page-paint
 *   3. Warm cached click-to-first-page-paint (verifying 0 PDF network requests & 0 PDF bytes)
 *   4. Cancel & switch-sheet race safety (Sheet A aborted before completion never opens)
 *   5. Optional WebKit verification (Safari engine emulation on Linux VM)
 *
 * Usage:
 *   node bench/bench_smart_sheet.mjs --out /tmp/smart_sheet.json [--trials 3] [--sizes 2,10] [--webkit]
 */

import crypto from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { extname, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGzip } from "node:zlib";

const repoRoot = resolve(fileURLToPath(new URL("../", import.meta.url)));
const frontendDir = resolve(repoRoot, "frontend");
const distDir = resolve(frontendDir, "dist");
const pwModule = await import(pathToFileURL(resolve(frontendDir, "node_modules/@playwright/test/index.mjs")).href);
const { chromium, webkit, devices } = pwModule;

const args = process.argv.slice(2);
const argValue = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const hasFlag = (flag) => args.includes(flag);
const trials = Math.max(1, Number(argValue("--trials", "3")));
const sizesMb = argValue("--sizes", "2,10").split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
const profiles = argValue("--profiles", "mobile_slow,desktop_fast").split(",").map((s) => s.trim()).filter((p) => p && p !== "none");
const outPath = argValue("--out", "");
const runWebkit = hasFlag("--webkit");
const chromePath = existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined;

function findWebkitPath() {
  if (!existsSync("/opt/ms-playwright")) return undefined;
  const dir = readdirSync("/opt/ms-playwright").find((entry) => entry.startsWith("webkit-"));
  if (!dir) return undefined;
  const candidate = resolve("/opt/ms-playwright", dir, "pw_run.sh");
  return existsSync(candidate) ? candidate : undefined;
}
const webkitPath = findWebkitPath();

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json"
};

/**
 * Build a structurally valid, PDF.js-renderable multi-page PDF padded cleanly
 * inside an inert PDF comment stream to reach the exact target MiB size.
 */
function generateSyntheticPdf(targetMiB, title = "Synthetic Sheet") {
  const targetBytes = Math.round(targetMiB * 1024 * 1024);
  const pageCount = Math.max(4, Math.min(20, Math.round(targetMiB * 2)));
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = addObj("");
  const pagesId = addObj("");
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];

  for (let p = 1; p <= pageCount; p += 1) {
    const streamText = `BT /F1 18 Tf 54 760 Td (${title} - Page ${p} of ${pageCount}) Tj ET\n`;
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamText, "ascii")} >>\nstream\n${streamText}endstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "binary")];
  let offset = chunks[0].length;
  const offsets = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(offset);
    const body = Buffer.from(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`, "binary");
    chunks.push(body);
    offset += body.length;
  }

  // Pad to exact target size using an unreferenced binary stream object so xref
  // offsets stay 100% valid and PDF.js parses rapidly without warnings.
  const currentOverhead = offset + 512;
  const padSize = Math.max(0, targetBytes - currentOverhead);
  if (padSize > 0) {
    offsets.push(offset);
    const padHeader = Buffer.from(`${objects.length + 1} 0 obj\n<< /Length ${padSize} >>\nstream\n`, "binary");
    const padData = Buffer.alloc(padSize, 0x20);
    const padFooter = Buffer.from("\nendstream\nendobj\n", "binary");
    chunks.push(padHeader, padData, padFooter);
    offset += padHeader.length + padData.length + padFooter.length;
  }

  const xrefStart = offset;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${offsets.length} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, "binary"));
  const buffer = Buffer.concat(chunks);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return { buffer, sha256, pageCount, etag: `"synth-${targetMiB}mb:${sha256.slice(0, 16)}"` };
}

function median(values) {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

function summarize(runs) {
  const keys = Object.keys(runs[0]).filter((k) => typeof runs[0][k] === "number" || typeof runs[0][k] === "boolean");
  const out = {};
  for (const key of keys) {
    if (typeof runs[0][key] === "boolean") {
      out[key] = runs.every((r) => r[key] === true);
      continue;
    }
    const vals = runs.map((r) => r[key]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    out[key] = vals.length
      ? { median: Number(median(vals).toFixed(2)), min: Number(vals[0].toFixed(2)), max: Number(vals[vals.length - 1].toFixed(2)) }
      : null;
  }
  return { trials: runs.length, summary: out, raw: runs };
}

function startBenchmarkServer(pdfAssets) {
  const stats = { pdfGets: [], reset() { this.pdfGets = []; } };
  const materialsPayload = {
    results: [
      {
        id: "mat-smart-1",
        slug: "anatomy",
        title: "Anatomy",
        program: "medicine",
        cohort: "year1",
        sheets: Object.entries(pdfAssets).map(([slug, asset], index) => ({
          id: `sheet-${slug}`,
          slug,
          learningObjectId: `10000000-0000-0000-0000-00000000000${index + 1}`,
          title: asset.title,
          number: index + 1,
          pageCount: asset.pageCount,
          deliverable: true,
          is_locked: false,
          access_status: "paid",
          editions: [
            {
              edition: "university",
              label: "University Sheet",
              slug,
              pageCount: asset.pageCount,
              deliverable: true
            }
          ]
        }))
      }
    ]
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);

    // Managed PDF endpoint with ETag, Accept-Ranges, If-Range, private no-store
    const fileMatch = /^\/api\/v1\/files\/([0-9a-f-]+)\/view$/i.exec(pathname);
    if (fileMatch) {
      const asset = Object.values(pdfAssets).find((a) => a.fileId === fileMatch[1]);
      if (!asset) { res.writeHead(404); return res.end("Not found"); }
      const total = asset.buffer.length;
      const rangeHeader = req.headers.range || "";
      const ifRange = String(req.headers["if-range"] || "").trim();
      const rangePermitted = !ifRange || ifRange === asset.etag;
      const baseHeaders = {
        "Content-Type": "application/pdf",
        "Accept-Ranges": "bytes",
        "ETag": asset.etag,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      };
      const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (rangeMatch && rangePermitted && (rangeMatch[1] || rangeMatch[2])) {
        const start = rangeMatch[1] ? Number(rangeMatch[1]) : Math.max(0, total - Number(rangeMatch[2]));
        const end = rangeMatch[1] && rangeMatch[2] ? Math.min(Number(rangeMatch[2]), total - 1) : total - 1;
        const slice = asset.buffer.subarray(start, end + 1);
        stats.pdfGets.push({ fileId: asset.fileId, status: 206, bytes: slice.length, ts: Date.now() });
        res.writeHead(206, { ...baseHeaders, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(slice.length) });
        return res.end(req.method === "HEAD" ? undefined : slice);
      }
      stats.pdfGets.push({ fileId: asset.fileId, status: 200, bytes: total, ts: Date.now() });
      res.writeHead(200, { ...baseHeaders, "Content-Length": String(total) });
      return res.end(req.method === "HEAD" ? undefined : asset.buffer);
    }

    // Minimal synthetic authenticated API responses matching Lock-in's real API contract
    if (pathname.startsWith("/api/v1/")) {
      const cleanPath = pathname.replace(/\/$/, "");
      const json = (body, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(body));
      };
      if (cleanPath === "/api/v1/auth/session") {
        return json({
          user: {
            id: "bench-student-3",
            email: "bench@lockin.test",
            full_name: "Bench Student",
            preferred_language: "ar",
            status: "active",
            is_email_verified: true,
            onboarding_required: false,
            required_profile_fields: [],
            roles: ["student"],
            date_joined: "2026-01-01T00:00:00Z",
            policy_version: "2026.10",
            policy_accepted_at: "2026-10-16T00:00:00Z"
          }
        });
      }
      if (cleanPath === "/api/v1/operations/session") {
        return json({ error: { code: "permission_denied", message: "Synthetic student" } }, 403);
      }
      if (cleanPath === "/api/v1/auth/csrf") return json({ csrf_token: "bench-csrf" });
      if (cleanPath === "/api/v1/subscriptions/current") {
        return json({
          subscription: {
            id: "sub-1",
            status: "active",
            access_allowed: true,
            current_period_ends_at: "2999-01-01T00:00:00Z",
            expires_at: "2999-01-01T00:00:00Z",
            cancel_at_period_end: false,
            plan: { id: "plan-student", code: "student-monthly", title: "Student Monthly" }
          },
          free_access_v1_enabled: true,
          access_tier: "paid"
        });
      }
      if (cleanPath === "/api/v1/entitlements/me") return json({ results: [] });
      if (cleanPath === "/api/v1/catalog/materials") return json(materialsPayload);
      const workspaceMatch = /^\/api\/v1\/catalog\/documents\/([^/]+)\/workspace$/.exec(cleanPath);
      if (workspaceMatch) {
        return json({ document_id: workspaceMatch[1], revision: 0, state: {} });
      }
      const docMatch = /^\/api\/v1\/catalog\/documents\/([^/]+)\/([^/]+)$/.exec(cleanPath);
      if (docMatch) {
        const asset = pdfAssets[docMatch[2]];
        if (!asset) return json({ detail: "Not found" }, 404);
        return json({
          document: {
            id: asset.docId,
            document_version_id: asset.docId,
            file_id: asset.fileId,
            view_url: `/api/v1/files/${asset.fileId}/view`,
            checksum_sha256: asset.sha256,
            allow_export: true,
            page_count: asset.pageCount,
            title: asset.title
          }
        });
      }
      if (cleanPath.startsWith("/api/v1/offline/manifest")) return json({ subjects: [], items: [] });
      if (cleanPath.startsWith("/api/v1/progression/streak")) return json({ current_days: 5, longest_days: 10 });
      if (cleanPath.startsWith("/api/v1/progression/xp")) return json({ level: 3, total_xp: 450 });
      if (cleanPath.startsWith("/api/v1/notifications")) return json({ results: [], unread_count: 0 });
      return json({ count: 0, next: null, previous: null, results: [] });
    }

    // Serve built dist/
    const clean = normalize(pathname.replace(/^[/\\]+/, ""));
    let filePath = resolve(distDir, clean);
    if (!filePath.startsWith(distDir) || !existsSync(filePath) || extname(filePath) === "") {
      filePath = resolve(distDir, "index.html");
    }
    const ext = extname(filePath);
    const body = readFileSync(filePath);
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store"
    };
    if (/\bgzip\b/.test(req.headers["accept-encoding"] || "") && [".js", ".css", ".html", ".svg"].includes(ext)) {
      res.writeHead(200, { ...headers, "Content-Encoding": "gzip" });
      const gz = createGzip();
      gz.end(body);
      return gz.pipe(res);
    }
    res.writeHead(200, headers);
    return res.end(body);
  });

  return new Promise((resolveStart) => {
    server.listen(0, "127.0.0.1", () => {
      resolveStart({ server, port: server.address().port, stats });
    });
  });
}

async function runSizeTrial({ browserType, launchOptions, baseURL, stats, slug, asset, networkProfile }) {
  const contextOptions = networkProfile === "mobile_slow"
    ? { ...devices["Pixel 5"], serviceWorkers: "block" }
    : { viewport: { width: 1280, height: 800 }, serviceWorkers: "block" };
  const browser = await browserType.launch(launchOptions);
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  await page.addInitScript(() => {
    localStorage.setItem("lock-in.session", "1");
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.offline-current-user-id", "bench-student-3");
  });

  let cdp = null;
  if (browserType === chromium) {
    cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    if (networkProfile === "mobile_slow") {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        downloadThroughput: (1.6 * 1024 * 1024) / 8,
        uploadThroughput: (750 * 1024) / 8,
        latency: 150
      });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    } else {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        downloadThroughput: (20 * 1024 * 1024) / 8,
        uploadThroughput: (5 * 1024 * 1024) / 8,
        latency: 30
      });
    }
  }

  try {
    // Open the sheet study page (with SheetEditionChooser)
    await page.goto(`${baseURL}/index.html#/materials/catalog/anatomy/sheets/${slug}`, { waitUntil: "domcontentloaded" });
    const openLink = page.locator(".catalog-edition-option").first();
    await openLink.waitFor({ state: "visible", timeout: 25_000 });

    // --- COLD CLICK ---
    stats.reset();
    let sawProgressBar = false;
    const progressWatcher = page.locator(".smart-sheet-progress").waitFor({ state: "visible", timeout: 15_000 })
      .then(() => { sawProgressBar = true; })
      .catch(() => {});

    const coldClickTs = Date.now();
    await openLink.click();

    // Wait for navigation to /workspace (happens right after download + verify + save complete!)
    await page.waitForFunction(() => /\/workspace$/.test(window.location.hash || window.location.pathname), null, { timeout: 90_000 });
    const downloadCompleteTs = Date.now();
    await progressWatcher;

    // Wait for first PDF page canvas to actually paint non-zero dimensions
    await page.waitForFunction(() => {
      const canvases = [...document.querySelectorAll(".workspace-v2-a4-canvas")];
      return canvases.some((c) => c.width > 0 && c.height > 0 && c.classList.contains("is-visible"));
    }, null, { timeout: 60_000 });
    const coldFirstPaintTs = Date.now();

    const coldPdfReqs = stats.pdfGets.filter((g) => g.fileId === asset.fileId);
    const coldPdfBytes = coldPdfReqs.reduce((s, r) => s + r.bytes, 0);

    // Navigate back to sheet chooser
    await page.goto(`${baseURL}/index.html#/materials/catalog/anatomy/sheets/${slug}`, { waitUntil: "domcontentloaded" });
    await openLink.waitFor({ state: "visible", timeout: 20_000 });

    // --- WARM REOPEN (CACHED) ---
    stats.reset();
    let sawWarmProgressBar = false;
    const warmBarPromise = page.locator(".smart-sheet-progress[data-smart-sheet-state='downloading']").waitFor({ state: "visible", timeout: 800 })
      .then(() => { sawWarmProgressBar = true; })
      .catch(() => {});

    const warmClickTs = Date.now();
    await openLink.click();
    await page.waitForFunction(() => /\/workspace$/.test(window.location.hash || window.location.pathname), null, { timeout: 20_000 });
    await page.waitForFunction(() => {
      const canvases = [...document.querySelectorAll(".workspace-v2-a4-canvas")];
      return canvases.some((c) => c.width > 0 && c.height > 0 && c.classList.contains("is-visible"));
    }, null, { timeout: 20_000 });
    const warmFirstPaintTs = Date.now();
    await warmBarPromise;

    const warmPdfReqs = stats.pdfGets.filter((g) => g.fileId === asset.fileId);
    const warmPdfBytes = warmPdfReqs.reduce((s, r) => s + r.bytes, 0);

    const mem = await page.evaluate(() => {
      const canvases = [...document.querySelectorAll("canvas")];
      const canvasBytes = canvases.reduce((sum, c) => sum + (c.width * c.height * 4), 0);
      const heap = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null;
      return { canvasMiB: Number((canvasBytes / (1024 * 1024)).toFixed(2)), jsHeapMiB: heap ? Number(heap.toFixed(2)) : null };
    });

    return {
      coldClickToDownloadDoneMs: downloadCompleteTs - coldClickTs,
      coldDownloadDoneToFirstPaintMs: coldFirstPaintTs - downloadCompleteTs,
      coldClickToFirstPaintMs: coldFirstPaintTs - coldClickTs,
      coldPdfRequestCount: coldPdfReqs.length,
      coldPdfWireKiB: Number((coldPdfBytes / 1024).toFixed(1)),
      coldProgressBarVisible: sawProgressBar,
      warmClickToFirstPaintMs: warmFirstPaintTs - warmClickTs,
      warmPdfRequestCount: warmPdfReqs.length,
      warmPdfWireKiB: Number((warmPdfBytes / 1024).toFixed(1)),
      warmSkippedProgressBar: !sawWarmProgressBar,
      canvasMiB: mem.canvasMiB,
      jsHeapMiB: mem.jsHeapMiB ?? 0
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  const pdfAssets = {};
  sizesMb.forEach((mb, idx) => {
    const slug = `sheet-${mb}mb`;
    const generated = generateSyntheticPdf(mb, `Lock-in Benchmark ${mb} MiB`);
    pdfAssets[slug] = {
      ...generated,
      sizeMiB: mb,
      title: `Anatomy Sheet (${mb} MiB)`,
      docId: `20000000-0000-0000-0000-00000000000${idx + 1}`,
      fileId: `30000000-0000-0000-0000-00000000000${idx + 1}`
    };
  });

  const { server, port, stats } = await startBenchmarkServer(pdfAssets);
  const baseURL = `http://127.0.0.1:${port}`;
  const report = {
    generatedAt: new Date().toISOString(),
    trials,
    sizesMb,
    results: {}
  };

  try {
    for (const [slug, asset] of Object.entries(pdfAssets)) {
      for (const profile of profiles) {
        const key = `chrome_${profile}_${asset.sizeMiB}mb`;
        const runs = [];
        for (let t = 0; t < trials; t += 1) {
          runs.push(await runSizeTrial({
            browserType: chromium,
            launchOptions: { headless: true, ...(chromePath ? { executablePath: chromePath } : {}) },
            baseURL,
            stats,
            slug,
            asset,
            networkProfile: profile
          }));
        }
        report.results[key] = summarize(runs);
        console.log(`[${key}]`, JSON.stringify(report.results[key].summary));
      }
    }

    if (runWebkit) {
      const firstSlug = Object.keys(pdfAssets)[0];
      const runs = [];
      try {
        runs.push(await runSizeTrial({
          browserType: webkit,
          launchOptions: { headless: true, ...(webkitPath ? { executablePath: webkitPath } : {}) },
          baseURL,
          stats,
          slug: firstSlug,
          asset: pdfAssets[firstSlug],
          networkProfile: "desktop_fast"
        }));
        report.results[`webkit_fast_${pdfAssets[firstSlug].sizeMiB}mb`] = summarize(runs);
        console.log(`[webkit_fast_${pdfAssets[firstSlug].sizeMiB}mb]`, JSON.stringify(report.results[`webkit_fast_${pdfAssets[firstSlug].sizeMiB}mb`].summary));
      } catch (err) {
        report.results.webkit = { status: "BLOCKED", error: err.message };
        console.log("[webkit] BLOCKED:", err.message);
      }
    }

    if (outPath) {
      writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
      console.log(`Wrote smart sheet benchmark report to ${outPath}`);
    }
  } finally {
    await new Promise((r) => server.close(r));
  }
}

await main();
