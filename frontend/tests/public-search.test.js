import { SETTINGS_SECTIONS } from "../src/lib/settingsNavigation.js";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { buildPublicFiles, knowledge, pruneWithdrawnPages, verifyKnowledgeEvidence, writePublicKnowledge } from "../scripts/build-public-knowledge.mjs";
const { paths: pages } = buildPublicFiles();
const readPublic = (path) => readFile(new URL("../public/" + path, import.meta.url), "utf8");
function robotGroups(source) {
  const groups=[]; let group;
  for(const raw of source.split("\n")) {
    const line=raw.split("#",1)[0].trim(); if(!line) continue;
    const colon=line.indexOf(":"), key=line.slice(0,colon).toLowerCase(), value=line.slice(colon+1).trim();
    if(key==="user-agent") { if(!group || group.rules.length){group={agents:[],rules:[]};groups.push(group);}group.agents.push(value.toLowerCase()); }
    else if(group && ["allow","disallow"].includes(key)) group.rules.push({allow:key==="allow",path:value});
  }
  return groups;
}
function canCrawl(groups,agent,path) {
  const exact=groups.filter((group)=>group.agents.includes(agent.toLowerCase()));
  const selected=exact.length?exact:groups.filter((group)=>group.agents.includes("*"));
  const matches=selected.flatMap((group)=>group.rules).filter((rule)=>rule.path && (rule.path.endsWith("$")?path===rule.path.slice(0,-1):path.startsWith(rule.path)));
  matches.sort((a,b)=>b.path.replace(/\$$/,"").length-a.path.replace(/\$$/,"").length || Number(b.allow)-Number(a.allow));
  return matches[0]?.allow??true;
}
test("only exact published URLs are crawlable; private paths and training opt-out stay protected",async()=>{
  const groups=robotGroups(await readPublic("robots.txt"));
  for(const agent of ["Googlebot","Bingbot","Applebot","OAI-SearchBot","ChatGPT-User","PerplexityBot","Perplexity-User","Claude-SearchBot","Claude-User","OtherBot"]){
    for(const path of [...pages, "/", "/index.html", "/en/", "/home/", "/en/home/", "/card/", "/en/card/", "/pricing/", "/study-tools/active/", "/en/study-tools/reader/"]) assert.equal(canCrawl(groups,agent,path),true,agent+": "+path);
    for(const path of ["/api/v1/files/document","/settings","/profile","/admin/","/operations/","/materials/","/media/document.pdf","/about/private","/help/reset-password/","/help/private/","/features/flashcards/","/features/notes/index.html","/study-tools/lock-in/","/en/study-tools/lock-in/","/study-tools/friends/","/study-tools/flashcards/","/study-tools/ai/","/study-tools/rescue/"]){
      assert.equal(canCrawl(groups,agent,path),false,agent+": "+path);
    }
    assert.equal(canCrawl(groups,agent,"/public-search.css"),true);
    assert.equal(canCrawl(groups,agent,"/llms.txt"),true);
  }
  for(const agent of ["GPTBot","ClaudeBot","Google-Extended","CCBot","Bytespider","meta-externalagent"]) for(const path of [...pages, "/", "/card/"]) assert.equal(canCrawl(groups,agent,path),false,agent+": "+path);
});
test("generated pages, sitemap, canonical URLs and JSON-LD have one consistent public source",async()=>{
  const xml=await readPublic("sitemap.xml");
  const favicon = await readFile(new URL("../public/favicon.ico", import.meta.url));
  assert.equal(favicon.readUInt32LE(0), 0x00010000);
  assert.ok(favicon.readUInt16LE(4) > 0);
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m)=>m[1]),pages.map((path)=>"https://lockin.ly"+path));
  const titles=new Set(), descriptions=new Set();
  for(const path of pages){
    const html=await readPublic(path.slice(1)+"index.html");
    assert.match(html,path.startsWith("/en/")?/<html lang="en" dir="ltr">/:/<html lang="ar" dir="rtl">/);
    assert.match(html,/name="robots" content="index, follow/);
    assert.doesNotMatch(html,/noindex|id="root"|api\/v1|<script(?! type="application\/ld\+json")/);
    assert.ok(html.includes('rel="canonical" href="https://lockin.ly'+path+'"'));
    assert.equal([...html.matchAll(/<h1\b/g)].length,1);
    const title=html.match(/<title>([^<]+)<\/title>/)[1], description=html.match(/name="description" content="([^"]+)"/)[1];
    titles.add(title);descriptions.add(description);
    const ld=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
    assert.equal(ld["@context"],"https://schema.org");
    const webPage=ld["@graph"].find((item)=>item["@type"]==="WebPage");
    assert.equal(webPage.url,"https://lockin.ly"+path);assert.equal(webPage.name,title);
    const crumbs=ld["@graph"].find((item)=>item["@type"]==="BreadcrumbList").itemListElement;
    const localeHome = path.startsWith("/en/") ? "/en/home/" : "/home/";
    assert.equal(crumbs[0].item, "https://lockin.ly" + localeHome);
    assert.ok(html.includes(`<a class="brand" href="${localeHome}"`));
    assert.equal(crumbs.at(-1).item,"https://lockin.ly"+path);
    for(const match of html.matchAll(/href="(\/[^"]*)"/g)){
      const target=match[1];
      if (target === "/favicon.ico") {
        assert.match(html, /<link rel="icon" href="\/favicon\.ico" type="image\/x-icon"/);
        continue;
      }
      if(target==="/" || target==="/en/" || target==="/index.html#/" || target.startsWith("/#/") || target.startsWith("/icons/") || ["/public-search.css","/public-search-tokens.css"].includes(target)) continue;
      const liveCatalog = target === "/universities/" || target === "/en/universities/";
      assert.ok(pages.includes(target) || target === localeHome || liveCatalog,path+": broken link "+target);
    }
  }
  assert.equal(titles.size,pages.length);assert.equal(descriptions.size,pages.length);
  assert.doesNotThrow(()=>writePublicKnowledge({check:true}));
});
test("public answers have explicit evidence and withholding is enforced",()=>{
  assert.ok(knowledge.questions.length>=40 && knowledge.questions.length<=60);
  assert.equal(new Set(knowledge.questions.map((item)=>item.id)).size,knowledge.questions.length);
  for(const item of knowledge.questions){
    assert.equal(item.publicSourceUrl,"https://lockin.ly/help/"+item.id+"/");
    assert.ok(item.shortAnswer && item.lastVerified && item.keywords.length);
    assert.ok(item.verificationEvidence.length);
    assert.ok(knowledge.features.find((feature)=>feature.id===item.relatedFeature).publicDocumentable);
  }
  for(const item of knowledge.pendingQuestions) assert.ok(!pages.includes("/help/"+item.id+"/"));
  const source=Object.keys(knowledge.evidenceDigests)[0], saved=knowledge.evidenceDigests[source];
  try { knowledge.evidenceDigests[source]="changed";assert.throws(verifyKnowledgeEvidence,/needs_verification/); }
  finally { knowledge.evidenceDigests[source]=saved; }
});
test("app remains noindex and About/Support are reachable through settings",async()=>{
  const [shell,settings,links,auth]=await Promise.all([
    readFile(new URL("../index.html",import.meta.url),"utf8"),
    readFile(new URL("../src/pages/Settings.jsx",import.meta.url),"utf8"),
    readFile(new URL("../src/pages/PublicKnowledgeSettings.jsx",import.meta.url),"utf8"),
    readFile(new URL("../src/components/auth/AuthPage.jsx",import.meta.url),"utf8")
  ]);
  assert.match(shell,/name="robots" content="noindex, follow"/);
  assert.doesNotMatch(shell,/rel="canonical"/);
  assert.match(settings,/const SECTIONS = SETTINGS_SECTIONS/);
  for (const id of ["about", "support"]) assert.ok(SETTINGS_SECTIONS.some(section => section.id === id));
  assert.match(links,/"\/about\/"/);assert.match(links,/"\/help\/"/);
  assert.match(auth, /<a\s+className="auth-v2-brand"\s+href=\{locale === "en" \? "\/en\/home\/" : "\/home\/"\}/);
  assert.match(auth, /const POLICY_LINK_PROPS = Object\.freeze\(\{ target: "_blank", rel: "noopener noreferrer" \}\)/);
});

