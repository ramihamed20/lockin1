import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Lock, CreditCard, Wallet, ArrowRight, X } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { getPaymentDistributionMode } from "../../platform/mobile/paymentsModule.js";
import { billingApi } from "../../api/billing.js";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { usePresence } from "../../lib/motion.js";
import { useSheetDrag } from "../../lib/motionGestures.js";
import "./free-access-upgrade-modal.css";

export function FreeAccessUpgradeModal({ open, onClose, surface = "content", resourceId = "", subjectId = "", learningObjectId = "" }) {
  const { locale, direction } = useI18n();
  const navigate = useNavigate();
  const dialogRef = useRef(null);
  const recordedRef = useRef("");
  const presence = usePresence(open, 175);
  useSheetDrag(dialogRef, { open: Boolean(open), onClose: () => onClose?.() });
  const isAr = locale === "ar";
  const consumptionOnly = getPaymentDistributionMode() === "consumption_only";
  const walletPath = import.meta.env.VITE_WALLET_PILOT === "true" ? "/wallet" : "/subscription";

  useEffect(() => {
    if (!open) return undefined;
    const key = `${surface}:${resourceId}`;
    if (recordedRef.current !== key) {
      recordedRef.current = key;
      void billingApi.recordPaywallOpened({
        surface,
        resource_id: resourceId,
        subject_id: subjectId || undefined,
        learning_object_id: learningObjectId || undefined
      }).catch(() => undefined);
    }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireBodyScrollLock();
    const timer = window.setTimeout(() => dialogRef.current?.focus({ preventScroll: true }), 0);
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose?.();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll("button:not(:disabled), [href], [tabindex]:not([tabindex='-1'])"));
        if (!focusable.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      releaseScrollLock();
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [learningObjectId, onClose, open, resourceId, subjectId, surface]);

  if (!presence.mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={presence.ref}
      className={`free-upgrade-backdrop${presence.closing ? " is-closing" : ""}`}
      role="presentation"
      dir={direction}
      aria-hidden={presence.closing || undefined}
      inert={presence.closing ? "" : undefined}
      onClick={(e) => { if (e.target === e.currentTarget && !presence.closing) onClose?.(); }}
    >
      <section
        ref={dialogRef}
        className="free-upgrade-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="free-upgrade-title"
        aria-describedby="free-upgrade-body"
        tabIndex={-1}
      >
        <button
          className="icon-btn free-upgrade-close"
          type="button"
          onClick={onClose}
          aria-label={isAr ? "إغلاق" : "Close"}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div className="free-upgrade-icon" aria-hidden="true">
          <Lock size={24} />
        </div>
        <h2 id="free-upgrade-title">
          {isAr ? "أكمل رحلتك الدراسية" : "Continue your study journey"}
        </h2>
        <p id="free-upgrade-body">
          {consumptionOnly ? (isAr ? "هذا المحتوى غير متاح لحسابك حاليًا. يمكنك متابعة دراسة المحتوى المتاح." : "This content is not currently available to your account. You can continue studying available content.") : isAr
            ? "لقد وصلت إلى محتوى مخصص للمشتركين. اشترك الآن وافتح المزيد من الشيتات والأسئلة وأدوات الدراسة."
            : "You have reached subscriber-only content. Subscribe now to unlock more sheets, questions, and study tools."}
        </p>
        <div className="free-upgrade-actions">
          {!consumptionOnly && <><button
            className="btn btn-primary free-upgrade-btn-primary"
            type="button"
            onClick={() => { onClose?.(); navigate("/subscription"); }}
          >
            <CreditCard size={17} aria-hidden="true" />
            <span>{isAr ? "عرض الاشتراكات" : "View subscriptions"}</span>
          </button>
          <button
            className="btn btn-secondary free-upgrade-btn-secondary"
            type="button"
            onClick={() => { onClose?.(); navigate(walletPath); }}
          >
            <Wallet size={17} aria-hidden="true" />
            <span>{isAr ? "المحفظة" : "Wallet"}</span>
          </button></>}
          <button
            className="free-upgrade-btn-continue"
            type="button"
            onClick={onClose}
          >
            <span>{isAr ? "متابعة الدراسة المجانية" : "Continue free study"}</span>
            <ArrowRight size={15} className="free-upgrade-arrow" aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}
