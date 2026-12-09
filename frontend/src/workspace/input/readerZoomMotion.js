import { stepSpring } from "../../lib/motionSpring.js";

// The reader keeps its tactile response on contact and uses this softer,
// slightly overdamped spring for zoom and alignment after a target changes.
const SETTLE = Object.freeze({ stiffness: 170, damping: 27, mass: 1, restDelta: .2, restVelocity: 2 });
const SCALE_SETTLE = Object.freeze({ ...SETTLE, restDelta: .0005, restVelocity: .006 });

export function readerMotionAxis(value = 0, velocity = 0) {
  return { value, velocity };
}

export function advanceReaderMotion(motion, dt) {
  // A PDF layout can occasionally cost a long frame on a tablet. Bound
  // catch-up so the first visible frame cannot jump most of the way to rest.
  const elapsed = Math.min(.064, dt);
  motion.x = stepSpring(motion.x.value, motion.x.velocity, motion.targetX ?? 0, SETTLE, elapsed);
  motion.y = stepSpring(motion.y.value, motion.y.velocity, motion.targetY ?? 0, SETTLE, elapsed);
  if (motion.scale) {
    const scale = stepSpring(motion.scale.value, motion.scale.velocity, 0, SCALE_SETTLE, elapsed);
    // Paged reading has a strict visual floor, including while an inherited
    // zoom-out velocity settles against it.
    const minimum = motion.minimumLogScale ?? -Infinity;
    motion.scale = scale.value < minimum ? { value: minimum, velocity: 0, done: minimum === 0 } : scale;
  }
  return motion.x.done && motion.y.done && (!motion.scale || motion.scale.done);
}

export function zoomCompensationTransform(motion, panX = 0, panY = 0) {
  const ratio = Math.exp(motion.scale.value);
  return {
    ratio,
    x: motion.x.value + motion.anchorX * (1 - ratio) + panX,
    y: motion.y.value + motion.anchorY * (1 - ratio) + panY
  };
}

export function zoomCompensationVelocity(motion, rootBounds, point) {
  const ratio = Math.exp(motion.scale.value);
  const scale = motion.scale.velocity;
  return {
    x: motion.x.velocity + (point.x - rootBounds.left - motion.anchorX * ratio) * scale,
    y: motion.y.velocity + (point.y - rootBounds.top - motion.anchorY * ratio) * scale,
    scale
  };
}
