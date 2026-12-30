import { fileURLToPath } from "node:url";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

// The reader's toolbar layout contract: one row on a phone with one document
// open, the writing tools first and on screen, Undo/Redo pinned beside them,
// and every action dropped for room still reachable from More.

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

async function mockWorkspace(page, { language = "en" } = {}) {
  await withoutServiceWorker(page);
  await page.route('**/e2e-fixtures/pdf/**', route => route.fulfill({ path: fileURLToPath(new URL('./fixtures/pdf/sheet-41.pdf', import.meta.url)), contentType: 'application/pdf' }));
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "toolbar-student", email: "toolbar@example.test", full_name: "Toolbar Student", preferred_language: language, status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
      });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ active_session: null }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by toolbar tests" } }) });
  });
}

async function openWorkspace(page, viewport, options) {
  await mockWorkspace(page, options);
  await page.setViewportSize(viewport);
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
}



test('offline jump timings', async ({page})=>{
 page.on("pageerror",err=>console.log(err.message)); await openWorkspace(page,{width:820,height:1180});
 await page.waitForFunction(()=>document.querySelector('[data-pdf-page="1"] .is-visible')?.width>0);
 await page.waitForTimeout(1800); console.log(await page.locator("[data-pdf-page]").count());
 console.log(await page.evaluate(async()=>{
 const frame=()=>new Promise(r=>requestAnimationFrame(r)), results=[];
 for(const n of [20,38,5,20,38,5]){
 const el=document.querySelector('[data-pdf-page="'+n+'"]');
 const start=performance.now();
 el.scrollIntoView({block:'start',behavior:'instant'});
 let last=start, max=0, first=0,peak=0;
 do {
 await frame();
 const now=performance.now();
 max=Math.max(max,now-last);last=now;
 peak=Math.max(peak,[...document.querySelectorAll('.workspace-v2-a4-canvas')].reduce((s,a)=>s+a.width*a.height*4,0));
 if(!first && el.querySelector('.is-visible')?.width>0)first=Math.round(now-start);
 }while(last-start<750);
 results.push([n,first,Math.round(max),Math.round(peak/1048576*10)/10]);
 }
 return results;
 }));
});