test("withdrawing a verified guide removes its old public HTML and rejects unsafe paths",()=>{
  const root=mkdtempSync(join(tmpdir(),"lockin-public-retirement-"));
  const guide=join(root,"help","retired-guide");
  mkdirSync(guide,{recursive:true});
  writeFileSync(join(guide,"index.html"),"withdrawn guide");
  try {
    assert.throws(()=>pruneWithdrawnPages(root,["/help/retired-guide/"],[],true),/Withdrawn guide/);
    pruneWithdrawnPages(root,["/help/retired-guide/"],[]);
    assert.equal(existsSync(join(guide,"index.html")),false);
    assert.throws(()=>pruneWithdrawnPages(root,["/../../private/"],[]),/Invalid previous/);
  } finally { rmdirSync(guide);rmdirSync(join(root,"help"));rmdirSync(root); }
  const item=knowledge.features.find((entry)=>entry.id==="notes"), saved=item.publicDocumentable;
  try { item.publicDocumentable=false;assert.throws(verifyKnowledgeEvidence,/review marketing copy/); }
  finally { item.publicDocumentable=saved; }
});


test("standalone image builds require complete source evidence without a missing-source fallback",()=>{
  const script=fileURLToPath(new URL("../scripts/build-public-knowledge.mjs",import.meta.url));
  const root=fileURLToPath(new URL("../../",import.meta.url));
  const valid=spawnSync(process.execPath,[script,"--check"],{encoding:"utf8",env:{...process.env,LOCKIN_PUBLIC_EVIDENCE_ROOT:root}});
  assert.equal(valid.status,0,valid.stderr);
  const missing=spawnSync(process.execPath,[script,"--check"],{encoding:"utf8",env:{...process.env,LOCKIN_PUBLIC_EVIDENCE_ROOT:join(root,"not-a-checkout")}});
  assert.equal(missing.status,1);
  assert.match(missing.stderr,/evidence missing/);
});


