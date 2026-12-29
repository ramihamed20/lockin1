import { MousePointerClick } from "lucide-react";
import { useEffect, useRef } from "react";

const actions = ["toggle", "next", "previous", "cycle", "undo", "redo", "off"];
const defaults = { single: "toggle", double: "next" };

export function readPenShortcuts(value) {
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
    [key, actions.includes(value?.[key]) ? value[key] : fallback]));
}

export function PenShortcuts({ shortcuts, onChange, t }) {
  return <div className="workspace-v8-settings-group workspace-pen-shortcuts">
    <strong><MousePointerClick size={16} aria-hidden="true" />{t("focus.penButton")}</strong>
    {Object.keys(defaults).map(key => <label key={key}>
      {t("focus.press." + key)}
      <select value={shortcuts[key]} onChange={event => onChange({ ...shortcuts, [key]: event.target.value })}>
        {actions.map(action => <option key={action} value={action}>{t("focus.action." + action)}</option>)}
      </select>
    </label>)}
    <small>{t("focus.penButtonHint")}</small>
  </div>;
}

// Only physical barrel-button events count. Two pen-tip taps may be handwriting.
export function usePenButton(enabled, shortcuts, run) {
  const pending = useRef(null);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const cancel = () => { clearTimeout(pending.current); pending.current = null; };
    window.addEventListener("blur", cancel);
    return () => { cancel(); window.removeEventListener("blur", cancel); };
  }, [enabled, shortcuts]);
  return (event) => {
    if (!enabled || event.pointerType !== "pen" || event.button !== 2 ||
        (shortcuts.single === "off" && shortcuts.double === "off")) return false;
    event.preventDefault();
    if (pending.current !== null) {
      clearTimeout(pending.current);
      pending.current = null;
      latest.current(shortcuts.double);
    } else if (shortcuts.double === "off") {
      latest.current(shortcuts.single);
    } else {
      pending.current = window.setTimeout(() => {
        pending.current = null;
        latest.current(shortcuts.single);
      }, 300);
    }
    return true;
  };
}
