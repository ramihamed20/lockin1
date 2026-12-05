import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { walletApi } from "../api/wallet.js";
import { generateIdempotencyKey } from "../api/pagination.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import BankRefundForm, { bankRefundCopy } from "./BankRefundForm.jsx";
import "./wallet-pilot.css";

const copy = {
  ar: {
    title: "محفظتي", subtitle: "رصيدك للدراسة في Lock-in", pilot: "بيئة اختبار فقط — لا تحوّل أموالًا حقيقية",
    balance: "الرصيد المتاح", frozen: "المحفظة مجمّدة", refresh: "تحديث", loading: "جاري تحميل المحفظة…",
    unavailable: "المحفظة غير متاحة حاليًا.", retry: "إعادة المحاولة", back: "الاشتراكات",
    redeem: "كود Lock-in", redeemHint: "أدخل كودًا تجريبيًا مدفوعًا مسبقًا.", code: "الكود", apply: "إضافة الرصيد",
    transfer: "طلب تعبئة", channel: "طريقة التعبئة", libyana: "ليبيانا", bank: "تحويل مصرفي",
    amount: "المبلغ بالدينار", transferHint: "إنشاء طلب فقط؛ لا يتم إضافة الرصيد قبل المراجعة.", submit: "إنشاء طلب",
    requests: "طلبات التعبئة", history: "سجل المعاملات", empty: "لا توجد معاملات بعد.", noRequests: "لا توجد طلبات.",
    bankIntent: "مرجع طلب التحويل", copyReference: "نسخ المرجع", referenceCopied: "تم نسخ المرجع.",
    copyReferenceFailed: "تعذّر النسخ تلقائيًا. حدّد المرجع وانسخه.",
    cancel: "إلغاء الطلب", pending: "بانتظار المراجعة", review: "قيد الاعتماد", credited: "تمت التعبئة", cancelled: "ملغى",
    prepaid_code: "كود Lock-in", purchase: "شراء اشتراك", reversal: "تسوية", buy: "الدفع من المحفظة",
    choose: "اختر اشتراكًا", buyHint: "يعرض السيرفر عمليات الشراء والتجديد والترقية والأقساط المؤهلة في الاختبار فقط.",
    trialPaidStart: "يبدأ الاشتراك المدفوع بعد انتهاء التجربة في",
    confirm: "تأكيد عملية الشراء", close: "رجوع", insufficient: "الرصيد غير كافٍ", done: "تم تسجيل العملية. راجع السجل.",
    fail: "تعذر تأكيد النتيجة. حدّث السجل ثم أعد المحاولة بنفس الطلب.", busy: "جاري التنفيذ…",
    checkOperation: "تحقق من العملية", operationPending: "لم تُستعد نتيجة العملية بعد. يمكنك إعادة إرسال الطلب نفسه.",
    receipts: "الفواتير وسجل الدفع", checkAgain: "تعذر التحقق. حاول مرة أخرى عند عودة الاتصال.",
    commitment: "إجمالي الالتزام المالي", confirmRefund: "تأكيد وجهة الاسترداد", refundDestination: "أوافق على استرداد المبلغ المعتمد إلى رصيد Lock-in للشراء داخل المنصة.",
    chooseRefund: "اختيار الاسترداد للمحفظة", withdrawConsent: "سحب موافقة المحفظة",
    withdrawMessage: "يبقى طلب الاسترداد معتمدًا ويمكن متابعة وسيلة التسوية من سجل الاشتراك.",
    recent: "آخر 50 عملية", transferSource: "تحويل", noOffers: "لا توجد عروض مؤهلة في الاختبار.",
    noReal: "لا توجد بيانات تحويل فعلية في هذه النسخة.", locked: "لا يمكن تنفيذ العملية الآن.",
  },
  en: {
    title: "My wallet", subtitle: "Your balance for studying with Lock-in", pilot: "Test environment only — do not transfer real money",
    balance: "Available balance", frozen: "Wallet frozen", refresh: "Refresh", loading: "Loading wallet…",
    unavailable: "Wallet is currently unavailable.", retry: "Try again", back: "Subscriptions",
    redeem: "Lock-in code", redeemHint: "Enter a prepaid test code.", code: "Code", apply: "Add balance",
    transfer: "Top-up request", channel: "Method", libyana: "Libyana", bank: "Bank transfer",
    amount: "Amount in dinars", transferHint: "Creates a request only; credit requires review.", submit: "Create request",
    requests: "Top-up requests", history: "Transactions", empty: "No transactions yet.", noRequests: "No requests yet.",
    bankIntent: "Bank request reference", copyReference: "Copy reference", referenceCopied: "Reference copied.",
    copyReferenceFailed: "Automatic copy unavailable. Select and copy the reference.",
    cancel: "Cancel request", pending: "Pending review", review: "Awaiting approval", credited: "Credited", cancelled: "Cancelled",
    prepaid_code: "Lock-in code", purchase: "Subscription purchase", reversal: "Adjustment", buy: "Pay from wallet",
    choose: "Choose a subscription", buyHint: "Test only: server-selected eligible purchases, renewals, upgrades and installments.",
    trialPaidStart: "Paid access starts when your trial ends on",
    confirm: "Confirm purchase", close: "Back", insufficient: "Insufficient balance", done: "Action recorded. Check your history.",
    fail: "Result could not be confirmed. Refresh history, then retry the same request.", busy: "Working…",
    checkOperation: "Check operation", operationPending: "The result is still unknown. You can submit the same request again.",
    receipts: "Invoices and payment history", checkAgain: "Unable to check. Try again when connected.",
    commitment: "Total commitment", confirmRefund: "Confirm refund destination", refundDestination: "I choose to receive my approved refund as Lock-in spending balance.",
    chooseRefund: "Choose wallet refund", withdrawConsent: "Withdraw wallet consent",
    withdrawMessage: "Your refund stays approved. Follow up on the settlement method in your subscription history.",
    recent: "Latest 50 records", transferSource: "Transfer", noOffers: "No eligible test offers.",
    noReal: "No real transfer details are provided in this version.", locked: "Action unavailable.",
  }
};

