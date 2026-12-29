import { walletAdminPath } from "../../api/wallet.js";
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
    devices: "Gateway devices", observations: "Unmatched, matched & duplicate transfers", empty: "No records yet.",
    tests: "Synthetic device tests", test: "Synthetic observation",
    gatewayMode: "Libyana Hybrid AutoPay monitor. Live approval requires independently verified evidence and a second operator.",
    lastHeartbeat: "Last heartbeat", lastError: "Last error", refresh: "Refresh", search: "Event or device UUID",
    state: "Observation state", all: "All states", stats: "Observations in the last seven days",
    online: "Online", offline: "Offline", revoked: "Revoked",
    unmatched: "Unmatched", duplicate: "Potential duplicate", review: "Review required",
    matched: "Matched (awaiting verification)", auto_approved: "Auto-approved", manual_approved: "Manually approved",
    emergencyTitle: "Emergency Auto-Approval Switch",
    emergencyNote: "Disabling automatic approval immediately stops automatic wallet credits without disabling manual payments.",
    serverGateOff: "Server-level automatic credit is locked OFF (LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=false).",
    stagingTestOn: "Staging test SMS auto-credit: ON (one designated account/device; 1 LYD per test, 10 LYD total).",
    stagingTestOff: "Staging test SMS auto-credit: OFF.",
    serverGateOn: "Server-level automatic credit gate is ON.",
    runtimeOn: "Runtime switch: ENABLED", runtimeOff: "Runtime switch: DISABLED",
    switchReason: "Operational reason (min 8 chars)",
    disableAuto: "Emergency Disable Auto-Approval", enableAuto: "Enable Auto-Approval Switch",
    switchSaved: "Emergency switch updated.", switchFailed: "Could not update emergency switch.",
    receivingTitle: "Libyana receiving number", receivingSave: "Save receiving number", receivingSaved: "Receiving number saved.", receivingFailed: "Could not save. Check the number, version and pending requests.", receivingHint: "Use the SIM installed in the registered gateway. Blank disables new transfer requests; resolve pending requests before changing the number.",
    pendingPayments: "Pending Libyana payments", cardTitle: "Libyana card", revealCard: "Reveal card securely", confirmCard: "Confirm carrier redemption and exact face value", approveCard: "Approve verified card", rejectCard: "Reject unused card", cardConfirm: "Confirm you verified this operation independently.", cardFailed: "Action unavailable; refresh and verify the review state.", cardHide: "Hide card",
    autoApprovedPayments: "Automatically approved payments",
    manualApprovedPayments: "Manually approved payments",
    gatewayErrors: "Gateway errors",
    auditHistory: "Financial audit history",
    autoWindowActive: "Auto-verify window active (30m)",
    autoWindowExpired: "Manual approval only (30m elapsed)",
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
    devices: "أجهزة البوابة", observations: "التحويلات غير المطابقة والمتطابقة والمكررة", empty: "لا توجد سجلات بعد.",
    tests: "اختبارات الأجهزة الاصطناعية", test: "رصد اصطناعي",
    gatewayMode: "لوحة مراقبة ليبيانا الهجين. في الإنتاج، يتطلب الاعتماد اليدوي دليلًا مستقلًا وموافقًا ثانيًا.",
    lastHeartbeat: "آخر إشارة اتصال", lastError: "آخر خطأ", refresh: "تحديث", search: "معرّف الحدث أو الجهاز",
    state: "حالة الرصد", all: "كل الحالات", stats: "عمليات الرصد في آخر سبعة أيام",
    online: "متصل", offline: "غير متصل", revoked: "ملغى",
    unmatched: "غير مطابق", duplicate: "تكرار محتمل", review: "يحتاج إلى مراجعة",
    matched: "متطابق (بانتظار التحقق)", auto_approved: "معتمد تلقائيًا", manual_approved: "معتمد يدويًا",
    emergencyTitle: "مفتاح الطوارئ للاعتماد التلقائي",
    emergencyNote: "إيقاف الاعتماد التلقائي يوقف الإيداع التلقائي فورًا دون تعطيل الدفع اليدوي.",
    serverGateOff: "الاعتماد التلقائي مقفول على مستوى الخادم (LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED=false).",
    stagingTestOn: "الاعتماد التجريبي عبر SMS مفعّل على Staging فقط (حساب وجهاز محددان؛ دينار لكل اختبار وبحد إجمالي 10 دنانير).",
    stagingTestOff: "الاعتماد التجريبي عبر SMS متوقف.",
    serverGateOn: "بوابة الاعتماد التلقائي مفعّلة على مستوى الخادم.",
    runtimeOn: "حالة المفتاح: مفعّل", runtimeOff: "حالة المفتاح: متوقف",
    switchReason: "السبب التشغيلي (8 أحرف على الأقل)",
    disableAuto: "إيقاف طارئ للاعتماد التلقائي", enableAuto: "تفعيل مفتاح الاعتماد التلقائي",
    switchSaved: "تم تحديث مفتاح الطوارئ.", switchFailed: "تعذر تحديث مفتاح الطوارئ.",
    receivingTitle: "رقم استقبال تحويلات ليبيانا", receivingSave: "حفظ الرقم", receivingSaved: "تم حفظ رقم الاستقبال.", receivingFailed: "تعذر الحفظ. تحقق من الرقم والطلبات المعلّقة وأعد تحميل الصفحة.", receivingHint: "استخدم رقم الشريحة في هاتف البوابة المسجّل. ترك الحقل فارغًا يوقف الطلبات الجديدة؛ يجب تسوية الطلبات المعلّقة قبل تغيير الرقم.",
    pendingPayments: "المدفوعات المعلّقة", cardTitle: "كرت ليبيانا", revealCard: "عرض الكرت بشكل آمن", confirmCard: "تأكيد شحن الكرت والتحقق من قيمته الفعلية", approveCard: "اعتماد الكرت المتحقق منه", rejectCard: "رفض الكرت غير المستخدم", cardConfirm: "أكد أنك تحققت من العملية بصورة مستقلة.", cardFailed: "تعذر التنفيذ؛ حدّث الصفحة وراجع حالة الطلب.", cardHide: "إخفاء الكرت",
    autoApprovedPayments: "المدفوعات المعتمدة تلقائيًا",
    manualApprovedPayments: "المدفوعات المعتمدة يدويًا",
    gatewayErrors: "أخطاء البوابة",
    auditHistory: "سجل التدقيق المالي",
    autoWindowActive: "نافذة التحقق التلقائي نشطة (30 دقيقة)",
    autoWindowExpired: "للاعتماد اليدوي فقط (انتهت 30 دقيقة)",
    bank_clearing: "مقاصة التحويلات المصرفية", deferred_subscription: "إيراد الاشتراكات المؤجل",
    libyana_clearing: "مقاصة حوالات ليبيانا", paid_wallet: "أرصدة المحفظة المدفوعة",
    promotion_expense: "مصروف العروض الترويجية", promotional_wallet: "أرصدة المحفظة الترويجية",
    subscription_revenue: "إيراد الاشتراكات المكتسب", voucher_clearing: "مقاصة حصيلة الأكواد",
    vouchers_liability: "الأكواد المدفوعة غير المستخدمة",
  },
};

