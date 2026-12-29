import { useLayoutEffect, useRef } from "react";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";

export default function CredentialDialog({ id, title, icon, busy, completed, onClose, children }) {
  const { t } = useI18n();
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const unlock = acquireBodyScrollLock();
    // A deep link can mount while the parent is finishing its loading state.
    const frame = requestAnimationFrame(() => dialog.showModal());
    return () => {
      cancelAnimationFrame(frame);
      dialog.close();
      unlock();
    };
  }, []);

  return <dialog ref={ref} id={id} className="credential-dialog" aria-labelledby={id + "-heading"}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header>
      <span><Icon name={icon} size={22} /></span>
      <h3 id={id + "-heading"}>{title}</h3>
    </header>
    {children}
    <button className="credential-cancel" type="button" disabled={busy} onClick={onClose}>{t(completed ? "common.close" : "common.cancel")}</button>
  </dialog>;
}
