import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "@playwright/test";
import { CANDIDATE_SECTIONS } from "../src/lib/policyCandidate202612.js";

const base = "http://127.0.0.1:5087";
const writePdfs = process.argv.includes("--write-pdfs");
const viewports = [
  { width: 360, height: 800 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
];

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    for (const [lang, dir] of [["en", "ltr"], ["ar", "rtl"]]) {
      await page.goto(`${base}/policy-review.html?lang=${lang}`);
      await page.locator("h1").waitFor();
      assert.equal(await page.locator("html").getAttribute("lang"), lang);
      assert.equal(await page.locator("main").getAttribute("dir"), dir);
      assert.deepEqual(await page.locator(".public-info-section h2").allTextContents(),
        CANDIDATE_SECTIONS.map(({ title }) => title[lang]));
      assert.equal(await page.locator("input, button, form").count(), 0);

      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        assert(await page.evaluate(() =>
          document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        `${engine.name()} ${lang} at ${viewport.width}px overflows`);
      }
      await page.locator('a[href="#offline"]').click();
      assert.equal(new URL(page.url()).hash, "#offline");

      if (writePdfs && engine === chromium) {
        await page.evaluate(() => document.fonts.ready);
        await page.pdf({
          path: fileURLToPath(new URL(`../src/lib/policies/Lockin_User_Policies_2026_12_${lang}.pdf`, import.meta.url)),
          preferCSSPageSize: true,
          printBackground: true,
          tagged: true,
          outline: true,
        });
      }
      const downloadUrl = await page.locator("a[download]").getAttribute("href");
      const pdf = await page.request.get(new URL(downloadUrl, base).href);
      assert(pdf.ok());
      assert((await pdf.body()).subarray(0, 5).equals(Buffer.from("%PDF-")));
      await page.locator(`.policy-review-language a[lang="${lang === "ar" ? "en" : "ar"}"]`).click();
      await page.locator(`html[lang="${lang === "ar" ? "en" : "ar"}"] h1`).waitFor();
      console.log(`${engine.name()} ${lang}: three viewports, section links, language switch and PDF passed`);
    }
  } finally {
    await browser.close();
  }
}
