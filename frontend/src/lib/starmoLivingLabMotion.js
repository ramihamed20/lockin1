/** Experimental poses built on the original masked PNG rig, never used by the reader. */
import { createMotion } from "./livingCompanionMotion.js";

export const LIVING_STATES = Object.freeze(["idle", "walking", "sitting", "sleeping", "wake", "looking", "talking", "celebrate", "climbing", "thinking"]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
export function nextLivingState({ state = "idle", event, idleSeconds = 0, quiet = false }) {
  if (event === "exam" || quiet) return "idle";
  if (event === "tap") return state === "sleeping" ? "wake" : "looking";
  if (event === "complete") return "celebrate";
  if (event === "recommendation") return "talking";
  if (event === "navigation") return "walking";
  if (event === "thinking") return "thinking";
  if (idleSeconds >= 90) return "sleeping";
  if (idleSeconds >= 25) return "sitting";
  return "idle";
}
export function createLivingLabMotion(character = "boy", speed = 1) {
  const original = createMotion(character);
  let state = "idle", elapsed = 0, previous = {}, offsets = {};
  const rate = clamp(speed, .25, 2);
  const mapping = { wake: "invite", talking: "speaking", celebrate: "complete", sleeping: "sleepy", thinking: "thinking" };
  return {
    get time() { return original.time; },
    point: original.point,
    setState(next) {
      if (!LIVING_STATES.includes(next)) return false;
      previous = { ...offsets }; state = next; elapsed = 0;
      original.setState(mapping[next] || "idle");
      return true;
    },
    step(delta) {
      const dt = clamp(delta, 0, .1) * rate;
      elapsed += dt;
      const pose = original.step(dt);
      const wave = Math.sin(elapsed * Math.PI * 4);
      const goal = { y: 0, offsetX: 0, tilt: 0, sx: 0, sy: 0, head: 0, armL: 0, armR: 0, tail: 0 };
      if (state === "walking") {
        goal.y = -Math.abs(wave) * 5; goal.tilt = wave * 2.2;
        goal.armL = wave * 16; goal.armR = -wave * 16; goal.tail = -wave * 5;
      } else if (state === "sitting") {
        goal.y = 4; goal.sy = -.13; goal.sx = .035; goal.armL = 11; goal.armR = -11;
      } else if (state === "sleeping") {
        goal.y = 8; goal.offsetX = 92; goal.tilt = -72; goal.sy = -.08; goal.head = 5;
        goal.armL = 12; goal.armR = -12;
      } else if (state === "climbing") {
        goal.y = -Math.abs(wave) * 4; goal.armL = 22 + wave * 18; goal.armR = -22 + wave * 18; goal.tilt = -5;
      } else if (state === "looking") {
        goal.head = Math.sin(elapsed * 1.7) * 4;
      }
      const u = Math.min(1, elapsed / .39);
      const mix = u * u * (3 - 2 * u);
      for (const k of Object.keys(goal)) {
        offsets[k] = (previous[k] || 0) * (1 - mix) + goal[k] * mix;
        pose[k] = (pose[k] || 0) + offsets[k];
      }
      if (state === "sleeping") pose.eyeOpen = Math.min(pose.eyeOpen, 1 - mix * .98);
      return pose;
    },
  };
}
export function safeTrack(width, characterSize, inset = 12) {
  const w = Math.max(0, Number(width) || 0);
  const size = Math.min(w, Math.max(0, Number(characterSize) || 0));
  const min = Math.min(Math.max(0, inset), (w - size) / 2);
  return { min, max: Math.max(min, w - size - min) };
}
