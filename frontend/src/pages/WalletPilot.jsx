import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, Check, ChevronRight, Copy, History, Plus, RefreshCw, Send, Wallet, X } from "lucide-react";
import { walletApi, walletLiveEnabled } from "../api/wallet.js";
import { generateIdempotencyKey } from "../api/pagination.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { Skeleton, SkeletonButton, SkeletonText } from "../components/ui/index.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { normalizeWalletDigits, walletAmount, walletMillimes } from "./walletMoney.js";
import "./wallet-pilot.css";

const WalletTopupSuccess = lazyWithRecovery(() => import("./WalletTopupSuccess.jsx"));

const langs = {
  ar: {
    title: "محفظتي", subscriptions: "الاشتراكات", preview: "رصيد تجريبي",
    balance: "الرصيد المتاح", refresh: "تحديث الرصيد", topup: "شحن الرصيد",
    libyanaTransfer: "تحويل رصيد ليبيانا", transferSender: "رقم الشريحة المرسلة", transferStart: "إنشاء طلب شحن تجريبي", transferInstructions: "بعد إنشاء الطلب، حوّل المبلغ المحدد من الرقم الذي أدخلته إلى رقم الاستقبال الظاهر أدناه. الرصيد لا يضاف إلا بعد المراجعة.", transferDestination: "رقم الاستقبال", transferPending: "طلب الشحن قيد المراجعة", transferUnavailable: "التحويل غير متاح حاليًا.", transferFailed: "تعذر إنشاء الطلب. راجع البيانات أو أعد المحاولة بنفس التفاصيل.", transferCopy: "نسخ رقم الاستقبال", transferTest: "بيئة اختبار فقط. لا تحول رصيدًا إلا بتنسيق مع مسؤول الاختبار.",
    methods: "اختر طريقة الشحن", libyana: "كرت ليبيانا", lockin: "كود Lock-in",
    available: "متاح الآن", libyanaHint: "أدخل 13 رقمًا من كرت ليبيانا وقيمته. الطلب يخضع للتحقق اليدوي في بيئة الاختبار.", cardPending: "تم إرسال طلب الكرت للمراجعة. لم يضف رصيد بعد.", cardValue: "قيمة الكرت بالدينار (1–50)", cardReview: "إرسال للمراجعة",
    lockinHint: "أدخل كود Lock-in المدفوع مسبقًا.", code: "رمز الشحن", add: "إضافة الرصيد",
    walletCode: "رمز محفظتك", copy: "نسخ الرمز", copied: "تم نسخ الرمز",
    copyError: "يمكنك تحديد رمز المحفظة ونسخه يدويًا.", send: "تحويل الرصيد",
    recipient: "رمز محفظة المستلم", amount: "المبلغ بالدينار", sendReview: "مراجعة التحويل",
    confirm: "تأكيد التحويل", cancel: "رجوع", close: "إغلاق", busy: "جارٍ التنفيذ…",
    loading: "جارٍ تحميل المحفظة…", loadError: "تعذّر تحميل المحفظة.", retry: "إعادة المحاولة",
    sendError: "تعذّر التحويل. راجع رمز المستلم والمبلغ والرصيد المتاح.",
    redeemError: "رمز الشحن غير صالح أو غير متاح.", unknown: "نعيد المحاولة بنفس بيانات العملية للتحقق من نتيجتها.",
    sent: "تم تحويل الرصيد بنجاح.", added: "تمت إضافة الرصيد إلى محفظتك.",
    history: "المعاملات", empty: "ستظهر عمليات الشحن والتحويل والدفع هنا.",
    frozen: "المحفظة مجمّدة", incoming: "تحويل وارد", outgoing: "تحويل صادر",
    overpayment: "فرق دفعة سابقة", prepaid_code: "شحن برمز", transfer: "شحن المحفظة", purchase: "دفع اشتراك", reversal: "تسوية رصيد",
    transferOffline: "بوابة ليبيانا غير متصلة حاليًا. انتظر عودة الاتصال قبل التحويل.",
    transferWaiting: "في انتظار التحويل من رقمك بالمبلغ المحدد.", transferCredited: "تمت إضافة الرصيد.",
    transferExpired: "انتهت نافذة التحقق التلقائي. إذا حوّلت بالفعل، انتظر المراجعة اليدوية ولا تعِد التحويل.",
    transferCancelled: "أُلغي طلب الشحن.", topupRequests: "طلبات شحن ليبيانا", statusRetry: "تعذّر تحديث الحالة. ستتم إعادة المحاولة عند عودة الاتصال.",
  },
  en: {
    title: "My wallet", subscriptions: "Subscriptions", preview: "Preview balance",
    balance: "Available balance", refresh: "Refresh balance", topup: "Top up",
    libyanaTransfer: "Libyana balance transfer", transferSender: "Sender SIM number", transferStart: "Create test top-up request", transferInstructions: "After creating the request, transfer the exact amount from the entered number to the receiving number below. Wallet credit requires review.", transferDestination: "Receiving number", transferPending: "Top-up awaiting review", transferUnavailable: "Transfers are unavailable.", transferFailed: "Could not create request. Check the details or retry with the same details.", transferCopy: "Copy receiving number", transferTest: "Test environment only. Do not transfer balance unless coordinated with the test operator.",
    methods: "Choose how to top up", libyana: "Libyana card", lockin: "Lock-in code",
    available: "Available now", libyanaHint: "Enter the 13-digit card and its face value. Test requests require manual review.", cardPending: "Card request submitted for review. No balance has been credited.", cardValue: "Card face value in LYD (1–50)", cardReview: "Submit for review",
    lockinHint: "Enter your prepaid Lock-in code.", code: "Top-up code", add: "Add balance",
    walletCode: "Your wallet code", copy: "Copy code", copied: "Code copied",
    copyError: "Select your wallet code to copy it manually.", send: "Transfer balance",
    recipient: "Recipient wallet code", amount: "Amount in LYD", sendReview: "Review transfer",
    confirm: "Confirm transfer", cancel: "Back", close: "Close", busy: "Working…",
    loading: "Loading wallet…", loadError: "Unable to load your wallet.", retry: "Try again",
    sendError: "Transfer unsuccessful. Check the recipient code, amount and available balance.",
    redeemError: "The top-up code is invalid or unavailable.", unknown: "Retry with the same details to confirm the result.",
    sent: "Balance transferred successfully.", added: "Balance added to your wallet.",
    history: "Transactions", empty: "Top-ups, transfers and payments will appear here.",
    frozen: "Wallet frozen", incoming: "Transfer received", outgoing: "Transfer sent",
    overpayment: "Payment overpayment", prepaid_code: "Code top-up", transfer: "Wallet top-up", purchase: "Subscription payment", reversal: "Balance adjustment",
    transferOffline: "The Libyana gateway is offline. Wait for it to reconnect before sending a transfer.",
    transferWaiting: "Waiting for the exact amount from your sender number.", transferCredited: "Balance credited.",
    transferExpired: "Automatic verification has expired. If you already sent the transfer, wait for manual review and avoid sending it again.",
    transferCancelled: "Top-up request cancelled.", topupRequests: "Libyana top-up requests", statusRetry: "Unable to update the status. It will retry when the connection returns.",
  },
};

