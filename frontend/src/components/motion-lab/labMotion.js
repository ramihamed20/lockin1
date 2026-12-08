import { createSpringGroup } from "../../lib/motionSpring.js";
import { motionTokens } from "../../lib/motionPolicy.js";

export const defaults = { duration: 340, stiffness: 290, damping: 28, slow: false };
export const rest = { x: 0, y: 0, sx: 1, sy: 1, opacity: 1 };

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
    spring?.jump(next);
    write(next);
  }

  function move(next, spec, { duration = spec.duration, easing = motionTokens.easeOut, velocity, done } = {}) {
    if (spec.reduced || document.hidden || duration === 0) {
      jump(next);
      done?.();
      return;
    }

    const factor = (spec.slow ? 2.8 : 1) * duration / defaults.duration;
    if (spec.variant === "C") {
      if (animation) jump(sample(element));
      if (!spring) {
        spring = createSpringGroup(value, {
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
        config: {
          mass: 1, stiffness: spec.stiffness / factor ** 2, damping: spec.damping / factor,
          restDelta: 0.018, restVelocity: 0.15
        }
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
