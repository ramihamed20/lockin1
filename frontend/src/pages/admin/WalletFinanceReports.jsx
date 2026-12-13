import { useEffect, useState } from "react";
import { request } from "../../api/client.js";
import { useI18n } from "../../components/I18nProvider.jsx";

const labels = {
  en: {
    trial: "Trial balance", gateway: "Libyana gateway", loading: "Loading financial records…",
    failure: "Could not load financial records.", retry: "Retry", csv: "Download CSV",
    agreed: "Wallet and voucher liabilities reconcile.", differences: "Accounting differences require review.",
    debit: "Debit in millimes", credit: "Credit in millimes", account: "Account",
    missing: "Wallet entries without a journal", vouchers: "Issued vouchers without a journal",
    devices: "Devices", observations: "Transfer observations", empty: "No records yet.",
    tests: "Synthetic device tests", test: "Synthetic observation",
    gatewayMode: "This staging gateway records synthetic probes. Automatic Libyana checkout is unavailable.",
    lastHeartbeat: "Last heartbeat", refresh: "Refresh", search: "Event or device UUID",
    state: "Observation state", all: "All states", stats: "Observations in the last seven days",
    online: "Online", offline: "Offline", revoked: "Revoked",
    unmatched: "Unmatched", duplicate: "Potential duplicate", review: "Review required",
    bank_clearing: "Bank transfer clearing", deferred_subscription: "Deferred subscription revenue",
    libyana_clearing: "Libyana transfer clearing", paid_wallet: "Paid wallet balances",
    promotion_expense: "Promotion expense", promotional_wallet: "Promotional wallet balances",
    subscription_revenue: "Earned subscription revenue", voucher_clearing: "Voucher proceeds clearing",
    vouchers_liability: "Unredeemed paid vouchers",
  },
  ar: {
    trial: "ميزان المراجعة", gateway: "بوابة ليبيانا", loading: "جاري تحميل السجلات المالية…",
    failure: "تعذر تحميل السجلات المالية.", retry: "إعادة المحاولة", csv: "تنزيل CSV",
    agreed: "أرصدة المحفظة والأكواد مطابقة للدفتر.", differences: "الفروق المحاسبية تحتاج إلى مراجعة.",
    debit: "مدين بالمليم", credit: "دائن بالمليم", account: "الحساب",
    missing: "حركات المحفظة بلا قيد", vouchers: "أكواد صادرة بلا قيد",
    devices: "الأجهزة", observations: "الحوالات المرصودة", empty: "لا توجد سجلات بعد.",
    tests: "اختبارات الأجهزة الاصطناعية", test: "رصد اصطناعي",
    gatewayMode: "تسجّل بوابة الاختبار أحداثًا اصطناعية. الدفع التلقائي عبر ليبيانا غير متاح.",
    lastHeartbeat: "آخر إشارة اتصال", refresh: "تحديث", search: "معرّف الحدث أو الجهاز",
    state: "حالة الرصد", all: "كل الحالات", stats: "عمليات الرصد في آخر سبعة أيام",
    online: "متصل", offline: "غير متصل", revoked: "ملغى",
    unmatched: "غير مطابق", duplicate: "تكرار محتمل", review: "يحتاج إلى مراجعة",
    bank_clearing: "مقاصة التحويلات المصرفية", deferred_subscription: "إيراد الاشتراكات المؤجل",
    libyana_clearing: "مقاصة حوالات ليبيانا", paid_wallet: "أرصدة المحفظة المدفوعة",
    promotion_expense: "مصروف العروض الترويجية", promotional_wallet: "أرصدة المحفظة الترويجية",
    subscription_revenue: "إيراد الاشتراكات المكتسب", voucher_clearing: "مقاصة حصيلة الأكواد",
    vouchers_liability: "الأكواد المدفوعة غير المستخدمة",
  },
};