const recipientPattern = /^LW-[0-9A-F]{32}$/;
const pendingTopup = item => item.status === "pending" || item.status === "review";
const trackingWindow = 24 * 60 * 60 * 1000;

function topupStatus(item, t) {
  if (item.status === "credited") return t.transferCredited;
  if (item.status === "cancelled") return t.transferCancelled;
  if (item.status === "pending" && item.auto_verify_expires_at) {
    return Date.parse(item.auto_verify_expires_at) <= Date.now() ? t.transferExpired : t.transferWaiting;
  }
  return t.transferPending;
}

function claimCelebration(id) {
  try {
    const key = `lock-in.topup-celebrated.${id}`;
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
  } catch { /* The component still deduplicates when storage is unavailable. */ }
  return true;
}

export default function WalletPilot() {
  const { locale, direction } = useI18n();
  const ar = locale === "ar";
  const t = { ...(walletLiveEnabled ? {
    ...langs[ar ? "ar" : "en"],
    preview: ar ? "رصيد المحفظة" : "Wallet balance",
    transferStart: ar ? "إنشاء طلب شحن" : "Create top-up request",
    transferTest: ar ? "حوّل فقط إلى الرقم الظاهر بعد إنشاء الطلب." : "Transfer only to the displayed number after creating a request.",
    libyanaHint: ar ? "أدخل 13 رقمًا من كرت ليبيانا وقيمته. الطلب يخضع للتحقق اليدوي." : "Enter the 13-digit card and its face value. Requests require manual review.",
  } : langs[ar ? "ar" : "en"]),
    nightPending: ar ? "قُبل الكرت مؤقتًا للدراسة، بانتظار التحقق من الشحن." : "Card temporarily accepted for study access, pending redemption.",
  };
  const [searchParams] = useSearchParams();
  const { state: checkoutState } = useLocation();
  const navigate = useNavigate();
  const fromCheckout = Boolean(checkoutState?.walletCheckoutSelection);
  const transferSelected = searchParams.get("topup") === "libyana";
  const summary = useAsyncData(signal => walletApi.summary(signal), [], { keepPreviousData: true, retainOnError: true });
  const data = summary.data;
  const [panel, setPanel] = useState(transferSelected ? "topup" : "");
  const [method, setMethod] = useState(transferSelected ? "libyanaTransfer" : "");
  const [code, setCode] = useState("");
  const [cardValue, setCardValue] = useState("");
  const cardAttempt = useRef(null);
  const [topupSender, setTopupSender] = useState("");
  const [topupAmount, setTopupAmount] = useState("");
  const [topupReceipt, setTopupReceipt] = useState(null);
  const [topupError, setTopupError] = useState(false);
  const [topupCopied, setTopupCopied] = useState(false);
  const topupAttempt = useRef(null);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [review, setReview] = useState(false);
  const closeReview = useCallback(() => setReview(false), []);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState("");
  const transferAttempt = useRef(null);
  const running = useRef(false);
  const topupButton = useRef(null);
  const sendButton = useRef(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const watchedTopups = useRef(new Set());
  const [celebrations, setCelebrations] = useState([]);
  const topups = data?.topups;
  const libyanaTopups = (topups || []).filter(item => item.channel === "libyana");
  const trackedReceipt = topupReceipt && (libyanaTopups.find(item => item.id === topupReceipt.topup_id) || topupReceipt);
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const gatewayOffline = data?.libyana_gateway_online === false;
  const shouldPoll = method === "libyanaTransfer" && panel === "topup" && data?.can_libyana_transfer
    || libyanaTopups.some(item => pendingTopup(item) && Date.now() - Date.parse(item.created_at) < trackingWindow);
  const { reload, refreshing, error: summaryError } = summary;

  useEffect(() => {
    const refreshVisible = () => { if (!document.hidden && navigator.onLine) reload(); };
    const online = () => { setBrowserOnline(true); refreshVisible(); };
    const offline = () => setBrowserOnline(false);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    const timer = shouldPoll && !refreshing && !document.hidden && browserOnline
      ? setTimeout(refreshVisible, summaryError ? 12000 : 4000) : undefined;
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [reload, shouldPoll, refreshing, summaryError, data, browserOnline]);

  const serverBalance = data?.balance_millimes;
  useEffect(() => {
    if (!topups) return;
    const credited = [];
    for (const item of topups) {
      if (item.channel !== "libyana") continue;
      if (pendingTopup(item)) watchedTopups.current.add(item.id);
      else if (watchedTopups.current.delete(item.id) && item.status === "credited" && claimCelebration(item.id)) {
        credited.push({ id: item.id, amount: item.amount_millimes, balance: serverBalance });
      }
    }
    if (credited.length) setCelebrations(queue => [...queue, ...credited.reverse()]);
  }, [topups, serverBalance]);

  const amountMinor = walletMillimes(amount);
  const topupMinor = walletMillimes(topupAmount);
  const validTopup = data?.can_libyana_transfer && /^09[24][0-9]{7}$/.test(topupSender) && topupMinor >= 1000n && topupMinor <= 50000n;
  const manualCard = method === "libyana" && data?.can_request_libyana_card;
  const cardMinor = walletMillimes(cardValue);
  const codeValid = method === "libyana" ? /^[0-9]{13}$/.test(code) && (!manualCard || (cardMinor >= 1000n && cardMinor <= 50000n)) : /^LK-[A-Z2-7]{26}$/.test(code);
  const canSend = data?.can_send_credit && recipientPattern.test(recipient) && recipient !== data.wallet_code
    && amountMinor > 0n && amountMinor <= BigInt(data.balance_millimes);

  function openPanel(next) {
    if (busy || uncertain) return;
    setPanel(panel === next ? "" : next);
    setMessage("");
  }

  function closePanel() {
    if (busy || uncertain) return;
    (panel === "send" ? sendButton : topupButton).current?.focus();
    setPanel("");
  }

  async function run(body) {
    if (running.current) return;
    const sending = body.action === "send_credit";
    if (sending && !transferAttempt.current) {
      transferAttempt.current = { key: generateIdempotencyKey(), body };
    }
    const attempt = transferAttempt.current;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      let confirmed = false;
      if (sending && uncertain) {
        try {
          await walletApi.operation("peer_transfer", attempt.key);
          confirmed = true;
        } catch (error) {
          if (error?.status !== 404) throw error;
        }
      }
      if (!confirmed) await walletApi.action(sending ? attempt.body : body, sending ? attempt.key : undefined);
      transferAttempt.current = null;
      setUncertain(false);
      setReview(false);
      (sending ? sendButton : topupButton).current?.focus();
      setPanel("");
      setCode("");
      setRecipient("");
      setAmount("");
      setMessage(sending ? "sent" : "added");
      summary.reload();
    } catch (error) {
      const definite = [400, 403, 404, 409].includes(error?.status);
      setReview(false);
      if (sending && !definite) {
        setUncertain(true);
        setMessage("unknown");
      } else {
        transferAttempt.current = null;
        setUncertain(false);
        setMessage(sending ? "sendError" : "redeemError");
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submitCard(event) {
    event.preventDefault();
    if (!manualCard || !codeValid || running.current) return;
    if (!cardAttempt.current) cardAttempt.current = { key: generateIdempotencyKey(), body: { action: "request_card", code, amount_millimes: String(cardMinor) } };
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await walletApi.action(cardAttempt.current.body, cardAttempt.current.key);
      cardAttempt.current = null;
      setCode("");
      setCardValue("");
      setPanel("");
      setMessage(result?.night_accepted ? "nightPending" : "cardPending");
      summary.reload();
    } catch (error) {
      if ([400, 403, 404, 409].includes(error?.status)) cardAttempt.current = null;
      setMessage("redeemError");
    } finally { running.current = false; setBusy(false); }
  }

  async function createLibyanaTopup(event) {
    event.preventDefault();
    if (running.current || !validTopup || topupReceipt) return;
    if (!topupAttempt.current) topupAttempt.current = { key: generateIdempotencyKey(), body: { action: "request", channel: "libyana", sender_phone: topupSender, amount_millimes: String(topupMinor) } };
    const attempt = topupAttempt.current;
    running.current = true;
    setBusy(true);
    setTopupError(false);
    try {
      const receipt = await walletApi.action(attempt.body, attempt.key);
      if (pendingTopup(receipt)) watchedTopups.current.add(receipt.topup_id);
      setTopupReceipt({ ...receipt, amount: attempt.body.amount_millimes });
      topupAttempt.current = null;
      summary.reload();
    } catch (error) {
      if ([400, 403, 404, 409].includes(error?.status)) topupAttempt.current = null;
      setTopupError(true);
    } finally { running.current = false; setBusy(false); }
  }

  return <section className="page wallet-pilot wallet-student" dir={direction} aria-labelledby="wallet-heading">
    <header className="wallet-pilot-header">
      <h1 id="wallet-heading">{t.title}</h1>
      <Link className="btn btn-primary" to="/subscription" state={checkoutState} aria-disabled={busy || uncertain} onClick={event => { if (busy || uncertain) event.preventDefault(); }}>{t.subscriptions}<ChevronRight className="wallet-chevron" size={16} aria-hidden="true" /></Link>
    </header>
    {summary.loading && <>
      <span className="visually-hidden" role="status">{t.loading}</span>
      <div className="wallet-hero" aria-hidden="true">
        <div className="wallet-hero-top"><Skeleton className="wallet-skeleton-label" /><Skeleton shape="circle" className="wallet-skeleton-refresh" /></div>
        <Skeleton className="wallet-skeleton-amount" />
        <div className="wallet-hero-actions"><SkeletonButton /><Skeleton className="wallet-skeleton-label" /></div>
      </div>
      <div className="wallet-panel" aria-hidden="true">
        <Skeleton className="wallet-skeleton-label" /><Skeleton className="wallet-skeleton-code" /><SkeletonButton />
      </div>
      <div className="wallet-panel" aria-hidden="true">
        <Skeleton className="wallet-skeleton-label" /><SkeletonText lines={2} />
      </div>
    </>}
    {summary.error && <section className="wallet-panel" role="alert"><p>{data && shouldPoll ? t.statusRetry : t.loadError}</p><button className="btn btn-soft" onClick={summary.reload}>{t.retry}</button>{walletLiveEnabled && <Link className="btn btn-soft" to="/subscription">{t.subscriptions}</Link>}</section>}
    {data && <>
      <section className="wallet-hero" aria-label={t.balance}>
        <div className="wallet-hero-top">
          <span className="wallet-hero-label"><Wallet size={21} aria-hidden="true" />{t.balance}</span>
          <button className="wallet-icon-button" type="button" aria-label={t.refresh} aria-busy={summary.refreshing} disabled={summary.refreshing || busy} onClick={summary.reload}><RefreshCw className="wallet-refresh-icon" size={18} aria-hidden="true" /></button>
        </div>
        <strong className="wallet-amount" dir="ltr">{walletAmount(data.balance_millimes, ar)}</strong>
        {BigInt(data.night_available_millimes || 0) > 0n && <p>
          {ar ? "رصيد مؤقت للاشتراك فقط: " : "Temporary subscription credit only: "}
          <bdi>{walletAmount(data.night_available_millimes, ar)}</bdi>
        </p>}
        <div className="wallet-hero-actions">
          <button ref={topupButton} className="btn btn-primary" type="button" aria-expanded={panel === "topup"} disabled={!data.can_redeem || busy || uncertain} onClick={() => openPanel("topup")}>
            <Plus className="wallet-action-turn wallet-topup-turn" size={18} aria-hidden="true" />{t.topup}
          </button>
          <span>{data.frozen ? t.frozen : t.preview}</span>
        </div>
      </section>

      {panel === "topup" && <section className="wallet-panel wallet-reveal">
        <div className="wallet-panel-title"><h2>{t.methods}</h2><button className="wallet-icon-button" aria-label={t.close} type="button" onClick={closePanel} disabled={busy}><X size={18} aria-hidden="true" /></button></div>
        <div className="wallet-brands" role="group" aria-label={t.methods}>
          {[[ "libyana", "/icons/libyana-mark.svg"], ["libyanaTransfer", "/icons/libyana-mark.svg"], ["lockin", "/icons/lockin-logo-transparent.svg"]]
            .filter(([value]) => value === "libyanaTransfer" ? data.can_libyana_transfer : value !== "libyana" || data.libyana_demo_cards_enabled || data.can_request_libyana_card)
            .map(([value, logo]) => <button className="wallet-brand" type="button" key={value} aria-pressed={method === value} disabled={busy || !!cardAttempt.current} onClick={() => { setMethod(value); setCode(""); setMessage(""); }}>
              <span className={"wallet-brand-logo " + value}><img src={logo} alt="" width="32" height="32" /></span>
              <span><strong>{t[value]}</strong>{value === "libyana" && <small>{t.available}</small>}</span>
              <span className="wallet-brand-selection">{method === value ? <Check size={17} aria-hidden="true" /> : <ChevronRight className="wallet-chevron" size={17} aria-hidden="true" />}</span>
            </button>)}
        </div>
        {method === "libyanaTransfer" && <section className="wallet-form wallet-reveal">
          <p>{t.transferTest}</p>
          {!data.can_libyana_transfer ? <p role="status">{t.transferUnavailable}</p>
            : !browserOnline ? <p role="status">{t.statusRetry}</p> : gatewayOffline && <p role="status">{t.transferOffline}</p>}
          {!topupReceipt ? <form className="wallet-form" onSubmit={createLibyanaTopup}>
            <label className="field"><span>{t.transferSender}</span><input dir="ltr" inputMode="tel" maxLength={10} required value={topupSender} disabled={busy || !!topupAttempt.current} onChange={event => setTopupSender(normalizeWalletDigits(event.target.value))} /></label>
            <label className="field"><span>{t.amount} (1–50)</span><input dir="ltr" inputMode="decimal" maxLength={7} required value={topupAmount} disabled={busy || !!topupAttempt.current} onChange={event => setTopupAmount(event.target.value)} /></label>
            {topupError && <p role="alert">{t.transferFailed}</p>}
            <button className="btn btn-primary" type="submit" disabled={!validTopup || busy}>{busy ? t.busy : t.transferStart}</button>
          </form> : <>
            <p role="status">{topupStatus(trackedReceipt, t)}</p>
            {topupReceipt.receiving_phone && trackedReceipt.status === "pending" && Date.parse(trackedReceipt.auto_verify_expires_at) > Date.now() && data.can_libyana_transfer && browserOnline && !summaryError && !gatewayOffline && <><p>{t.transferInstructions}</p><strong dir="ltr">{walletAmount(topupReceipt.amount, ar)}</strong>
              <div className="wallet-code-row"><span>{t.transferDestination}</span><code dir="ltr">{topupReceipt.receiving_phone}</code>
                <button type="button" className="wallet-icon-button" aria-label={t.transferCopy} onClick={async () => { try { await navigator.clipboard.writeText(topupReceipt.receiving_phone); setTopupCopied(true); } catch { setTopupCopied(false); } }}>{topupCopied ? <Check size={18} /> : <Copy size={18} />}</button></div></>}
            <button type="button" className="btn btn-soft" onClick={() => { setTopupReceipt(null); setTopupSender(""); setTopupAmount(""); setTopupCopied(false); }}>{t.close}</button>
          </>}
        </section>}
        {method && method !== "libyanaTransfer" && <form className="wallet-form wallet-reveal" key={method} onSubmit={event => { if (manualCard) { void submitCard(event); return; } event.preventDefault(); if (codeValid) run({ action: "redeem", code }); }}>
          <label className="field"><span>{t.code}</span>
            <input type="text" inputMode={method === "libyana" ? "numeric" : "text"} dir="ltr" autoComplete="off" spellCheck={false}
              maxLength={method === "libyana" ? 13 : 29} value={code} disabled={busy || !!cardAttempt.current} required aria-describedby="wallet-code-hint"
              onChange={event => setCode(method === "libyana" ? normalizeWalletDigits(event.target.value).replace(/[^0-9]/g, "") : event.target.value.toUpperCase())} />
          </label>
          <small id="wallet-code-hint">{method === "libyana" ? t.libyanaHint : t.lockinHint}</small>
          {manualCard && <label className="field"><span>{t.cardValue}</span><input dir="ltr" inputMode="decimal" maxLength={7} required value={cardValue} disabled={busy || !!cardAttempt.current} onChange={event => setCardValue(event.target.value)} /></label>}
          <button type="submit" className="btn btn-primary" aria-busy={busy} disabled={!codeValid || busy}>{busy ? t.busy : manualCard ? t.cardReview : t.add}</button>
        </form>}
      </section>}

      {data.wallet_code && <section className="wallet-panel wallet-transfer-card">
        <div className="wallet-panel-title"><h2>{t.walletCode}</h2></div>
        <div className="wallet-code-row">
          <code dir="ltr">{data.wallet_code}</code>
          <button type="button" className="wallet-icon-button" aria-label={message === "copied" ? t.copied : t.copy} title={t.copy} onClick={async () => {
            try { await navigator.clipboard.writeText(data.wallet_code); setMessage("copied"); }
            catch { setMessage("copyError"); }
          }}>{message === "copied" ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}</button>
        </div>
        <button ref={sendButton} className="btn btn-soft wallet-send-button" type="button" aria-expanded={panel === "send"}
          disabled={!data.can_send_credit || busy || (uncertain && panel !== "send")} onClick={() => openPanel("send")}>
          <Send className="wallet-action-turn" size={17} aria-hidden="true" />{t.send}
        </button>
        {panel === "send" && <form className="wallet-form wallet-reveal" onSubmit={event => { event.preventDefault(); if (canSend || uncertain) setReview(true); }}>
          <label className="field"><span>{t.recipient}</span><input dir="ltr" value={recipient} maxLength={35} autoComplete="off" spellCheck={false} placeholder="LW-…" required
            disabled={busy || uncertain} onChange={event => setRecipient(event.target.value.trim().toUpperCase())} /></label>
          <label className="field"><span>{t.amount}</span><input dir="ltr" inputMode="decimal" value={amount} maxLength={10} placeholder="0.000" required
            disabled={busy || uncertain} onChange={event => setAmount(event.target.value)} /></label>
          <button className="btn btn-primary" type="submit" disabled={busy || (!canSend && !uncertain)}>{uncertain ? t.retry : t.sendReview}</button>
        </form>}
      </section>}

      {message && <p className={["sendError", "redeemError", "unknown", "copyError"].includes(message) ? "form-alert error" : "form-alert success"}
        role={["sendError", "redeemError", "unknown"].includes(message) ? "alert" : "status"}>{t[message]}</p>}

      {!!libyanaTopups.length && <section className="wallet-panel" aria-labelledby="wallet-topup-requests">
        <div className="wallet-panel-title"><h2 id="wallet-topup-requests">{t.topupRequests}</h2></div>
        <ul className="wallet-list" aria-live="polite">
          {libyanaTopups.map(item => <li key={item.id}>
            <div><strong>{topupStatus(item, t)}</strong><small>{dateFormat.format(new Date(item.created_at))}</small></div>
            <strong dir="ltr">{walletAmount(item.amount_millimes, ar)}</strong>
          </li>)}
        </ul>
      </section>}

      <section className="wallet-panel">
        <div className="wallet-panel-title"><h2><History size={19} aria-hidden="true" />{t.history}</h2></div>
        {!data.entries.length ? <p className="wallet-empty">{t.empty}</p> : <ul className="wallet-list">
          {data.entries.map(item => {
            const incoming = item.direction === "credit";
            return <li key={item.id}>
              <span className={"wallet-transaction-icon" + (incoming ? " wallet-credit" : "")}>
                {incoming ? <ArrowDownLeft size={18} aria-hidden="true" /> : <ArrowUpRight size={18} aria-hidden="true" />}
              </span>
              <div><strong>{item.source === "peer_transfer" ? t[incoming ? "incoming" : "outgoing"] : t[item.source] || item.source}</strong>
                <small>{dateFormat.format(new Date(item.created_at))}</small></div>
              <strong className={incoming ? "wallet-credit" : ""} dir="ltr">{incoming ? "+" : "−"}{walletAmount(item.amount_millimes, ar)}</strong>
            </li>;
          })}
        </ul>}
      </section>
    </>}
    {celebrations[0] && (
      <Suspense fallback={null}>
        <WalletTopupSuccess key={celebrations[0].id} {...celebrations[0]} ar={ar} direction={direction}
          onContinue={() => {
            setCelebrations(queue => queue.slice(1));
            if (fromCheckout && celebrations.length === 1) navigate("/subscription", { state: checkoutState });
          }} />
      </Suspense>
    )}
    <ConfirmDialog open={review} title={t.confirm} message={walletAmount(amountMinor, ar) + " · " + recipient} confirmLabel={t.confirm}
      cancelLabel={t.cancel} busy={busy} onCancel={closeReview} confirmVariant="primary"
      onConfirm={() => void run({ action: "send_credit", recipient_code: recipient, amount_millimes: String(amountMinor) })} />
  </section>;
}
