import { useId, useLayoutEffect, useRef } from "react";
import { Bell, X } from "lucide-react";
import { applyRubberBand, computeRecentVelocity, shouldDismissSheet, useSheetDrag } from "../../lib/motionGestures.js";
import { applyInert } from "../../lib/motion.js";
import { motionTokens } from "../../lib/motionPolicy.js";
import { createTrack, rest } from "./labMotion.js";
import { pages } from "./labData.js";

const titles = {
  sheet: "Sheet options", dialog: "Start a practice session?",
  notifications: "Notifications", sidebar: "Lock-in"
};

export default function LabOverlay({ overlay, spec, actions, primary, stage }) {
  const surface = useRef(null);
  const backdrop = useRef(null);
  const panel = useRef(null);
  const runner = useRef(null);
  const pointer = useRef(null);
  const titleId = useId();
  const { open, type } = overlay;
  const isDrawer = type === "sidebar";
  const isDialog = type === "dialog";
  const isSheet = !isDrawer && !isDialog;
  const baseline = spec.variant === "A";

  useSheetDrag(panel, {
    open: primary && open && isSheet,
    onClose: actions.close,
    backdropRef: backdrop,
    baseline: true,
    disabled: !baseline || spec.reduced
  });

  useLayoutEffect(() => {
    const inner = createTrack(panel.current);
    const shade = createTrack(backdrop.current, { ...rest, opacity: 0 });
    const behind = createTrack(stage.current);
    runner.current = { inner, shade, behind, wasOpen: false, previousType: "", exit: rest };
    const wrapper = surface.current;
    return () => {
      inner.destroy();
      shade.destroy();
      behind.destroy();
      wrapper.style.visibility = "hidden";
    };
  }, [stage]);

  useLayoutEffect(() => {
    const wrapper = surface.current;
    const current = runner.current;
    const { inner, shade, behind } = current;
    const rtl = window.getComputedStyle(wrapper).direction === "rtl";
    const closed = isDrawer ? { ...rest, x: panel.current.offsetWidth * (rtl ? 1 : -1) } : isDialog
      ? { ...rest, y: 12, sx: 0.96, sy: 0.96, opacity: 0 }
      : { ...rest, y: panel.current.offsetHeight + 8 };
    current.exit = closed;
    const duration = baseline ? (isSheet ? motionTokens.sheet : open ? motionTokens.panelEnter : motionTokens.panelExit)
      : spec.duration * (isDialog ? 0.72 : 1);
    const easing = isSheet ? motionTokens.easeSheet : motionTokens.easeOut;
    const timing = baseline ? { ...spec, slow: false } : spec;

    if (open) {
      applyInert(panel.current, false);
      if (wrapper.style.visibility !== "visible" || (current.previousType && current.previousType !== type)) inner.jump(closed);
      wrapper.style.visibility = "visible";
      current.wasOpen = true;
      inner.move(rest, timing, { duration, easing });
      shade.move({ ...rest, opacity: 1 }, timing, { duration, easing });
    } else if (current.wasOpen) {
      const velocity = pointer.current?.release;
      pointer.current = null;
      current.wasOpen = false;
      const exitDuration = baseline && panel.current.dataset.sheetDismissed ? 0 : duration;
      inner.move(closed, timing, { duration: exitDuration, easing, velocity: velocity === undefined ? undefined : { y: velocity },
        done: () => { if (!current.wasOpen) wrapper.style.visibility = "hidden"; } });
      shade.move({ ...rest, opacity: 0 }, timing, { duration: exitDuration, easing });
    } else {
      wrapper.style.visibility = "hidden";
      inner.jump(closed);
      shade.jump({ ...rest, opacity: 0 });
    }
    behind.move(!baseline && isSheet && open ? { ...rest, y: -6, sx: 0.977, sy: 0.977 } : rest, timing, { duration, easing });
    current.previousType = type;
  }, [open, type, spec, isDrawer, isDialog, isSheet, baseline]);

  useLayoutEffect(() => {
    if (!primary || !open) return undefined;
    const previous = document.activeElement;
    const wrapper = surface.current;
    if (previous && !wrapper.contains(previous)) wrapper.querySelector("[data-lab-close]").focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && wrapper.contains(document.activeElement)) previous.focus({ preventScroll: true });
    };
  }, [open, type, primary]);

  function pointerDown(event) {
    if (baseline || spec.reduced || !event.isPrimary || event.button !== 0) return;
    const { inner } = runner.current;
    const offset = inner.current().y;
    inner.cancelAtCurrent();
    pointer.current = { id: event.pointerId, origin: event.clientY, offset, samples: [{ y: event.clientY, t: event.timeStamp }] };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event) {
    const gesture = pointer.current;
    if (gesture?.id !== event.pointerId) return;
    const { inner, shade, exit, behind } = runner.current;
    gesture.samples.push({ y: event.clientY, t: event.timeStamp });
    if (gesture.samples.length > 16) gesture.samples.shift();
    const raw = gesture.offset + event.clientY - gesture.origin;
    const y = raw < 0 ? applyRubberBand(raw) : Math.min(exit.y + 14, raw);
    const progress = Math.max(0, Math.min(1, y / exit.y));
    inner.jump({ ...rest, y });
    shade.jump({ ...rest, opacity: 1 - progress });
    behind.jump({ ...rest, y: -6 * (1 - progress), sx: 0.977 + progress * 0.023, sy: 0.977 + progress * 0.023 });
  }

  function endPointer(event, cancelled) {
    const gesture = pointer.current;
    if (gesture?.id !== event.pointerId) return;
    pointer.current = null;
    const { inner, shade, behind } = runner.current;
    const velocity = computeRecentVelocity(gesture.samples, event.timeStamp);
    if (shouldDismissSheet({ offset: inner.current().y, velocityPxPerMs: velocity, cancelled })) {
      pointer.current = { release: Math.max(0, Math.min(2500, velocity * 1000)) };
      actions.close();
      return;
    }
    const timing = { duration: spec.duration * 0.82, easing: motionTokens.easeSheet };
    inner.move(rest, spec, { ...timing, velocity: { y: cancelled ? 0 : velocity * 1000 } });
    shade.move(rest, spec, timing);
    behind.move({ ...rest, y: -6, sx: 0.977, sy: 0.977 }, spec, timing);
  }

  function keyDown(event) {
    // The Lab controls remain available above this demo. Within the preview,
    // Tab cycles through the currently open preview dialog.
    if (event.key === "Escape") { event.stopPropagation(); actions.close(); }
    if (event.key !== "Tab") return;
    const buttons = [...panel.current.querySelectorAll("button:not(:disabled)")];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (event.target === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
    }
  }

  return <div className="ml-overlay" ref={surface} data-open={open} data-type={type} aria-hidden={!open || undefined}
    inert={open ? undefined : ""}>
    <button type="button" className="ml-backdrop" ref={backdrop} tabIndex={-1} aria-label="Dismiss overlay" onClick={actions.close} />
    {/* The dialog owns Escape and its keyboard focus cycle. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
    <div ref={panel} className="ml-panel" role="dialog" aria-labelledby={titleId} onKeyDown={keyDown}>
      {isSheet && <div className="ml-grab" aria-hidden="true"
        onPointerDown={pointerDown} onPointerMove={pointerMove}
        onPointerUp={event => endPointer(event, false)}
        onPointerCancel={event => endPointer(event, true)}
        onLostPointerCapture={event => endPointer(event, true)}><span /></div>}
      <div className="ml-panel-head">
        <h3 id={titleId}>{titles[type]}</h3>
        <button type="button" className="ml-icon" data-lab-close data-no-sheet-drag aria-label="Close overlay" onClick={actions.close}><X size={18} /></button>
      </div>
      {type === "sidebar" && <nav className="ml-sidebar" aria-label="Sidebar">
        {["dashboard", "materials", "plan", "companions"].map(id =>
          <button key={id} type="button" onClick={() => { actions.close(); actions.go(id); }}>{pages[id].title}</button>)}
      </nav>}
      {type === "sheet" && <div className="ml-panel-body">
        <p>Enamel formation · Oral Histology</p>
        <button type="button" className="ml-button" data-no-sheet-drag onClick={actions.save}>Save to study list</button>
        <button type="button" className="ml-secondary" data-no-sheet-drag onClick={() => actions.open("dialog")}>Practice questions</button>
      </div>}
      {type === "dialog" && <div className="ml-panel-body">
        <p>Practice 12 questions on ameloblasts and enamel maturation.</p>
        <button type="button" className="ml-button" onClick={() => { actions.close(); actions.go("focus"); }}>Start practice</button>
        <button type="button" className="ml-secondary" onClick={actions.close}>Cancel</button>
      </div>}
      {type === "notifications" && <div className="ml-panel-body">
        <p><Bell size={16} /> Your enamel review is due today.</p>
        <button type="button" className="ml-button" onClick={() => { actions.close(); actions.go("plan"); }}>Open Study Plan</button>
      </div>}
    </div>
  </div>;
}
