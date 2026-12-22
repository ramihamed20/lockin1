import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.resolve(process.argv[2] || path.join(process.cwd(), "output", "phase2-current-audit"));
const shotsDir = path.join(outRoot, "screenshots");
fs.mkdirSync(shotsDir, { recursive: true });

const port = process.env.PREVIEW_PORT || "4188";
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn("node", ["scripts/serve-dist.mjs"], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: port },
  stdio: "ignore"
});

async function waitForServer() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(baseUrl);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start on ${baseUrl}`);
}

const MATERIALS = [
  { id: "m-anat", slug: "anatomy-head-neck", title: "Head & Neck Anatomy", title_ar: "تشريح الرأس والرقبة", color: "#4f7cff", sheet_count: 12, completed_sheet_count: 5, progress_percent: 42 },
  { id: "m-phys", slug: "oral-physiology", title: "Oral Physiology", title_ar: "فسيولوجيا الفم", color: "#2ab78a", sheet_count: 8, completed_sheet_count: 3, progress_percent: 38 },
  { id: "m-hist", slug: "oral-histology", title: "Oral Histology", title_ar: "أنسجة الفم", color: "#e5a336", sheet_count: 10, completed_sheet_count: 6, progress_percent: 60 }
];
const NOTIFICATIONS = [
  { id: "n-1", category: "study", title: "Daily review ready", body: "You have 7 questions due in Head & Neck Anatomy.", read_at: null, has_target: true, target_route: "/review/daily", created_at: "2026-12-22T11:20:00Z" },
  { id: "n-2", category: "content", title: "New sheet published", body: "Oral Histology — Sheet 07 (Dentinogenesis) is now available.", read_at: null, has_target: true, target_route: "/materials", created_at: "2026-12-22T08:45:00Z" },
  { id: "n-3", category: "streak", title: "9-day study streak", body: "Keep studying today to reach a 10-day streak.", read_at: "2026-12-21T20:00:00Z", has_target: true, target_route: "/progress", created_at: "2026-12-21T19:30:00Z" }
];

const launchOpts = process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {};

let browser;
try {
  await waitForServer();
  browser = await chromium.launch(launchOpts);

  const makePage = async ({ width, height, locale, theme }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.addInitScript(({ nextLocale, nextTheme }) => {
      window.localStorage.setItem("lock-in.locale", nextLocale);
      window.localStorage.setItem("lockin_locale", nextLocale);
      window.localStorage.setItem("lockin.locale", nextLocale);
      window.localStorage.setItem("lockin.themeSettings", JSON.stringify({ theme: nextTheme, autoTheme: false, character: "white" }));
    }, { nextLocale: locale, nextTheme: theme });

    await page.route("**/api/v1/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "audit-csrf" });
      if (pathname === "/api/v1/auth/session" || pathname === "/api/v1/account/me") {
        return json({
          authenticated: true,
          user: {
            id: "u-audit", email: "rami.student@lockin.ly",
            full_name: locale === "ar" ? "رامي حامد" : "Rami Hamed",
            name: locale === "ar" ? "رامي حامد" : "Rami Hamed",
            username: "rami_dent", preferred_language: locale, cohort_id: "dent-y1",
            email_verified: true, onboarding_required: false, welcome_required: false,
            theme_preference: theme, dynamic_theme: false, mascot_preference: "white",
            roles: ["student"], status: "active"
          }
        });
      }
      if (pathname === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student account" } }, 403);
      if (pathname === "/api/v1/subscriptions/current") return json({ has_access: true, free_access_v1_enabled: true, subscription: { status: "active" } });
      if (pathname === "/api/v1/entitlements/me") return json({ results: [] });
      if (pathname.includes("/notifications/summary")) return json({ unread_count: 2 });
      if (pathname.includes("/notifications")) return json({ results: NOTIFICATIONS, unread_count: 2, next_cursor: null });
      if (pathname.includes("/materials") || pathname.includes("/catalog/subjects")) return json({ results: MATERIALS, subjects: MATERIALS });
      if (pathname.includes("/policies")) return json({ version: "2026.10", accepted: true, acceptance_required: false });
      return json({});
    });
    return { ctx, page };
  };

  const settle = async (page, theme) => {
    await page.waitForSelector("#main-content", { timeout: 15000 });
    await page.evaluate((t) => {
      document.querySelectorAll("#startup-intro, .startup-intro").forEach((el) => el.remove());
      document.documentElement.setAttribute("data-theme", t);
    }, theme);
    await page.waitForTimeout(450);
  };

  const captured = [];
  const shoot = async (page, name) => {
    const file = `${name}.png`;
    await page.screenshot({ path: path.join(shotsDir, file), fullPage: false });
    captured.push(file);
  };

  for (const theme of ["night", "day", "dawn", "sunset"]) {
    const { ctx, page } = await makePage({ width: 1440, height: 900, locale: "ar", theme });
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
    await settle(page, theme);
    await shoot(page, `dashboard_desktop_ar_${theme}`);
    if (theme === "night") {
      await page.click(".rail-expand"); await page.waitForTimeout(350); await shoot(page, "drawer_desktop_ar_night");
      await page.click(".drawer-close"); await page.waitForTimeout(300);
      await page.click(".notification-bell"); await page.waitForTimeout(350); await shoot(page, "notifications_popover_desktop_ar_night");
      await page.keyboard.press("Escape"); await page.waitForTimeout(250);
      await page.click(".avatar-btn"); await page.waitForTimeout(350); await shoot(page, "account_menu_desktop_ar_night");
      await page.keyboard.press("Escape"); await page.waitForTimeout(250);
      await page.goto(`${baseUrl}/#/materials`, { waitUntil: "networkidle" }); await settle(page, theme); await shoot(page, "materials_hub_desktop_ar_night");
      await page.goto(`${baseUrl}/#/notifications`, { waitUntil: "networkidle" }); await settle(page, theme); await shoot(page, "notifications_page_desktop_ar_night");
    }
    await ctx.close();
  }

  for (const theme of ["night", "day"]) {
    const { ctx, page } = await makePage({ width: 1440, height: 900, locale: "en", theme });
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" }); await settle(page, theme);
    await shoot(page, `dashboard_desktop_en_${theme}`); await ctx.close();
  }

  for (const locale of ["ar", "en"]) {
    const { ctx, page } = await makePage({ width: 820, height: 1180, locale, theme: "night" });
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" }); await settle(page, "night");
    await shoot(page, `dashboard_ipad_${locale}_night`); await ctx.close();
  }

  for (const locale of ["ar", "en"]) {
    const { ctx, page } = await makePage({ width: 390, height: 844, locale, theme: "night" });
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" }); await settle(page, "night");
    await shoot(page, `dashboard_iphone_${locale}_night`);
    if (locale === "ar") {
      await page.click(".bottom-nav button"); await page.waitForTimeout(400); await shoot(page, "drawer_iphone_ar_night");
      await page.click(".drawer-close"); await page.waitForTimeout(300);
      await page.click(".avatar-btn"); await page.waitForTimeout(350); await shoot(page, "account_menu_iphone_ar_night");
      await page.click(".account-menu-close"); await page.waitForTimeout(300);
      await page.click(".notification-bell"); await page.waitForTimeout(350); await shoot(page, "notifications_popover_iphone_ar_night");
    }
    await ctx.close();
  }

  {
    const { ctx, page } = await makePage({ width: 390, height: 844, locale: "ar", theme: "day" });
    await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" }); await settle(page, "day");
    await shoot(page, "dashboard_iphone_ar_day"); await ctx.close();
  }

  const galleryHtml = fs.readFileSync(path.join(__dirname, "phase2_current_audit.html"), "utf8")
    .replaceAll("phase2_current_audit/screenshots/", "screenshots/");
  fs.writeFileSync(path.join(outRoot, "phase2_current_audit.html"), galleryHtml, "utf8");
  console.log(`Captured ${captured.length} current screenshots + phase2_current_audit.html in ${outRoot}`);
} finally {
  if (browser) await browser.close();
  server.kill();
}
