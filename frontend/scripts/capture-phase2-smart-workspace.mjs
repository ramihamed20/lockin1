#!/usr/bin/env node
/**
 * Captures Phase 2 ("Lock-in Smart Study Workspace") After screenshots,
 * a short interactive navigation video (.webm), and an HTML preview gallery
 * against the built frontend/dist bundle.
 *
 * Usage:
 *   node scripts/capture-phase2-smart-workspace.mjs [outputDir]
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { fulfillAccessContract } from "../e2e/fixtures/productionApi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const distDir = path.join(frontendRoot, "dist");
const outDir = path.resolve(process.argv[2] || path.join(frontendRoot, "output/phase2-smart-workspace-preview"));
const shotsDir = path.join(outDir, "screenshots");
const videoDir = path.join(outDir, "video");

fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(videoDir, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

function startDistServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      let filePath = path.join(distDir, rel);
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

const MOCK_MATERIALS = [
  {
    slug: "oral-anatomy",
    title: "Oral Anatomy & Histology",
    arabicTitle: "تشريح الفم والأنسجة",
    color: "#3b82f6",
    sheetCount: 12,
    completedSheets: 9,
    progressPercent: 75,
    sheets: [
      { id: "sh-1", slug: "enamel-structure", title: "Enamel Structure & Amelogenesis", arabicTitle: "بنية المينا وتكوينها", progress: 78, lastPage: 14, pageCount: 18 }
    ]
  },
  {
    slug: "dental-pharmacology",
    title: "Dental Pharmacology",
    arabicTitle: "علم الأدوية السنية",
    color: "#10b981",
    sheetCount: 10,
    completedSheets: 6,
    progressPercent: 60,
    sheets: []
  },
  {
    slug: "operative-dentistry",
    title: "Operative Dentistry",
    arabicTitle: "طب الأسنان التحفظي",
    color: "#f59e0b",
    sheetCount: 8,
    completedSheets: 4,
    progressPercent: 50,
    sheets: []
  },
  {
    slug: "oral-pathology",
    title: "Oral Pathology",
    arabicTitle: "أمراض الفم",
    color: "#8b5cf6",
    sheetCount: 9,
    completedSheets: 3,
    progressPercent: 33,
    sheets: []
  }
];

const MOCK_NOTIFICATIONS = [
  {
    id: "n-1",
    title: "مراجعة مستحقة في تشريح الفم",
    body: "لديك 8 بطاقات مستحقة اليوم للحفاظ على تثبيت المعلومات.",
    category: "study",
    is_read: false,
    created_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    action_url: "/review"
  },
  {
    id: "n-2",
    title: "تم نشر شيت جديد في علم الأدوية",
    body: "المخدر الموضعي — الجزء الثاني متاح الآن في مكتبة المواد.",
    category: "content",
    is_read: false,
    created_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    action_url: "/materials"
  }
];

async function installApiMocks(page, locale = "ar") {
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (await fulfillAccessContract(route, pathname)) return;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (pathname === "/api/v1/auth/session") {
      return json({
        user: {
          id: "u-phase2",
          email: "rami.student@lockin.ly",
          full_name: locale === "ar" ? "رامي حامد" : "Rami Hamed",
          preferred_language: locale,
          status: "active",
          is_email_verified: true,
          onboarding_required: false,
          required_profile_fields: [],
          policy_version: "2026.10",
          policy_accepted_at: "2026-10-16T00:00:00Z",
          roles: ["student"],
          study_year: 3,
          cohort_name: locale === "ar" ? "السنة الثالثة — طب الأسنان" : "Year 3 — Dentistry",
          date_joined: "2026-01-10T00:00:00Z"
        }
      });
    }
    if (pathname === "/api/v1/operations/session") {
      return json({ error: { code: "permission_denied", message: "Student account" } }, 403);
    }
    if (pathname === "/api/v1/catalog/materials") {
      return json({ count: MOCK_MATERIALS.length, results: MOCK_MATERIALS });
    }
    if (pathname === "/api/v1/study-plan/v3/today") {
      return json({
        date: new Date().toISOString().slice(0, 10),
        total_minutes: 75,
        completed_minutes: 30,
        tasks: [
          {
            id: "tp-1",
            title: locale === "ar" ? "مراجعة شيت بنية المينا (ص 14–18)" : "Finish Enamel Structure sheet (p. 14–18)",
            subject_title: locale === "ar" ? "تشريح الفم والأنسجة" : "Oral Anatomy & Histology",
            estimated_minutes: 25,
            status: "pending",
            action_path: "/materials/oral-anatomy"
          },
          {
            id: "tp-2",
            title: locale === "ar" ? "حل 15 سؤالاً في المخدر الموضعي" : "Practice 15 Local Anesthetics MCQs",
            subject_title: locale === "ar" ? "علم الأدوية السنية" : "Dental Pharmacology",
            estimated_minutes: 20,
            status: "pending",
            action_path: "/questions"
          },
          {
            id: "tp-3",
            title: locale === "ar" ? "تثبيت بطاقات طب الأسنان التحفظي" : "Review Operative Dentistry flashcards",
            subject_title: locale === "ar" ? "طب الأسنان التحفظي" : "Operative Dentistry",
            estimated_minutes: 30,
            status: "completed",
            action_path: "/review"
          }
        ]
      });
    }
    if (pathname.includes("/notifications")) {
      return json({ count: MOCK_NOTIFICATIONS.length, unread_count: 2, results: MOCK_NOTIFICATIONS });
    }
    if (pathname.includes("/intelligence") || pathname.includes("/recommendations")) {
      return json({
        recommendations: [
          {
            id: "rec-1",
            surface: "home",
            priority: "high",
            title: locale === "ar" ? "أقرب خطوة لرفع إتقانك اليوم" : "Highest-impact next step today",
            message: locale === "ar"
              ? "مراجعة 8 بطاقات مستحقة في تشريح الفم ترفع جاهزيتك قبل اختبار الأسبوع القادم."
              : "Completing 8 due Oral Anatomy cards lifts your readiness ahead of next week's quiz.",
            cta_label: locale === "ar" ? "ابدأ المراجعة" : "Start review",
            action_url: "/review"
          }
        ],
        results: []
      });
    }
    if (pathname.includes("/review") || pathname.includes("/due")) {
      return json({
        due_count: 8,
        count: 3,
        results: [
          { id: "r-1", title: locale === "ar" ? "بنية المينا — خطوط ريتزيوس" : "Enamel Structure — Striae of Retzius", subject: locale === "ar" ? "تشريح الفم" : "Oral Anatomy", due: true },
          { id: "r-2", title: locale === "ar" ? "آلية عمل الليدوكائين" : "Lidocaine Mechanism of Action", subject: locale === "ar" ? "علم الأدوية" : "Pharmacology", due: true },
          { id: "r-3", title: locale === "ar" ? "تصنيف بلاك للحفر السنية" : "G.V. Black Cavity Classification", subject: locale === "ar" ? "التحفظي" : "Operative", due: true }
        ]
      });
    }
    if (pathname.includes("/progress") || pathname.includes("/streak") || pathname.includes("/stats")) {
      return json({ streak_days: 7, level: 4, xp: 1420, accuracy: 84, studied_minutes_today: 45, completed_sheets: 22, total_sheets: 39 });
    }
    if (route.request().method() === "GET") {
      return json({ count: 0, results: [] });
    }
    return json({ ok: true });
  });
}

async function seedClientState(page, { locale, theme }) {
  await page.addInitScript(({ loc, th }) => {
    localStorage.setItem("lock-in.locale", loc);
    localStorage.setItem("lockin.locale", loc);
    localStorage.setItem("lock-in.theme", th);
    localStorage.setItem("lock-in.theme.settings", JSON.stringify({ theme: th, autoTheme: false, character: "white", appIcon: "light" }));
    localStorage.setItem("lockin.sidebarCollapsed", "false");
    localStorage.setItem("lockin.recentSheets", JSON.stringify([
      {
        id: "sh-1",
        materialSlug: "oral-anatomy",
        sheetSlug: "enamel-structure",
        title: loc === "ar" ? "بنية المينا وتكوينها" : "Enamel Structure & Amelogenesis",
        materialTitle: loc === "ar" ? "تشريح الفم والأنسجة" : "Oral Anatomy & Histology",
        page: 14,
        pageCount: 18,
        progress: 78,
        updatedAt: Date.now() - 18 * 60_000
      }
    ]));
  }, { loc: locale, th: theme });
}

function resolveLaunchOptions() {
  const opts = { headless: true };
  if (fs.existsSync("/usr/bin/google-chrome")) {
    opts.executablePath = "/usr/bin/google-chrome";
  }
  return opts;
}

const SHOTS = [
  { id: "desktop_ar_night", label: "Desktop · AR · Night", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "night" },
  { id: "desktop_ar_day", label: "Desktop · AR · Day", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "day" },
  { id: "desktop_ar_dawn", label: "Desktop · AR · Dawn", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "dawn" },
  { id: "desktop_ar_sunset", label: "Desktop · AR · Sunset", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "sunset" },
  { id: "desktop_en_night", label: "Desktop · EN · Night", viewport: { width: 1440, height: 900 }, locale: "en", theme: "night" },
  { id: "desktop_en_day", label: "Desktop · EN · Day", viewport: { width: 1440, height: 900 }, locale: "en", theme: "day" },
  { id: "desktop_ar_collapsed", label: "Desktop · AR · Sidebar Collapsed", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "night", action: "collapse" },
  { id: "desktop_ar_theme_picker", label: "Desktop · AR · 4-Theme Picker", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "night", action: "theme_picker" },
  { id: "desktop_ar_notifications", label: "Desktop · AR · Notifications", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "night", action: "notifications" },
  { id: "desktop_ar_account", label: "Desktop · AR · Account Menu", viewport: { width: 1440, height: 900 }, locale: "ar", theme: "night", action: "account" },
  { id: "ipad_ar_night", label: "iPad · AR · Night", viewport: { width: 820, height: 1180 }, locale: "ar", theme: "night" },
  { id: "ipad_ar_dawn", label: "iPad · AR · Dawn", viewport: { width: 820, height: 1180 }, locale: "ar", theme: "dawn" },
  { id: "ipad_en_night", label: "iPad · EN · Night", viewport: { width: 820, height: 1180 }, locale: "en", theme: "night" },
  { id: "iphone_ar_night", label: "iPhone · AR · Night", viewport: { width: 390, height: 844 }, locale: "ar", theme: "night" },
  { id: "iphone_ar_day", label: "iPhone · AR · Day", viewport: { width: 390, height: 844 }, locale: "ar", theme: "day" },
  { id: "iphone_ar_sunset", label: "iPhone · AR · Sunset", viewport: { width: 390, height: 844 }, locale: "ar", theme: "sunset" },
  { id: "iphone_en_night", label: "iPhone · EN · Night", viewport: { width: 390, height: 844 }, locale: "en", theme: "night" },
  { id: "iphone_ar_account_sheet", label: "iPhone · AR · Account Bottom Sheet", viewport: { width: 390, height: 844 }, locale: "ar", theme: "night", action: "account" },
  { id: "iphone_ar_notifications", label: "iPhone · AR · Notifications", viewport: { width: 390, height: 844 }, locale: "ar", theme: "night", action: "notifications" },
  { id: "iphone_ar_drawer", label: "iPhone · AR · Navigation Drawer", viewport: { width: 390, height: 844 }, locale: "ar", theme: "night", action: "drawer" }
];

async function captureShots(browser, baseUrl) {
  const captured = [];
  for (const spec of SHOTS) {
    const context = await browser.newContext({ viewport: spec.viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    await seedClientState(page, spec);
    await installApiMocks(page, spec.locale);
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".app-shell--rail", { timeout: 15_000 });
    await page.waitForTimeout(300);

    const themeIndex = { dawn: 0, day: 1, sunset: 2, night: 3 }[spec.theme] ?? 3;
    if (spec.theme !== "night") {
      await page.locator(".theme-picker-wrap > button").click();
      await page.locator(".theme-picker-popover [role='menuitemradio']").nth(themeIndex).click();
      await page.waitForTimeout(250);
    }

    if (spec.action === "collapse") {
      await page.locator(".sidebar-collapse-btn").click();
      await page.waitForTimeout(250);
    } else if (spec.action === "theme_picker") {
      await page.locator(".theme-picker-wrap > button").click();
      await page.waitForTimeout(200);
    } else if (spec.action === "notifications") {
      const bell = page.locator(".notification-bell-btn, [aria-label*='notification' i], [aria-label*='إشعار']").first();
      if (await bell.isVisible()) {
        await bell.click();
        await page.waitForTimeout(250);
      }
    } else if (spec.action === "account") {
      await page.locator(".account-menu-trigger, [aria-controls='profile-menu']").first().click();
      await page.waitForTimeout(250);
    } else if (spec.action === "drawer") {
      await page.locator(".mobile-menu").first().click();
      await page.waitForTimeout(250);
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const filename = `${spec.id}.png`;
    await page.screenshot({ path: path.join(shotsDir, filename), fullPage: false });
    captured.push({ ...spec, filename, overflow });
    await context.close();
  }
  return captured;
}

async function recordNavigationVideo(browser, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } }
  });
  const page = await context.newPage();
  await seedClientState(page, { locale: "ar", theme: "night" });
  await installApiMocks(page, "ar");

  await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell--rail", { timeout: 15_000 });
  await page.waitForTimeout(1400);

  // 1. Collapse and expand desktop sidebar
  const collapseBtn = page.locator(".sidebar-collapse-btn");
  if (await collapseBtn.isVisible()) {
    await collapseBtn.click();
    await page.waitForTimeout(900);
    await collapseBtn.click();
    await page.waitForTimeout(900);
  }

  // 2. Open 4-Theme Quick Picker & cycle Dawn -> Sunset -> Day -> Night
  const themeBtn = page.locator(".theme-picker-wrap > button");
  for (const idx of [0, 2, 1, 3]) {
    await themeBtn.click();
    await page.waitForTimeout(450);
    await page.locator(".theme-picker-popover [role='menuitemradio']").nth(idx).click();
    await page.waitForTimeout(750);
  }

  // 3. Open Notifications popover
  const bell = page.locator(".notification-bell-btn, [aria-label*='notification' i], [aria-label*='إشعار']").first();
  if (await bell.isVisible()) {
    await bell.click();
    await page.waitForTimeout(1000);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(450);
  }

  // 4. 1-click navigation to an Active Subject from the sidebar, then back to Dashboard
  const subjectLink = page.locator(".sidebar-subjects .sidebar-subject-link").first();
  if (await subjectLink.isVisible()) {
    await subjectLink.click();
    await page.waitForTimeout(1100);
    await page.locator(".sidebar a[href='#/']").first().click();
    await page.waitForTimeout(900);
  }

  // 5. Open Account menu and toggle AR -> EN language live
  await page.locator(".account-menu-trigger, [aria-controls='profile-menu']").first().click();
  await page.waitForTimeout(750);
  const langBtn = page.locator("#profile-menu button", { hasText: /English|العربية/ }).first();
  if (await langBtn.isVisible()) {
    await langBtn.click();
    await page.waitForTimeout(1200);
  }

  const rawVideoPath = await page.video().path();
  await context.close();

  const finalVideoPath = path.join(videoDir, "phase2_navigation_demo.webm");
  fs.renameSync(rawVideoPath, finalVideoPath);
  return finalVideoPath;
}

function buildHtmlGallery(captured) {
  const cards = captured.map((item) => `
    <figure class="card" data-device="${item.id.split("_")[0]}" data-theme="${item.theme}">
      <figcaption>
        <strong>${item.label}</strong>
        <span class="badge ${item.overflow > 1 ? "warn" : "ok"}">${item.overflow > 1 ? `overflow ${item.overflow}px` : "0px overflow"}</span>
      </figcaption>
      <a href="screenshots/${item.filename}" target="_blank" rel="noopener">
        <img src="screenshots/${item.filename}" alt="${item.label}" loading="lazy" />
      </a>
    </figure>`).join("\n");

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Lock-in 0.1.7 — Phase 2: Smart Study Workspace Preview</title>
  <style>
    :root { color-scheme: dark; --bg:#0b0f17; --card:#121826; --border:#232c3d; --text:#eef2f7; --muted:#9aa7bd; --accent:#4f8cff; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); padding: 28px; }
    header { max-width: 1280px; margin: 0 auto 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
    h1 { margin: 0; font-size: 1.5rem; }
    p { margin: 6px 0 0; color: var(--muted); }
    .video-section, .grid { max-width: 1280px; margin: 0 auto 28px; }
    .video-box { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 16px; }
    video { width: 100%; max-height: 540px; border-radius: 12px; background: #000; display: block; }
    .filters { display: flex; gap: 8px; flex-wrap: wrap; }
    .filters button { background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 999px; padding: 7px 14px; cursor: pointer; font-weight: 600; }
    .filters button.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 18px; }
    .card { margin: 0; background: var(--card); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
    .card figcaption { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; font-size: .9rem; border-bottom: 1px solid var(--border); }
    .card img { width: 100%; display: block; background: #090d14; }
    .badge { font-size: .75rem; padding: 2px 8px; border-radius: 999px; }
    .badge.ok { background: rgba(16,185,129,.18); color: #6ee7b7; }
    .badge.warn { background: rgba(245,158,11,.22); color: #fcd34d; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Lock-in 0.1.7 — Phase 2: Lock-in Smart Study Workspace</h1>
      <p>معاينة التنفيذ الفعلي داخل التطبيق الأساسي: 20 لقطة شاشة (Desktop / iPad / iPhone · AR/EN · 4 Themes) + فيديو تفاعلي للتنقل والحركات.</p>
    </div>
    <div class="filters">
      <button class="active" onclick="filterCards('all', this)">الكل (${captured.length})</button>
      <button onclick="filterCards('desktop', this)">Desktop</button>
      <button onclick="filterCards('ipad', this)">iPad</button>
      <button onclick="filterCards('iphone', this)">iPhone</button>
    </div>
  </header>

  <section class="video-section">
    <div class="video-box">
      <h2 style="margin:0 0 12px;font-size:1.05rem;">فيديو تجربة التنقل والحركات التفاعلية (Sidebar · 4 Themes · Notifications · Active Subjects · AR/EN)</h2>
      <video controls playsinline preload="metadata" src="video/phase2_navigation_demo.webm"></video>
    </div>
  </section>

  <main class="grid" id="grid">
    ${cards}
  </main>

  <script>
    function filterCards(device, btn) {
      document.querySelectorAll('.filters button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('#grid .card').forEach((el) => {
        el.style.display = device === 'all' || el.dataset.device === device ? '' : 'none';
      });
    }
  </script>
</body>
</html>`;

  fs.writeFileSync(path.join(outDir, "phase2_smart_workspace_preview.html"), html, "utf8");
}

async function main() {
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error(`Built dist/ not found at ${distDir}. Run 'pnpm run build' first.`);
  }
  const { server, url } = await startDistServer();
  const browser = await chromium.launch(resolveLaunchOptions());
  try {
    const captured = await captureShots(browser, url);
    let videoPath = null;
    try {
      videoPath = await recordNavigationVideo(browser, url);
    } catch (videoErr) {
      if (process.env.CI) throw videoErr;
      console.warn("[warn] Skipping local video recording (Playwright ffmpeg not installed locally; CI installs ffmpeg):", videoErr.message.split("\n")[0]);
    }
    buildHtmlGallery(captured);
    const maxOverflow = Math.max(0, ...captured.map((item) => item.overflow));
    console.log(JSON.stringify({
      outputDir: outDir,
      screenshotCount: captured.length,
      maxHorizontalOverflowPx: maxOverflow,
      videoPath,
      videoBytes: videoPath ? fs.statSync(videoPath).size : 0
    }, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
