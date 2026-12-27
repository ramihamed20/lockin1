import { useEffect, useRef, useState } from "react";
import { Icon } from "../../lib/icons.jsx";

/** A compact native-style setting; editing is an explicit action. */
export default function SettingsAction({ id, headingId = id + "-heading", title, icon, value = undefined, initialOpen = false, busy = false, onOpen = undefined, onClose = undefined, children }) {
  const [open, setOpen] = useState(initialOpen);
  const trigger = useRef(null);
  const panel = useRef(null);
  useEffect(() => { if (initialOpen) setOpen(true); }, [initialOpen]);

  function toggle() {
    if (busy) return;
    if (open) {
      onClose?.();
      setOpen(false);
    } else {
      setOpen(true);
      onOpen?.();
    }
  }

  useEffect(() => {
    const node = panel.current;
    if (!open || !node) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !busy) {
        event.stopPropagation();
        onClose?.();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    node.addEventListener("keydown", onKeyDown);
    return () => node.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  return <div className="ui-group-block settings-v2-block settings-action" id={id}>
    <div className="ui-group settings-action-group">
      <button ref={trigger} type="button" className="ui-row settings-action-trigger" id={headingId} aria-expanded={open} aria-controls={id + "-editor"} disabled={busy} onClick={toggle}>
        <span className="ui-row-icon settings-action-icon"><Icon name={icon} size={18} /></span>
        <span className="ui-row-body"><strong>{title}</strong>{value && <small dir="auto">{value}</small>}</span>
        <Icon name="chevron-down" className="ui-row-chevron settings-v2-disclosure" size={17} />
      </button>
      <div ref={panel} id={id + "-editor"} role="region" aria-labelledby={headingId} hidden={!open} className="settings-action-editor">{open && children}</div>
    </div>
  </div>;
}
