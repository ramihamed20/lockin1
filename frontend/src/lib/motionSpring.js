/**
 * Deterministic, refresh-rate-independent continuous spring physics engine.
 *
 * Guarantees:
 * - C0 (position) and C1 (velocity) continuity across mid-flight retargeting
 *   and rapid reversals — never snaps to rest or resets velocity to zero.
 * - Exact O(1) closed-form analytical damped harmonic oscillator solution
 *   across underdamped, critically damped, and overdamped regimes:
 *   unconditionally stable for any frame interval (60/90/120/144Hz and
 *   delayed 33/50/100/200ms+ frames) without stretching wall-clock duration.
 * - Zero idle RAF loops: stops on the exact frame all channels meet rest
 *   thresholds and snaps to exact destination values.
 * - Respects OS `prefers-reduced-motion: reduce` and hidden-tab lifecycle.
 */
import { currentMotion, MOTION_CHANGE, motionTokens } from "./motionPolicy.js";

// Upper bound purely to prevent Math.exp(-Infinity) / NaN on bogus timestamps;
// real frame delays (33ms–1000ms+) evaluate analytically with zero time loss.
const MAX_ANALYTICAL_DT_SEC = 10;
const CRITICAL_EPSILON = 1e-6;

export const SPRING_PRESETS = Object.freeze({
  functional: Object.freeze({ ...motionTokens.functional, restDelta: 0.12, restVelocity: 0.2 }),
  snappy: Object.freeze({ ...motionTokens.snappy, restDelta: 0.12, restVelocity: 0.2 }),
  sheet: Object.freeze({ ...motionTokens.sheetSpring, restDelta: 0.25, restVelocity: 0.4 }),
  expressive: Object.freeze({ ...motionTokens.expressive, restDelta: 0.12, restVelocity: 0.2 })
});

/**
 * Pure single-axis analytical spring evaluator (closed-form damped harmonic oscillator).
 * @param {number} value
 * @param {number} velocity units per second
 * @param {number} target
 * @param {{ stiffness?: number, damping?: number, mass?: number, restDelta?: number, restVelocity?: number }} [config]
 * @param {number} [dtSeconds]
 * @returns {{ value: number, velocity: number, done: boolean }}
 */
export function stepSpring(value, velocity, target, config = SPRING_PRESETS.functional, dtSeconds = 1 / 60) {
  const stiffness = Math.max(1e-4, config.stiffness ?? 380);
  const damping = Math.max(0, config.damping ?? 36);
  const mass = Math.max(1e-4, config.mass ?? 0.8);
  const restDelta = config.restDelta ?? 0.12;
  const restVelocity = config.restVelocity ?? 0.2;

  const t = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(MAX_ANALYTICAL_DT_SEC, dtSeconds) : 0;
  const x0 = value - target;
  const v0 = velocity;

  if (t === 0) {
    const done = Math.abs(x0) <= restDelta && Math.abs(v0) <= restVelocity;
    return done ? { value: target, velocity: 0, done: true } : { value, velocity: v0, done: false };
  }

  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  let x;
  let v;

  if (zeta < 1 - CRITICAL_EPSILON) {
    // Underdamped regime: smooth exponential decay with gentle oscillation.
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * t);
    const cos = Math.cos(omegaD * t);
    const sin = Math.sin(omegaD * t);
    const b = (v0 + zeta * omega0 * x0) / omegaD;
    x = decay * (x0 * cos + b * sin);
    v = decay * ((b * omegaD - x0 * zeta * omega0) * cos - (x0 * omegaD + b * zeta * omega0) * sin);
  } else if (zeta > 1 + CRITICAL_EPSILON) {
    // Overdamped regime: two strictly negative real roots (e1, e2 in (0, 1]).
    const gamma = omega0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -zeta * omega0 + gamma;
    const r2 = -zeta * omega0 - gamma;
    const c1 = (v0 - r2 * x0) / (2 * gamma);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * t);
    const e2 = Math.exp(r2 * t);
    x = c1 * e1 + c2 * e2;
    v = c1 * r1 * e1 + c2 * r2 * e2;
  } else {
    // Critically damped regime: fastest possible settle without overshoot.
    const decay = Math.exp(-omega0 * t);
    const b = v0 + omega0 * x0;
    x = decay * (x0 + b * t);
    v = decay * (v0 - omega0 * b * t);
  }

  if (Math.abs(x) <= restDelta && Math.abs(v) <= restVelocity) {
    return { value: target, velocity: 0, done: true };
  }
  return { value: target + x, velocity: v, done: false };
}

