import { createSpringGroup, stepSpring } from "./motionSpring.js";

export const LAB_DEFAULT_DURATION = 340;
export const APPROVED_MOTION = Object.freeze({ variant: "C", duration: 390, stiffness: 305, damping: 30, slow: false });
/** @typedef {{x:number,y:number,sx:number,sy:number,opacity:number}} MotionPose */
/** @type {Readonly<MotionPose>} */
export const REST_POSE = Object.freeze({ x: 0, y: 0, sx: 1, sy: 1, opacity: 1 });

// Dashboard's existing entrance and exit are the canonical Motion 6 page
// profile. PUSH, POP, back links and hub routes all consume this same object.
export const DASHBOARD_ROUTE_MOTION = Object.freeze({
  enterDuration: 300,
  exitDuration: 300,
  enter: Object.freeze({ ...REST_POSE, y: 10, sx: .982, sy: .982, opacity: 0 }),
  exit: Object.freeze({ ...REST_POSE, sx: .992, sy: .992, opacity: 0 })
});

/**
 * The Lab scales time from 340 ms. Keep its mass and rest thresholds.
 * @param {{duration:number,stiffness:number,damping:number,slow:boolean}} [spec]
 * @param {number} [duration]
 */
export function expressiveSpring(spec = APPROVED_MOTION, duration = spec.duration) {
  const factor = (spec.slow ? 2.8 : 1) * duration / LAB_DEFAULT_DURATION;
  return {
    mass: 1, stiffness: spec.stiffness / factor ** 2, damping: spec.damping / factor,
    restDelta: 0.018, restVelocity: 0.15
  };
}

/** A fixed-duration compositor entrance for all primary navigation routes.
 * Sample the approved spring, normalize its endpoint, and let the browser
 * interpolate transform/opacity on its animation timeline rather than
 * depending on a route's JS/render workload for every frame. */
export function navigationEntranceKeyframes(materialPop = false) {
  const duration = DASHBOARD_ROUTE_MOTION.enterDuration;
  const config = expressiveSpring(APPROVED_MOTION, duration);
  const steps = Math.max(2, Math.round(duration * 120 / 1000));
  const endpoint = stepSpring(0, 0, 1, config, duration / 1000).value;
  const from = materialPop ? { ...DASHBOARD_ROUTE_MOTION.enter, y: 0, sx: .96, sy: .96 } : DASHBOARD_ROUTE_MOTION.enter;
  return Array.from({ length: steps + 1 }, (_, index) => {
    const offset = index / steps;
    const raw = stepSpring(0, 0, 1, config, offset * duration / 1000).value;
    const progress = index === steps ? 1 : Math.max(0, Math.min(1, raw / endpoint));
    const y = from.y * (1 - progress);
    const scale = from.sx + (1 - from.sx) * progress;
    return { offset, transform: `translate3d(0,${y}px,0) scale(${scale})`, opacity: progress };
  });
}

export function routeOffsets(width, forward, flow = 1) {
  return {
    enter: (forward ? 0.82 : -0.22) * width * flow,
    exit: (forward ? -0.22 : 0.82) * width * flow,
    enterOpacity: forward ? 1 : 0.92,
    exitOpacity: forward ? 0.92 : 1
  };
}

// All active tracks use one browser frame callback. Keep each group's
// timestamp, velocity, settlement and visibility handling in the solver.
let browserFrame = 0;
let nextId = 0;
const frameClients = new Map();
function frameTick(time) {
  browserFrame = 0;
  const batch = Array.from(frameClients.keys());
  for (const id of batch) {
    const client = frameClients.get(id);
    if (!client) continue;
    frameClients.delete(id);
    client(time);
  }
}
export function scheduleExpressiveFrame(client) {
  const id = ++nextId;
  frameClients.set(id, client);
  if (!browserFrame) browserFrame = window.requestAnimationFrame(frameTick);
  return id;
}
export function cancelExpressiveFrame(id) {
  frameClients.delete(id);
  if (!frameClients.size && browserFrame) {
    window.cancelAnimationFrame(browserFrame);
    browserFrame = 0;
  }
}
export const expressiveClock = Object.freeze({ schedule: scheduleExpressiveFrame, cancelSchedule: cancelExpressiveFrame });

export function renderPose(element, { x, y, sx, sy, opacity }) {
  element.style.transform = `translate3d(${x}px,${y}px,0) scale(${sx},${sy})`;
  element.style.opacity = String(Math.max(0, Math.min(1, opacity)));
}

/**
 * An interruptible track with one owner for the animated properties.
 * @param {HTMLElement} element
 * @param {typeof REST_POSE} [from]
 * @param {typeof renderPose} [paint]
 */
export function createExpressiveTrack(element, from = REST_POSE, paint = renderPose) {
  let done;
  const spring = createSpringGroup(from, {
    ...expressiveClock,
    onUpdate: pose => paint(element, pose),
    onRest: () => {
      const finish = done;
      done = undefined;
      finish?.();
    }
  });
  paint(element, from);
  return {
    /** @param {typeof REST_POSE} next @param {{duration?:number,velocity?:Partial<typeof REST_POSE>,finish?:()=>void}} [options] */
    move(next, { duration = APPROVED_MOTION.duration, velocity, finish } = {}) {
      done = finish;
      spring.setTarget(next, { config: expressiveSpring(APPROVED_MOTION, duration), velocity });
    },
    jump(next, velocity) {
      done = undefined;
      spring.jump(next, velocity);
    },
    state: spring.getState,
    destroy() {
      done = undefined;
      spring.destroy();
    }
  };
}
