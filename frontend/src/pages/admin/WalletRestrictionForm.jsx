import { walletAdminPath } from "../../api/wallet.js";
import { useRef, useState } from "react";
import { request } from "../../api/client.js";
import { generateIdempotencyKey } from "../../api/pagination.js";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";

const copy = {
  en: {
    freeze: "Freeze wallet", request_release: "Request release", release: "Approve release",
    awaiting: "Release awaiting approval", legacy: "Record existing freeze", reason: "Decision reason",
    password: "Current password", next: "Review decision", cancel: "Cancel",
    saved: "Wallet decision recorded.", failed: "Could not confirm the decision. Refresh the wallet and retry if needed.",
    freezeMessage: "Pause new wallet transactions for this student. Existing funds and records remain available for review.",
    requestMessage: "Send this release request to another qualified operator. The wallet remains frozen pending approval.",
    releaseMessage: "Allow new wallet transactions for this student after independently reviewing the release request.",
  },
  ar: {
    freeze: "تجميد المحفظة", request_release: "طلب فك التجميد", release: "اعتماد فك التجميد",
    awaiting: "فك التجميد بانتظار الاعتماد", legacy: "تسجيل التجميد القائم", reason: "سبب القرار",
    password: "كلمة المرور الحالية", next: "مراجعة القرار", cancel: "إلغاء",
    saved: "تم تسجيل قرار المحفظة.", failed: "تعذّر تأكيد القرار. حدّث المحفظة وأعد المحاولة عند الحاجة.",
    freezeMessage: "أوقف عمليات المحفظة الجديدة لهذا الطالب، مع حفظ الرصيد والسجلات للمراجعة.",
    requestMessage: "أرسل طلب فك التجميد إلى مشغّل آخر. تبقى المحفظة مجمّدة حتى الاعتماد.",
    releaseMessage: "اسمح بعمليات المحفظة الجديدة لهذا الطالب بعد مراجعة طلب فك التجميد بصورة مستقلة.",
  },
};

export function WalletRestrictionForm({ wallet, action, locale, onCancel, onComplete }) {
  const words = copy[locale === "ar" ? "ar" : "en"];
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(null);
  const running = useRef(false);

  function dismiss() {
    if (running.current) return;
    setConfirm(false);
    setPassword("");
  }

  async function execute() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    const intent = reason.trim();
    if (pending.current?.reason !== intent) pending.current = { reason:intent, key:generateIdempotencyKey() };
    const proof = password;
    setPassword("");
    try {
      await request(walletAdminPath + "/restrictions", {
        method:"POST", idempotencyKey:pending.current.key,
        body:{ action, wallet_id:wallet.id, revision:wallet.restriction_revision,
          reason:intent, current_password:proof },
        retryable:false, allowOfflineQueue:false,
      });
      onComplete(words.saved);
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }

  const title = words[action];
  const message = action === "freeze" ? words.freezeMessage : action === "request_release" ? words.requestMessage : words.releaseMessage;
  return <form className="wallet-admin-form" onSubmit={event => { event.preventDefault(); setConfirm(true); }}>
    <h3>{title} · {wallet.name}</h3>
    {failed && <p role="alert">{words.failed}</p>}
    <label>{words.reason}<textarea minLength={8} maxLength={300} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} required /></label>
    <label>{words.password}<input type="password" autoComplete="current-password" maxLength={128} value={password}
      disabled={busy} onChange={event => setPassword(event.target.value)} required /></label>
    <button type="submit" disabled={busy || !password || reason.trim().length < 8}>{words.next}</button>
    <button type="button" className="wallet-secondary" disabled={busy} onClick={onCancel}>{words.cancel}</button>
    <ConfirmDialog open={confirm} busy={busy} title={title} message={message}
      confirmLabel={title} confirmVariant={action === "freeze" ? "danger" : "primary"}
      onCancel={dismiss} onConfirm={execute} />
  </form>;
}

export function WalletRestrictionAction({ wallet, capabilities, locale, onSelect }) {
  const words = copy[locale === "ar" ? "ar" : "en"];
  const awaiting = wallet.restriction_status === "request_release";
  if (wallet.owner_id === capabilities.actor_id) return awaiting ? <small>{words.awaiting}</small> : null;
  if (awaiting) {
    return capabilities.can_release_wallets && wallet.restriction_requester !== capabilities.actor_id
      ? <button type="button" className="wallet-secondary" onClick={() => onSelect("release", wallet)}>{words.release}</button>
      : <small>{words.awaiting}</small>;
  }
  if (!capabilities.can_restrict_wallets) return null;
  const action = wallet.frozen && wallet.restriction_status === "freeze" ? "request_release" : "freeze";
  const label = action === "freeze" && wallet.frozen ? words.legacy : words[action];
  return <button type="button" className="wallet-secondary" onClick={() => onSelect(action, wallet)}>{label}</button>;
}