/**
 * Multi-channel synchronized continuous spring sharing a single RAF loop.
 * Each channel preserves its own position and velocity independently.
 *
 * @template {Record<string, number>} T
 * @param {T} initial
 * @param {{
 *   config?: { stiffness?: number, damping?: number, mass?: number, restDelta?: number, restVelocity?: number },
 *   onUpdate?: (values: T, velocities: T) => void,
 *   onRest?: (values: T) => void,
 *   now?: () => number,
 *   schedule?: (cb: FrameRequestCallback) => number,
 *   cancelSchedule?: (id: number) => void,
 *   isReduced?: () => boolean
 * }} [options]
 */
export function createSpringGroup(initial, options = {}) {
  const keys = Object.keys(initial);
  const values = /** @type {Record<string, number>} */ ({});
  const velocities = /** @type {Record<string, number>} */ ({});
  const targets = /** @type {Record<string, number>} */ ({});
  for (const key of keys) {
    values[key] = initial[key];
    velocities[key] = 0;
    targets[key] = initial[key];
  }

  let config = options.config || SPRING_PRESETS.functional;
  let frameId = 0;
  let lastTime = null;
  let firstTick = false;
  let moving = false;
  let destroyed = false;

  const getNow = options.now || (() => globalThis.performance.now());
  const schedule = options.schedule || ((cb) => globalThis.requestAnimationFrame(cb));
  const cancelSchedule = options.cancelSchedule || ((id) => globalThis.cancelAnimationFrame(id));
  const isReduced = options.isReduced || (() => currentMotion() === "reduced" || (typeof document !== "undefined" && document.hidden));

  let listening = false;

  const stopLoop = () => {
    if (frameId) {
      cancelSchedule(frameId);
      frameId = 0;
    }
    lastTime = null;
    firstTick = false;
    moving = false;
    if (listening) {
      listening = false;
      if (typeof window !== "undefined") window.removeEventListener(MOTION_CHANGE, onEnvironmentChange);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onEnvironmentChange);
    }
  };

  const emitUpdate = () => {
    options.onUpdate?.(/** @type {T} */ ({ ...values }), /** @type {T} */ ({ ...velocities }));
  };

  const settle = () => {
    stopLoop();
    for (const key of keys) {
      values[key] = targets[key];
      velocities[key] = 0;
    }
    emitUpdate();
    options.onRest?.(/** @type {T} */ ({ ...values }));
  };

  function onEnvironmentChange() {
    if (!destroyed && moving && isReduced()) settle();
  }

  const ensureListeners = () => {
    if (listening || typeof window === "undefined") return;
    listening = true;
    window.addEventListener(MOTION_CHANGE, onEnvironmentChange);
    document.addEventListener("visibilitychange", onEnvironmentChange);
  };

  const tick = (now) => {
    frameId = 0;
    if (destroyed || !moving) return;
    if (isReduced()) {
      settle();
      return;
    }
    const timestamp = typeof now === "number" && Number.isFinite(now) ? now : getNow();
    let dt;
    if (lastTime === null) {
      dt = 1 / 60;
      lastTime = timestamp;
    } else if (timestamp > lastTime) {
      dt = (timestamp - lastTime) / 1000;
      lastTime = timestamp;
    } else if (firstTick) {
      // Some engines pass a vsync timestamp slightly earlier than performance.now()
      // captured inside useLayoutEffect; advance cleanly instead of wasting frame 1.
      const fallbackNow = getNow();
      dt = fallbackNow > lastTime ? Math.min(1 / 60, (fallbackNow - lastTime) / 1000) : 1 / 120;
      lastTime = Math.max(timestamp, fallbackNow);
    } else {
      dt = 0;
    }
    firstTick = false;

    let allDone = true;
    for (const key of keys) {
      if (values[key] === targets[key] && velocities[key] === 0) continue;
      const next = stepSpring(values[key], velocities[key], targets[key], config, dt);
      values[key] = next.value;
      velocities[key] = next.velocity;
      if (!next.done) allDone = false;
    }

    emitUpdate();
    if (allDone) {
      stopLoop();
      options.onRest?.(/** @type {T} */ ({ ...values }));
      return;
    }
    frameId = schedule(tick);
  };

  /**
   * Retarget one or more channels continuously without resetting position or velocity.
   * @param {Partial<T>} nextTargets
   * @param {{ config?: { stiffness?: number, damping?: number, mass?: number, restDelta?: number, restVelocity?: number }, velocity?: Partial<T> }} [overrides]
   */
  function setTarget(nextTargets, overrides = {}) {
    if (destroyed) return;
    if (overrides.config) config = overrides.config;
    for (const key of keys) {
      if (typeof nextTargets[key] === "number" && Number.isFinite(nextTargets[key])) {
        targets[key] = nextTargets[key];
      }
      if (overrides.velocity && typeof overrides.velocity[key] === "number" && Number.isFinite(overrides.velocity[key])) {
        velocities[key] = overrides.velocity[key];
      }
    }
    if (isReduced()) {
      settle();
      return;
    }
    let alreadyAtRest = true;
    for (const key of keys) {
      if (Math.abs(targets[key] - values[key]) > (config.restDelta ?? 0.12) || Math.abs(velocities[key]) > (config.restVelocity ?? 0.2)) {
        alreadyAtRest = false;
        break;
      }
    }
    if (alreadyAtRest) {
      settle();
      return;
    }
    if (!moving) {
      moving = true;
      lastTime = getNow();
      firstTick = true;
      ensureListeners();
      frameId = schedule(tick);
    }
  }

  /**
   * Immediately set position (and optional velocity) for direct pointer tracking.
   * @param {Partial<T>} nextValues
   * @param {Partial<T>} [nextVelocities]
   */
  function jump(nextValues, nextVelocities = {}) {
    if (destroyed) return;
    stopLoop();
    for (const key of keys) {
      if (typeof nextValues[key] === "number" && Number.isFinite(nextValues[key])) {
        values[key] = nextValues[key];
        targets[key] = nextValues[key];
      }
      if (typeof nextVelocities[key] === "number" && Number.isFinite(nextVelocities[key])) {
        velocities[key] = nextVelocities[key];
      } else {
        velocities[key] = 0;
      }
    }
    emitUpdate();
  }

  function getState() {
    return {
      values: /** @type {T} */ ({ ...values }),
      velocities: /** @type {T} */ ({ ...velocities }),
      targets: /** @type {T} */ ({ ...targets }),
      moving
    };
  }

  function stop() {
    stopLoop();
  }

  function destroy() {
    destroyed = true;
    stopLoop();
  }

  return { setTarget, jump, settle, stop, destroy, getState };
}

