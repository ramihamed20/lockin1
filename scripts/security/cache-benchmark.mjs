import {performance} from "node:perf_hooks";
import {allowsSharedAsset} from "../../frontend/src/pwa/cachePolicy.js";
const old = /(?:^|,)\s*(?:private|no-store)(?=\s*(?:[,=]|$))/i;
const headers = new Headers({"Vary":"Accept-Encoding","Cache-Control":"public, max-age=3600"});
const measurements = {};
for (const [key, fn] of Object.entries({
  baseline:h=>!old.test(h.get("Cache-Control") || ""), candidate:allowsSharedAsset
})) {
  const times = [];
  for(let i=0;i<120;i++){
    const start=performance.now();
    for(let j=0;j<1000;j++) if(!fn(headers)) throw new Error("Unexpected policy");
    if(i>=20) times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  measurements[key] = {p50:times[49],p95:times[94],p99:times[98]};
}
console.log(JSON.stringify({unit:"microseconds per call, averaged over batches of 1000",node:process.version,measurements}));
if(measurements.candidate.p95 > 100) process.exitCode=1;
