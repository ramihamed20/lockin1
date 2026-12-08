import { createOriginalCompanionPlayer } from "../../frontend/src/lib/originalCompanion.js";
import { expressionPose, blendExpression } from "../../frontend/src/lib/companionExpression.js";
import motionData from "../../frontend/src/assets/study-companion/original-motion.js";
import boyUrl from "../../frontend/src/assets/study-companion/boy.png";
import girlUrl from "../../frontend/src/assets/study-companion/girl.png";
import { Application, Container, Graphics, MeshSimple, Texture } from "pixi.js";
import { Rive, RuntimeLoader } from "@rive-app/canvas";
import riveWasmUrl from "@rive-app/canvas/rive.wasm?url";

const byId = id => document.getElementById(id);
const urls = { boy: boyUrl, girl: girlUrl };
const order = ["tail", "body", "head", "left hand", "right hand"];
const rad = Math.PI / 180;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let character = "boy", state = "idle", paused = reduced.matches, disposed = false;
let generation = 0, original = null, pixi = null, rive = null, riveGeneration = 0;
let loadedImage = null;
const metrics = { original: [], pixi: [] };
const origCanvas = byId("original"), origCtx = origCanvas.getContext("2d");
const clearRect = origCtx?.clearRect.bind(origCtx);
if (origCtx) origCtx.clearRect = (...args) => {
  metrics.original.push(performance.now());
  clearRect(...args);
};
const message = (engine, text) => { byId(engine + "-status").textContent = text; };
function imageFor(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("تعذر قراءة الصورة الأصلية"));
    image.src = url;
  });
}
function showStill(canvas, image) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !image) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  const w = image.width * scale, h = image.height * scale;
  ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}
function destroyOriginal() { original?.destroy(); original = null; }
function startOriginal() {
  destroyOriginal();
  if (!loadedImage) return;
  if (paused || document.hidden) { showStill(origCanvas, loadedImage); return; }
  original = createOriginalCompanionPlayer(origCanvas, loadedImage, character);
  original?.setState(state);
  message("original", original ? "المحرك الحالي دون أي تعديل في كوده." : "Canvas 2D غير متاح.");
}

// Create a cropped, masked texture per original piece. UVs map only to that crop.
function meshPiece(image, piece) {
  const points = piece.polygon.split(" ").map(p => p.split(",").map(Number));
  const minX = Math.max(0, Math.floor(Math.min(...points.map(p => p[0]))));
  const minY = Math.max(0, Math.floor(Math.min(...points.map(p => p[1]))));
  const maxX = Math.min(image.width, Math.ceil(Math.max(...points.map(p => p[0]))));
  const maxY = Math.min(image.height, Math.ceil(Math.max(...points.map(p => p[1]))));
  const crop = document.createElement("canvas");
  crop.width = Math.max(1, maxX - minX); crop.height = Math.max(1, maxY - minY);
  const ctx = crop.getContext("2d");
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x - minX, y - minY) : ctx.moveTo(x - minX, y - minY));
  ctx.closePath(); ctx.clip(); ctx.drawImage(image, -minX, -minY);
  const texture = Texture.from(crop);
  const n = 8, verts = [], uvs = [], indices = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const u = i / n, v = j / n;
    verts.push(minX + u * crop.width - piece.pivot[0], minY + v * crop.height - piece.pivot[1]);
    uvs.push(u, v);
    if (i < n && j < n) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const base = new Float32Array(verts);
  const mesh = new MeshSimple({ texture, vertices: base.slice(), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) });
  mesh.autoUpdate = true;
  mesh.scale.set(.315);
  return { piece, mesh, base };
}