function parseAmount(text) {
  if (!/^[0-9]{1,6}(?:\.[0-9]{1,3})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const value = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  return value > 0n ? value.toString() : null;
}
function validMoney(value) { return typeof value === "string" && /^[0-9]{1,19}$/.test(value); }
function money(value, locale) {
  if (!validMoney(value)) return "—";
  const n = BigInt(value);
  const whole = new Intl.NumberFormat(locale === "ar" ? "ar-LY-u-nu-latn" : "en-LY").format(n / 1000n);
  return whole + "." + String(n % 1000n).padStart(3, "0") + (locale === "ar" ? " د.ل" : " LYD");
}
function offersFrom(payload) {
  return (Array.isArray(payload) ? payload : []).filter(q =>
    ["new","renewal","upgrade","installments","next_installment","trial_conversion","trial_installments"].includes(q.mode) &&
    validMoney(q.amount_millimes) && BigInt(q.amount_millimes) > 0n
  ).map(q => ({ ...q, amount: q.amount_millimes,
    key: [q.mode, q.price_id || q.agreement_id, q.expected_revision || q.expected_number || ""].join(":") }));
}
function actionFor(q) {
  if (q.mode === "next_installment") return { action:q.mode, agreement_id:q.agreement_id,
    expected_number:q.expected_number, amount_millimes:q.amount };
  const body = { action:q.mode === "new" ? "purchase" : q.mode, plan_id:q.plan_id,
    price_id:q.price_id, amount_millimes:q.amount };
  if (q.mode === "installments" || q.mode === "trial_installments") body.schedule_millimes = q.schedule_millimes;
  if (["renewal", "upgrade", "trial_conversion", "trial_installments"].includes(q.mode)) {
    body.subscription_id = q.subscription_id;
    body.expected_revision = q.expected_revision;
  }
  return body;
}
function modeLabel(mode, locale) {
  return (locale === "ar" ? { new:"شراء اشتراك", renewal:"تجديد", upgrade:"ترقية", installments:"شراء بالأقساط", next_installment:"دفع القسط التالي", trial_conversion:"اشتراك بعد التجربة", trial_installments:"اشتراك بالأقساط بعد التجربة" }
    : { new:"Purchase", renewal:"Renewal", upgrade:"Upgrade", installments:"Buy in installments", next_installment:"Pay next installment", trial_conversion:"Subscribe after trial", trial_installments:"Subscribe in installments after trial" })[mode] || mode;
}
function dateLabel(value, locale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const pendingStorageKey = "lock-in.wallet-operation";
const paymentActions = new Set(["purchase", "renewal", "upgrade", "installments", "next_installment", "trial_conversion", "trial_installments"]);

function readPendingOperation() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(pendingStorageKey));
    if (["topup", "payment"].includes(value?.kind) && /^[A-Za-z0-9_-]{12,100}$/.test(value?.key || "")) return value;
  } catch { /* The wallet can still check this operation while the page is open. */ }
  return null;
}

