import {createOriginalCompanionPlayer} from "../../frontend/src/lib/originalCompanion.js";
import {createLivingPlayer} from "./living-canvas.mjs";
const $=id=>document.getElementById(id), originalCanvas=$("original"), livingCanvas=$("living");
const prefers=matchMedia("(prefers-reduced-motion: reduce)");
const originalContext=originalCanvas.getContext("2d"),clear=originalContext.clearRect.bind(originalContext);
let samples={original:[],living:[]}, capture=null;
originalContext.clearRect=(...args)=>{const entry={at:performance.now()};samples.original.push(entry);if(capture?.engine==="original")capture.frames.push(entry);clear(...args);};
let original=null,living=null,image=null,character="boy",state="idle",paused=prefers.matches,epoch=0,dead=false,benchmarking=false,report=null;
let startTime=0;
const baselineState=next=>({correct:"saved",complete:"saved",encourage:"thinking",sleepy:"idle"})[next]||next;
function still(canvas){if(!image)return;const c=canvas.getContext("2d");c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,512,512);const s=Math.min(512/image.width,512/image.height);c.drawImage(image,(512-image.width*s)/2,(512-image.height*s)/2,image.width*s,image.height*s);}
function stopOriginal(){original?.destroy();original=null;}
function sync(){
 const engine=$("engine").value,active=!paused&&!document.hidden&&!dead;
 $("original-panel").hidden=engine==="living";$("living-panel").hidden=engine==="original";
 if(active&&engine!=="living"&&image){if(!original){original=createOriginalCompanionPlayer(originalCanvas,image,character);original?.setState(baselineState(state));}}else{stopOriginal();still(originalCanvas);}
 living?.setRunning(active&&engine!=="original");
 $("pause").textContent=paused?"تشغيل الحركة":"إيقاف الحركة";$("pause").setAttribute("aria-pressed",String(paused));
 $("benchmark").disabled=!image||benchmarking||paused;
}
function selectState(next){state=next;original?.setState(baselineState(next));living?.setState(next);document.querySelectorAll("[data-state]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.state===next)));}
async function load(){
 const token=++epoch;stopOriginal();living?.destroy();living=null;image=null;sync();
 character=$("character").value;const candidate=new Image();candidate.src=new URL("../../frontend/src/assets/study-companion/"+character+".png",import.meta.url).href;
 $("status").textContent="تحميل…";
 try{await candidate.decode();if(token!==epoch||dead)return;image=candidate;
 living=createLivingPlayer(livingCanvas,image,character,{fps:Number($("fps").value),onDraw(entry){samples.living.push(entry);if(capture?.engine==="living")capture.frames.push(entry);}});
 selectState(state);sync();$("status").textContent="تم تحميل الرسمة الأصلية للشخصية المختارة."; }catch(e){if(token===epoch){$("status").textContent="تعذر التحميل: "+e.message;}}
}
document.querySelectorAll("[data-state]").forEach(b=>b.addEventListener("click",()=>selectState(b.dataset.state)));
$("character").addEventListener("change",load);$("engine").addEventListener("change",sync);$("fps").addEventListener("change",()=>living?.setFps(Number($("fps").value)));$("pause").addEventListener("click",()=>{paused=!paused;sync();});
livingCanvas.addEventListener("pointermove",e=>{if(benchmarking)return;const r=livingCanvas.getBoundingClientRect();living?.point((e.clientX-r.left)/r.width*2-1,(e.clientY-r.top)/r.height*2-1);});livingCanvas.addEventListener("pointerleave",()=>living?.point(0,0));livingCanvas.addEventListener("click",()=>{if(!benchmarking)selectState("invite");});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&benchmarking)capture&&(capture.invalid=true);sync();});
prefers.addEventListener("change",e=>{paused=e.matches;if(paused&&capture)capture.invalid=true;sync();});
const timer=setInterval(()=>{const now=performance.now();for(const name of ["original","living"]){samples[name]=samples[name].filter(s=>s.at>=now-1000);const a=samples[name];$(name+"-metrics").textContent=paused||document.hidden?"Paused":a.length+" draws/s"+(name==="living"&&a.length?" · "+(a.reduce((n,s)=>n+s.cpu,0)/a.length).toFixed(2)+" ms CPU submit":"");}},1000);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function summarize(engine,frames,elapsed){const gaps=frames.slice(1).map((v,i)=>v.at-frames[i].at).sort((a,b)=>a-b);const cpus=frames.map(v=>v.cpu).filter(Number.isFinite).sort((a,b)=>a-b);const p95=a=>a.length?a[Math.min(a.length-1,Math.ceil(a.length*.95)-1)]:null;return {engine,draws:frames.length,seconds:elapsed/1000,drawsPerSecond:frames.length/(elapsed/1000),p95DrawGapMs:p95(gaps),p95CpuSubmitMs:p95(cpus)};}
$("benchmark").addEventListener("click",async()=>{
 if(benchmarking||paused||!image)return;benchmarking=true;report=null;$("report").disabled=true;
 const old=$("engine").value;const controls=[...document.querySelectorAll("button,select")].filter(e=>e.id!=="report");controls.forEach(e=>e.disabled=true);
 const results=[];const initialState=state;
 try{living?.point(0,0);selectState("idle");for(const engine of ["original","living"]){$("engine").value=engine;sync();$("bench-status").textContent="Warm-up · "+engine;await delay(1500);
 if(document.hidden||paused||dead)throw Error("تم إلغاء الاختبار بسبب إخفاء الصفحة أو إيقاف الحركة");
 capture={engine,frames:[],invalid:false};startTime=performance.now();$("bench-status").textContent="Benchmark · "+engine;await delay(10000);
 if(capture.invalid||document.hidden||paused||dead)throw Error("اختبار غير صالح: توقفت الصفحة");
 results.push(summarize(engine,capture.frames,performance.now()-startTime));capture=null;}
 report={createdAt:new Date().toISOString(),character,device:navigator.userAgent,canvas:"512x512",v2Cap:Number($("fps").value),results,scope:"draw rate, not presentation or GPU time"};
 $("report").disabled=false;$("bench-status").textContent=results.map(x=>x.engine+": "+x.drawsPerSecond.toFixed(1)+" draws/s").join(" | ");
 }catch(e){$("bench-status").textContent=e.message;}finally{capture=null;benchmarking=false;controls.forEach(e=>e.disabled=false);$("engine").value=old;selectState(initialState);sync();}
});
$("report").addEventListener("click",()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="starmo-motion-benchmark.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload();});
window.addEventListener("pagehide",()=>{dead=true;epoch++;stopOriginal();living?.destroy();clearInterval(timer);},{once:true});
void load();
