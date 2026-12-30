import { Check } from "lucide-react";
import { cssVars } from "../../lib/utils.js";
import { formatThickness } from "./constants.js";

const SUGGESTIONS = ["#101828", "#078581", "#0ea5e9", "#a855f7", "#f06292", "#ffce38",
  "#475569", "#10b981", "#1d4ed8", "#6d28d9", "#be123c", "#ea580c",
  "#94a3b8", "#99f6e4", "#bae6fd", "#ddd6fe", "#fecdd3", "#fef08a",
  "#ffffff", "#a3e635", "#22d3ee", "#e879f9", "#fb7185", "#ffb347"];
const normalizedHex = (value) => /^#?[a-f\d]{6}$/i.test(value) ? "#" + value.slice(-6).toLowerCase() : "";

export function ColorEditor({ value, onChange, onSave, compact = false, t }) {
  const color = normalizedHex(value);
  const save = () => { if (color) onSave(color); };
  return <div className={compact ? "workspace-v2-custom-color-editor" : "workspace-color-composer"} role="group" aria-label={t("focus.customColorEditor")}>
    <div className="workspace-quick-color-picker-row">
      <input type="color" aria-label={t("focus.chooseCustomColor")} value={color || "#000000"} onChange={(event) => onChange(event.target.value)} />
      <input type="text" dir="ltr" className="workspace-quick-color-value" value={value} aria-label={t("focus.hexColor")}
        placeholder="#123ABC" autoComplete="off" spellCheck={false} aria-invalid={!color}
        onFocus={(event) => event.target.select()} onChange={(event) => onChange(event.target.value.trim())}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); save(); } }} />
    </div>
    <div className="workspace-color-ideas" role="group" aria-label={t("focus.colorIdeas")}>
      {SUGGESTIONS.map((ink) => <button key={ink} type="button" title={ink} aria-label={t("focus.useColor", { color: ink })}
        aria-pressed={color === ink} style={cssVars({ "--ink": ink })} onClick={() => onChange(ink)} />)}
    </div>
    <button type="button" className={compact ? undefined : "workspace-quick-color-save"} aria-label={t("focus.saveCustomColor")}
      title={t("focus.saveColor")} disabled={!color} onClick={save}><Check size={16} />{!compact && t("focus.saveCustomColor")}</button>
  </div>;
}

export function SizePresets({ tool, value, onChange, color, t }) {
  const eraser = tool === "eraser";
  const sizes = eraser ? [8, 16, 28, 44] : tool === "highlighter" ? [2, 4, 8, 12] : [1, 2, 4, 8];
  return <div className={`workspace-size-presets is-${tool}`} role="group" aria-label={t("focus.inkSize")}>
    {sizes.map((size) => {
      const label = eraser ? `${size}px` : formatThickness(size);
      const selected = Math.abs(Number(value) - size) < 0.05;
      return <button type="button" key={size} className={selected ? "is-active" : undefined} aria-label={label} aria-pressed={selected} title={label}
        style={cssVars({ "--ink": color, "--sample": `${eraser ? 6 + size * .52 : 2 + size * 1.2}px` })}
        onClick={() => onChange(size)}>
        {eraser ? <i aria-hidden="true" /> :
          <svg viewBox="0 0 48 22" width="36" height="22" aria-hidden="true">
            <path d="M8 11H40" stroke={color} strokeWidth={Math.min(13, 1.8 + size * 1.35)} strokeLinecap={tool === "highlighter" ? "square" : "round"} fill="none" />
          </svg>}
      </button>;
    })}
  </div>;
}
