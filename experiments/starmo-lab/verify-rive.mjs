import {spawnSync} from "node:child_process";
import {mkdirSync,copyFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const here=fileURLToPath(new URL("./",import.meta.url));
const cli=process.env.RIVE||"rive";
const publish=process.argv.includes("--publish");
function run(args){const result=spawnSync(cli,args,{stdio:"inherit"});if(result.status!==0)throw Error("Rive command failed: "+args.join(" ")+" "+(result.error?.message||""));}
for(const character of ["boy","girl"]){
 const project=join(here,"rive-source",character);
 if(!existsSync(join(project,"scene.rml")))throw Error("Run npm run rive:prepare first.");
 run([project,"--verify"]);
 run(["inspect",project,"--summary"]);
 run([project,"--screenshot="+join(project,"preview.png")]);
 if(publish){
   // Explicit opt-in only. Local signed export requires the owner's Rive login.
   run([project,"--publish"]);
   const src=join(project,"build",character+".riv");
   if(!existsSync(src))throw Error("Rive did not produce "+src);
   const dest=join(here,"public","rigs");mkdirSync(dest,{recursive:true});copyFileSync(src,join(dest,character+".riv"));
 }
}
console.log(publish?"Rive files copied into public/rigs. Review art and licensing before using.":"Verification and local previews completed; no publish attempted.");