export default function WalletFinanceReports({ kind }) {
  const { locale, direction } = useI18n();
  const copy = labels[locale] || labels.en;
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const path = kind === "trial" ? "trial-balance" : "gateway";

  useEffect(() => {
    const controller = new AbortController();
    const filters = new URLSearchParams();
    if (kind === "gateway" && query) filters.set("q", query);
    if (kind === "gateway" && state) filters.set("state", state);
    const suffix = filters.size ? `?${filters}` : "";
    request("/wallet-admin-pilot/" + path + suffix, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [kind, path, query, revision, state]);

  function refresh() {
    setFailed(false);
    setResult(null);
    setRevision(value => value + 1);
  }

  return <section className="wallet-panel" dir={direction}>
    <h2>{copy[kind]}</h2>
    {kind === "gateway" && <>
      <p>{copy.gatewayMode}</p>
      <form className="wallet-admin-form" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); refresh(); }}>
        <label>{copy.search} <input dir="ltr" maxLength={36} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>{copy.state} <select value={state} onChange={event => { setState(event.target.value); refresh(); }}>
          <option value="">{copy.all}</option>
          {["test", "unmatched", "review", "duplicate"].map(value => <option key={value} value={value}>{copy[value]}</option>)}
        </select></label>
        <button type="submit">{copy.refresh}</button>
      </form>
    </>}
    {failed && <div role="alert"><p>{copy.failure}</p><button type="button" onClick={refresh}>{copy.retry}</button></div>}
    {!failed && !result && <p role="status">{copy.loading}</p>}
    {result && kind === "trial" && <>
      <p role="status">{result.reconciled ? copy.agreed : copy.differences}</p>
      {!result.reconciled && <ul>
        <li>{copy.missing} <bdi>{result.unaccounted_wallet_entries}</bdi></li>
        <li>{copy.vouchers} <bdi>{result.unaccounted_issued_vouchers}</bdi></li>
      </ul>}
      {result.can_export && <a className="wallet-link" href="/api/v1/wallet-admin-pilot/trial-balance?download=csv">{copy.csv}</a>}
      <table className="wallet-trial-balance">
        <thead><tr><th scope="col">{copy.account}</th><th scope="col">{copy.debit}</th><th scope="col">{copy.credit}</th></tr></thead>
        <tbody>{result.trial_balance.map(row =>
          <tr key={row.code}><th scope="row">{copy[row.code === "vouchers" ? "vouchers_liability" : row.code] || row.code}</th>
            <td><bdi>{row.debit_millimes}</bdi></td><td><bdi>{row.credit_millimes}</bdi></td></tr>
        )}</tbody>
      </table>
    </>}
    {result && kind === "gateway" && <>
      <h3>{copy.stats}</h3>
      {Object.keys(result.last_seven_days).length ? <ul className="wallet-list">
        {Object.entries(result.last_seven_days).map(([status, count]) => <li key={status}>
          <span>{copy[status]}</span><bdi>{count.toLocaleString(locale)}</bdi>
        </li>)}
      </ul> : <p>{copy.empty}</p>}
      <h3>{copy.devices}</h3>
      {!result.devices.length && <p>{copy.empty}</p>}
      <ul className="wallet-list">{result.devices.map(device => <li key={device.id}>
        <div><strong>{device.label}</strong><small><bdi>{device.id}</bdi></small></div>
        <div><span>{copy[device.status]}</span>{device.last_heartbeat_at && <small>{copy.lastHeartbeat}{" "}
          <time dateTime={device.last_heartbeat_at}>{new Date(device.last_heartbeat_at).toLocaleString(locale)}</time>
        </small>}</div>
      </li>)}</ul>
      <h3>{copy.observations}</h3>
      {!result.observations.length && <p>{copy.empty}</p>}
      <ul className="wallet-list">{result.observations.map(event => <li key={event.device_id + event.event_id}>
        <div><strong>{copy[event.state]}</strong><small><bdi>{event.event_id}</bdi></small>
          <small>{new Date(event.received_at).toLocaleString(locale)}</small></div>
        <bdi>{event.amount_millimes}</bdi>
      </li>)}</ul>
      {!!result.test_observations?.length && <>
        <h3>{copy.tests}</h3>
        <ul className="wallet-list">{result.test_observations.map(event => <li key={event.device_id + event.event_id}>
          <div><strong>{copy.test}</strong><small><bdi>{event.event_id}</bdi></small></div>
          <small>{new Date(event.received_at).toLocaleString(locale)}</small>
        </li>)}</ul>
      </>}
    </>}
  </section>;
}
