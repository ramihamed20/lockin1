// Run from tools/lockin-widget after npm run build. Uses an installed Chrome.
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const html = (await readFile("../../backend/apps/public_site/mcp_catalog.html", "utf8"))
  .replaceAll("__LOCKIN_ORIGIN__", "https://staging.lockin.ly");
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [language,theme,width] of [["ar","dark",320],["en","light",680]]) {
    const page = await browser.newPage({ viewport:{width,height:800}, colorScheme:theme });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.setContent('<iframe style="width:100%;height:780px;border:0"></iframe>');
    await page.evaluate(({html,language,theme}) => {
      const frame = document.querySelector("iframe");
      const item = {title:"Dental Anatomy",material_slug:"dental-anatomy",
        url:"https://staging.lockin.ly/materials/catalog/dental-anatomy"};
      window.addEventListener("message", ({data}) => {
        const tell = (payload) => frame.contentWindow.postMessage({jsonrpc:"2.0",...payload},"*");
        if (data.method === "ui/initialize") tell({id:data.id,result:{hostContext:{theme}}});
        if (data.method === "ui/notifications/initialized") tell({method:"ui/notifications/tool-result",
          params:{structuredContent:{language,subjects:Array(5).fill(item)}}});
        if (data.method === "ui/open-link") window.opened = data.params.url;
      });
      frame.srcdoc = html;
    }, {html,language,theme});
    const frame = page.frames()[1];
    await frame.waitForSelector("article svg", {timeout:5000});
    assert.equal(await frame.locator("article").count(),4);
    assert.equal(await frame.evaluate(() => document.documentElement.dir), language==="ar"?"rtl":"ltr");
    assert.equal(await frame.evaluate(() => document.documentElement.style.colorScheme),theme);
    assert(await frame.evaluate(() => document.body.scrollWidth <= innerWidth));
    await frame.locator("button").click();
    assert.equal(await frame.locator("article").count(),5);
    await frame.locator("a").first().click();
    await page.waitForFunction(() => window.opened === "https://staging.lockin.ly/materials/catalog/dental-anatomy");
    assert.deepEqual(errors,[]);
    console.log(language,theme,width,"passed");
    await page.close();
  }
} finally {
  await browser.close();
}
