import { createSpringGroup } from "../../lib/motionSpring.js";
import { expressiveClock, expressiveSpring, LAB_DEFAULT_DURATION, REST_POSE } from "../../lib/expressiveMotion.js";
import { motionTokens } from "../../lib/motionPolicy.js";

export const defaults = { duration: LAB_DEFAULT_DURATION, stiffness: 290, damping: 28, slow: false };
export const rest = REST_POSE;

function style({ x, y, sx, sy, opacity }) {
  return {
    transform: `translate3d(${x}px,${y}px,0) scale(${sx},${sy})`,
    opacity: Math.max(0, Math.min(1, opacity))
  };
}

function sample(element) {
  const current = window.getComputedStyle(element);
  const transform = current.transform;
  if (transform === "none" || !window.DOMMatrixReadOnly) return { ...rest, opacity: Number(current.opacity) };
  const matrix = new window.DOMMatrixReadOnly(transform);
  return { x: matrix.m41, y: matrix.m42, sx: matrix.m11, sy: matrix.m22, opacity: Number(current.opacity) };
}

// One owner per element. Candidate B samples the live composited position;
// candidate C retains both position and velocity in the existing 5.2 solver.
export function createTrack(element, from = rest) {
  let animation;
  let spring;
  let onRest;
  let value = from;

  function write(next) {
    value = next;
    Object.assign(element.style, style(next));
  }

  function cancelAtCurrent() {
    if (animation) {
      write(sample(element));
      animation.cancel();
      animation = undefined;
    }
    spring?.stop();
    onRest = undefined;
  }

  function jump(next) {
    cancelAtCurrent();
    if (spring) spring.jump(next);
    else write(next);
  }

  function move(next, spec, { duration = spec.duration, easing = motionTokens.easeOut, velocity = undefined, done = undefined } = {}) {
    if (spec.reduced || document.hidden || duration === 0) {
      jump(next);
      done?.();
      return;
    }

    if (spec.variant === "C") {
      if (animation) jump(sample(element));
      if (!spring) {
        spring = createSpringGroup(value, {
          ...expressiveClock,
          onUpdate: write,
          onRest: () => {
            const finish = onRest;
            onRest = undefined;
            finish?.();
          }
        });
      }
      onRest = done;
      spring.setTarget(next, {
        velocity,
        config: expressiveSpring(spec, duration)
      });
      return;
    }

    cancelAtCurrent();
    spring?.destroy();
    spring = undefined;
    if (!element.animate) {
      jump(next);
      done?.();
      return;
    }

    const previous = style(value);
    write(next);
    const active = element.animate([previous, style(next)], {
      duration: duration * (spec.slow ? 2.8 : 1),
      easing
    });
    animation = active;
    active.onfinish = () => {
      if (animation !== active) return;
      animation = undefined;
      done?.();
    };
  }

  write(from);
  return {
    move, jump, cancelAtCurrent,
    current: () => animation ? sample(element) : value,
    destroy() {
      animation?.cancel();
      spring?.destroy();
      animation = spring = onRest = undefined;
    }
  };
}
