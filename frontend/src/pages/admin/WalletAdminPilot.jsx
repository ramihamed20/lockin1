import { walletAdminPath, walletLiveEnabled } from "../../api/wallet.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../../api/client.js";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import WalletFinanceReports from "./WalletFinanceReports.jsx";
import { WalletRestrictionAction, WalletRestrictionForm } from "./WalletRestrictionForm.jsx";
import BankRefundForm, { bankRefundCopy } from "../BankRefundForm.jsx";
import "../wallet-pilot.css";
import "./wallet-admin.css";

const denominations = [5000, 10000, 20000, 25000, 50000, 100000];
const bankCopy = {
  ar: { matched: "تطابق كشف مصرفي", ambiguous: "أكثر من تطابق — يتطلب تحقيقًا", pending: "بانتظار كشف مطابق",
    unclaimed: "أرصدة كشف لم تُضف إلى محفظة", noCredits: "لا توجد أرصدة بانتظار التسوية.",
    noIntent: "بلا مرجع طلب", record: "مراجعة التطابق" },
  en: { matched: "Matching bank statement", ambiguous: "Multiple matches · investigate", pending: "Waiting for matching bank statement",
    unclaimed: "Statement credits awaiting wallet settlement", noCredits: "No unsettled statement credits.",
    noIntent: "No request reference", record: "Review match" },
};
const batchCopy = {
  ar: { title: "دفعات الأكواد", funding: "إيصال التمويل الموقّع", choose: "اختر إيصالًا", face: "قيمة الكود",
    quantity: "عدد الأكواد", total: "إجمالي الدفعة", request: "طلب دفعة", approve: "اعتماد التمويل", issue: "إصدار الدفعة",
    requested: "بانتظار الاعتماد", approved: "جاهزة للإصدار", issued: "صادرة", redeemed: "مستخدمة", empty: "لا توجد دفعات.",
    disclosure: "أكواد تُعرض مرة واحدة", copy: "نسخ جميع الأكواد", copied: "تم نسخ الأكواد.", copyFailed: "تعذر النسخ التلقائي.",
    hide: "إخفاء الأكواد", secret: "احفظ الأكواد في قناة توزيع آمنة قبل إغلاق القائمة.",
    requestMessage: "أؤكد تطابق إجمالي الدفعة مع إيصال التمويل الموقّع.",
    approveMessage: "راجعت إيصال التمويل وإجمالي الدفعة بصورة مستقلة.",
    issueMessage: "أؤكد إصدار الأكواد المدفوعة إلى هذه الدفعة. تظهر الأكواد مرة واحدة.",
    alreadyIssued: "الدفعة صادرة. يمكن مراجعة حالتها في القائمة.", noFunding: "لا يوجد إيصال تمويل موقّع متاح.", paused: "إصدار الدفعات متوقف.",
  },
  en: { title: "Code batches", funding: "Signed funding receipt", choose: "Select a receipt", face: "Code denomination",
    quantity: "Number of codes", total: "Batch total", request: "Request batch", approve: "Approve funding", issue: "Issue batch",
    requested: "Awaiting approval", approved: "Ready to issue", issued: "Issued", redeemed: "Redeemed", empty: "No batches yet.",
    disclosure: "One-time batch disclosure", copy: "Copy all codes", copied: "Codes copied.", copyFailed: "Automatic copy unavailable.",
    hide: "Hide codes", secret: "Save these codes in a secure distribution channel before closing the list.",
    requestMessage: "I confirm that the batch total matches the signed funding receipt.",
    approveMessage: "I independently verified the funding receipt and batch total.",
    issueMessage: "I confirm issuance of the paid codes. The codes are displayed once.",
    alreadyIssued: "The batch has already been issued. Its status is available in the list.", noFunding: "No signed funding receipt is available.", paused: "Batch issuance paused.",
  },
};
function money(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return "—";
  const n = BigInt(value);
  return new Intl.NumberFormat("en-LY").format(n / 1000n) + "." + String(n % 1000n).padStart(3, "0") + " LYD";
}
function date(value, locale) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return locale ? d.toLocaleString(locale, { dateStyle:"medium", timeStyle:"short" }) : d.toLocaleString();
}
function amount(text) {
  if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const n = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  return n > 0n ? String(n) : null;
}

