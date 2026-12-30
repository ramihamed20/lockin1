import "./auth.css";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { BACK_PRIORITY, registerBackHandler } from "../../platform/mobile/backStack.js";
import { QrApprovalPanel } from "./QrApprovalPanel.jsx";

/** Deep links are reviewed over the authenticated app, never a separate page. */
export default function QrApproveDialog({ token, onClose }) {
  const { direction, t } = useI18n();
  const titleId = `qr-approval-${useId()}`;
  const dialogRef = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireBodyScrollLock();
    const unregisterBack = registerBackHandler(titleId, () => {
      onClose();
      return true;
    }, BACK_PRIORITY.DIALOG);
    dialogRef.current?.focus({ preventScroll: true });

    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key !== "Tab") return;
      const items = Array.from(dialogRef.current?.querySelectorAll("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])") || []);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first) {
        event.preventDefault();
      } else if (event.shiftKey && (document.activeElement === dialogRef.current || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unregisterBack();
      releaseScrollLock();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [onClose, titleId]);

  return createPortal(
    <div className="auth-qr-backdrop auth-v2 auth-qr-scanner-backdrop" dir={direction} role="presentation"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="auth-qr-dialog" data-qr-deep-link role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef} tabIndex={-1}>
        <div className="auth-qr-dialog-head">
          <h2 id={titleId}>{t("auth.qr.linkDeviceTitle")}</h2>
          <button className="auth-qr-close" type="button" aria-label={t("auth.qr.close")} onClick={onClose}>
            <Icon name="x" size={20} aria-hidden="true" />
          </button>
        </div>
        <QrApprovalPanel token={token} onCancel={onClose} />
      </div>
    </div>,
    document.body
  );
}
