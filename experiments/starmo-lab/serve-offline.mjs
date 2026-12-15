// Zero-dependency, loopback-only preview. Never serves arbitrary repository files.
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {resolve,extname} from "node:path";
const root=fileURLToPath(new URL("../../",import.meta.url));
const base="/experiments/starmo-lab/";
const allowed=new Set([
 ...["offline.html","offline.mjs","living-canvas.mjs","motion-core.mjs"].map(x=>base+x),
 ...["lib/originalCompanion.js","lib/companionExpression.js","lib/companionGestures.js","assets/study-companion/original-motion.js","assets/study-companion/boy.png","assets/study-companion/girl.png"].map(x=>"/frontend/src/"+x)
]);
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".png":"image/png"};
const port=5051;
createServer(async(req,res)=>{
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 res.setHeader("Content-Security-Policy","default-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'");
 if(!["GET","HEAD"].includes(req.method)){res.writeHead(405);return res.end();}
 let path;try{path=new URL(req.url,"http://127.0.0.1").pathname;}catch{res.writeHead(400);return res.end();}
 if(path==="/"||path===base){res.writeHead(302,{Location:base+"offline.html"});return res.end();}
 if(!allowed.has(path)){res.writeHead(404);return res.end("Not available in offline lab");}
 try{const bytes=await readFile(resolve(root,"."+path));res.writeHead(200,{"Content-Type":mime[extname(path)],"Content-Length":bytes.length});res.end(req.method==="HEAD"?undefined:bytes);}catch{res.writeHead(404);res.end("Missing source asset");}
}).listen(port,"127.0.0.1",()=>console.log("Starmo offline lab: http://127.0.0.1:"+port));
