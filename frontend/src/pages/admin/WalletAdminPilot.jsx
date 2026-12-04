import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../../api/client.js";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import WalletFinanceReports from "./WalletFinanceReports.jsx";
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
  const inFlight = useRef(false);
  const controller = useRef(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    setFailed(false);
    try {
      const result = await request("/wallet-admin-pilot?q=" + encodeURIComponent(search), { signal: next.signal });
      if (result?.test_only !== true || !result.metrics || !Array.isArray(result.wallets) ||
          !Array.isArray(result.topups) || !Array.isArray(result.fundings) ||
          !Array.isArray(result.entries) || !Array.isArray(result.audit)) throw new Error("Invalid response");
      if (!next.signal.aborted) setData(result);
    } catch {
      if (!next.signal.aborted) { setFailed(true); setData(null); setIssued(null); }
    } finally { if (!next.signal.aborted) setLoading(false); }
  }, [search]);
  useEffect(() => { refresh(); return () => controller.current?.abort(); }, [refresh]);
  const dismiss = useCallback(() => { if (!inFlight.current) setConfirmation(null); }, []);

  async function execute() {
    if (inFlight.current || !confirmation || !data?.can_manage || loading || failed || issued) return;
    inFlight.current = true;
    setBusy(true); setNotice("");
    try {
      const result = await request("/wallet-admin-pilot", {
        method: "POST", body: { ...confirmation.body, attested: true },
        retryable: false, allowOfflineQueue: false
      });
      if (confirmation.body.action === "issue_voucher") {
        if (!/^LK-[A-Z2-7]{26}$/.test(result?.code || "")) throw new Error("Unconfirmed issuance");
        setIssued(result.code);
      }
      setConfirmation(null); setReview(null); setReference(""); setConfirmedAmount(""); setFundingReference("");
      setNotice("Action recorded.");
      await refresh();
    } catch {
      setConfirmation(null);
      setNotice("Result not confirmed. Refresh and reconcile before retrying. Never issue a second code to compensate.");
      await refresh();
    } finally { inFlight.current = false; setBusy(false); }
  }
  const ready = data?.can_manage && !loading && !busy && !failed && !issued;
  function confirm(title, message, body) {
    if (ready) setConfirmation({ title, message, body });
  }

  const tabs = ["transfers", "vouchers", "wallets", "transactions", "refunds", "audit"];
  if (data?.accounting_enabled) tabs.push("trial");
  if (data?.gateway_enabled) tabs.push("gateway");
  const reportTabs = locale === "ar" ? { trial: "ميزان المراجعة", gateway: "بوابة ليبيانا" }
    : { trial: "Trial balance", gateway: "Libyana gateway" };

  return <section className="wallet-admin wallet-pilot">
    <aside className="wallet-warning">Synthetic test environment only. No real funds, provider settlement or live vouchers.</aside>
    <header className="wallet-pilot-header"><div><h2>Financial center</h2><p>Wallet balances, deposits, vouchers and financial audit.</p></div><button type="button" disabled={loading || busy} onClick={refresh}>Refresh</button></header>
    {loading && !data && <p role="status">Loading financial records…</p>}
    {failed && <p role="alert">Financial center unavailable. Check test settings and permissions.</p>}
    {notice && <p className="wallet-notice" role="status">{notice}</p>}
    {issued && <section className="wallet-panel" aria-label="One-time test voucher">
      <h2>One-time voucher disclosure</h2><p>This synthetic code cannot be recovered. Do not enter it in logs or send it to real students.</p>
      <code dir="ltr">{issued}</code><button type="button" onClick={() => setIssued(null)}>Hide permanently</button>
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
        <button type="button" key={name} aria-pressed={tab === name} className={tab === name ? "" : "wallet-secondary"} onClick={() => setTab(name)}>{reportTabs[name] || name}</button>)}</nav>
      {reportTabs[tab] && tabs.includes(tab) && <WalletFinanceReports key={tab} kind={tab} />}
      {tab === "wallets" && <section className="wallet-panel"><h2>Student wallets</h2><form className="wallet-admin-form" onSubmit={e => { e.preventDefault(); setSearch(query); }}><label>Search name or email<input maxLength={100} value={query} onChange={e => setQuery(e.target.value)} /></label><button type="submit" disabled={loading || busy}>Search</button></form>
        {!data.wallets.length && <p>No wallets found.</p>}
        <ul className="wallet-list">{data.wallets.map(w => <li key={w.id}><div><strong>{w.name}</strong><small>{w.account_id}</small></div><div><strong>{money(w.balance_millimes)}</strong><small>{w.frozen ? "Frozen" : "Available"}</small></div></li>)}</ul></section>}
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
              {canAct && canApprove && <button type="button" onClick={() => confirm("Approve deposit", "I independently checked synthetic settlement evidence for " + money(t.amount_millimes) + ". This posts a test credit.", { action:"approve_transfer", topup_id:t.id })}>Approve</button>}
            </div>
          </li>;
        })}</ul>
        {review && <form className="wallet-admin-form" onSubmit={e => { e.preventDefault(); confirm("Review transfer", "I checked independent synthetic settlement evidence and the exact amount. SMS alone is not evidence.", { action:"review_transfer", topup_id:review.id, reference, amount_millimes:amount(confirmedAmount) }); }}>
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
      {tab === "refunds" && <section className="wallet-panel"><h2>Approved wallet refunds</h2><p>Complete eligible test claims after the student chooses a wallet refund.</p><ul className="wallet-list">{(data.refund_claims || []).map(r => <li key={r.id}><div><strong>{r.name}</strong><small>{r.id}</small></div><div><strong>{money(r.amount_millimes)}</strong>{ready && r.owner_id !== data.actor_id && r.reviewer_id && r.reviewer_id !== data.actor_id && <button type="button" onClick={() => confirm("Complete wallet refund", "Confirm the approved test refund and student consent. This creates a ledger reversal.", {action:"complete_refund", claim_id:r.id, reason:"Independent review of approved wallet refund and student consent."})}>Complete refund</button>}</div></li>)}</ul></section>}
      {tab === "audit" && <section className="wallet-panel"><h2>Wallet audit</h2>{!data.audit.length && <p>No visible audit records.</p>}<ul className="wallet-list">{data.audit.map(a => <li key={a.id}><div><strong>{a.action}</strong><small>{a.target_id}</small></div><small>{date(a.occurred_at)}</small></li>)}</ul></section>}
    </>}
    <ConfirmDialog open={!!confirmation} busy={busy} title={confirmation?.title} message={confirmation?.message}
      confirmLabel="Confirm test action" confirmVariant="primary" onCancel={dismiss} onConfirm={execute} />
  </section>;
}
