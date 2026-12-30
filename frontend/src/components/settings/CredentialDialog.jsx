import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { Icon } from "../../lib/icons.jsx";
import { mergeRefs, usePresence } from "../../lib/motion.js";
import { useSheetDrag } from "../../lib/motionGestures.js";
import { BACK_PRIORITY, registerBackHandler } from "../../platform/mobile/backStack.js";
import { useI18n } from "../I18nProvider.jsx";

const FOCUSABLE_SELECTOR = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";
const INPUT_SELECTOR = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled)";

export default function CredentialDialog({ id, title, icon, busy, completed, onClose, children }) {
  const { t, direction } = useI18n();
  const backdropRef = useRef(null);
  const panelRef = useRef(null);
  const busyRef = useRef(Boolean(busy));
  busyRef.current = Boolean(busy);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closedRef = useRef(false);
  const pointerDownInsideRef = useRef(false);

  const [closing, setClosing] = useState(false);
  const mobileSheet = useMediaQuery("(max-width: 599px)");
  const presence = usePresence(!closing, mobileSheet ? 240 : 200);

  const finishClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    onCloseRef.current?.();
  }, []);

  const requestClose = useCallback(() => {
    if (busyRef.current || closedRef.current) return;
    setClosing(true);
  }, []);

  const handleDragDismiss = useCallback(() => {
    if (busyRef.current || closedRef.current) return;
    setClosing(true);
    finishClose();
  }, [finishClose]);

  useSheetDrag(panelRef, {
    open: !closing,
    backdropRef,
    onClose: handleDragDismiss,
    disabled: Boolean(busy)
  });

  useEffect(() => {
    if (closing && !presence.mounted) {
      finishClose();
    }
  }, [closing, finishClose, presence.mounted]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = acquireBodyScrollLock();
    const unregisterBack = registerBackHandler(
      `credential-dialog:${id}`,
      () => {
        if (!busyRef.current) requestClose();
        return true;
      },
      BACK_PRIORITY.DIALOG
    );

    // A deep link can mount while the parent is finishing its loading state.
    const frame = requestAnimationFrame(() => {
      const current = panelRef.current;
      if (!current) return;
      const target = current.querySelector(INPUT_SELECTOR) || current.querySelector(FOCUSABLE_SELECTOR) || current;
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    });

    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const current = panelRef.current;
      if (!current) return;
      const focusable = Array.from(current.querySelectorAll(FOCUSABLE_SELECTOR));
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === current || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      unregisterBack();
      document.removeEventListener("keydown", onKeyDown);
      unlock();
      const active = document.activeElement;
      if (trigger && trigger.isConnected && (!active || active === document.body || panel?.contains(active))) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [id, requestClose]);

  if (!presence.mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={mergeRefs(backdropRef, presence.ref)}
      {...presence.attrs}
      dir={direction}
      className={`credential-backdrop${presence.closing ? " is-closing" : ""}`}
      data-motion6-overlay={mobileSheet ? "sheet" : "dialog"}
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) pointerDownInsideRef.current = false;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pointerDownInsideRef.current && !presence.closing) {
          requestClose();
        }
        pointerDownInsideRef.current = false;
      }}
    >
      <section
        ref={panelRef}
        id={id}
        className="credential-dialog"
        role="dialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-labelledby={`${id}-heading`}
        tabIndex={-1}
        onPointerDown={() => {
          pointerDownInsideRef.current = true;
        }}
      >
        <div className="credential-dialog-grabber" aria-hidden="true">
          <span />
        </div>
        <header>
          <span><Icon name={icon} size={22} /></span>
          <h3 id={`${id}-heading`}>{title}</h3>
        </header>
        {children}
        <button className="credential-cancel" type="button" disabled={busy} onClick={requestClose}>
          {t(completed ? "common.close" : "common.cancel")}
        </button>
      </section>
    </div>,
    document.body
  );
}

