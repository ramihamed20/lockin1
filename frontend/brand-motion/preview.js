const models = {
  signature: ["Signature Reveal", 3600],
  golden: ["Golden Formation", 3450],
  cinematic: ["Cinematic Assembly", 3850],
  precision: ["Precision Mask Reveal", 3250],
  minimal: ["Luxury Minimal Reveal", 3050]
};

const stage = document.querySelector("#stage");
const frame = document.querySelector("#frame");
const progress = document.querySelector("#progress");
const modelName = document.querySelector("#model-name");
const durationLabel = document.querySelector("#duration");
const theme = document.querySelector("#theme");
const device = document.querySelector("#device");
const speed = document.querySelector("#speed");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const query = new URLSearchParams(window.location.search);
let raf = 0;
let model = "signature";

function replay() {
  cancelAnimationFrame(raf);
  const [name, duration] = models[model];
  const rate = Number(speed.value);
  const runtime = duration * rate;
  stage.dataset.model = model;
  stage.style.setProperty("--signature-rate", rate);
  stage.style.setProperty("--preview-duration", `${duration}ms`);
  modelName.textContent = name;
  durationLabel.textContent = reduced.matches ? "عرض ثابت" : `${(runtime / 1000).toFixed(2)} ث`;
  delete stage.dataset.motion;
  if (reduced.matches) {
    progress.value = 1;
    return;
  }
  progress.value = 0;
  // Commit the cancellation so the same CSS Animations can start from zero.
  void stage.offsetWidth;
  stage.dataset.motion = "play";
  let start;
  function tick(now) {
    start ??= now;
    progress.value = Math.min(1, (now - start) / runtime);
    if (progress.value < 1) raf = requestAnimationFrame(tick);
    else delete stage.dataset.motion;
  }
  if (!document.body.hasAttribute("data-capture")) raf = requestAnimationFrame(tick);
}

document.querySelector(".model-list").addEventListener("change", (event) => {
  model = event.target.value;
  replay();
});
document.querySelector("#replay").addEventListener("click", replay);
theme.addEventListener("change", () => { stage.dataset.theme = theme.value; });
device.addEventListener("change", () => { frame.dataset.device = device.value; });
speed.addEventListener("change", replay);
reduced.addEventListener("change", replay);

if (query.has("capture")) document.body.dataset.capture = "";
if (query.get("theme") === "light") theme.value = "light";
if (Object.hasOwn(models, query.get("model"))) {
  model = query.get("model");
  document.querySelector(`input[name="model"][value="${model}"]`).checked = true;
}
stage.dataset.theme = theme.value;
replay();