test("public pages share the current application design tokens",async()=>{
  const actual=await readPublic("public-search-tokens.css");
  const original=await readFile(new URL("../src/styles/tokens.css",import.meta.url),"utf8");
  assert.equal(actual,original.replace(/\r\n/g,"\n"));
  const about=await readPublic("about/index.html");
  assert.match(about,/href="\/public-search-tokens\.css"/);
  assert.match(await readPublic("robots.txt"),/Allow: \/public-search-tokens\.css\$/);
});
test("every public page has an English edition linked both ways with hreflang",async()=>{
  const arabic=pages.filter((path)=>!path.startsWith("/en/"));
  assert.equal(pages.length,arabic.length*2);
  for(const path of arabic){
    const english="/en"+path;
    assert.ok(pages.includes(english),"missing English edition: "+path);
    for(const page of [path,english]){
      const html=await readPublic(page.slice(1)+"index.html");
      assert.ok(html.includes('hreflang="ar" href="https://lockin.ly'+path+'"'),page);
      assert.ok(html.includes('hreflang="en" href="https://lockin.ly'+english+'"'),page);
      assert.ok(html.includes('hreflang="x-default" href="https://lockin.ly'+path+'"'),page);
    }
  }
  const en=JSON.parse(await readFile(new URL("../content/public-knowledge.en.json",import.meta.url),"utf8"));
  for(const item of knowledge.questions.filter((entry)=>entry.status==="published")) assert.equal(en.questions[item.id]?.detailedSteps.length,item.detailedSteps.length,item.id);
  assert.match(await readPublic("sitemap.xml"),/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  const llms=await readPublic("llms.txt");
  for(const item of knowledge.questions.filter((entry)=>entry.status==="published")) assert.ok(llms.includes("/en/help/"+item.id+"/") && llms.includes("/help/"+item.id+"/"),item.id);
});

test("public home source metadata uses only the canonical home URLs", async () => {
  for (const [source, path] of [["card/index.html", "/home/"], ["en/card/index.html", "/en/home/"]]) {
    const html = await readPublic(source);
    assert.ok(html.includes('rel="canonical" href="https://lockin.ly' + path + '"'));
    assert.ok(html.includes('hreflang="ar" href="https://lockin.ly/home/"'));
    assert.ok(html.includes('hreflang="en" href="https://lockin.ly/en/home/"'));
    assert.match(html, /name="robots" content="index, follow/);
    assert.equal([...html.matchAll(/<h1\b/g)].length, 1);
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
    assert.equal(schema["@graph"].find(item => item["@type"] === "WebPage").url, "https://lockin.ly" + path);
  }
});
