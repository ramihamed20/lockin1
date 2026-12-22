import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const outRoot = path.resolve(process.argv[2] || path.join(process.cwd(), "output", "auth-redesign-preview"));
const shotsDir = path.join(outRoot, "screenshots_redesign");
fs.mkdirSync(shotsDir, { recursive: true });

const port = process.env.PREVIEW_PORT || "4181";
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn("node", ["scripts/serve-dist.mjs"], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: port },
  stdio: "ignore"
});

const COHORTS = [
  {
    id: "dent-y1", code: "UOT-DENT-Y1", name: "Year 1", name_ar: "السنة الأولى",
    university: "University of Tripoli", university_ar: "جامعة طرابلس",
    college: "Dentistry", college_ar: "طب وجراحة الفم والأسنان",
    specialty: "General Dentistry", specialty_ar: "طب الأسنان العام",
    year_number: 1, is_active: true
  },
  {
    id: "med-y1", code: "UOT-MED-Y1", name: "Year 1", name_ar: "السنة الأولى",
    university: "University of Tripoli", university_ar: "جامعة طرابلس",
    college: "Medicine", college_ar: "الطب البشري",
    specialty: "General Medicine", specialty_ar: "الطب العام",
    year_number: 1, is_active: true
  }
];

async function waitForServer() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(baseUrl);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start on ${baseUrl}`);
}

const launchOpts = process.env.PLAYWRIGHT_CHROME_PATH
  ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
  : {};

let browser;
try {
  await waitForServer();
  browser = await chromium.launch(launchOpts);

  const makePage = async ({ width, height, locale, theme, authedWelcome = false }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.addInitScript(({ nextLocale, nextTheme }) => {
      window.localStorage.setItem("lockin_locale", nextLocale);
      window.localStorage.setItem("lockin.locale", nextLocale);
      window.localStorage.setItem("lockin.themeSettings", JSON.stringify({ theme: nextTheme, autoTheme: false, character: "boy" }));
    }, { nextLocale: locale, nextTheme: theme });

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.includes("/auth/csrf")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ csrf_token: "preview-csrf" }) });
      if (url.includes("/auth/oauth/providers")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ providers: { google: true, apple: false }, google_client_id: "", passkeys: true }) });
      if (url.includes("/education/cohorts") || url.includes("/auth/cohorts")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ results: COHORTS, cohorts: COHORTS }) });
      if (url.includes("/auth/session") || url.includes("/account/me")) {
        if (authedWelcome) {
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              authenticated: true,
              user: {
                id: "u-preview", email: "student@lockin.ly", full_name: "Rami Hamed", username: "rami",
                preferred_language: locale, cohort_id: "dent-y1", email_verified: true,
                onboarding_required: false, welcome_required: true,
                theme_preference: theme, dynamic_theme: false, mascot_preference: "boy"
              }
            })
          });
        }
        return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "Authentication credentials were not provided." }) });
      }
      if (url.includes("/subscriptions/current")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ has_access: true, free_access_v1_enabled: true, subscription: { status: "none" } }) });
      if (url.includes("/entitlements/me")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ results: [] }) });
      if (url.includes("/my-group")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ available: false }) });
      if (url.includes("/auth/register")) return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ status: "verification_required", email_delivery: "sent" }) });
      if (url.includes("/auth/password-reset/verify-code")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "verified", email: "student@lockin.ly", expires_in: 600 }) });
      if (url.includes("/auth/password-reset/grant")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ active: false }) });
      if (url.includes("/auth/password-reset")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "sent", email_delivery: "sent" }) });
      if (url.includes("/policies")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ version: "2026.10", effective_at: "2026-10-16T00:00:00Z" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    return { ctx, page };
  };

  const settle = async (page, { locale, theme, switchLang = true, selector = "h1" }) => {
    await page.waitForSelector(selector, { timeout: 15000 });
    await page.evaluate((t) => {
      document.querySelectorAll("#startup-intro, .startup-intro").forEach((el) => el.remove());
      document.documentElement.setAttribute("data-theme", t === "day" ? "day" : "night");
    }, theme);
    if (switchLang) {
      const sel = page.locator(".auth-v2-language select, .public-info-language select");
      if (await sel.count()) await sel.first().selectOption(locale);
    }
    await page.waitForTimeout(200);
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-theme", t === "day" ? "day" : "night");
    }, theme);
    await page.waitForTimeout(120);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) throw new Error(`Horizontal overflow detected: ${overflow}px`);
  };

  const DEVICES = [
    { key: "desktop", width: 1440, height: 900 },
    { key: "ipad", width: 820, height: 1180 },
    { key: "iphone", width: 390, height: 844 }
  ];

  const captured = [];

  for (const device of DEVICES) {
    for (const locale of ["ar", "en"]) {
      for (const theme of ["day", "night"]) {
        const { ctx, page } = await makePage({ ...device, locale, theme });
        await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
        await settle(page, { locale, theme });

        await page.screenshot({ path: path.join(shotsDir, `login_${device.key}_${locale}_${theme}.png`), fullPage: true });
        captured.push(`login_${device.key}_${locale}_${theme}.png`);

        await page.click(".auth-v2-switch button");
        await page.waitForSelector("#auth-name", { timeout: 5000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(shotsDir, `signup_${device.key}_${locale}_${theme}.png`), fullPage: true });
        captured.push(`signup_${device.key}_${locale}_${theme}.png`);

        if (device.key !== "ipad") {
          await page.fill("#auth-name", locale === "ar" ? "رامي حامد" : "Rami Hamed");
          await page.fill("#auth-email", "student@lockin.ly");
          await page.fill("#auth-password", "StrongPass!2026");
          await page.fill("#auth-confirm", "StrongPass!2026");
          await page.click(".auth-v2-primary");
          await page.waitForSelector("#auth-college", { state: "visible", timeout: 5000 });
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shotsDir, `studypath_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`studypath_${device.key}_${locale}_${theme}.png`);

          await page.selectOption("#auth-college", { index: 1 });
          await page.waitForTimeout(80);
          await page.selectOption("#auth-specialty", { index: 1 });
          await page.waitForTimeout(80);
          await page.selectOption("#auth-cohort", { index: 1 });
          await page.check("#auth-policies");
          await page.click(".auth-v2-primary");
          await page.waitForSelector("#auth-code", { timeout: 5000 });
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shotsDir, `verify_otp_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`verify_otp_${device.key}_${locale}_${theme}.png`);
        }
        await ctx.close();
      }
    }
  }

  for (const device of [DEVICES[0], DEVICES[2]]) {
    for (const locale of ["ar", "en"]) {
      for (const theme of ["day", "night"]) {
        {
          const { ctx, page } = await makePage({ ...device, locale, theme });
          await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
          await settle(page, { locale, theme });
          await page.click(".auth-v2-options button");
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shotsDir, `forgot_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`forgot_${device.key}_${locale}_${theme}.png`);

          await page.fill("#auth-email", "student@lockin.ly");
          await page.click(".auth-v2-primary");
          await page.waitForSelector("#auth-reset-code", { timeout: 5000 });
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shotsDir, `reset_otp_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`reset_otp_${device.key}_${locale}_${theme}.png`);

          await page.fill("#auth-reset-code", "123456");
          await page.waitForSelector("#auth-reset-password", { timeout: 5000 });
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shotsDir, `reset_new_password_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`reset_new_password_${device.key}_${locale}_${theme}.png`);
          await ctx.close();
        }
        {
          const { ctx, page } = await makePage({ ...device, locale, theme });
          await page.goto(`${baseUrl}/#/reset-password?token=demo-token`, { waitUntil: "networkidle" });
          await settle(page, { locale, theme });
          await page.screenshot({ path: path.join(shotsDir, `reset_link_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`reset_link_${device.key}_${locale}_${theme}.png`);
          await ctx.close();
        }
        {
          const { ctx, page } = await makePage({ ...device, locale, theme });
          await page.goto(`${baseUrl}/#/terms`, { waitUntil: "networkidle" });
          await settle(page, { locale, theme, switchLang: true });
          await page.screenshot({ path: path.join(shotsDir, `terms_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`terms_${device.key}_${locale}_${theme}.png`);
          await ctx.close();
        }
        {
          const { ctx, page } = await makePage({ ...device, locale, theme, authedWelcome: true });
          await page.goto(`${baseUrl}/#/`, { waitUntil: "networkidle" });
          await settle(page, { locale, theme, switchLang: false, selector: "#welcome-title" });
          await page.screenshot({ path: path.join(shotsDir, `onboarding_${device.key}_${locale}_${theme}.png`), fullPage: true });
          captured.push(`onboarding_${device.key}_${locale}_${theme}.png`);
          await ctx.close();
        }
      }
    }
  }

  const previewHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Lock-in — معاينة إعادة تصميم واجهات المصادقة وما قبل الدخول (PR #177)</title>
  <style>
    :root { --bg:#0b0d12; --surface:#12151e; --surface-2:#181c27; --border:rgba(255,255,255,.09); --border-strong:rgba(255,255,255,.18); --ink:#f3f5f9; --muted:#98a2b3; --gold:#f0be3f; --gold-ink:#141108; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","IBM Plex Sans Arabic",Roboto,sans-serif; background:var(--bg); color:var(--ink); line-height:1.5; }
    .header { position:sticky; top:0; z-index:20; backdrop-filter:blur(12px); background:rgba(11,13,18,.88); border-bottom:1px solid var(--border); padding:14px 20px; }
    .header-inner { max-width:1280px; margin:0 auto; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
    .title h1 { margin:0; font-size:17px; font-weight:650; }
    .title p { margin:2px 0 0; font-size:12.5px; color:var(--muted); }
    .controls { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .seg { display:inline-flex; padding:3px; background:var(--surface); border:1px solid var(--border); border-radius:10px; gap:2px; }
    .seg button { border:0; background:transparent; color:var(--muted); font:600 12.5px/1 inherit; padding:7px 11px; border-radius:7px; cursor:pointer; }
    .seg button.active { background:var(--gold); color:var(--gold-ink); }
    .main { max-width:1280px; margin:0 auto; padding:20px; display:grid; gap:20px; }
    .tabs { display:flex; flex-wrap:wrap; gap:6px; }
    .tabs button { border:1px solid var(--border); background:var(--surface); color:var(--muted); font:550 13px/1 inherit; padding:9px 14px; border-radius:10px; cursor:pointer; }
    .tabs button.active { border-color:var(--gold); color:var(--gold); background:rgba(240,190,63,.08); }
    .stage { background:var(--surface); border:1px solid var(--border); border-radius:18px; padding:20px; display:grid; gap:14px; justify-items:center; }
    .meta { width:100%; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; font-size:13px; color:var(--muted); }
    .shot img { display:block; max-width:100%; max-height:76vh; width:auto; height:auto; border-radius:14px; border:1px solid var(--border-strong); box-shadow:0 20px 44px -16px rgba(0,0,0,.6); }
    .grid-all { display:grid; grid-template-columns:repeat(auto-fill,minmax(260px,1fr)); gap:14px; }
    .thumb { background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:10px; display:grid; gap:8px; cursor:pointer; }
    .thumb:hover { border-color:var(--gold); }
    .thumb img { width:100%; height:180px; object-fit:cover; object-position:top; border-radius:9px; border:1px solid var(--border); }
    .thumb span { font-size:12px; color:var(--muted); text-align:center; }
  </style>
</head>
<body>
  <header class="header"><div class="header-inner">
    <div class="title"><h1>Lock-in — معاينة إعادة التصميم الكاملة (PR #177)</h1><p>${captured.length} لقطة شاشة حقيقية · 0 تجاوز أفقي · العربية RTL / English LTR · ليلي / نهاري</p></div>
    <div class="controls">
      <div class="seg" id="device-seg"><button data-val="desktop" class="active">Desktop</button><button data-val="ipad">iPad</button><button data-val="iphone">iPhone</button></div>
      <div class="seg" id="locale-seg"><button data-val="ar" class="active">العربية RTL</button><button data-val="en">English LTR</button></div>
      <div class="seg" id="theme-seg"><button data-val="night" class="active">ليلي Dark</button><button data-val="day">نهاري Light</button></div>
    </div>
  </div></header>
  <main class="main">
    <nav class="tabs" id="screen-tabs">
      <button data-screen="login" class="active">تسجيل الدخول + Passkey</button>
      <button data-screen="signup">إنشاء حساب (خطوة 1)</button>
      <button data-screen="studypath">المسار الدراسي (خطوة 2)</button>
      <button data-screen="verify_otp">التحقق برمز OTP</button>
      <button data-screen="forgot">نسيت كلمة المرور (خطوة 1)</button>
      <button data-screen="reset_otp">رمز الاستعادة OTP (خطوة 2)</button>
      <button data-screen="reset_new_password">كلمة المرور الجديدة (خطوة 3)</button>
      <button data-screen="reset_link">رابط تعيين كلمة المرور</button>
      <button data-screen="terms">الشروط والخصوصية</button>
      <button data-screen="onboarding">شاشة الترحيب Onboarding</button>
    </nav>
    <section class="stage"><div class="meta"><span id="shot-caption"></span></div><div class="shot" id="preview-frame"></div></section>
    <section><div class="grid-all" id="thumb-grid"></div></section>
  </main>
  <script>
    const SCREENS = [
      { id:"login", label:"تسجيل الدخول + Google + Passkey", devices:["desktop","ipad","iphone"] },
      { id:"signup", label:"إنشاء حساب (الخطوة 1)", devices:["desktop","ipad","iphone"] },
      { id:"studypath", label:"اختيار المسار الدراسي (الخطوة 2)", devices:["desktop","iphone"] },
      { id:"verify_otp", label:"التحقق من البريد برمز OTP", devices:["desktop","iphone"] },
      { id:"forgot", label:"استعادة كلمة المرور (الخطوة 1: البريد)", devices:["desktop","iphone"] },
      { id:"reset_otp", label:"استعادة كلمة المرور (الخطوة 2: رمز OTP)", devices:["desktop","iphone"] },
      { id:"reset_new_password", label:"استعادة كلمة المرور (الخطوة 3: كلمة المرور الجديدة)", devices:["desktop","iphone"] },
      { id:"reset_link", label:"رابط تعيين كلمة المرور", devices:["desktop","iphone"] },
      { id:"terms", label:"صفحة الشروط والسياسات", devices:["desktop","iphone"] },
      { id:"onboarding", label:"شاشة الترحيب والإعداد الأولي", devices:["desktop","iphone"] }
    ];
    const state = { screen:"login", device:"desktop", locale:"ar", theme:"night" };
    function render() {
      const def = SCREENS.find(s => s.id === state.screen) || SCREENS[0];
      const d = def.devices.includes(state.device) ? state.device : def.devices[0];
      const src = "screenshots_redesign/" + def.id + "_" + d + "_" + state.locale + "_" + state.theme + ".png";
      document.getElementById("shot-caption").textContent = def.label + " · " + d.toUpperCase() + " · " + (state.locale === "ar" ? "العربية RTL" : "English LTR") + " · " + (state.theme === "night" ? "ليلي" : "نهاري");
      document.getElementById("preview-frame").innerHTML = '<img src="' + src + '" alt="' + def.label + '" />';
      const grid = document.getElementById("thumb-grid");
      grid.innerHTML = SCREENS.map(s => {
        const sd = s.devices.includes(state.device) ? state.device : s.devices[0];
        return '<div class="thumb" data-pick="' + s.id + '"><img src="screenshots_redesign/' + s.id + '_' + sd + '_' + state.locale + '_' + state.theme + '.png" loading="lazy" alt="' + s.label + '" /><span>' + s.label + '</span></div>';
      }).join("");
      grid.querySelectorAll(".thumb").forEach(el => {
        el.onclick = () => {
          state.screen = el.dataset.pick;
          document.querySelectorAll("#screen-tabs button").forEach(b => b.classList.toggle("active", b.dataset.screen === state.screen));
          render();
          window.scrollTo({ top:0, behavior:"smooth" });
        };
      });
    }
    ["device","locale","theme"].forEach(k => {
      document.getElementById(k + "-seg").querySelectorAll("button").forEach(btn => {
        btn.onclick = () => { state[k] = btn.dataset.val; btn.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn)); render(); };
      });
    });
    document.getElementById("screen-tabs").querySelectorAll("button").forEach(btn => {
      btn.onclick = () => { state.screen = btn.dataset.screen; btn.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn)); render(); };
    });
    render();
  </script>
</body>
</html>`;

  fs.writeFileSync(path.join(outRoot, "auth_redesign_preview.html"), previewHtml, "utf8");
  console.log(`Captured ${captured.length} screenshots and wrote auth_redesign_preview.html in ${outRoot}`);
} finally {
  if (browser) await browser.close();
  server.kill();
}