export default function WalletAdminPilot() {
  const { locale } = useI18n();
  const bank = bankCopy[locale === "ar" ? "ar" : "en"];
  const refunds = bankRefundCopy[locale === "ar" ? "ar" : "en"];
  const batches = batchCopy[locale === "ar" ? "ar" : "en"];
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("transfers");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [fundingReference, setFundingReference] = useState("");
  const [denomination, setDenomination] = useState("25000");
  const [review, setReview] = useState(null);
  const [reference, setReference] = useState("");
  const [confirmedAmount, setConfirmedAmount] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [issued, setIssued] = useState(null);
  const [batchDisclosure, setBatchDisclosure] = useState(null);
  const [batchReceipt, setBatchReceipt] = useState("");
  const [batchDenomination, setBatchDenomination] = useState("25000");
  const [batchQuantity, setBatchQuantity] = useState("1");
  const [restriction, setRestriction] = useState(null);
  const [bankRefund, setBankRefund] = useState(null);
  const [surplusPayment, setSurplusPayment] = useState("");
  const [surplusReceived, setSurplusReceived] = useState("");
  const [surplusReference, setSurplusReference] = useState("");
  const [surplusReason, setSurplusReason] = useState("");
  const inFlight = useRef(false);
  const controller = useRef(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    setFailed(false);
    try {
      const result = await request(walletAdminPath + "?q=" + encodeURIComponent(search), { signal: next.signal });
      if (result?.test_only !== !walletLiveEnabled || !result.metrics || !Array.isArray(result.wallets) ||
          !Array.isArray(result.topups) || !Array.isArray(result.fundings) ||
          !Array.isArray(result.entries) || !Array.isArray(result.audit)) throw new Error("Invalid response");
      if (!next.signal.aborted) setData(result);
    } catch (error) {
      if (!next.signal.aborted) {
        setFailed(true); setData(null);
        if (error?.status === 401 || error?.status === 403) { setIssued(null); setBatchDisclosure(null); }
      }
    } finally { if (!next.signal.aborted) setLoading(false); }
  }, [search]);
  useEffect(() => { refresh(); return () => controller.current?.abort(); }, [refresh]);
  const dismiss = useCallback(() => { if (!inFlight.current) setConfirmation(null); }, []);

  async function execute() {
    if (inFlight.current || !confirmation || !data?.can_manage || loading || failed || issued || batchDisclosure) return;
    inFlight.current = true;
    setBusy(true); setNotice("");
    try {
      const result = await request(walletAdminPath, {
        method: "POST", body: { ...confirmation.body, attested: true },
        retryable: false, allowOfflineQueue: false
      });
      if (confirmation.body.action === "issue_voucher") {
        if (!/^LK-[A-Z2-7]{26}$/.test(result?.code || "")) throw new Error("Unconfirmed issuance");
        setIssued(result.code);
      }
      const issuingBatch = confirmation.body.action === "issue_batch";
      if (issuingBatch) {
        if (result?.issued !== true || !Array.isArray(result.codes) ||
            (result.codes.length && (result.codes.length !== result.quantity ||
              result.codes.some(code => !/^LK-[A-Z2-7]{26}$/.test(code))))) throw new Error("Unconfirmed batch issuance");
        if (result.codes.length) setBatchDisclosure(result.codes);
      }
      if (confirmation.body.action === "request_batch") setBatchReceipt("");
      if (confirmation.body.action === "request_overpayment") {
        if (!result?.overpayment_id) throw new Error("Unconfirmed surplus request");
        setSurplusPayment(""); setSurplusReceived(""); setSurplusReference(""); setSurplusReason("");
      }
      if (confirmation.body.action === "approve_overpayment" && !result?.entry_id) {
        throw new Error("Unconfirmed surplus credit");
      }
      setConfirmation(null); setReview(null); setReference(""); setConfirmedAmount(""); setFundingReference("");
      setNotice(issuingBatch && !result.codes.length ? batches.alreadyIssued : "Action recorded.");
      await refresh();
    } catch {
      setConfirmation(null);
      setNotice("Result not confirmed. Refresh and reconcile before retrying. Never issue a second code to compensate.");
      await refresh();
    } finally { inFlight.current = false; setBusy(false); }
  }
  const ready = data?.can_manage && !loading && !busy && !failed && !issued && !batchDisclosure;
  function confirm(title, message, body) {
    if (ready) setConfirmation({ title, message, body });
  }

  const tabs = ["transfers", "vouchers", "wallets", "transactions", "refunds", "audit"];
  if (data?.overpayment_enabled) tabs.push("overpayments");
  if (data?.accounting_enabled) tabs.push("trial");
  if (data?.gateway_enabled) tabs.push("gateway");
  if (data?.voucher_batches_enabled || data?.voucher_batches?.length) tabs.push("batches");
  const reportTabs = locale === "ar" ? { trial: "ميزان المراجعة", gateway: "بوابة ليبيانا" }
    : { trial: "Trial balance", gateway: "Libyana gateway" };
  const selectedReceipt = data?.batch_funding_receipts?.find(receipt => receipt.reference === batchReceipt);
  const validBatchQuantity = /^(?:[1-9]|[1-4]\d|50)$/.test(batchQuantity);
  const totalBatch = validBatchQuantity ? String(BigInt(batchDenomination) * BigInt(batchQuantity)) : null;

  return <section className="wallet-admin wallet-pilot">
    <aside className="wallet-warning">{walletLiveEnabled ? "Live financial operations. Verify independent settlement evidence before approval." : "Synthetic test environment only. No real funds, provider settlement or live vouchers."}</aside>
    <header className="wallet-pilot-header"><div><h2>Financial center</h2><p>Wallet balances, deposits, vouchers and financial audit.</p></div><button type="button" disabled={loading || busy} onClick={refresh}>Refresh</button></header>
    {loading && !data && <p role="status">Loading financial records…</p>}
    {failed && <p role="alert">Financial center unavailable. Check settings and permissions.</p>}
    {notice && <p className="wallet-notice" role="status">{notice}</p>}
    {issued && <section className="wallet-panel" aria-label="One-time test voucher">
      <h2>One-time voucher disclosure</h2><p>This synthetic code cannot be recovered. Do not enter it in logs or send it to real students.</p>
      <code dir="ltr">{issued}</code><button type="button" onClick={() => setIssued(null)}>Hide permanently</button>
    </section>}
    {batchDisclosure && <section className="wallet-panel" aria-label={batches.disclosure}>
      <h2>{batches.disclosure}</h2><p>{batches.secret}</p>
      <ol>{batchDisclosure.map(code => <li key={code}><code dir="ltr" className="wallet-reference">{code}</code></li>)}</ol>
      <div className="wallet-admin-form">
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(batchDisclosure.join("\n")); setNotice(batches.copied); }
          catch { setNotice(batches.copyFailed); }
        }}>{batches.copy}</button>
        <button type="button" className="wallet-secondary" onClick={() => setBatchDisclosure(null)}>{batches.hide}</button>
      </div>
    </section>}
    {data && !failed && <>
      <div className="wallet-admin-metrics">
        {[
          ["Outstanding wallet balances", money(data.metrics.wallet_balance_millimes)],
          ["Unredeemed voucher face value", money(data.metrics.unredeemed_voucher_face_value_millimes)],
          ["Purchase debits · not net revenue", money(data.metrics.purchase_debits_millimes)],
          ["Wallets / frozen", data.metrics.wallet_count + " / " + data.metrics.frozen_count],
          ["Pending deposits", data.metrics.pending_count]
        ].map(([label, value]) => <article className="wallet-panel" key={label}><small>{label}</small><strong>{value}</strong></article>)}
      </div>
      <p className="wallet-admin-note">Diagnostic totals, not an audited financial statement. Lists show at most 50 records.</p>
      <nav aria-label="Financial sections" className="wallet-admin-tabs">{tabs.map(name =>
        <button type="button" key={name} aria-pressed={tab === name} className={tab === name ? "" : "wallet-secondary"} onClick={() => setTab(name)}>{name === "batches" ? batches.title : name === "overpayments" ? (locale === "ar" ? "فرق الدفعات" : "Payment surplus") : reportTabs[name] || name}</button>)}</nav>
      {reportTabs[tab] && tabs.includes(tab) && <WalletFinanceReports key={tab} kind={tab} />}
      {tab === "overpayments" && data.overpayment_enabled && <section className="wallet-panel">
        <h2>{locale === "ar" ? "تسوية فرق الدفعات" : "Legacy payment surplus"}</h2>
        <p>{locale === "ar" ? "أدخل المبلغ المستلم فعليًا وإيصال الدفع الأصلي. يحسب النظام الفرق فقط، ويحتاج إلى اعتماد مسؤول آخر." : "Enter the verified total originally received and its receipt reference. Only the difference is credited, after independent approval."}</p>
        <form className="wallet-admin-form" onSubmit={event => {
          event.preventDefault();
          const received = amount(surplusReceived);
          if (!received || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(surplusPayment)) return;
          confirm(locale === "ar" ? "تسجيل فرق الدفعة" : "Register payment surplus",
            locale === "ar" ? "أؤكد أنني تحققت من إيصال الدفع الفعلي وأن الفرق لم يُعد للطالب أو يُشحن سابقًا." : "I verified actual collection and confirmed that the surplus has not already been refunded or credited.",
            { action: "request_overpayment", payment_id: surplusPayment, amount_millimes: received,
              reference: surplusReference, reason: surplusReason.trim() });
        }}>
          <label>{locale === "ar" ? "معرّف الدفعة الأصلية" : "Original payment ID"}
            <input required dir="ltr" maxLength={36} value={surplusPayment} onChange={e => setSurplusPayment(e.target.value.trim())} />
          </label>
          <label>{locale === "ar" ? "إجمالي المبلغ المستلم (د.ل)" : "Actual total received (LYD)"}
            <input required dir="ltr" inputMode="decimal" maxLength={10} value={surplusReceived} onChange={e => setSurplusReceived(e.target.value)} />
          </label>
          <label>{locale === "ar" ? "مرجع إيصال ليبيانا الأصلي (libyana:...)" : "Original Libyana receipt reference (libyana:...)"}
            <input required dir="ltr" maxLength={159} value={surplusReference} onChange={e => setSurplusReference(e.target.value)} />
          </label>
          <label>{locale === "ar" ? "سبب التسوية" : "Reconciliation reason"}
            <input required minLength={8} maxLength={500} value={surplusReason} onChange={e => setSurplusReason(e.target.value)} />
          </label>
          <button type="submit" disabled={!ready || !amount(surplusReceived) || !surplusPayment || !surplusReference.startsWith("libyana:") || surplusReason.trim().length < 8}>
            {locale === "ar" ? "إرسال للاعتماد" : "Request review"}
          </button>
        </form>
        <ul className="wallet-list">{(data.overpayments || []).map(row => <li key={row.id}>
          <div><strong>{row.username} · +{money(row.amount_millimes)}</strong>
            <small>{money(row.received_millimes)} − {money(row.original_millimes)}</small>
            <small dir="ltr">{row.payment_id} · {row.reference}</small><small>{row.reason}</small>
          </div><div>
            <small>{row.credited ? (locale === "ar" ? "تم الشحن" : "Credited") : (locale === "ar" ? "بانتظار الاعتماد" : "Pending approval")}</small>
            {!row.credited && row.requested_by !== data.actor_id && <button type="button" disabled={!ready}
              onClick={() => confirm(locale === "ar" ? "اعتماد الفرق" : "Approve surplus",
                (locale === "ar" ? "تحققت بشكل مستقل من الدفع وعدم رد أو شحن الفرق. سيُضاف: " : "I independently verified collection and that the surplus was not returned or credited. Credit: ") + money(row.amount_millimes),
                {action: "approve_overpayment", overpayment_id: row.id})}>{locale === "ar" ? "اعتماد وشحن" : "Approve and credit"}</button>}
          </div>
        </li>)}</ul>
      </section>}
      {tab === "batches" && tabs.includes("batches") && <section className="wallet-panel">
        <h2>{batches.title}</h2>
        {!data.voucher_batches_enabled && <p role="status">{batches.paused}</p>}
        {data.can_manage && data.voucher_batches_enabled && (!data.batch_funding_receipts?.length ? <p>{batches.noFunding}</p> :
          <form className="wallet-admin-form" onSubmit={event => {
            event.preventDefault();
            if (selectedReceipt?.amount_millimes === totalBatch) confirm(batches.request, batches.requestMessage,
              {action:"request_batch", reference:batchReceipt, amount_millimes:batchDenomination, quantity:Number(batchQuantity)});
          }}>
            <label>{batches.funding}<select dir="ltr" required value={batchReceipt} onChange={event => setBatchReceipt(event.target.value)}>
              <option value="">{batches.choose}</option>
              {data.batch_funding_receipts.map(receipt => <option key={receipt.reference} value={receipt.reference}>
                {money(receipt.amount_millimes)} · {receipt.reference}
              </option>)}
            </select></label>
            <label>{batches.face}<select value={batchDenomination} onChange={event => setBatchDenomination(event.target.value)}>
              {denominations.map(n => <option key={n} value={String(n)}>{money(String(n))}</option>)}
            </select></label>
            <label>{batches.quantity}<input inputMode="numeric" pattern="[0-9]+" maxLength={2} required value={batchQuantity} onChange={event => setBatchQuantity(event.target.value)} /></label>
            <p>{batches.total} <bdi>{money(totalBatch)}</bdi></p>
            <button type="submit" disabled={!ready || !totalBatch || selectedReceipt?.amount_millimes !== totalBatch}>{batches.request}</button>
          </form>)}
        {!data.voucher_batches?.length && <p>{batches.empty}</p>}
        <ul className="wallet-list">{data.voucher_batches?.map(batch => <li key={batch.id}>
          <div><strong>{batch.quantity} × <bdi>{money(batch.amount_millimes)}</bdi></strong>
            <small>{batch.issued ? batches.issued : batch.approved ? batches.approved : batches.requested} · {batches.redeemed} {batch.redeemed}/{batch.quantity}</small>
            {batch.issued_at && <small dir="auto">{date(batch.issued_at, locale === "ar" ? "ar-LY" : "en-LY")}</small>}
            <small dir="ltr" className="wallet-reference">{batch.reference || batch.id}</small>
          </div>
          {ready && data.voucher_batches_enabled && batch.requested_by !== data.actor_id && !batch.issued && <div>
            {batch.approved ? <button type="button" onClick={() => confirm(batches.issue, batches.issueMessage, {action:"issue_batch", batch_id:batch.id})}>{batches.issue}</button>
              : <button type="button" onClick={() => confirm(batches.approve, batches.approveMessage, {action:"approve_batch", batch_id:batch.id})}>{batches.approve}</button>}
          </div>}
        </li>)}</ul>
      </section>}
      {tab === "wallets" && <section className="wallet-panel"><h2>Student wallets</h2><form className="wallet-admin-form" onSubmit={e => { e.preventDefault(); setSearch(query); }}><label>Search name or email<input maxLength={100} value={query} onChange={e => setQuery(e.target.value)} /></label><button type="submit" disabled={loading || busy}>Search</button></form>
        {!data.wallets.length && <p>No wallets found.</p>}
        <ul className="wallet-list">{data.wallets.map(w => <li key={w.id}><div><strong>{w.name}</strong><small>{w.account_id}</small></div><div><strong>{money(w.balance_millimes)}</strong><small>{w.frozen ? (locale === "ar" ? "مجمّدة" : "Frozen") : (locale === "ar" ? "متاحة" : "Available")}</small>
          {!restriction && !loading && !busy && !issued && !batchDisclosure && <WalletRestrictionAction wallet={w} capabilities={data} locale={locale}
            onSelect={(action, wallet) => setRestriction({action, wallet})} />}
        </div></li>)}</ul>
        {restriction && <WalletRestrictionForm wallet={restriction.wallet} action={restriction.action} locale={locale}
          onCancel={() => setRestriction(null)} onComplete={message => { setRestriction(null); setNotice(message); refresh(); }} />}
      </section>}
      {tab === "transfers" && <section className="wallet-panel"><h2>Deposit review queue</h2>
        {!data.topups.length && <p>No pending deposits.</p>}
        <ul className="wallet-list">{data.topups.map(t => {
          const canAct = ready && data.transfers_enabled && t.owner_id !== data.actor_id;
          const confirmed = t.statement_required && t.reference && t.statement_reference === t.reference;
          const canReview = t.statement_required ? t.statement_reference && !confirmed : t.status === "pending";
          const canApprove = t.status === "review" && t.reviewed_by !== data.actor_id && (!t.statement_required || confirmed);
          return <li key={t.id}>
            <div><strong>{t.name} · {t.channel}</strong><small>{t.status} · {date(t.created_at)}</small>
              <small className="wallet-reference" dir="ltr">{t.reference || t.id}</small>
              {t.statement_required && <small>{t.statement_ambiguous ? bank.ambiguous : t.statement_reference ? bank.matched : bank.pending}</small>}
            </div>
            <div><strong>{money(t.amount_millimes)}</strong>
              {canAct && canReview && <button type="button" onClick={() => { setReview(t); setReference(t.statement_reference || ""); setConfirmedAmount(""); }}>{t.statement_required ? bank.record : "Review"}</button>}
              {canAct && canApprove && <button type="button" onClick={() => confirm("Approve deposit", (walletLiveEnabled ? "I independently verified actual settlement for " : "I independently checked synthetic settlement evidence for ") + money(t.amount_millimes) + (walletLiveEnabled ? ". This posts real credit." : ". This posts a test credit."), { action:"approve_transfer", topup_id:t.id })}>Approve</button>}
            </div>
          </li>;
        })}</ul>
        {review && <form className="wallet-admin-form" onSubmit={e => { e.preventDefault(); confirm("Review transfer", walletLiveEnabled ? "I verified independent actual settlement and the exact amount. SMS alone is not evidence." : "I checked independent synthetic settlement evidence and the exact amount. SMS alone is not evidence.", { action:"review_transfer", topup_id:review.id, reference, amount_millimes:amount(confirmedAmount) }); }}>
          <h3>Review {review.name} · {money(review.amount_millimes)}</h3>
          <label>Canonical settlement reference<input dir="ltr" required maxLength={160} value={reference} readOnly={review.statement_required} onChange={e => setReference(e.target.value)} placeholder={review.channel + ":test:reference"} /></label>
          <label>Independently confirmed amount (LYD)<input required inputMode="decimal" value={confirmedAmount} onChange={e => setConfirmedAmount(e.target.value)} /></label>
          <button type="submit" disabled={!ready || !data.transfers_enabled || amount(confirmedAmount) !== review.amount_millimes || !reference.startsWith(review.channel + ":")}>Review evidence</button>
          <button type="button" className="wallet-secondary" onClick={() => setReview(null)}>Cancel</button>
        </form>}
      </section>}
      {tab === "transfers" && data.can_manage && data.bank_statements_enabled && <section className="wallet-panel">
        <h2>{bank.unclaimed}</h2>
        {!data.unclaimed_bank_credits?.length && <p>{bank.noCredits}</p>}
        <ul className="wallet-list">{data.unclaimed_bank_credits?.map(row => <li key={row.reference}>
          <div><strong className="wallet-reference" dir="ltr">{row.reference}</strong>
            <small className="wallet-reference">{row.intent_reference ? <bdi>{row.intent_reference}</bdi> : bank.noIntent}</small>
          </div>
          <div><strong dir="ltr">{money(row.amount_millimes)}</strong><small dir="auto">{date(row.occurred_at, locale === "ar" ? "ar-LY" : "en-LY")}</small></div>
        </li>)}</ul>
      </section>}
      {tab === "vouchers" && <section className="wallet-panel"><h2>Prepaid voucher funding</h2>
        {data.can_manage && data.issuance_enabled && <form className="wallet-admin-form" onSubmit={e => { e.preventDefault(); confirm("Register funding", "I have recorded synthetic funding evidence. Another operator must review it before issue.", { action:"request_funding", reference:fundingReference, amount_millimes:denomination }); }}>
          <label>Funding reference<input maxLength={160} required value={fundingReference} onChange={e => setFundingReference(e.target.value)} /></label>
          <label>Denomination<select value={denomination} onChange={e => setDenomination(e.target.value)}>{denominations.map(n => <option key={n} value={String(n)}>{n / 1000} LYD</option>)}</select></label>
          <button type="submit" disabled={!ready || !fundingReference}>Register funding</button></form>}
        {!data.fundings.length && <p>No funding records.</p>}
        <ul className="wallet-list">{data.fundings.map(f => <li key={f.id}><div><strong>{money(f.amount_millimes)}</strong><small>{f.issued ? "Issued" : f.approved ? "Approved" : "Awaiting review"}</small><small>{f.reference || f.id}</small></div><div>
          {ready && data.issuance_enabled && !f.approved && f.requested_by !== data.actor_id && <button type="button" onClick={() => confirm("Approve funding", "I independently reviewed the synthetic funding evidence.", {action:"approve_funding",funding_id:f.id})}>Approve</button>}
          {ready && data.issuance_enabled && f.approved && !f.issued && <button type="button" onClick={() => confirm("Issue voucher", "Create one synthetic code. It is displayed only once and cannot be recovered.", {action:"issue_voucher",funding_id:f.id})}>Issue code</button>}
        </div></li>)}</ul></section>}
      {tab === "transactions" && <section className="wallet-panel"><h2>Ledger movements</h2>{!data.entries.length && <p>No transactions.</p>}<ul className="wallet-list">{data.entries.map(e => <li key={e.id}><div><strong>{e.source}</strong><small>{e.account_id} · {date(e.created_at)}</small></div><strong>{e.direction === "credit" ? "+" : "−"}{money(e.amount_millimes)}</strong></li>)}</ul></section>}
      {tab === "refunds" && <section className="wallet-panel">
        <h2>{refunds.title}</h2>
        {!data.refund_claims?.length && <p>{refunds.empty}</p>}
        <ul className="wallet-list">{(data.refund_claims || []).map(r => {
          const independent = ready && r.owner_id !== data.actor_id && r.reviewer_id && r.reviewer_id !== data.actor_id;
          return <li key={r.id}>
            <div><strong>{r.name}</strong><small dir="ltr">{r.id}</small></div>
            <div><strong>{money(r.amount_millimes)}</strong>
              {r.bank_selected ? <>
                <small>{r.bank_evidence_complete ? refunds.evidenceReady : refunds.noEvidence}</small>
                {independent && data.bank_refunds_enabled && r.bank_evidence_complete && <button type="button"
                  onClick={() => setBankRefund(r)}>{refunds.reconcile}</button>}
              </> : independent && <button type="button" onClick={() => confirm(refunds.walletTitle,
                refunds.walletMessage, { action: "complete_refund", claim_id: r.id,
                  reason: "Independent review of approved wallet refund and student consent." })}>{refunds.walletTitle}</button>}
            </div>
          </li>;
        })}</ul>
        {bankRefund && <BankRefundForm key={bankRefund.id} claim={bankRefund} locale={locale} review
          amountLabel={money(bankRefund.amount_millimes)}
          onCancel={() => setBankRefund(null)} onComplete={message => { setBankRefund(null); setNotice(message); refresh(); }} />}
      </section>}
      {tab === "audit" && <section className="wallet-panel"><h2>Wallet audit</h2>{!data.audit.length && <p>No visible audit records.</p>}<ul className="wallet-list">{data.audit.map(a => <li key={a.id}><div><strong>{a.action}</strong><small>{a.target_id}</small></div><small>{date(a.occurred_at)}</small></li>)}</ul></section>}
    </>}
    <ConfirmDialog open={!!confirmation} busy={busy} title={confirmation?.title} message={confirmation?.message}
      confirmLabel={locale === "ar" && confirmation?.body?.action.endsWith("_batch") ? "تأكيد الإجراء التجريبي" : "Confirm test action"}
      confirmVariant="primary" onCancel={dismiss} onConfirm={execute} />
  </section>;
}
