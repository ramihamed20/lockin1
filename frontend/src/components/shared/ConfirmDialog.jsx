import { useRef, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { usePresence } from "../../lib/motion.js";
import { BACK_PRIORITY, registerBackHandler } from "../../platform/mobile/backStack.js";

// `busy` is opt-in: a caller that runs an asynchronous action passes it while
// the action is in flight, and the dialog then refuses every way out of itself
// -- both buttons, Escape and the backdrop -- so the action cannot be started
// twice or abandoned half-way. Callers that omit it are unaffected.
//
// `secondaryLabel` + `onSecondary` add a third choice between Cancel and the
// confirm action (for example "Exit Without Saving" beside "Exit & Save"), and
// `confirmVariant="primary"` styles the confirm action as the safe default.
export function ConfirmDialog({ open, title, message, confirmLabel = "", onConfirm, onCancel, cancelLabel = "", secondaryLabel = "", onSecondary = null, confirmVariant = "danger", busy = false, bottomSheet = false }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const triggerRef = useRef(null);
  // Read through a ref so the key handler always sees the current state without
  // re-registering the listener (and re-running the focus setup) on each change.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  // Which of the two actions started the work, so its button -- and only its
  // button -- shows the in-flight spinner while `busy` is true.
  const [lastAction, setLastAction] = useState("confirm");
  // Stays mounted for its exit, so it leaves the way it arrived.
  const presence = usePresence(open, bottomSheet ? 260 : 180);
  // Own ids per instance: a dialog that is still leaving can overlap the next
  // one, and a shared id would name both of them after the first title.
  const titleId = `confirm-title-${useId()}`;
  const descId = `confirm-desc-${useId()}`;

  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireBodyScrollLock();
    const unregisterBack = registerBackHandler(
      titleId,
      () => {
        if (!busyRef.current) cancelRef.current();
        return true;
      },
      BACK_PRIORITY.DIALOG
    );
    ref.current?.focus({ preventScroll: true });

    function onKey(e) {
      if (e.key === "Escape" && !busyRef.current) cancelRef.current();
      if (e.key !== "Tab") return;
      const focusable = Array.from(ref.current?.querySelectorAll("button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])") || []);
      if (!focusable.length) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === ref.current || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      unregisterBack();
      releaseScrollLock();
      document.removeEventListener("keydown", onKey);
      triggerRef.current?.focus?.({ preventScroll: true });
    };
  }, [open, titleId]);

  if (!presence.mounted) return null;

  const dialog = (
    <div ref={presence.ref} className={`confirm-backdrop ${bottomSheet ? "confirm-backdrop--sheet " : ""}${presence.closing ? "is-closing" : ""}`.trim()} data-motion6-overlay={bottomSheet ? "sheet" : undefined} inert={presence.closing ? "" : undefined} aria-hidden={presence.closing || undefined}>
      <button className="confirm-backdrop-dismiss" type="button" tabIndex={-1} aria-label={t("confirm.close")} disabled={busy} onClick={onCancel} />
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-busy={busy} aria-labelledby={titleId} aria-describedby={descId} ref={ref} tabIndex={-1}>
        <div className="confirm-icon">
          <CircleHelp size={24} strokeWidth={1.8} aria-hidden="true" />
        </div>
        <h3 id={titleId} dir="auto">{title || t("confirm.title")}</h3>
        <p id={descId} dir="auto">{message || t("confirm.message")}</p>
        <div className="confirm-actions">
          <button className="btn btn-soft" type="button" disabled={busy} onClick={onCancel}>{cancelLabel || t("common.cancel")}</button>
          {secondaryLabel && onSecondary && <button className="btn btn-danger" type="button" disabled={busy} aria-busy={(busy && lastAction === "secondary") || undefined} onClick={() => { setLastAction("secondary"); onSecondary(); }}>{secondaryLabel}</button>}
          <button className={`btn ${confirmVariant === "primary" ? "btn-primary" : "btn-danger"}`} type="button" disabled={busy} aria-busy={(busy && lastAction === "confirm") || undefined} onClick={() => { setLastAction("confirm"); onConfirm(); }}>{confirmLabel || t("common.delete")}</button>
        </div>
      </div>
    </div>
  );
  // A fixed overlay must not inherit a transformed or filtered reader ancestor.
  return bottomSheet ? createPortal(dialog, document.body) : dialog;
}
