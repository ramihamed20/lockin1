import { createMotion } from "./livingCompanionMotion.js";

export function createRefinedMotion(character, expressive) {
  const motion = createMotion(character);
  let responseTime = 0;
  let response = 0;
  return {
    get time() { return motion.time; },
    point: motion.point,
    setState(state) {
      if (state === "invite") responseTime = 0.86;
      return motion.setState(state);
    },
    step(dt) {
      const pose = motion.step(dt);
      const clock = motion.time;
      responseTime = Math.max(0, responseTime - dt);
      const blend = Math.sin(Math.PI * responseTime / 0.86);
      response += (blend - response) * (1 - Math.exp(-dt * 10));
      const breath = Math.sin(clock * 1.45);
      const amplitude = expressive ? 1.4 : 1;
      pose.sy *= 1 + breath * 0.015;
      pose.y -= breath * 1.15 + response * 4 * amplitude;
      pose.head += response * 4 * amplitude + Math.sin(clock * 0.51) * 1.35;
      pose.armR -= response * 9 * amplitude;
      pose.armL += response * 5;
      pose.tail += Math.sin(clock * 1.78 - 0.8) * 2.8 * amplitude;
      pose.tailBend += response * 8 + Math.sin(clock * 1.5 - 0.7) * 3;
      pose.handBend += response * 5;
      return pose;
    }
  };
}

