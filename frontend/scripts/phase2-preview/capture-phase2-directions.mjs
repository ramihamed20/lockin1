import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.resolve(process.argv[2] || path.join(process.cwd(), "output", "phase2-design-directions"));
const shotsDir = path.join(outRoot, "screenshots");
fs.mkdirSync(shotsDir, { recursive: true });

const protoSrc = path.join(__dirname, "phase2_directions_prototype.html");
const protoDest = path.join(outRoot, "phase2_directions_prototype.html");
fs.copyFileSync(protoSrc, protoDest);

const launchOpts = process.env.PLAYWRIGHT_CHROME_PATH
  ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
  : {};

const DIRECTIONS = ["smart", "minimal", "workspace", "personalized"];
const DEVICES = [
  { key: "desktop", width: 1440, height: 900 },
  { key: "ipad", width: 820, height: 1180 },
  { key: "iphone", width: 390, height: 844 }
];

let browser;
try {
  browser = await chromium.launch(launchOpts);
  const captured = [];

  for (const dir of DIRECTIONS) {
    // 1. All 4 themes on Desktop AR
    for (const theme of ["night", "day", "dawn", "sunset"]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(`file://${protoSrc}?dir=${dir}&device=desktop&locale=ar&theme=${theme}&embed=1`);
      await page.waitForTimeout(180);
      const file = `${dir}_desktop_ar_${theme}.png`;
      await page.screenshot({ path: path.join(shotsDir, file) });
      captured.push(file);
      await ctx.close();
    }

    // 2. Desktop EN (night & day)
    for (const theme of ["night", "day"]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(`file://${protoSrc}?dir=${dir}&device=desktop&locale=en&theme=${theme}&embed=1`);
      await page.waitForTimeout(180);
      const file = `${dir}_desktop_en_${theme}.png`;
      await page.screenshot({ path: path.join(shotsDir, file) });
      captured.push(file);
      await ctx.close();
    }

    // 3. iPad & iPhone in AR & EN (night + day)
    for (const dev of DEVICES.slice(1)) {
      for (const locale of ["ar", "en"]) {
        for (const theme of ["night", "day"]) {
          const ctx = await browser.newContext({ viewport: { width: dev.width, height: dev.height }, deviceScaleFactor: 2 });
          const page = await ctx.newPage();
          await page.goto(`file://${protoSrc}?dir=${dir}&device=${dev.key}&locale=${locale}&theme=${theme}&embed=1`);
          await page.waitForTimeout(180);
          const file = `${dir}_${dev.key}_${locale}_${theme}.png`;
          await page.screenshot({ path: path.join(shotsDir, file) });
          captured.push(file);
          await ctx.close();
        }
      }
    }
  }

  // 4. Key interactive overlays on Lock-in Smart Study Workspace
  for (const [name, width, height, query] of [
    ["smart_desktop_ar_theme_picker.png", 1440, 900, "dir=smart&device=desktop&locale=ar&theme=night&overlay=theme&embed=1"],
    ["smart_iphone_ar_account_sheet.png", 390, 844, "dir=smart&device=iphone&locale=ar&theme=night&overlay=account&embed=1"]
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`file://${protoSrc}?${query}`);
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(shotsDir, name) });
    captured.push(name);
    await ctx.close();
  }

  console.log(`Captured ${captured.length} Phase-2 direction screenshots in ${outRoot}`);
} finally {
  if (browser) await browser.close();
}
