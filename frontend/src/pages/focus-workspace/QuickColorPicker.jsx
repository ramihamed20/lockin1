import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Plus, X } from "lucide-react";
import { cssVars } from "../../lib/utils.js";
import { usePresence } from "./usePresence.js";

/**
 * Scrollable device palette with a fixed + action. The picker portals into the
 * workspace root so it never gets clipped by the horizontally scrolling rail.
 * Saved colours are shared by all mounted sheets (via workspace preferences).
 */
export function QuickColorPicker({ colors, activeColor, enabled, allowAdd, onSelect, onSave, portalRef, t }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(activeColor);
  const [position, setPosition] = useState(null);
  const plusRef = useRef(null);
  const popoverRef = useRef(null);
  const portalRoot = portalRef?.current || null;
  const pickerPresence = usePresence(open, 150);

  useLayoutEffect(() => {
    if (!open || !portalRoot) return undefined;
    const place = () => {
      const anchor = plusRef.current?.getBoundingClientRect();
      const root = portalRoot.getBoundingClientRect();
      if (!anchor || root.width <= 0) return;
      const targetWidth = root.width >= 900 ? 272 : root.width <= 399 ? 228 : 248;
      const width = Math.min(targetWidth, Math.max(184, root.width - 16));
      const maxHeight = Math.max(120, Math.floor(root.height - 16));
      const height = Math.min(164, maxHeight);
      const left = Math.max(8, Math.min(anchor.right - root.left - width, root.width - width - 8));
      const below = anchor.bottom - root.top + 8;
      const opensBelow = below + height < root.height - 8;
      const top = opensBelow ? below : Math.max(8, anchor.top - root.top - height - 8);
      const originX = Math.max(12, Math.min(width - 12, Math.round(anchor.left + anchor.width / 2 - root.left - left)));
      const transformOrigin = `${originX}px ${opensBelow ? "top" : "bottom"}`;
      setPosition((current) => current?.left === left && current?.top === top && current?.width === width && current?.maxHeight === maxHeight && current?.transformOrigin === transformOrigin
        ? current : { left, top, width, maxHeight, overflowY: "auto", transformOrigin });
    };
    place();
    const observer = typeof window.ResizeObserver !== "undefined" ? new window.ResizeObserver(place) : null;
    if (observer) { observer.observe(portalRoot); if (plusRef.current) observer.observe(plusRef.current); }
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [open, portalRoot]);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => popoverRef.current?.querySelector('input[type="color"]')?.focus());
    const outside = (event) => {
      if (!plusRef.current?.contains(event.target) && !popoverRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); plusRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true); };
  }, [open]);

  const closeAndFocus = () => { setOpen(false); plusRef.current?.focus(); };
  const save = () => { onSave(draft); closeAndFocus(); };
  const picker = pickerPresence.mounted && portalRoot && position && <div {...pickerPresence.attrs} ref={popoverRef} className="workspace-quick-color-popover"
    role="dialog" aria-label={t("focus.addColor")} style={position}>
    <header><strong>{t("focus.addColor")}</strong><button type="button" aria-label={t("common.close")} onClick={closeAndFocus}><X size={16} /></button></header>
    <div className="workspace-quick-color-picker-row">
      <input type="color" aria-label={t("focus.chooseCustomColor")} value={draft} onChange={(event) => setDraft(event.target.value)} />
      <span className="workspace-quick-color-value" dir="ltr">{draft.toUpperCase()}</span>
    </div>
    <button type="button" className="workspace-quick-color-save" onClick={save}><Check size={16} />{t("focus.saveCustomColor")}</button>
  </div>;

  return <div className="workspace-v3-quick-colors" role="group" aria-label={t("focus.quickAnnotationColors")}>
    <div className="workspace-v3-color-scroll">
      {colors.map((color) => <button key={color} type="button"
        className={`workspace-v3-quick-color${activeColor === color ? " is-active" : ""}`}
        aria-label={t("focus.useColor", { color })} aria-pressed={activeColor === color}
        title={color} disabled={!enabled}
        style={cssVars({ "--workspace-tool-color": color })}
        onClick={() => onSelect(color)}><span /></button>)}
    </div>
    <button ref={plusRef} type="button" className={`workspace-v3-color-add${open ? " is-active" : ""}`}
      aria-label={t("focus.addColor")} title={t("focus.addColor")}
      aria-expanded={open} aria-haspopup="dialog" disabled={!allowAdd}
      onClick={() => { setDraft(activeColor); setOpen((value) => !value); }}>
      <Plus size={17} />
    </button>
    {picker && createPortal(picker, portalRoot)}
  </div>;
}
