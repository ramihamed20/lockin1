import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

async function worker({ network, precache = async () => undefined }) {
  let receive, plugin;
  const origin = "https://example.test";
  const source = await readFile(new URL("../src/service-worker.js", import.meta.url), "utf8");
  runInNewContext(source.replace(/^import .+;$/gm,""),{
    __APP_VERSION__: "test", URL, Headers, Response,
    fetch: network, matchPrecache: precache,
    allowsRuntimeResponse: () => false,
    clientsClaim() {}, cleanupOutdatedCaches() {}, precacheAndRoute() {},
    addPlugins(plugins) { plugin=plugins[0]; },
    self: {
      __WB_MANIFEST: ["index.html","recovery-unavailable.html"],
      location: {origin}, registration:{scope:origin+"/"},
      addEventListener(type,handler){if(type==="fetch")receive=handler;}
    }
  });
  return { plugin, dispatch(path,mode="navigate"){
    let response;
    receive({request:{url:origin+path,method:"GET",mode,cache:"default",headers:new Headers()},
      respondWith(value){assert.equal(response,undefined,"navigation must not be answered twice");response=value;}
    });
    return response;
  }};
}
const offline=async()=>{throw new Error("offline");};
test("offline app shell remains preferred, with public recovery only when missing",async()=>{
  const cached=new Response("cached app",{headers:{"Content-Type":"text/html"}});
  const a=await worker({network:offline,precache:async path=>path==="/index.html"?cached:undefined});
  assert.equal(await a.dispatch("/"),cached);
  const b=await worker({network:offline,precache:async path=>path==="/recovery-unavailable.html"?new Response("Lock-in recovery"):undefined});
  const result=await b.dispatch("/");
  assert.equal(result.status,503);assert.equal(result.headers.get("Cache-Control"),"no-store");assert.equal(await result.text(),"Lock-in recovery");
});
test("even both evicted caches have a plain recovery page and protected requests are untouched",async()=>{
  const w=await worker({network:offline,precache:async()=>{throw new Error("Cache removed");}});
  const result=await w.dispatch("/");
  assert.equal(result.status,503);
  const html=await result.text();
  assert.match(html,/حاول مجدداً/);assert.doesNotMatch(html,/Cache removed|Traceback|503/);
  assert.equal(w.dispatch("/api/v1/auth/session"),undefined);
  assert.equal(w.dispatch("/index.html"),undefined,"Workbox owns index navigation");
  assert.equal(await w.plugin.handlerDidError({request:{mode:"no-cors",url:"https://example.test/assets/a.js"}}),undefined);
  const indexResponse=await w.plugin.handlerDidError({request:{mode:"navigate",url:"https://example.test/index.html"}});
  assert.equal(indexResponse.status,503);
});
test("document gateway errors are replaced without normalising their status to success",async()=>{
  const w=await worker({network:async()=>new Response("private upstream trace",{status:502})});
  const response=await w.dispatch("/");
  assert.equal(response.status,502);
  assert.doesNotMatch(await response.text(),/private upstream trace|502/);
});
test("edge document recovery is scoped and preserves the original error status",async()=>{
  for(const path of ["../nginx/default.conf","../../deploy/staging/nginx.conf"]){
    const source=await readFile(new URL(path,import.meta.url),"utf8");
    assert.match(source,/location = \/ \{\s*error_page 404 500 502 503 504 \/recovery-unavailable.html;/);
    assert.match(source,/location @public_not_found \{\s*proxy_intercept_errors on;\s*error_page 500 502 503 504 \/recovery-unavailable.html;/);
    const api=source.split("location /api/ {")[1].split("\n    }")[0];
    assert.doesNotMatch(api,/error_page|proxy_intercept_errors/);
    assert.doesNotMatch(source,/error_page[^;]+=200\s+\/recovery-unavailable/);
  }
});

test("elapsed startup time alone is not rendered as a confirmed application failure", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const boot = html.split("data-recovery-boot")[1];
  assert.match(boot, /data-recovery-title>Still opening Lock-in</);
  assert.match(boot, /data-recovery-retry>Reload</);
  assert.doesNotMatch(boot, /Could not open Lock-in/);
});

async function bootMotion({ locale = "en", boot = true } = {}) {
  const listeners = new Map();
  const timers = new Map();
  const fields = Object.fromEntries(["title", "description", "retry"].map(key => [key, {
    textContent: "", addEventListener(type, handler) { listeners.set(type, handler); }
  }]));
  const intro = { isConnected: true, dataset: {}, hasAttribute: () => false, removeAttribute() {} };
  const recovery = {
    hasAttribute: () => boot,
    querySelector(selector) { return fields[selector.slice("[data-recovery-".length, -1)]; }
  };
  class Script {}
  let reloads = 0;
  const source = await readFile(new URL("../public/startup-motion-v2.js", import.meta.url), "utf8");
  runInNewContext(source, {
    document: {
      documentElement: { lang: "en" },
      getElementById: () => boot ? intro : null,
      querySelector: () => recovery
    },
    navigator: { language: "en" },
    localStorage: { getItem: key => key === "lock-in.locale" ? locale : null },
    matchMedia: () => ({ matches: true }),
    setTimeout(callback, delay) { timers.set(delay, callback); },
    clearTimeout() {},
    HTMLScriptElement: Script,
    window: {
      addEventListener(type, handler) { listeners.set(type, handler); },
      location: { reload() { reloads++; } }
    }
  });
  return { intro, fields, listeners, Script, timers, reloads: () => reloads };
}

test("only a confirmed module error changes the slow startup state to failure", async () => {
  for (const [locale, pending, failed] of [
    ["en", "Still opening Lock-in", "Could not open Lock-in"],
    ["ar", "لا يزال Lock-in قيد الفتح", "تعذر فتح Lock-in"]
  ]) {
    const b = await bootMotion({ locale });
    assert.equal(b.fields.title.textContent, pending);
    assert.equal(b.intro.dataset.recovery, undefined);
    b.timers.get(20_000)();
    assert.equal(b.intro.dataset.recovery, "waiting");
    assert.equal(b.fields.title.textContent, pending);
    b.listeners.get("error")({ target: {} });
    assert.equal(b.fields.title.textContent, pending);
    const module = new b.Script();
    module.type = "module";
    b.listeners.get("error")({ target: module });
    assert.equal(b.intro.dataset.recovery, "visible");
    assert.equal(b.fields.title.textContent, failed);
    b.timers.get(20_000)();
    assert.equal(b.intro.dataset.recovery, "visible");
    b.listeners.get("click")({ preventDefault() {} });
    assert.equal(b.reloads(), 1);
  }
});

test("the standalone server recovery page remains a real failure state", async () => {
  const b = await bootMotion({ boot: false });
  assert.equal(b.fields.title.textContent, "Lock-in is temporarily unavailable");
});

test("new network HTML does not ask an older service worker for stale startup script", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const recovery = await readFile(new URL("../public/recovery-unavailable.html", import.meta.url), "utf8");
  const vite = await readFile(new URL("../vite.config.js", import.meta.url), "utf8");
  assert.match(html, /startup-motion-v2\.js/);
  assert.match(recovery, /startup-motion-v2\.js/);
  assert.match(vite, /"startup-motion-v2\.js"/);
  assert.doesNotMatch(html, /startup-motion\.js/);
});
