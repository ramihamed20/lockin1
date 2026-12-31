import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { signE2eLease } from "./fixtures/offlineLease.js";
for(const [name,width,height,locale,theme] of [["phone-en-day",390,844,"en","day"],["ipad-ar-night",820,1180,"ar","night"]]){
 test(name+" error states and recovery",async({page})=>{
  await page.setViewportSize({width,height});
  await withoutServiceWorker(page);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.addInitScript(({locale})=>{localStorage.setItem("lock-in.locale",locale); localStorage.setItem("lock-in.pwa-launch.dismissed-at",String(Date.now()));},{locale});
  const user=studentSession({id:"error-preview-student",full_name:"Nour Ahmed",preferred_language:locale,theme_settings:{theme,character:"white",autoTheme:false},policy_version:POLICY_VERSION,policy_accepted_at:"2026-12-01T12:00:00Z"});
  let failure="server";
  await page.route("**/api/v1/**",async route=>{
   const {pathname}=new URL(route.request().url());
   const json=(payload,status=200,headers={})=>route.fulfill({status,json:payload,headers});
   if(await fulfillAccessContract(route,pathname))return;
   if(pathname==="/api/v1/auth/session"||pathname==="/api/v1/account/profile")return json({user});
   if(pathname==="/api/v1/auth/csrf")return json({csrf_token:"test"});
   if(pathname==="/api/v1/operations/session")return json({},403);
   if(pathname==="/api/v1/offline/lease/")return json({lease:signE2eLease(user.id)});
   if(pathname==="/api/v1/offline/manifest/")return json({items:[],subjects:[],version:1});
   if(pathname==="/api/v1/notifications/summary")return json({revision:1,unread_count:0});
   if(pathname==="/api/v1/bookmarks"){
    if(failure==="server")return json({error:{code:"request_failed",message:"HTTP 502 Bad Gateway /app/private.py",request_id:"private-ref"}},502);
    if(failure==="rate")return json({error:{code:"throttled",message:"HTTP 429",request_id:"private-ref"}},429,{"Retry-After":"5"});
    return json({count:0,results:[],next:null,previous:null});
   }
   return json({count:0,results:[],next:null,previous:null});
  });
  await page.goto("/#/bookmarks");
  const state=page.locator(".student-state.error-panel");
  await expect(state).toBeVisible();
  await page.locator("#startup-intro").waitFor({state:"detached",timeout:15000});
  await expect(state).not.toContainText(/HTTP|502|private-ref|private.py|request_failed/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await expect(state.getByRole("button")).toBeEnabled();
  failure="rate";
  await state.getByRole("button").click();
  await expect(state).toContainText(locale==="ar"?"لحظة من فضلك":"Give it a moment");
  await expect(state.getByRole("button")).toBeDisabled();
  await expect(state).not.toContainText(/HTTP|429|private-ref/);
  failure="";
  await expect(state.getByRole("button")).toBeEnabled({timeout:10000});
  await state.getByRole("button").click();
  await expect(page.getByTestId("bookmarks-empty-state")).toBeVisible();
  await page.goto("/#/missing-student-page");
  await expect(page.locator(".student-state.route-not-found")).toBeVisible();
  await expect(page.locator(".student-state.route-not-found a")).toHaveAttribute("href",/#\/$/);
 });
}
