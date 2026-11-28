const deck = document.querySelector(".deck");
const scenes = Array.from(deck.children);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let bounds = [];
let viewportHeight = 0;
let frame = null;
const previousPositions = new Map();

function render() {
  frame = null;
  if (reducedMotion.matches || !viewportHeight) return;

  const viewportCenter = deck.scrollTop + viewportHeight / 2;
  for (const { scene, center, stillRange } of bounds) {
    const distance = center - viewportCenter;
    const motionDistance = Math.max(0, Math.abs(distance) - stillRange);
    const edge = Math.min(1, motionDistance / viewportHeight);
    const position = Math.sign(distance) * edge;

    // Avoid touching styles on scenes that have already left the viewport.
    if (previousPositions.get(scene) === position) continue;
    previousPositions.set(scene, position);
    scene.style.setProperty("--scene-offset", position.toFixed(3));
    scene.style.setProperty("--scene-edge", edge.toFixed(3));
  }
}

function scheduleRender() {
  if (frame === null && !reducedMotion.matches) {
    frame = requestAnimationFrame(render);
  }
}

function measureScenes() {
  viewportHeight = deck.clientHeight;
  bounds = scenes.map((scene) => {
    const height = scene.offsetHeight;
    return {
      scene,
      center: scene.offsetTop + height / 2,
      stillRange: Math.max(0, (height - viewportHeight) / 2),
    };
  });
  scheduleRender();
}

deck.addEventListener("scroll", scheduleRender, { passive: true });
reducedMotion.addEventListener("change", scheduleRender);
addEventListener("pageshow", measureScenes);

const resizeObserver = new ResizeObserver(measureScenes);
resizeObserver.observe(deck);
for (const scene of scenes) resizeObserver.observe(scene);

measureScenes();