export default function WalletPilot() {
  const { locale, direction } = useI18n();
  const t = copy[locale === "ar" ? "ar" : "en"];
  const [data, setData] = useState(null);
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState("");
  const [channel, setChannel] = useState("libyana");
  const [amount, setAmount] = useState("");
  const [selected, setSelected] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [refundConfirm, setRefundConfirm] = useState(null);
  const [bankRefund, setBankRefund] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pendingOperation, setPendingOperation] = useState(readPendingOperation);
  const [showReceipts, setShowReceipts] = useState(false);
  const running = useRef(false);
  const controller = useRef(null);
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    setFailed(false);
    try {
      const summary = await walletApi.summary(next.signal);
      if (summary?.test_only !== true || !validMoney(summary.balance_millimes) ||
          !Array.isArray(summary.entries) || !Array.isArray(summary.topups)) throw new Error("Invalid wallet response");
      if (next.signal.aborted) return;
      setData(summary);
      setOffers(summary.can_purchase ? offersFrom(summary.checkout_quotes) : []);
    } catch {
      if (!next.signal.aborted) { setFailed(true); setData(null); setOffers([]); }
    } finally { if (!next.signal.aborted) setLoading(false); }
  }, []);
  useEffect(() => { refresh(); return () => controller.current?.abort(); }, [refresh]);
  const dismissDialog = useCallback(() => { setConfirm(null); setRefundConfirm(null); }, []);

  function rememberOperation(operation) {
    setPendingOperation(operation);
    try {
      if (operation) window.sessionStorage.setItem(pendingStorageKey, JSON.stringify(operation));
      else window.sessionStorage.removeItem(pendingStorageKey);
    } catch { /* The key is still retained in memory when storage is unavailable. */ }
  }

  async function checkOperation() {
    if (running.current || !pendingOperation) return;
    running.current = true;
    setBusy(true);
    try {
      const result = await walletApi.operation(pendingOperation.kind, pendingOperation.key);
      rememberOperation(null);
      if (result.invoice_id) setShowReceipts(true);
      setConfirm(null);
      setSelected("");
      setNotice("done");
      await refresh();
    } catch (error) {
      setNotice(error?.status === 404 ? "operationPending" : "checkAgain");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submit(body) {
    if (running.current || !data || failed || loading) return;
    const kind = paymentActions.has(body.action) ? "payment" : body.action === "request" ? "topup" : null;
    if (kind && pendingOperation && pendingOperation.kind !== kind) {
      setNotice("operationPending");
      return;
    }
    running.current = true; setBusy(true); setNotice("");
    const operation = kind ? pendingOperation || { kind, key: generateIdempotencyKey() } : null;
    if (operation && !pendingOperation) rememberOperation(operation);
    try {
      const result = await walletApi.action(body, operation?.key);
      if (operation) rememberOperation(null);
      if (result.invoice_id) setShowReceipts(true);
      if (body.action === "consent_refund" || body.action === "withdraw_refund_consent") setRefundConfirm(null);
      if (body.action === "redeem") setCode("");
      if (body.action === "request") setAmount("");
      if (paymentActions.has(body.action)) { setConfirm(null); setSelected(""); }
      setNotice("done");
      await refresh();
    } catch (error) {
      if (operation && !pendingOperation && error?.status === 400) rememberOperation(null);
      if (paymentActions.has(body.action) || body.action === "consent_refund" || body.action === "withdraw_refund_consent") dismissDialog();
      setNotice("fail");
      await refresh();
    }
    finally { running.current = false; setBusy(false); }
  }

  const quote = offers.find(o => o.key === selected);
  const amountMinor = parseAmount(amount);
  const withinLimit = amountMinor && BigInt(amountMinor) >= 1000n && BigInt(amountMinor) <= (channel === "libyana" ? 50000n : 100000n);
  const disabled = busy || loading || failed || !data;
  const affordable = quote && data && BigInt(data.balance_millimes) >= BigInt(quote.amount);
  let dialogMessage;
  const dialogTitle = refundConfirm
    ? (refundConfirm.consented ? t.withdrawConsent : t.confirmRefund)
    : t.confirm;
  const bankRefundText = bankRefundCopy[locale === "ar" ? "ar" : "en"];
  if (confirm) {
    dialogMessage = modeLabel(confirm.mode, locale) + " · " + confirm.title + " · " + money(confirm.amount, locale);
    if (confirm.mode === "installments" || confirm.mode === "trial_installments") {
      const schedule = confirm.schedule_millimes.map(n => money(n, locale)).join(" + ");
      dialogMessage += " · " + t.commitment + " " + money(confirm.total_millimes, locale) + " · " + schedule;
    }
    if (confirm.paid_starts_at) dialogMessage += " · " + t.trialPaidStart + " " + dateLabel(confirm.paid_starts_at, locale);
  } else if (refundConfirm) {
    dialogMessage = refundConfirm.consented
      ? t.withdrawMessage
      : t.refundDestination + " " + money(refundConfirm.amount_millimes, locale);
  }

  function confirmOperation() {
    if (confirm) submit(actionFor(confirm));
    else if (refundConfirm?.consented) {
      submit({ action: "withdraw_refund_consent", claim_id: refundConfirm.id });
    } else if (refundConfirm) {
      submit({
        action: "consent_refund",
        claim_id: refundConfirm.id,
        approved_amount_minor: refundConfirm.approved_amount_minor,
        consent_to_wallet: true
      });
    }
  }

  return <><main className="wallet-pilot" dir={direction}>
    <header className="wallet-pilot-header">
      <div><h1>{t.title}</h1><p>{t.subtitle}</p></div>
      <Link className="wallet-link" to="/subscription">{t.back}</Link>
    </header>
    <aside className="wallet-warning" role="note">{t.pilot}</aside>
    {loading && !data && <div className="wallet-hero wallet-skeleton" role="status">
      <p>{t.loading}</p><span aria-hidden="true" />
    </div>}
    {failed && <section className="wallet-panel" role="alert"><p>{t.unavailable}</p><button type="button" onClick={refresh}>{t.retry}</button></section>}
    {data && !failed && <>
      <section className="wallet-hero">
        <div className="wallet-hero-top"><p>{t.balance}</p><button type="button" disabled={busy || loading} onClick={refresh}>{t.refresh}</button></div>
        <strong className="wallet-amount" dir="ltr">{money(data.balance_millimes, locale)}</strong>
        {data.frozen && <p role="status">{t.frozen}</p>}
      </section>
      {notice && <p className="wallet-notice" role={notice === "fail" ? "alert" : "status"}>{t[notice]}</p>}
      {pendingOperation && <div className="wallet-panel">
        <p>{t.operationPending}</p>
        <button type="button" disabled={busy || loading} onClick={checkOperation}>{t.checkOperation}</button>
      </div>}
      {showReceipts && <Link className="wallet-link" to="/subscription">{t.receipts}</Link>}
      <div className="wallet-pilot-grid">
        <form className="wallet-panel" onSubmit={e => { e.preventDefault(); submit({ action: "redeem", code }); }}>
          <h2>{t.redeem}</h2><p>{t.redeemHint}</p>
          <label>{t.code}<input dir="ltr" type="password" autoComplete="off" spellCheck={false} maxLength={29} value={code} disabled={disabled || !data.can_redeem} onChange={e => setCode(e.target.value.toUpperCase())} /></label>
          <button type="submit" disabled={disabled || !data.can_redeem || !/^LK-[A-Z2-7]{26}$/.test(code)}>{busy ? t.busy : t.apply}</button>
        </form>
        <form className="wallet-panel" onSubmit={e => { e.preventDefault(); if (withinLimit) submit({ action: "request", channel, amount_millimes: amountMinor }); }}>
          <h2>{t.transfer}</h2><p>{t.transferHint}</p>
          <label>{t.channel}<select disabled={disabled || !data.can_transfer} value={channel} onChange={e => setChannel(e.target.value)}><option value="libyana">{t.libyana}</option><option value="bank">{t.bank}</option></select></label>
          <label>{t.amount}<input dir="ltr" inputMode="decimal" value={amount} disabled={disabled || !data.can_transfer} onChange={e => setAmount(e.target.value)} maxLength={10} /></label>
          <small>{t.noReal}</small>
          <button type="submit" disabled={disabled || !data.can_transfer || !withinLimit}>{t.submit}</button>
        </form>
      </div>
      <section className="wallet-panel">
        <h2>{t.buy}</h2><p>{t.buyHint}</p>
        {data.can_purchase && offers.length ? <>
          <label>{t.choose}<select value={selected} disabled={disabled || !!confirm} onChange={e => setSelected(e.target.value)}><option value="">{t.choose}</option>{offers.map(o => <option key={o.key} value={o.key}>{modeLabel(o.mode, locale)}: {o.title} — {money(o.amount, locale)}</option>)}</select></label>
          {quote && !affordable && <p role="status">{t.insufficient}</p>}
          <button type="button" disabled={disabled || !affordable} onClick={() => setConfirm(quote)}>{t.buy}</button>
        </> : <p>{t.noOffers}</p>}
      </section>
      {!!data.refund_claims?.length && <section className="wallet-panel">
        <h2>{bankRefundText.title}</h2>
        <ul className="wallet-list">{data.refund_claims.map(r => <li key={r.id}>
          <div>
            <strong>{money(r.amount_millimes, locale)}</strong>
            {r.consented && <small>{locale === "ar" ? "بانتظار التسوية" : "Awaiting settlement"}</small>}
          </div>
          <div>
            {r.bank_selected ? <small role="status">{bankRefundText.waiting}</small> : <>
              <button type="button" disabled={disabled} onClick={() => setRefundConfirm(r)}>
                {r.consented ? t.withdrawConsent : t.chooseRefund}
              </button>
              {data.bank_refunds_enabled && !r.consented && <button type="button" className="wallet-secondary"
                disabled={disabled} onClick={() => setBankRefund(r)}>{bankRefundText.choose}</button>}
            </>}
          </div>
        </li>)}</ul>
        {bankRefund && <BankRefundForm key={bankRefund.id} claim={bankRefund} locale={locale}
          amountLabel={money(bankRefund.amount_millimes, locale)}
          onCancel={() => setBankRefund(null)} onComplete={() => { setBankRefund(null); refresh(); }} />}
      </section>}
      <section className="wallet-panel">
        <h2>{t.requests}</h2><small>{t.recent}</small>
        {!data.topups.length && <p>{t.noRequests}</p>}
        <ul className="wallet-list">{data.topups.map(item => <li key={item.id}>
          <div>
            <strong>{t[item.channel] || item.channel}</strong>
            <small>{t[item.status] || item.status} · {dateLabel(item.created_at, locale)}</small>
            {item.bank_intent_reference && <>
              <small>{t.bankIntent}</small>
              <code className="wallet-reference" dir="ltr">{item.bank_intent_reference}</code>
              <button type="button" className="wallet-secondary" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(item.bank_intent_reference);
                  setNotice("referenceCopied");
                } catch {
                  setNotice("copyReferenceFailed");
                }
              }}>{t.copyReference}</button>
            </>}
          </div>
          <div><strong dir="ltr">{money(item.amount_millimes, locale)}</strong>
            {item.status === "pending" && (data.can_cancel_topup ?? data.can_transfer) && <button type="button" className="wallet-secondary" disabled={disabled} onClick={() => submit({ action: "cancel", topup_id: item.id })}>{t.cancel}</button>}
          </div>
        </li>)}</ul>
      </section>
      <section className="wallet-panel">
        <h2>{t.history}</h2><small>{t.recent}</small>
        {!data.entries.length && <p>{t.empty}</p>}
        <ul className="wallet-list">{data.entries.map(item => <li key={item.id}><div><strong>{item.source === "transfer" ? t.transferSource : t[item.source] || item.source}</strong><small>{dateLabel(item.created_at, locale)}</small></div><strong className={item.direction === "credit" ? "wallet-credit" : ""} dir="ltr">{item.direction === "credit" ? "+" : "−"}{money(item.amount_millimes, locale)}</strong></li>)}</ul>
      </section>
    </>}
  </main>
    <ConfirmDialog open={!!dialogMessage} title={dialogTitle}
      message={dialogMessage} confirmLabel={dialogTitle}
      cancelLabel={t.close} onCancel={dismissDialog} onConfirm={confirmOperation}
      confirmVariant="primary" busy={busy || loading} />
  </>;
}
