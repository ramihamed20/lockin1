import { expect, test } from "@playwright/test";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { studentSession, fulfillAccessContract } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { signE2eLease } from "./fixtures/offlineLease.js";
import { readFileSync } from "node:fs";
const entryAsset=readFileSync(new URL("../dist/index.html",import.meta.url),"utf8").match(/<script type="module"[^>]*src="([^"]+)"/)[1];
const entryPattern="**"+entryAsset;

async function setup(page,locale="en",theme="day"){
 await withoutServiceWorker(page);
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.addInitScript(({locale})=>{localStorage.setItem("lock-in.locale",locale);localStorage.setItem("lock-in.pwa-launch.dismissed-at",String(Date.now()));},{locale});
 const user=studentSession({id:"recovery-demo",full_name:"Nour Ahmed",preferred_language:locale,theme_settings:{theme,character:"white",autoTheme:false},policy_version:POLICY_VERSION,policy_accepted_at:"2026-12-01T12:00:00Z"});
 await page.route("**/api/v1/**", async route=>{
  const {pathname}=new URL(route.request().url());
  if(await fulfillAccessContract(route,pathname))return;
  if(pathname==="/api/v1/auth/session"||pathname==="/api/v1/account/profile")return route.fulfill({json:{user}});
  if(pathname==="/api/v1/operations/session")return route.fulfill({status:403,json:{detail:"Student"}});
  if(pathname==="/api/v1/offline/lease/")return route.fulfill({json:{lease:signE2eLease(user.id)}});
  if(pathname==="/api/v1/offline/manifest/")return route.fulfill({json:{items:[],subjects:[],version:1}});
  if(pathname==="/api/v1/focus/lock-in")return route.fulfill({json:{active_session:null}});
  if(pathname==="/api/v1/notifications/summary")return route.fulfill({json:{revision:1,unread_count:0}});
  return route.fulfill({status:404,json:{error:{code:"not_found",message:"Not used by fixture"}}});
 });
}
test("initial module fails, standalone recovery displays, retry restores the app",async({page})=>{
 test.setTimeout(50000);
 await page.setViewportSize({width:390,height:844});
 await setup(page,"ar");
 let fails=true, blocked=0;
 await page.route(entryPattern,route=>{if(fails){blocked++;return route.abort("failed");}return route.continue();});
 await page.goto("/#/bookmarks",{waitUntil:"domcontentloaded"});
 const recovery=page.locator("[data-recovery-boot]");
 await expect(recovery).toBeVisible({timeout:25000});
 expect(blocked).toBeGreaterThan(0);
 await expect(page.locator("#root")).toBeEmpty();
 await expect(recovery).toContainText("تعذر فتح Lock-in");
 await expect(recovery).not.toContainText(/ERR_|HTTP|502|\.js/);
 await page.evaluate(()=>localStorage.setItem("synthetic-saved-work","keep-me"));
 fails=false;
 await recovery.locator("a").click();
 await expect(page.locator("#startup-intro")).toHaveCount(0,{timeout:20000});
 await expect(page.locator(".pwa-app-root")).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem("synthetic-saved-work"))).toBe("keep-me");
});
test("CSS watchdog displays recovery even when both entry and startup script fail",async({page})=>{
 test.setTimeout(55000);
 await page.setViewportSize({width:820,height:1180});
 await setup(page);
 let fails=true, blocked=0;
 await page.route(entryPattern,route=>{if(fails){blocked++;return route.abort("failed");}return route.continue();});
 await page.route("**/startup-motion.js",route=>fails?route.abort("failed"):route.continue());
 await page.goto("/#/bookmarks",{waitUntil:"domcontentloaded"});
 const recovery=page.locator("[data-recovery-boot]");
 await expect(recovery).toBeHidden();
 await expect(recovery).toBeVisible({timeout:26000});
 expect(blocked).toBeGreaterThan(0);
 await expect(page.locator("#root")).toBeEmpty();
 await expect(recovery).toContainText("Could not open Lock-in");
 fails=false;
 await recovery.locator("a").click();
 await expect(page.locator("#startup-intro")).toHaveCount(0,{timeout:20000});
 await expect(page.locator(".pwa-app-root")).toBeVisible();
});
test("standalone origin error page does not depend on the application bundle",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await withoutServiceWorker(page);
 await page.addInitScript(()=>localStorage.setItem("lock-in.locale","ar"));
 await page.route(entryPattern,route=>route.abort("failed"));
 await page.goto("/recovery-unavailable.html");
 const state=page.locator("[data-recovery-page]");
 await expect(state).toContainText("Lock-in غير متاح مؤقتاً");
 await expect(state.locator("a")).toHaveAttribute("href","/");
 await expect(state).not.toContainText(/502|503|504|HTTP/);
});

test("a lazy route chunk failure offers reload without showing the module diagnostic",async({page})=>{
 test.setTimeout(55000);
 await page.setViewportSize({width:390,height:844});
 await setup(page);
 let fails=true, blocked=0;
 await page.route("**/assets/Questions-*.js",route=>{if(fails){blocked++;return route.abort("failed");}return route.continue();});
 await page.goto("/#/questions");
 const state=page.locator(".app-recovery-panel");
 await expect(state).toBeVisible({timeout:20000});
 expect(blocked).toBeGreaterThan(0);
 await expect(state).not.toContainText(/\.js|ERR_|Transfer|STALE_CLIENT_BUILD/);
 await expect(state.getByRole("button",{name:"Reload Lock-in"})).toBeVisible();
 await page.locator("#startup-intro").waitFor({state:"detached",timeout:10000});
 fails=false;
 await state.getByRole("button",{name:"Reload Lock-in"}).click();
 await expect(page.locator(".app-recovery-panel")).toHaveCount(0,{timeout:20000});
 await expect(page.locator("#startup-intro")).toHaveCount(0,{timeout:20000});
});
