/** The small controls the Focus workspace builds its toolbar and panels from. */
import { useEffect, useRef, useState } from "react";
import { PenNibIcon } from "./PenNibIcon.jsx";
import { cssVars } from "../../lib/utils.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { PEN_PROFILE_OPTIONS } from "./constants.js";

export function WorkspaceIconButton({ label, active = false, children, className = "", ...props }) {
  return <button className={`workspace-v2-icon-button${active ? " is-active" : ""}${className ? ` ${className}` : ""}`} type="button" aria-label={label} title={label} {...props}>
    {children}
  </button>;
}

/**
 * `caption` is a shorter visible label; the accessible name stays `label`.
 * `keyStep` is what one arrow key moves when `step` is a fine drag step.
 */
export function ToolRange({ label, caption = label, value, displayValue = value, min, max, step, keyStep = step, onChange, preview = "stroke", color = "#8b5cf6" }) {
  const { t } = useI18n();
  const draggingPointer = useRef(null);
  const ratio = Math.min(1, Math.max(0, (value - min) / Math.max(step, max - min)));
  // iOS WebKit can hand a fast range swipe to the scrollable inspector instead
  // of continuing the native range drag. Hold the pointer on the input and
  // calculate each touch/pen position, even a little beyond the slider ends.
  // Mouse and keyboard retain their native range behaviour.
  const readPointerValue = (drag, clientX) => {
    const { bounds, rtl } = drag;
    const thumbInset = 11; // 22px iOS thumb at the largest inspector size.
    const travel = Math.max(1, bounds.width - thumbInset * 2);
    const position = Math.max(0, Math.min(1, (clientX - bounds.left - thumbInset) / travel));
    const portion = rtl ? 1 - position : position;
    const snapped = min + Math.round((portion * (max - min)) / step) * step;
    return Math.max(min, Math.min(max, Number(snapped.toFixed(5))));
  };
  const beginPointerDrag = (event) => {
    if ((event.pointerType !== "touch" && event.pointerType !== "pen") || !event.isPrimary) return;
    // The captured range stays fixed for this gesture. Avoid a synchronous
    // layout read between successive preview updates on high-rate pens.
    draggingPointer.current = {
      id: event.pointerId, lastValue: Number(value),
      bounds: event.currentTarget.getBoundingClientRect(),
      rtl: window.getComputedStyle(event.currentTarget).direction === "rtl"
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Synthetic pointers do not have native capture. */ }
    const next = readPointerValue(draggingPointer.current, event.clientX);
    if (next !== draggingPointer.current.lastValue) {
      draggingPointer.current.lastValue = next;
      onChange(next);
    }
  };
  const movePointerDrag = (event) => {
    const drag = draggingPointer.current;
    if (!drag || drag.id !== event.pointerId) return;
    const next = readPointerValue(drag, event.clientX);
    if (next === drag.lastValue) return;
    drag.lastValue = next;
    onChange(next);
  };
  const endPointerDrag = (event) => {
    const drag = draggingPointer.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (event.type === "pointerup") movePointerDrag(event);
    draggingPointer.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch { /* The pointer was already released by the browser. */ }
  };
  // Unrounded, so the preview grows smoothly with a continuous slider.
  const previewSize = preview === "opacity" ? 16 : preview === "eraser" ? Math.round(5 + ratio * 13) : 2 + ratio * 10;
  return (
    <label className={`workspace-v2-tool-range is-${preview}`} aria-label={label} style={cssVars({ "--workspace-range-progress": `${ratio * 100}%` })}>
      <span className="workspace-v2-range-heading"><span>{caption}</span><output dir="ltr" aria-label={t("focus.currentValue", { name: label.toLowerCase() })}>{displayValue}</output></span>
      <span className="workspace-v2-range-control">
        <span className="workspace-v2-range-preview" aria-hidden="true" style={cssVars({ "--workspace-range-size": `${previewSize}px`, "--workspace-range-color": color, "--workspace-range-opacity": preview === "opacity" ? value : 1 })} />
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
          onChange={(event) => onChange(Number(event.target.value))}
          onPointerDown={beginPointerDrag}
          onPointerMove={movePointerDrag}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
          onLostPointerCapture={endPointerDrag}
          onKeyDown={keyStep === step ? undefined : (event) => {
          const rtl = window.getComputedStyle(event.currentTarget).direction === "rtl";
          const direction = { ArrowUp: 1, ArrowDown: -1, ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[event.key];
          if (!direction) return;
          event.preventDefault();
          onChange(Math.min(max, Math.max(min, Math.round((value + direction * keyStep) / keyStep) * keyStep)));
        }} />
      </span>
    </label>
  );
}

export function IconChoiceGroup({ label, value, options, onChange }) {
  const { t } = useI18n();
  return <div className="workspace-v2-icon-choices" role="group" aria-label={label}>
    {options.map(([optionValue, optionKey, OptionIcon, shortKey = optionKey]) => <button
      key={optionValue}
      type="button"
      className={value === optionValue ? "is-active" : ""}
      aria-label={t(optionKey)}
      title={t(optionKey)}
      aria-pressed={value === optionValue}
      onClick={() => onChange(optionValue)}
    ><OptionIcon size={17} /><span className="workspace-v5-choice-label">{t(shortKey)}</span></button>)}
  </div>;
}

function PenProfileChoice({ profile, label, active, color, onChoose }) {
  const [hint, setHint] = useState(false);
  const hold = useRef(null);
  const cancelHold = () => window.clearTimeout(hold.current);
  useEffect(() => () => window.clearTimeout(hold.current), []);
  return <button type="button" className={active ? "is-active" : ""} aria-label={label} title={label} aria-pressed={active}
    onPointerDown={() => { cancelHold(); hold.current = window.setTimeout(() => setHint(true), 450); }}
    onPointerUp={cancelHold} onPointerCancel={() => { cancelHold(); setHint(false); }}
    onPointerLeave={() => { cancelHold(); setHint(false); }} onBlur={() => setHint(false)} onClick={onChoose}>
    <span className={`workspace-v4-nib is-${profile}`} style={cssVars({ "--workspace-tool-color": color })}><PenNibIcon profile={profile} /></span>
    {hint && <span className="workspace-pen-hint" role="tooltip">{label}</span>}
  </button>;
}

export function PenProfilePicker({ value, onChange, color }) {
  const { t } = useI18n();
  const index = PEN_PROFILE_OPTIONS.findIndex(([profile]) => profile === value);
  return <div className="workspace-v4-pen-profiles" style={cssVars({ "--choice-index": Math.max(index, 0) })} role="group" aria-label={t("focus.penType")}>
    {PEN_PROFILE_OPTIONS.map(([optionValue, optionKey]) => <PenProfileChoice key={optionValue} profile={optionValue} label={t(optionKey)} active={value === optionValue} color={color} onChoose={() => onChange(optionValue)} />)}
  </div>;
}

export function SettingsToggle({ icon: ToggleIcon, label, description, checked, onChange }) {
  return <button type="button" className="workspace-v2-settings-toggle" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
    <ToggleIcon size={17} aria-hidden="true" />
    <span><strong>{label}</strong><small>{description}</small></span>
    <span className="workspace-v2-switch-track" aria-hidden="true"><span /></span>
  </button>;
}
