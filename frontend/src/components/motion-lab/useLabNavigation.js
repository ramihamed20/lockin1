import { useLayoutEffect, useRef } from "react";
import { createMotionController } from "../../lib/motion.js";
import { motionTokens } from "../../lib/motionPolicy.js";
import { routeOffsets } from "../../lib/expressiveMotion.js";
import { createTrack, rest } from "./labMotion.js";

function heroBox(page, frame) {
  const hero = page.querySelector("[data-lab-cover]");
  if (!hero) return null;
  const rect = hero.getBoundingClientRect();
  const bounds = frame.getBoundingClientRect();
  if (rect.bottom < bounds.top || rect.top > bounds.bottom || rect.right < bounds.left || rect.left > bounds.right) return null;
  return { ...rest, x: rect.left - bounds.left, y: rect.top - bounds.top, sx: rect.width / 160, sy: rect.height / 68 };
}

export function useLabNavigation(active, direction, spec) {
  const frame = useRef(null);
  const cover = useRef(null);
  const runtime = useRef(null);

  useLayoutEffect(() => {
    const root = frame.current;
    const elements = [...root.querySelectorAll("[data-lab-page]")];
    const surfaces = new Map(elements.map(element => [element.dataset.labPage, {
      element, track: createTrack(element), visible: false, scrollTop: 0
    }]));
    const flight = createTrack(cover.current);
    const baseline = createMotionController();
    runtime.current = { surfaces, flight, baseline, previous: "", previousVariant: "", reduced: false, flying: false };
    return () => {
      surfaces.forEach(({ track }) => track.destroy());
      flight.destroy();
      baseline.dispose();
    };
  }, []);

  useLayoutEffect(() => {
    const state = runtime.current;
    const root = frame.current;
    const { surfaces, flight, baseline } = state;
    const incoming = surfaces.get(active);
    const outgoing = surfaces.get(state.previous);
    const changedMode = state.previousVariant !== spec.variant || state.reduced !== spec.reduced;
    if (incoming === outgoing && !changedMode) return;
    state.previous = active;
    state.previousVariant = spec.variant;
    state.reduced = spec.reduced;
    baseline.cancelAll();

    function hide(surface) {
      surface.visible = false;
      surface.element.style.visibility = "hidden";
    }

    function endFlight() {
      state.flying = false;
      root.removeAttribute("data-cover-flying");
    }

    if (outgoing && outgoing !== incoming) {
      outgoing.scrollTop = outgoing.element.scrollTop;
      incoming.element.scrollTop = incoming.scrollTop;
    }
    incoming.element.style.visibility = "visible";
    incoming.element.style.zIndex = "2";

    if (!outgoing || changedMode || spec.reduced || spec.variant === "A") {
      flight.jump(rest);
      endFlight();
      for (const surface of surfaces.values()) {
        surface.track.jump(rest);
        if (surface !== incoming) hide(surface);
      }
      incoming.visible = true;
      if (!outgoing || changedMode || spec.reduced) return;
      const id = window.requestAnimationFrame(() => {
        if (document.hidden || incoming.element.contains(document.activeElement)) return;
        const offset = direction ? `translate3d(${direction * motionTokens.displacement}px,0,0)` : "translate3d(0,6px,0)";
        baseline.play(incoming.element, [{ transform: offset, opacity: 0.88 }, { transform: "none", opacity: 1 }], {
          duration: motionTokens.route, easing: motionTokens.easeOut
        });
        [...incoming.element.querySelectorAll("[data-lab-stagger]")].slice(0, motionTokens.groupLimit).forEach((item, index) => {
          if (item.contains(document.activeElement)) return;
          baseline.play(item, [{ transform: "translate3d(0,8px,0)", opacity: 0.84 }, { transform: "none", opacity: 1 }], {
            duration: motionTokens.enter, delay: index * motionTokens.stagger, easing: motionTokens.easeOut, fill: "backwards"
          });
        });
      });
      const cancel = () => {
        window.cancelAnimationFrame(id);
        baseline.cancelAll();
      };
      incoming.element.addEventListener("focusin", cancel, { once: true });
      return () => {
        cancel();
        incoming.element.removeEventListener("focusin", cancel);
      };
    }

    const width = root.clientWidth;
    const forward = direction >= 0;
    const flow = window.getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const from = state.flying ? flight.current() : heroBox(outgoing.element, root);
    const target = heroBox(incoming.element, root);
    const destination = target && { ...target, x: target.x - incoming.track.current().x };
    // Route pairs share the real cover only on card-to-detail navigation.
    const connectsCover = /^(materials:subject|subject:materials|subject:sheet|sheet:subject)$/.test(
      `${outgoing.element.dataset.labPage}:${active}`
    );
    if (from && destination && (connectsCover || state.flying)) {
      if (!state.flying) flight.jump(from);
      root.setAttribute("data-cover-flying", "");
      state.flying = true;
      flight.move(destination, spec, { duration: spec.duration * 1.1, done: endFlight });
    } else {
      flight.jump(rest);
      endFlight();
    }

    const offsets = routeOffsets(width, forward, flow);
    if (!incoming.visible) incoming.track.jump({ ...rest, x: offsets.enter, opacity: offsets.enterOpacity });
    incoming.visible = true;
    incoming.element.style.zIndex = forward ? "2" : "1";
    outgoing.element.style.zIndex = forward ? "1" : "2";
    incoming.track.move(rest, spec);
    for (const surface of surfaces.values()) {
      if (surface === incoming || !surface.visible) continue;
      if (surface !== outgoing) surface.element.style.zIndex = "0";
      surface.track.move({ ...rest, x: offsets.exit, opacity: offsets.exitOpacity }, spec, {
        done: () => {
          if (surface.element.dataset.labPage !== state.previous) {
            hide(surface);
            surface.track.jump(rest);
          }
        }
      });
    }
  }, [active, direction, spec]);

  return { frame, cover };
}
