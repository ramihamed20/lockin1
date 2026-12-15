import { useCallback, useRef, useState } from "react";
import { request } from "../api/client.js";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";

export const bankRefundCopy = {
  ar: {
    title: "الاستردادات المعتمدة", choose: "اختيار الاسترداد المصرفي", reconcile: "تسوية الاسترداد المصرفي",
    destination: "مرجع الوجهة المصرفية التجريبية", reason: "سبب اعتماد التسوية", password: "كلمة المرور الحالية",
    next: "مراجعة القرار", cancel: "إلغاء", waiting: "الوجهة المصرفية محددة. بانتظار التسوية.",
    noEvidence: "بانتظار إثبات الخصم المصرفي", evidenceReady: "إثباتات الخصم مستلمة",
    chooseMessage: "اعتمد هذه الوجهة لاسترداد كامل المبلغ المعتمد. يتطلب تغيير الوجهة مراجعة مالية.",
    reconcileMessage: "أكّد الخصم المصرفي الذي تم بالفعل. هذا الإجراء يسجّل التسوية في Lock-in.",
    failed: "تعذّر تأكيد الطلب. حدّث الصفحة للتحقق من حالته.", saved: "سُجّلت تسوية الاسترداد المصرفي.",
    walletTitle: "تسوية استرداد المحفظة", walletMessage: "أكّد الموافقة على رد المبلغ إلى رصيد الطالب.",
    empty: "لا توجد استردادات بانتظار التسوية.",
  },
  en: {
    title: "Approved refunds", choose: "Choose bank refund", reconcile: "Reconcile bank refund",
    destination: "Test bank destination reference", reason: "Settlement decision reason", password: "Current password",
    next: "Review decision", cancel: "Cancel", waiting: "Bank destination selected. Awaiting settlement.",
    noEvidence: "Awaiting bank debit evidence", evidenceReady: "Bank debit evidence received",
    chooseMessage: "Confirm this destination for the entire approved refund. A destination change requires financial review.",
    reconcileMessage: "Confirm the bank debit that has already settled. This records the settlement in Lock-in.",
    failed: "Unable to confirm the request. Refresh to check its status.", saved: "Bank refund settlement recorded.",
    walletTitle: "Settle wallet refund", walletMessage: "Confirm the approved credit to the student's wallet.",
    empty: "There are no refunds awaiting settlement.",
  },
};

const destinationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function BankRefundForm({ claim, amountLabel, locale, review = false, onCancel, onComplete }) {
  const words = bankRefundCopy[locale === "ar" ? "ar" : "en"];
  const [destination, setDestination] = useState("");
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);

  const dismiss = useCallback(() => {
    if (running.current) return;
    setConfirming(false);
    setPassword("");
  }, []);

  async function execute() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    const path = review
      ? `/wallet-admin-pilot/refunds/${claim.id}/complete-bank`
      : `/wallet-pilot/refunds/${claim.id}/bank-consent`;
    const body = review
      ? { reason: reason.trim(), current_password: password, confirmed: true }
      : { destination: destination.trim(), approved_amount_minor: claim.approved_amount_minor, confirmed: true };
    setPassword("");
    try {
      await request(path, { method: "POST", body, retryable: false, allowOfflineQueue: false });
      onComplete(words.saved);
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  const title = review ? words.reconcile : words.choose;
  const valid = review ? !!password && reason.trim().length >= 8 : destinationPattern.test(destination.trim());
  return <form className="wallet-bank-refund-form" onSubmit={event => {
    event.preventDefault();
    if (valid && !running.current) setConfirming(true);
  }}>
    {review && <h3>{claim.name}</h3>}
    {review ? <>
      <label>{words.reason}<input value={reason} maxLength={1000} disabled={busy}
        onChange={event => setReason(event.target.value)} required /></label>
      <label>{words.password}<input type="password" autoComplete="current-password" value={password}
        maxLength={128} disabled={busy} onChange={event => setPassword(event.target.value)} required /></label>
    </> : <label>{words.destination}<input dir="ltr" value={destination} autoComplete="off" spellCheck={false}
      maxLength={36} disabled={busy} onChange={event => setDestination(event.target.value)} required /></label>}
    {failed && <p role="alert">{words.failed}</p>}
    <button type="submit" disabled={busy || !valid}>{words.next}</button>
    <button type="button" className="wallet-secondary" disabled={busy} onClick={onCancel}>{words.cancel}</button>
    <ConfirmDialog open={confirming} busy={busy} title={title} confirmLabel={title} confirmVariant="primary"
      message={`${review ? words.reconcileMessage : words.chooseMessage} · ${amountLabel}`}
      onCancel={dismiss} onConfirm={execute} />
  </form>;
}
