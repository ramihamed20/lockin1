import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function audit(ar,en,registry){
 const errors=[], files={}, refs=new Set(), held=new Set(registry.features.filter(x=>!x.public_indexable).map(x=>x.page_key));
 const approved=new Set(["pubmed.ncbi.nlm.nih.gov","lsc.cornell.edu","www.unesco.org","psychology.ucsd.edu","www.iicba.unesco.org"]);
 const keys=Object.keys(ar).sort();if(JSON.stringify(keys)!==JSON.stringify(Object.keys(en).sort()))errors.push("Locale page keys differ");
 for(const key of keys){
  if(!/^[a-z0-9-]+$/.test(key)){errors.push("Invalid page key");continue;}
  const a=ar[key],e=en[key];if(!e)continue;
  if(!Array.isArray(a.blocks)||!Array.isArray(e.blocks)||a.blocks.length!==e.blocks.length){errors.push(key+": section parity");continue;}
  if(JSON.stringify((a.sources||[]).map(x=>x.url))!==JSON.stringify((e.sources||[]).map(x=>x.url)))errors.push(key+": source parity");
  for(const [lang,p] of [["ar",a],["en",e]]){
   const fields=[p.title,p.description,p.heading,p.lead,...p.blocks.flatMap(b=>[b.heading,b.text])];
   if(fields.some(v=>typeof v!=="string"||!v.trim()))errors.push(key+"."+lang+": missing copy");
   if(new Set(p.blocks.map(b=>String(b.text).trim())).size!==p.blocks.length)errors.push(key+"."+lang+": duplicate paragraphs");
   if(held.has(key))continue;
   files[key+"."+lang+".md"]=fields.join("\n\n")+"\n";
   for(const s of p.sources||[]){
    const match=typeof s.url==="string"&&/^https:\/\/([a-z0-9.-]+)\/[^\s\\]*$/i.exec(s.url);
    if(!match||!approved.has(match[1].toLowerCase()))errors.push(key+"."+lang+": unapproved reference URL");
    else refs.add(s.url);
   }
  }
 }
 return {errors,files,refs:[...refs].sort(),pages:keys.length*2,publicEditions:Object.keys(files).length};
}

function auditHelp(ar, en) {
  const errors = [], files = {};
  const published = ar.questions.filter(q => q.status === "published");
  const publicFeatures = new Set(ar.features.filter(f => f.publicDocumentable).map(f => f.id));
  const seen = new Set();
  for (const q of published) {
    if (!/^[a-z0-9-]+$/.test(q.id) || seen.has(q.id)) {
      errors.push("Invalid or duplicate Help question id: " + q.id); continue;
    }
    seen.add(q.id);
    if (!publicFeatures.has(q.relatedFeature)) {
      errors.push(q.id + ": unpublished Help feature"); continue;
    }
    const translated = en.questions[q.id];
    if (!translated || !Array.isArray(q.detailedSteps) ||
        !Array.isArray(translated.detailedSteps) ||
        q.detailedSteps.length !== translated.detailedSteps.length) {
      errors.push(q.id + ": Help locale step parity"); continue;
    }
    for (const [lang, item] of [["ar", q], ["en", translated]]) {
      const fields = [item.question, item.shortAnswer, ...item.detailedSteps];
      if (fields.some(v => typeof v !== "string" || !v.trim())) {
        errors.push(q.id + "." + lang + ": missing Help copy"); continue;
      }
      files["help-" + q.id + "." + lang + ".md"] = fields.join("\n\n") + "\n";
    }
  }
  return { errors, files, helpEditions: Object.keys(files).length };
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, "backend/apps/public_site", name), "utf8"));
const report = audit(load("pages.ar.json"), load("pages.en.json"), load("feature_registry.json"));
const loadHelp = (name) => JSON.parse(fs.readFileSync(path.join(root, "frontend/content", name), "utf8").replace(/^\uFEFF/, ""));
const help = auditHelp(loadHelp("public-knowledge.json"), loadHelp("public-knowledge.en.json"));
report.errors.push(...help.errors);
for (const [name, body] of Object.entries(help.files)) {
  if (Object.hasOwn(report.files, name)) throw new Error("Duplicate export filename: " + name);
  report.files[name] = body;
}
if (report.errors.length) { console.error(report.errors.join("\n")); process.exit(1); }
const out = process.argv[2];
if (out) {
  fs.mkdirSync(path.join(out, "copy"), { recursive: true });
  for (const [name, body] of Object.entries(report.files)) fs.writeFileSync(path.join(out, "copy", name), body);
  fs.writeFileSync(path.join(out, "references.txt"), report.refs.join("\n") + "\n");
}
console.log(JSON.stringify({pages: report.pages, publicEditions: report.publicEditions, helpEditions: help.helpEditions, references: report.refs.length, errors: report.errors}, null, 2));