/**
 * Convenience single-axis continuous spring channel.
 * @param {number} initial
 * @param {{
 *   config?: { stiffness?: number, damping?: number, mass?: number, restDelta?: number, restVelocity?: number },
 *   onUpdate?: (value: number, velocity: number) => void,
 *   onRest?: (value: number) => void,
 *   now?: () => number,
 *   schedule?: (cb: FrameRequestCallback) => number,
 *   cancelSchedule?: (id: number) => void,
 *   isReduced?: () => boolean
 * }} [options]
 */
export function createSpringChannel(initial, options = {}) {
  const group = createSpringGroup(
    { v: initial },
    {
      config: options.config,
      now: options.now,
      schedule: options.schedule,
      cancelSchedule: options.cancelSchedule,
      isReduced: options.isReduced,
      onUpdate: (vals, vels) => options.onUpdate?.(vals.v, vels.v),
      onRest: (vals) => options.onRest?.(vals.v)
    }
  );
  return {
    setTarget: (target, overrides = {}) =>
      group.setTarget(
        { v: target },
        {
          config: overrides.config,
          velocity: typeof overrides.velocity === "number" ? { v: overrides.velocity } : undefined
        }
      ),
    jump: (value, velocity = 0) => group.jump({ v: value }, { v: velocity }),
    settle: group.settle,
    stop: group.stop,
    destroy: group.destroy,
    getState: () => {
      const s = group.getState();
      return { value: s.values.v, velocity: s.velocities.v, target: s.targets.v, moving: s.moving };
    }
  };
}