function formatLyd(millimes) {
  if (typeof millimes !== "string" || !/^\d+$/.test(millimes)) return "—";
  const n = BigInt(millimes);
  return `${new Intl.NumberFormat("en-LY").format(n / 1000n)}.${String(n % 1000n).padStart(3, "0")} LYD`;
}

export default function WalletFinanceReports({ kind }) {
  const { locale, direction } = useI18n();
  const copy = labels[locale] || labels.en;
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const [switchReason, setSwitchReason] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);
  const [switchNotice, setSwitchNotice] = useState("");
  const [receivingPhone, setReceivingPhone] = useState(null);
  const [receivingReason, setReceivingReason] = useState("");
  const [receivingBusy, setReceivingBusy] = useState(false);
  const [receivingNotice, setReceivingNotice] = useState("");
  const [cardShown, setCardShown] = useState(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardNotice, setCardNotice] = useState("");
  const path = kind === "trial" ? "trial-balance" : "gateway";

  useEffect(() => {
    const controller = new AbortController();
    const filters = new URLSearchParams();
    if (kind === "gateway" && query) filters.set("q", query);
    if (kind === "gateway" && state) filters.set("state", state);
    const suffix = filters.size ? `?${filters}` : "";
    request(walletAdminPath + "/" + path + suffix, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [kind, path, query, revision, state]);

  function refresh() {
    setCardShown(null);
    setFailed(false);
    setResult(null);
    setRevision(value => value + 1);
  }

  async function toggleEmergencySwitch(nextEnabled) {
    if (switchBusy || switchReason.trim().length < 8) return;
    setSwitchBusy(true);
    setSwitchNotice("");
    try {
      await request(walletAdminPath + "/gateway", {
        method: "POST",
        body: {
          action: "toggle_autopay",
          enabled: nextEnabled,
          reason: switchReason.trim(),
          attested: true,
        },
        retryable: false,
        allowOfflineQueue: false,
      });
      setSwitchReason("");
      setSwitchNotice(copy.switchSaved);
      refresh();
    } catch {
      setSwitchNotice(copy.switchFailed);
    } finally {
      setSwitchBusy(false);
    }
  }

  async function toggleNight() {
    if (switchBusy || !window.confirm(locale === "ar"
      ? "تغيير الوضع الليلي؟ القبول مؤقت ولا يثبت استلام الأموال."
      : "Change night mode? Temporary acceptance does not confirm receipt of funds.")) return;
    setSwitchBusy(true);
    setSwitchNotice("");
    try {
      await request(walletAdminPath + "/gateway", {
        method: "POST", body: {
          action: "toggle_night", enabled: !result.night_mode.enabled,
          reason: "Night mode operator switch", attested: true,
        }, retryable: false, allowOfflineQueue: false,
      });
      refresh();
    } catch { setSwitchNotice(copy.switchFailed); }
    finally { setSwitchBusy(false); }
  }

  async function cardAction(item, action) {
    if (cardBusy) return;
    if (action !== "reveal_card" && !window.confirm(copy.cardConfirm)) return;
    setCardBusy(true);
    setCardNotice("");
    try {
      const payload = { action, topup_id: item.id, attested: true };
      if (action === "review_card") payload.amount_millimes = item.amount_millimes;
      if (action === "reject_card") payload.reason = "Rejected unused card after manual review";
      const response = await request(walletAdminPath, { method: "POST", body: payload, retryable: false, allowOfflineQueue: false });
      if (action === "reveal_card") setCardShown({ id: item.id, code: response.code });
      else refresh();
    } catch { setCardNotice(copy.cardFailed); }
    finally { setCardBusy(false); }
  }

  async function saveReceivingPhone(event) {
    event.preventDefault();
    if (receivingBusy || !result?.receiving_phone || receivingReason.trim().length < 8) return;
    const phone = receivingPhone ?? result.receiving_phone.phone;
    if (!/^(?:09[24][0-9]{7})?$/.test(phone)) return;
    setReceivingBusy(true);
    setReceivingNotice("");
    try {
      await request(walletAdminPath + "/gateway", { method: "POST", body: {
        action: "set_receiving_phone", receiving_phone: phone, expected_version: result.receiving_phone.version,
        reason: receivingReason.trim(), attested: true,
      }, retryable: false, allowOfflineQueue: false });
      setReceivingPhone(null);
      setReceivingReason("");
      setReceivingNotice(copy.receivingSaved);
      refresh();
    } catch { setReceivingNotice(copy.receivingFailed); }
    finally { setReceivingBusy(false); }
  }

  return <section className="wallet-panel" dir={direction}>
    <h2>{copy[kind]}</h2>
    {kind === "gateway" && <>
      <p>{copy.gatewayMode}</p>
      <form className="wallet-admin-form" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); refresh(); }}>
        <label>{copy.search} <input dir="ltr" maxLength={36} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>{copy.state} <select value={state} onChange={event => { setState(event.target.value); refresh(); }}>
          <option value="">{copy.all}</option>
          {["test", "unmatched", "matched", "auto_approved", "manual_approved", "review", "duplicate"].map(value =>
            <option key={value} value={value}>{copy[value]}</option>
          )}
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
      {result.can_export && <a className="wallet-link" href={"/api/v1" + walletAdminPath + "/trial-balance?download=csv"}>{copy.csv}</a>}
      <table className="wallet-trial-balance">
        <thead><tr><th scope="col">{copy.account}</th><th scope="col">{copy.debit}</th><th scope="col">{copy.credit}</th></tr></thead>
        <tbody>{result.trial_balance.map(row =>
          <tr key={row.code}><th scope="row">{copy[row.code === "vouchers" ? "vouchers_liability" : row.code] || row.code}</th>
            <td><bdi>{row.debit_millimes}</bdi></td><td><bdi>{row.credit_millimes}</bdi></td></tr>
        )}</tbody>
      </table>
    </>}
    {result && kind === "gateway" && <>
      {result.receiving_phone && <section className="wallet-panel">
        <h3>{copy.receivingTitle}</h3><p>{copy.receivingHint}</p>
        <p dir="ltr"><bdi>{result.receiving_phone.phone || "—"}</bdi></p>
        {receivingNotice && <p role="status">{receivingNotice}</p>}
        {result.can_manage && <form className="wallet-admin-form" onSubmit={saveReceivingPhone}>
          <label>{copy.receivingTitle}<input dir="ltr" inputMode="numeric" maxLength={10} value={receivingPhone ?? result.receiving_phone.phone} disabled={receivingBusy} onChange={event => setReceivingPhone(event.target.value)} /></label>
          <label>{copy.switchReason}<input required minLength={8} maxLength={300} value={receivingReason} disabled={receivingBusy} onChange={event => setReceivingReason(event.target.value)} /></label>
          <button type="submit" disabled={receivingBusy || receivingReason.trim().length < 8 || !/^(?:09[24][0-9]{7})?$/.test(receivingPhone ?? result.receiving_phone.phone)}>{copy.receivingSave}</button>
        </form>}
      </section>}
      {result.autopay_switch && <section className="wallet-panel" aria-label={copy.emergencyTitle}>
        <h3>{copy.emergencyTitle}</h3>
        <p>{copy.emergencyNote}</p>
        <p><strong>{result.autopay_switch.server_enabled ? copy.serverGateOn : copy.serverGateOff}</strong></p>
        <p>{result.autopay_switch.runtime_enabled ? copy.runtimeOn : copy.runtimeOff}</p>
        {result.autopay_switch.staging_test_configured && <p role="status">{result.autopay_switch.staging_test_enabled ? copy.stagingTestOn : copy.stagingTestOff}</p>}
        {switchNotice && <p role="status">{switchNotice}</p>}
        {result.can_manage && <form className="wallet-admin-form" onSubmit={event => {
          event.preventDefault();
          toggleEmergencySwitch(!result.autopay_switch.runtime_enabled);
        }}>
          <label>{copy.switchReason}
            <input minLength={8} maxLength={300} required value={switchReason} onChange={event => setSwitchReason(event.target.value)} />
          </label>
          <button type="submit" disabled={switchBusy || switchReason.trim().length < 8}>
            {result.autopay_switch.runtime_enabled ? copy.disableAuto : copy.enableAuto}
          </button>
        </form>}
      </section>}

      {result.night_mode?.available && <section className="wallet-panel">
        <h3>{locale === "ar" ? "الوضع الليلي" : "Night mode"}</h3>
        <p>{locale === "ar" ? "قبول مؤقت للكروت فقط، لمدة تصل إلى 12 ساعة. الرصيد الحقيقي يضاف بعد الشحن." : "Temporary card acceptance for up to 12 hours. Real credit only after redemption."}</p>
        <strong>{result.night_mode.enabled ? copy.runtimeOn : copy.runtimeOff}</strong>
        {result.night_mode.can_toggle && <button type="button" disabled={switchBusy} onClick={toggleNight}>
          {result.night_mode.enabled ? (locale === "ar" ? "إيقاف" : "Disable") : (locale === "ar" ? "تفعيل" : "Enable")}
        </button>}
        {switchNotice && <p role="status">{switchNotice}</p>}
      </section>}
      <h3>{copy.stats}</h3>
      {Object.keys(result.last_seven_days).length ? <ul className="wallet-list">
        {Object.entries(result.last_seven_days).map(([status, count]) => <li key={status}>
          <span>{copy[status] || status}</span><bdi>{count.toLocaleString(locale)}</bdi>
        </li>)}
      </ul> : <p>{copy.empty}</p>}

      <h3>{copy.devices}</h3>
      {!result.devices.length && <p>{copy.empty}</p>}
      <ul className="wallet-list">{result.devices.map(device => <li key={device.id}>
        <div><strong>{device.label}</strong><small><bdi>{device.id}</bdi></small></div>
        <div>
          <span>{copy[device.status]}</span>
          {device.last_heartbeat_at && <small>{copy.lastHeartbeat}{" "}
            <time dateTime={device.last_heartbeat_at}>{new Date(device.last_heartbeat_at).toLocaleString(locale)}</time>
          </small>}
          {device.last_error_code && <small>{copy.lastError}: <bdi>{device.last_error_code}</bdi></small>}
        </div>
      </li>)}</ul>

      <h3>{copy.pendingPayments}</h3>
      {cardNotice && <p role="alert">{cardNotice}</p>}
      {!result.pending_payments?.length ? <p>{copy.empty}</p> : <ul className="wallet-list">
        {result.pending_payments.map(item => <li key={item.id}>
          <div><strong>{item.name}</strong>{item.username && <small><bdi>{item.username}</bdi></small>}<small><bdi>{item.id}</bdi></small>
            <small>{item.is_card ? copy.cardTitle : item.within_auto_window ? copy.autoWindowActive : copy.autoWindowExpired}</small>
            {item.night_card && <small>{locale === "ar" ? "قبول ليلي مؤقت" : "Night card · provisional"}</small>}
            {item.is_card && result.can_manage && item.owner_id !== result.actor_id && <div>
              {item.status === "pending" && <>
                <button type="button" disabled={cardBusy} onClick={() => cardShown?.id === item.id ? setCardShown(null) : cardAction(item, "reveal_card")}>{cardShown?.id === item.id ? copy.cardHide : copy.revealCard}</button>
                {cardShown?.id === item.id && <><code dir="ltr">{cardShown.code}</code><button type="button" disabled={cardBusy} onClick={() => cardAction(item, item.night_direct_confirm ? "confirm_night_card" : "review_card")}>{copy.confirmCard}</button></>}
                <button type="button" disabled={cardBusy} onClick={() => cardAction(item, "reject_card")}>{copy.rejectCard}</button>
              </>}
              {item.status === "review" && item.reviewed_by !== result.actor_id && <button type="button" disabled={cardBusy} onClick={() => cardAction(item, "approve_transfer")}>{copy.approveCard}</button>}
            </div>}</div>
          <bdi>{formatLyd(item.amount_millimes)}</bdi>
        </li>)}
      </ul>}

      <h3>{copy.autoApprovedPayments}</h3>
      {!result.auto_approved_payments?.length ? <p>{copy.empty}</p> : <ul className="wallet-list">
        {result.auto_approved_payments.map(item => <li key={item.id}>
          <div><strong>{item.name}</strong><small><bdi>{item.id}</bdi></small>
            <small>{new Date(item.created_at).toLocaleString(locale)}</small></div>
          <bdi>{formatLyd(item.amount_millimes)}</bdi>
        </li>)}
      </ul>}

      <h3>{copy.manualApprovedPayments}</h3>
      {!result.manual_approved_payments?.length ? <p>{copy.empty}</p> : <ul className="wallet-list">
        {result.manual_approved_payments.map(item => <li key={item.id}>
          <div><strong>{item.name} ({item.approval_mode})</strong><small><bdi>{item.id}</bdi></small>
            <small>{new Date(item.created_at).toLocaleString(locale)}</small></div>
          <bdi>{formatLyd(item.amount_millimes)}</bdi>
        </li>)}
      </ul>}

      <h3>{copy.observations}</h3>
      {!result.observations.length && <p>{copy.empty}</p>}
      <ul className="wallet-list">{result.observations.map(event => <li key={event.device_id + event.event_id}>
        <div><strong>{copy[event.state] || event.state}</strong><small><bdi>{event.event_id}</bdi></small>
          <small>{new Date(event.received_at).toLocaleString(locale)}</small></div>
        <bdi>{formatLyd(event.amount_millimes)}</bdi>
      </li>)}</ul>

      <h3>{copy.gatewayErrors}</h3>
      {!result.gateway_errors?.length ? <p>{copy.empty}</p> : <ul className="wallet-list">
        {result.gateway_errors.map(err => <li key={err.id}>
          <div><strong><bdi>{err.code}</bdi></strong><small><bdi>{err.device_id}</bdi></small></div>
          <small>{new Date(err.occurred_at).toLocaleString(locale)}</small>
        </li>)}
      </ul>}

      <h3>{copy.auditHistory}</h3>
      {!result.audit_history?.length ? <p>{copy.empty}</p> : <ul className="wallet-list">
        {result.audit_history.map(item => <li key={item.id}>
          <div><strong><bdi>{item.action}</bdi></strong><small><bdi>{item.target_id}</bdi></small>
            {item.reason && <small>{item.reason}</small>}</div>
          <small>{new Date(item.occurred_at).toLocaleString(locale)}</small>
        </li>)}
      </ul>}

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