async function buildPixi(image, selected) {
  const app = new Application();
  try {
    await app.init({ width: 512, height: 512, backgroundAlpha: 0, antialias: true,
      preference: "webgl", autoStart: false, sharedTicker: false, resolution: 1 });
  } catch (error) {
    try { app.destroy(); } catch { /* renderer may not have initialized */ }
    throw error;
  }
  let destroyed = false, frame = 0, previous = null, clock = 0, elapsed = 0, localState = "idle";
  let pose = expressionPose(localState, 0, 0, selected), from = pose;
  let running = false;
  const world = new Container(), root = new Container();
  world.scale.set(512 / 400);
  root.pivot.set(195, 330);
  world.addChild(root); app.stage.addChild(world);
  const parts = [];
  try {
    [...motionData[selected]].sort((a,b) => order.indexOf(a.name) - order.indexOf(b.name)).forEach(piece => {
      const part = meshPiece(image, piece);
      parts.push(part); root.addChild(part.mesh);
    });
  } catch (error) { app.destroy(true, { children: true, texture: true, textureSource: true }); throw error; }
  const sparkles = new Graphics();
  world.addChild(sparkles);
  function render() {
    const next = expressionPose(localState, elapsed, clock, selected);
    pose = elapsed < .4 ? blendExpression(from, next, Math.min(1, elapsed / .4)) : next;
    const breathe = Math.sin(clock * 1.8);
    const sway = Math.sin(clock * 1.05 + .5);
    root.position.set(195, 330 + pose.y - breathe * .7);
    root.rotation = (pose.tilt + sway * .55) * rad;
    root.scale.set(pose.sx * (1 - breathe * .004), pose.sy * (1 + breathe * .009));
    const at = clock * 24 % 96, a = Math.floor(at), b = (a + 1) % 96, mix = at - a;
    for (const { piece, mesh, base } of parts) {
      const p = piece.poses[a], q = piece.poses[b];
      const name = piece.name;
      const action = name === "head" ? pose.head : name === "left hand" ? pose.armL : name === "right hand" ? pose.armR : name === "tail" ? pose.tail : 0;
      mesh.position.set(195 + (piece.pivot[0] - 625) * .315,
        382 + (piece.pivot[1] - 1175 + p.y + (q.y - p.y) * mix) * .315);
      mesh.rotation = (p.rotation + (q.rotation - p.rotation) * mix + action) * rad;
      // Keep the attachment at the pivot stationary; bend the tip progressively.
      // This is a mesh prototype, not a full bone or facial rig.
      const strength = name === "tail" ? 9 : name.includes("hand") ? 5 : 0;
      const phase = Math.sin(clock * 2.3 + (name === "left hand" ? 1.2 : 0));
      const vertices = mesh.vertices;
      for (let i = 0; i < base.length; i += 2) {
        const x = base[i], y = base[i + 1], distance = Math.min(1, Math.hypot(x,y) / 240);
        vertices[i] = x + strength * phase * distance ** 2;
        vertices[i + 1] = y + strength * .35 * Math.cos(clock * 2.3) * distance ** 2;
      }
    }
    sparkles.clear();
    if (pose.spark > .01) for (const [x,y,r] of [[99,153,6],[310,179,5],[277,68,4]]) {
      sparkles.poly([x,y-r,x+r*.3,y-r*.3,x+r,y,x+r*.3,y+r*.3,x,y+r,x-r*.3,y+r*.3,x-r,y,x-r*.3,y-r*.3]).fill({color:0xffdf83,alpha:pose.spark});
    }
    app.render();
  }
  function tick(now) {
    if (!running || destroyed) return;
    frame = requestAnimationFrame(tick);
    const interval = 1000 / Number(byId("fps").value);
    if (previous !== null && now - previous < interval - 1.5) return;
    const dt = previous === null ? 0 : Math.min(.1, Math.max(0,(now-previous)/1000));
    previous = now; clock += dt; elapsed += dt;
    const begin = performance.now();
    render();
    metrics.pixi.push({ at: now, submit: performance.now() - begin });
  }
  render();
  return { canvas: app.canvas,
    setState(next) { from = { ...pose }; localState = next; elapsed = 0; if (!running) render(); },
    setRunning(value) {
      if (destroyed || running === value) return;
      running = value; previous = null;
      if (value) frame = requestAnimationFrame(tick); else cancelAnimationFrame(frame);
    },
    destroy() { destroyed = true; running = false; cancelAnimationFrame(frame); app.destroy(true, { children: true, texture: true, textureSource: true }); }
  };
}
function applyState(next) {
  state = next;
  document.querySelectorAll("[data-state]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.state === state)));
  original?.setState(next); pixi?.setState(next);
  if (rive?.ready) playRive();
}
function updatePlayback() {
  const active = !paused && !document.hidden;
  startOriginal();
  pixi?.setRunning(active);
  if (rive?.ready) { if (active) playRive(); else rive.instance.pause(); }
  byId("pause").setAttribute("aria-pressed", String(paused));
  byId("pause").textContent = paused ? "تشغيل الحركة" : "إيقاف الحركة";
}
async function changeCharacter(selected) {
  const token = ++generation;
  character = selected; loadedImage = null;
  destroyOriginal(); pixi?.destroy(); pixi = null; unloadRive();
  byId("pixi-stage").replaceChildren();
  message("original", "تحميل…"); message("pixi", "تحميل…");
  try {
    const image = await imageFor(urls[selected]);
    if (disposed || token !== generation) return;
    loadedImage = image; startOriginal();
    void tryLocalRive(selected, token);
    const candidate = await buildPixi(image, selected);
    if (disposed || token !== generation) { candidate.destroy(); return; }
    pixi = candidate; byId("pixi-stage").replaceChildren(candidate.canvas);
    candidate.setState(state); candidate.setRunning(!paused && !document.hidden);
    message("pixi", "شبكة مرنة تجريبية للذيل واليدين، مع نفس الرسم والأقنعة الأصلية.");
  } catch (error) {
    if (token !== generation || disposed) return;
    if (loadedImage) {
      const img = document.createElement("img"); img.src = urls[selected]; img.alt = "الرسمة الأصلية";
      byId("pixi-stage").replaceChildren(img);
      message("pixi", "Pixi غير متاح؛ تم عرض الصورة الثابتة. " + String(error.message || error));
    } else message("original", String(error.message || error));
  }
}

// Local generated/exported assets or explicitly selected local files only.
async function tryLocalRive(selected, token) {
  const expected = riveGeneration;
  try {
    const response = await fetch(new URL("rigs/" + selected + ".riv", new URL(import.meta.env.BASE_URL, location.origin)), {cache:"no-store"});
    if (!response.ok || response.headers.get("content-type")?.includes("text/html")) return;
    const bytes = await response.blob();
    if (token !== generation || expected !== riveGeneration || disposed) return;
    await loadRive(new File([bytes], selected + ".riv"));
  } catch { /* Missing local export is an explicit unavailable state. */ }
}
// Never substitute a generic mascot.
RuntimeLoader.setWasmUrl(riveWasmUrl);
function unloadRive() {
  ++riveGeneration;
  rive?.instance.cleanup(); rive = null;
  byId("rive-file").value = "";
  message("rive", "بانتظار ملف .riv حقيقي للشخصية المختارة.");
}
function playRive() {
  if (!rive?.ready) return;
  const names = rive.instance.animationNames || [];
  const match = names.find(name => name.toLowerCase() === state);
  if (!match) { rive.instance.pause(); message("rive", "الملف لا يتضمن حركة باسم " + state + "."); return; }
  if (paused || document.hidden) { rive.instance.pause(); return; }
  rive.instance.stop();
  rive.instance.play(match);
  message("rive", "تشغيل الحركة: " + match + " · يجب التحقق بصريًا أن الرسم هو الشخصية الأصلية.");
}
async function loadRive(file) {
  const token = ++riveGeneration;
  rive?.instance.cleanup(); rive = null;
  if (!file) { message("rive", "اختر ملفًا حقيقيًا."); return; }
  if (!file.name.toLowerCase().endsWith(".riv") || file.size > 20 * 1024 * 1024) { message("rive", "يجب اختيار ملف .riv لا يتجاوز 20 MiB."); return; }
  message("rive", "قراءة الملف محليًا…");
  try {
    const buffer = await file.arrayBuffer();
    if (disposed || token !== riveGeneration) return;
    const instance = new Rive({ buffer, canvas: byId("rive"), autoplay: false, enableRiveAssetCDN: false,
      onLoad: () => {
        if (disposed || token !== riveGeneration) return;
        if (!rive || rive.instance !== instance) return;
        rive.ready = true; instance.resizeDrawingSurfaceToCanvas(); playRive();
      },
      onLoadError: () => { if (token === riveGeneration) message("rive", "تعذر تحميل ملف Rive أو محرك WASM المحلي."); }
    });
    rive = { instance, ready: false };
  } catch (error) { if (token === riveGeneration) message("rive", String(error.message || error)); }
}
document.querySelectorAll("[data-state]").forEach(button => button.addEventListener("click", () => applyState(button.dataset.state)));
byId("character").addEventListener("change", event => void changeCharacter(event.target.value));
byId("pause").addEventListener("click", () => { paused = !paused; updatePlayback(); });
byId("rive-file").addEventListener("change", event => void loadRive(event.target.files[0]));
byId("rive-unload").addEventListener("click", unloadRive);
document.addEventListener("visibilitychange", updatePlayback);
reduced.addEventListener("change", event => { paused = event.matches; updatePlayback(); });
const timer = setInterval(() => {
  const now = performance.now();
  metrics.original = metrics.original.filter(t => t >= now - 1000);
  metrics.pixi = metrics.pixi.filter(t => t.at >= now - 1000);
  byId("original-metrics").textContent = paused || document.hidden ? "Paused" : metrics.original.length + " draws/s";
  const n = metrics.pixi.length, mean = n ? metrics.pixi.reduce((sum,v) => sum + v.submit,0)/n : 0;
  byId("pixi-metrics").textContent = !pixi ? "Unavailable" : paused || document.hidden ? "Paused" : n + " draws/s · " + mean.toFixed(2) + " ms CPU submit";
}, 1000);
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
window.addEventListener("pagehide", () => { disposed = true; ++generation; clearInterval(timer); destroyOriginal(); pixi?.destroy(); unloadRive(); }, { once:true });
updatePlayback();
void changeCharacter(character);
