import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CreditCard,
  Download,
  Layers,
  LoaderCircle,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Ticket,
  Wallet
} from "lucide-react";
import { walletApi } from "../api/wallet.js";
import { generateIdempotencyKey } from "../api/pagination.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { RefundRequests } from "../components/subscription/RefundRequests.jsx";
import { LockinCodeWallet } from "../components/subscription/LockinCodeWallet.jsx";
import { SubscriptionArt } from "../components/subscription/SubscriptionArt.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { addInstallmentMonths, downloadPaymentReceipt, subscriptionInvoiceAmounts } from "../lib/paymentReceipt.js";
import { normalizeWalletDigits, subscriptionAmount, walletMillimes } from "./walletMoney.js";
import "./subscription-wallet-checkout.css";

const fundingCode = /^(?:[0-9]{13}|LK-[A-Z2-7]{26})$/;
const quoteKey = (item) => [item.mode, item.price_id || item.agreement_id, item.expected_revision || item.expected_number].join(":");

function quoteAction(quote) {
  const amount_millimes = quote.amount_millimes;
  if (quote.mode === "next_installment") {
    return { action: quote.mode, agreement_id: quote.agreement_id, expected_number: quote.expected_number, amount_millimes };
  }
  const body = { action: quote.mode === "new" ? "purchase" : quote.mode, plan_id: quote.plan_id, price_id: quote.price_id, amount_millimes };
  if (quote.subscription_id) {
    body.subscription_id = quote.subscription_id;
    body.expected_revision = quote.expected_revision;
  }
  if (quote.schedule_millimes) body.schedule_millimes = quote.schedule_millimes;
  return body;
}

export default function SubscriptionWalletCheckout({
  onPaid,
  onRefundChanged,
  payments,
  subscription,
  catalogOffers,
  planCopy,
  onOtherPaymentMethods,
  appliedDiscount = null,
  onDiscountApplied,
  onDiscountCleared,
  onFreeRedeemed,
  onUseDiscountedManualCheckout,
  onEnsurePoliciesAccepted
}) {
  const { locale, direction } = useI18n();
  const ar = locale === "ar";
  const t = (arText, enText) => (ar ? arText : enText);
  const money = (value) => subscriptionAmount(value, ar);
  const date = (value) =>
    new Intl.DateTimeFormat(ar ? "ar-LY-u-nu-latn" : "en-US", { dateStyle: "medium" }).format(new Date(value));
  const [summary, setSummary] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const { state: checkoutState } = useLocation();
  const resumedSelection = checkoutState?.walletCheckoutSelection || "";
  const [selection, setSelection] = useState(resumedSelection);
  const [requestedStep, setStep] = useState(resumedSelection ? 1 : 0);
  const [method, setMethod] = useState("wallet");
  const [contribution, setContribution] = useState("");
  const [codes, setCodes] = useState([""]);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [refunds, setRefunds] = useState(false);
  const [refundClaim, setRefundClaim] = useState(null);
  const attempt = useRef(null);
  const running = useRef(false);
  const heading = useRef(null);
  const focusStep = useRef(Boolean(resumedSelection));
  const Forward = direction === "rtl" ? ArrowLeft : ArrowRight;
  const Back = direction === "rtl" ? ArrowRight : ArrowLeft;

  const resolvePlanTitle = (planCode, fallbackTitle = "") => {
    if (planCode && planCopy?.[planCode]?.[locale]?.[0]) return planCopy[planCode][locale][0];
    return fallbackTitle || "";
  };

  const currentPlanCode = subscription?.plan_code || subscription?.plan?.code || "";
  const currentRawTitle = subscription?.plan_title || subscription?.plan?.title || "";
  const currentName =
    resolvePlanTitle(currentPlanCode, currentRawTitle) ||
    (subscription?.status === "trialing" ? t("تجربة مجانية", "Free trial") : "");
  const currentExpiresAt =
    subscription?.status === "trialing"
      ? (subscription?.trial_ends_at || subscription?.expires_at || subscription?.current_period_ends_at)
      : (subscription?.expires_at || subscription?.current_period_ends_at || subscription?.free_access_until || subscription?.trial_ends_at);

  const quoteTitle = (item) => {
    if (!item) return "";
    const mapped = resolvePlanTitle(item.plan_code, "");
    if (mapped) return mapped;
    if (item.mode === "next_installment" && currentName) return currentName;
    return item.title || "";
  };

  const quotes = useMemo(() => {
    const list = [...(summary?.checkout_quotes || [])];
    return list.sort(
      (left, right) =>
        Number(Boolean(left.schedule_millimes)) - Number(Boolean(right.schedule_millimes)) ||
        Number(BigInt(right.amount_millimes || 0) - BigInt(left.amount_millimes || 0)) ||
        left.title.localeCompare(right.title, locale)
    );
  }, [summary?.checkout_quotes, locale]);

  const standardQuotes = useMemo(() => quotes.filter((item) => !item.schedule_millimes), [quotes]);
  const installmentQuotes = useMemo(() => quotes.filter((item) => Boolean(item.schedule_millimes)), [quotes]);
  const quote = quotes.find((item) => quoteKey(item) === selection);
  const step = quote ? requestedStep : 0;

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    walletApi.summary(controller.signal).then(setSummary, () => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (focusStep.current && heading.current) {
      heading.current.focus({ preventScroll: true });
      const target = heading.current.closest(".checkout-grid, .checkout-animate") || heading.current;
      target.scrollIntoView({ block: "start", behavior: "instant" });
      focusStep.current = false;
    }
  }, [step, refunds]);

  function goTo(next) {
    focusStep.current = true;
    setStep(next);
  }

  const quotedPlans = new Set(quotes.map((item) => item.plan_id));
  const otherPlans = catalogOffers.filter(({ plan }) => !quotedPlans.has(plan.id));
  const { total, subscriptionTotal, remainingAmount } = subscriptionInvoiceAmounts(quote);
  const balance = BigInt(summary?.balance_millimes ?? 0);
  const nightBalance = BigInt(summary?.night_available_millimes ?? 0);
  const canNight =
    quote &&
    nightBalance >= total &&
    total > 0n &&
    ["new", "trial_conversion", "installments", "trial_installments"].includes(quote.mode);
  const walletShare = method === "wallet" ? total : method === "split" ? walletMillimes(contribution) : 0n;
  const codesShare = walletShare < total ? total - walletShare : 0n;
  const usingCodes = method !== "wallet";
  const validCodes = codes.every((code) => fundingCode.test(code)) && new Set(codes).size === codes.length;
  const ready =
    quote &&
    walletShare <= balance &&
    (!usingCodes || (codesShare > 0n && validCodes && (method === "codes" || walletShare > 0n)));
  const methods = [
    ["wallet", Wallet, t("المحفظة", "Wallet"), t("رصيدك المتاح", "Your available balance")],
    ...(summary?.checkout_codes_enabled && quote?.mode !== "next_installment"
      ? [
          ["codes", CreditCard, t("كروت ورموز", "Cards and codes"), t("ليبيانا أو Lock-in", "Libyana or Lock-in")],
          ["split", Layers, t("المحفظة والكروت", "Wallet and cards"), t("قسّم المبلغ بينهما", "Split the payment")]
        ]
      : [])
  ];

  const scheduleItems = useMemo(() => {
    if (!quote?.schedule_millimes?.length) return [];
    const anchor = new Date(); // Agreement schedule is anchored to payment, not the end of a trial.
    const explicitDates = Array.isArray(quote.schedule_due_dates) ? quote.schedule_due_dates : [];
    return quote.schedule_millimes.map((value, index) => {
      const dueDate = explicitDates[index]
        ? new Date(explicitDates[index])
        : index === 0
          ? anchor
          : addInstallmentMonths(anchor, index);
      const dueLabel =
        index === 0 && !explicitDates[0]
          ? t("الآن", "Now")
          : date(dueDate);
      return {
        number: index + 1,
        amountMillimes: value,
        dueIso: dueDate.toISOString(),
        dueLabel
      };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote?.schedule_millimes, quote?.schedule_due_dates, locale]);

  const activePlanTitle = quoteTitle(quote);
  const invoice = receipt || {
    title: activePlanTitle,
    subscriptionTotal,
    remainingAmount,
    walletShare,
    codesShare: usingCodes ? codesShare : 0n,
    total,
    schedule: scheduleItems,
    scheduleEstimated: scheduleItems.length > 0 && (!Array.isArray(quote?.schedule_due_dates) || quote.schedule_due_dates.length !== scheduleItems.length)
  };

  const labels = [t("الاشتراك", "Plan"), t("طريقة الدفع", "Payment"), t("مراجعة الفاتورة", "Review")];

  const quoteTag = (item) => {
    if (item.schedule_millimes) return t("أقساط", "Installments");
    if (item.mode === "renewal") {
      return subscription?.plan_code && item.plan_code !== subscription.plan_code
        ? t("فترة تالية", "Next term")
        : t("تجديد", "Renewal");
    }
    return (
      {
        upgrade: t("ترقية", "Upgrade"),
        next_installment: t("القسط التالي", "Next installment")
      }[item.mode] || ""
    );
  };

  const unavailableMessage =
    {
      already_covered: t(
        "اشتراكك الحالي يغطي جميع الخطط المتاحة لهذه الفترة بالفعل.",
        "Your current subscription already covers all available plans for this term."
      ),
      pending_payment: t(
        "لديك دفعة قيد المراجعة حاليًا. ستظهر العروض فور الانتهاء من مراجعتها.",
        "You already have a payment pending review. Offers will become available once it is resolved."
      ),
      pending_refund: t(
        "لديك طلب استرداد مفتوح قيد المراجعة. لا يمكن إتمام شراء جديد قبل إغلاق الطلب.",
        "You have an open refund request under review. New purchases are paused until it is resolved."
      ),
      active_installments: t(
        "أكمل سداد أقساط اشتراكك الحالي أولًا قبل شراء خطة أخرى.",
        "Finish paying your current installments before purchasing another plan."
      ),
      subscription_suspended: t(
        "اشتراكك الحالي موقوف مؤقتًا. يرجى التواصل مع الدعم قبل إتمام دفع جديد.",
        "Your current subscription is suspended. Contact support before making a new payment."
      ),
      free_access_active: t(
        "حسابك يتمتع حاليًا بالوصول المجاني المفعّل لبرنامجك الدراسي، ولا حاجة للاشتراك الآن.",
        "Your program currently includes free access, so no paid subscription is needed right now."
      ),
      wallet_frozen: t(
        "محفظتك مجمّدة حاليًا. يرجى التواصل مع الدعم للمساعدة.",
        "Your wallet is currently frozen. Contact support for assistance."
      ),
      early_renewal_window: t(
        "يتاح التجديد المبكر لخطتك الحالية خلال الأيام السبعة الأخيرة قبل الانتهاء فقط.",
        "Early renewal for your current plan is available during the final seven days only."
      ),
      cancellation_scheduled: t(
        "تم جدولة إلغاء اشتراكك الحالي بنهاية فترته. يمكنك الاشتراك مجددًا بعد انتهائها.",
        "Your current subscription is scheduled to end at period close. You can subscribe again once it ends."
      ),
      checkout_disabled: t(
        "الدفع من المحفظة غير متاح مؤقتًا حاليًا.",
        "Wallet checkout is temporarily unavailable."
      )
    }[summary?.checkout_unavailable_reason] ||
    t("لا توجد عروض متاحة لحسابك حاليًا.", "There are no available offers for your account.");

  const otherPlanStatus = (plan, price) => {
    if (plan.code === subscription?.plan_code) return t("اشتراكك الحالي", "Your current plan");
    const blocked = {
      "Your current subscription already covers this term.": t("مغطّى باشتراكك الحالي", "Covered by your current plan"),
      "Finish paying your current installments before changing plan.": t("أكمل الأقساط الحالية أولًا", "Finish current installments first"),
      "Pay the installment that is due before buying another plan.": t("ادفع القسط المستحق أولًا", "Pay due installment first"),
      "This subscription is suspended. Contact support before paying.": t("الاشتراك موقوف", "Subscription suspended"),
      "Early renewal is available during the final seven days only.": t("يتاح التجديد آخر 7 أيام", "Available in final 7 days"),
      "This term has already ended.": t("انتهت هذه الفترة", "Term ended"),
      "Your program is free for now, so no payment is needed.": t("مشمول بالوصول المجاني", "Included in free access")
    }[price?.purchase_blocked_reason];
    if (blocked) return blocked;
    if (summary?.checkout_unavailable_reason === "pending_payment") return t("بانتظار مراجعة الدفعة", "Awaiting payment review");
    if (summary?.checkout_unavailable_reason === "pending_refund") return t("بانتظار مراجعة الاسترداد", "Awaiting refund review");
    return t("غير متاح للشراء الآن", "Purchase currently unavailable");
  };

  function selectPlan(item) {
    setSelection(quoteKey(item));
    setMethod("wallet");
    setContribution("");
    setCodes([""]);
    setPolicyAccepted(false);
    setError("");
    goTo(1);
  }

  async function pay(event) {
    event.preventDefault();
    if (running.current || (!uncertain && (!ready || !policyAccepted) && !attempt.current)) return;
    if (!attempt.current) {
      const body = quoteAction(quote);
      if (usingCodes) {
        body.card_codes = codes;
        body.wallet_contribution_millimes = String(walletShare);
      }
      attempt.current = { body, key: generateIdempotencyKey(), ...invoice };
    }
    running.current = true;
    setBusy(true);
    setError("");
    const submitted = attempt.current;
    try {
      if (onEnsurePoliciesAccepted) await onEnsurePoliciesAccepted();
      const result = await walletApi.action(submitted.body, submitted.key);
      setReceipt({
        number: result.invoice_number,
        title: submitted.title,
        paidAt: new Date().toISOString(),
        subscriptionTotal: submitted.subscriptionTotal,
        remainingAmount: submitted.remainingAmount,
        total: submitted.total,
        walletShare: submitted.walletShare,
        codesShare: submitted.codesShare,
        schedule: submitted.schedule || [],
        scheduleEstimated: submitted.scheduleEstimated
      });
      attempt.current = null;
      setUncertain(false);
      setCodes([""]);
      setPolicyAccepted(false);
      goTo(3);
      onPaid();
    } catch (failure) {
      if ([400, 403, 404, 409].includes(failure?.status)) {
        attempt.current = null;
        setUncertain(false);
        setError(
          t(
            "تعذّر الدفع. تأكد من الرصيد، ومن أن قيمة الكروت والرموز تطابق المبلغ المطلوب.",
            "Payment could not be completed. Check your balance and confirm the codes add up to the amount due."
          )
        );
      } else {
        setUncertain(true);
        setError(
          t(
            "تعذّر تأكيد النتيجة. أعد المحاولة بنفس البيانات للتحقق.",
            "The result could not be confirmed. Retry with the same details to check the payment."
          )
        );
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function useNightCredit() {
    if (
      !canNight ||
      running.current ||
      !window.confirm(
        t(
          "تفعيل وصول مؤقت للدراسة؟ سيتم الدفع تلقائيًا إذا نجحت تعبئة الكروت، وإلغاء الوصول إذا رُفضت.",
          "Activate temporary study access? Payment completes if the cards are redeemed; rejection removes temporary access."
        )
      )
    ) {
      return;
    }
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await walletApi.action(
        {
          ...quoteAction(quote),
          action: "night_purchase",
          night_mode: quote.mode
        },
        generateIdempotencyKey()
      );
      if (!["pending", "paid"].includes(result.status)) throw new Error("Night access unavailable");
      setSelection("");
      goTo(0);
      setRefresh((value) => value + 1);
      onPaid();
    } catch {
      setError(t("تعذر تأكيد الوصول المؤقت. حدّث الصفحة للتحقق.", "Temporary access could not be confirmed. Refresh to check."));
      setRefresh((value) => value + 1);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function updateRefund() {
    if (!refundClaim || running.current) return;
    const claim = refundClaim;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await walletApi.action(
        claim.consented
          ? { action: "withdraw_refund_consent", claim_id: claim.id }
          : {
              action: "consent_refund",
              claim_id: claim.id,
              approved_amount_minor: claim.approved_amount_minor,
              consent_to_wallet: true
            }
      );
      setRefundClaim(null);
      setRefresh((value) => value + 1);
      onRefundChanged();
    } catch {
      setRefundClaim(null);
      setError(t("تعذّر تحديث خيار الاسترداد.", "Unable to update the refund preference."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function showRefunds(next) {
    focusStep.current = true;
    setError("");
    setRefunds(next);
  }

  const breakdown = (
    <dl className="checkout-breakdown">
      {invoice.subscriptionTotal != null && <div>
        <dt>{t("إجمالي الاشتراك", "Subscription total")}</dt>
        <dd dir="ltr">{money(invoice.subscriptionTotal)}</dd>
      </div>}
      <div>
        <dt>{t("من المحفظة", "From wallet")}</dt>
        <dd dir="ltr">{money(invoice.walletShare)}</dd>
      </div>
      <div>
        <dt>{t("من الكروت والرموز", "From cards and codes")}</dt>
        <dd dir="ltr">{money(invoice.codesShare)}</dd>
      </div>
      {invoice.remainingAmount != null && <div>
        <dt>{t("المبلغ المتبقي", "Remaining amount")}</dt>
        <dd dir="ltr">{money(invoice.remainingAmount)}</dd>
      </div>}
      <div className="checkout-breakdown-total">
        <dt>{receipt ? t("المدفوع اليوم", "Paid today") : t("المستحق اليوم", "Due today")}</dt>
        <dd dir="ltr">{money(invoice.total)}</dd>
      </div>
    </dl>
  );

  const codeDisclosure = (
    <details className="checkout-code-disclosure">
      <summary>
        <span>{t("لديك رمز خصم أو اشتراك؟", "Have a discount or subscription code?")}</span>
        {appliedDiscount && <strong className="checkout-code-badge">-{appliedDiscount.discount_percent}%</strong>}
        <span className="checkout-disclosure-plus" aria-hidden="true">
          <Plus size={16} />
        </span>
      </summary>
      <div className="checkout-code-body">
        <LockinCodeWallet
          selectedPlanId={quote?.plan_id || quotes[0]?.plan_id || ""}
          appliedDiscount={appliedDiscount}
          onDiscountApplied={onDiscountApplied}
          onDiscountCleared={onDiscountCleared}
          onFreeRedeemed={(result) => {
            onFreeRedeemed?.(result);
            setRefresh((value) => value + 1);
            goTo(0);
          }}
          disabled={busy || uncertain}
          locale={locale}
        />
        {appliedDiscount && onUseDiscountedManualCheckout && (
          <div className="checkout-discount-handoff">
            <p>
              {t(
                "تُطبّق أكواد الخصم عند الدفع المباشر ببطاقات ليبيانا.",
                "Discount codes apply when paying directly with Libyana recharge cards."
              )}
            </p>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy || uncertain}
              onClick={onUseDiscountedManualCheckout}
            >
              {t("إكمال الدفع بالخصم", "Continue with discounted card payment")}
              <Forward size={17} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </details>
  );

  const refundAction = (claim) =>
    claim?.consented
      ? t("سحب موافقة الاسترداد", "Withdraw wallet consent")
      : t("استرداد إلى المحفظة", "Refund to wallet");

  return (
    <section className="subscription-wallet-checkout" dir={direction} aria-labelledby="preview-checkout-heading">
      <header className="checkout-hero">
        <div>
          <h1 id="preview-checkout-heading">{refunds ? t("الاسترداد", "Refunds") : t("الاشتراكات", "Subscriptions")}</h1>
        </div>
        <div className="checkout-hero-actions">
          {refunds ? (
            <button className="btn btn-soft checkout-pill-btn" type="button" disabled={busy} onClick={() => showRefunds(false)}>
              <Back size={17} aria-hidden="true" />
              {t("الاشتراكات", "Subscriptions")}
            </button>
          ) : (
            <>
              <Link
                className="btn checkout-wallet-pill"
                to="/wallet"
                aria-disabled={busy || uncertain}
                onClick={(event) => {
                  if (busy || uncertain) event.preventDefault();
                }}
              >
                <Wallet size={17} aria-hidden="true" />
                {t("المحفظة", "Wallet")}
              </Link>
              <button
                className="btn btn-soft checkout-pill-btn"
                type="button"
                disabled={busy || uncertain}
                onClick={() => showRefunds(true)}
              >
                <RotateCcw size={17} aria-hidden="true" />
                {t("الاسترداد", "Refunds")}
              </button>
            </>
          )}
        </div>
      </header>

      {refunds ? (
        <section className="checkout-step-panel checkout-refunds-shell checkout-animate">
          <h2 className="visually-hidden" tabIndex={-1} ref={heading}>
            {t("طلبات الاسترداد", "Refund requests")}
          </h2>
          <RefundRequests payments={payments} onChanged={onRefundChanged} />
          {!!summary?.refund_claims?.length && (
            <div className="checkout-refund-claims">
              <h3>{t("الطلبات المعتمدة", "Approved refunds")}</h3>
              {summary.refund_claims.map((claim) => (
                <div key={claim.id} className="checkout-refund-claim-row">
                  <strong dir="ltr">{money(claim.amount_millimes)}</strong>
                  {claim.bank_selected ? (
                    <small>{t("بانتظار التسوية", "Awaiting settlement")}</small>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-soft"
                      disabled={busy}
                      onClick={() => setRefundClaim(claim)}
                    >
                      {refundAction(claim)}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {error && (
            <p className="form-alert error" role="alert">
              {error}
            </p>
          )}
          <ConfirmDialog
            open={!!refundClaim}
            title={refundAction(refundClaim)}
            message={refundClaim ? money(refundClaim.amount_millimes) : ""}
            busy={busy}
            confirmLabel={refundAction(refundClaim)}
            cancelLabel={t("رجوع", "Back")}
            onCancel={() => setRefundClaim(null)}
            onConfirm={updateRefund}
            confirmVariant="primary"
          />
        </section>
      ) : (
        <>
          {currentName && !receipt && step === 0 && (
            <section className="checkout-current" aria-label={t("اشتراكك الحالي", "Current subscription")}>
              <div className="checkout-current-info">
                <span className="checkout-current-label">
                  <ShieldCheck size={18} aria-hidden="true" />
                  <span>{t("اشتراكك الحالي", "Current subscription")}</span>
                </span>
                <strong className="checkout-current-name">{currentName}</strong>
                {currentExpiresAt && (
                  <span className="checkout-current-expiry">
                    <Calendar size={15} aria-hidden="true" />
                    <span>{t("ينتهي في", "Expires on")}</span>
                    <time dateTime={currentExpiresAt}>{date(currentExpiresAt)}</time>
                  </span>
                )}
              </div>
              <div className="checkout-current-art-wrap" aria-hidden="true">
                <SubscriptionArt variant="hero-doc" className="checkout-hero-art" />
              </div>
            </section>
          )}

          {summary?.night_purchase && (
            <section className="checkout-step-panel" role="status">
              <h2>{t("وصول مؤقت بانتظار شحن الكروت", "Temporary access pending card redemption")}</h2>
              <p>
                {summary.night_purchase.title} · {t("حتى", "Until")}{" "}
                {new Date(summary.night_purchase.expires_at).toLocaleString(locale)}
              </p>
              <Link className="btn btn-primary" to="/dashboard">
                {t("العودة للدراسة", "Back to studying")}
              </Link>
            </section>
          )}

          {loadError ? (
            <div className="checkout-step-panel" role="alert">
              <p>{t("تعذّر تحميل العروض.", "Unable to load subscription offers.")}</p>
              <button className="btn btn-soft" type="button" onClick={() => setRefresh((value) => value + 1)}>
                {t("أعد المحاولة", "Retry")}
              </button>
            </div>
          ) : !summary ? (
            <p className="checkout-step-panel" role="status">
              {t("جارٍ تحميل الاشتراكات…", "Loading subscriptions…")}
            </p>
          ) : receipt ? (
            <div className="checkout-grid checkout-animate">
              <section className="checkout-success checkout-step-panel">
                <div className="checkout-success-visual" aria-hidden="true">
                  <SubscriptionArt variant="payment-success" className="checkout-success-art" />
                </div>
                <h2 tabIndex={-1} ref={heading}>
                  {t("تم الدفع بنجاح", "Payment complete")}
                </h2>
                <p>{t("اشتراكك مفعّل الآن.", "Your subscription is now active.")}</p>
                <div className="checkout-success-actions">
                  <Link to="/dashboard" className="btn btn-primary">
                    {t("العودة للدراسة", "Back to studying")}
                    <Forward size={17} aria-hidden="true" />
                  </Link>
                  <button
                    className="btn btn-soft"
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      setSelection("");
                      goTo(0);
                      setRefresh((value) => value + 1);
                    }}
                  >
                    {t("عرض الاشتراكات", "View plans")}
                  </button>
                </div>
              </section>
              <aside className="checkout-invoice checkout-receipt-card">
                <h3>
                  <ReceiptText size={19} aria-hidden="true" />
                  {t("إيصال الدفع", "Payment receipt")}
                </h3>
                <p className="checkout-invoice-plan">{invoice.title}</p>
                <p className="checkout-receipt-number">
                  <span>{t("رقم الفاتورة", "Invoice number")}</span>
                  <bdi>{receipt.number}</bdi>
                </p>
                {breakdown}
                {!!receipt.schedule?.length && (
                  <div className="checkout-schedule checkout-schedule-compact">
                    <strong>{t("جدول الأقساط", "Installment schedule")}</strong>
                    {invoice.scheduleEstimated && <p className="checkout-start-note">{t("التواريخ تقديرية؛ المواعيد المؤكدة في حسابك.", "Dates are estimates; confirmed dates are available in your account.")}</p>}
                    <ol className="checkout-schedule-grid">
                      {receipt.schedule.map((item) => (
                        <li key={item.number} className="checkout-schedule-tile">
                          <span className="checkout-schedule-index">{item.number}</span>
                          <div>
                            <strong dir="ltr">{money(item.amountMillimes)}</strong>
                            <small>{item.dueLabel}</small>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                <button
                  className="btn btn-soft checkout-download-btn"
                  type="button"
                  onClick={() => downloadPaymentReceipt(receipt, locale)}
                >
                  <Download size={17} aria-hidden="true" />
                  {t("تنزيل إيصال الدفع", "Download receipt")}
                </button>
              </aside>
            </div>
          ) : (
            <>
              <ol className="checkout-stepper" aria-label={t("خطوات الدفع", "Checkout steps")}>
                {labels.map((label, index) => (
                  <li
                    key={label}
                    className={step > index ? "is-done" : step === index ? "is-current" : ""}
                    aria-current={step === index ? "step" : undefined}
                  >
                    <span aria-hidden="true" className="checkout-step-dot">
                      {step > index ? <Check size={14} strokeWidth={2.5} /> : index + 1}
                    </span>
                    <span>{label}</span>
                  </li>
                ))}
              </ol>

              {step === 0 && (
                <section className="checkout-animate checkout-plans-stage">
                  <div className="checkout-heading-row">
                    <h2 tabIndex={-1} ref={heading}>
                      {t("الباقات المتاحة", "Available plans")}
                    </h2>
                    <span className="checkout-balance-pill">
                      {t("رصيد المحفظة", "Wallet balance")} <bdi>{money(balance)}</bdi>
                    </span>
                  </div>

                  {!quotes.length ? (
                    <p className="checkout-step-panel" role="status">{unavailableMessage}</p>
                  ) : (
                    <div className="checkout-plans-stack">
                      {!!standardQuotes.length && (
                        <div className="checkout-plans checkout-plans-grid">
                          {standardQuotes.map((item) => {
                            const plan = planCopy[item.plan_code]?.[locale];
                            const tag = quoteTag(item);
                            const title = quoteTitle(item);
                            const description = item.term_ends_at
                              ? t("حتى ", "Until ") + date(item.term_ends_at)
                              : plan?.[1] || item.description || "";
                            const hasSheets = /^dentistry_(pre_midterm|post_midterm|full_year)$|^benghazi_dentistry_(midterm|final)$/.test(
                              item.plan_code
                            );
                            return (
                              <button
                                className="checkout-plan checkout-plan-choice checkout-plan-card"
                                type="button"
                                key={quoteKey(item)}
                                onClick={() => selectPlan(item)}
                                aria-label={t("اختيار ", "Choose ") + title}
                              >
                                <span className="checkout-plan-visual">
                                  <SubscriptionArt variant="plan-book" className="checkout-plan-art" />
                                  {tag && <small className="checkout-plan-tag">{tag}</small>}
                                </span>
                                <span className="checkout-plan-copy">
                                  <strong>{title}</strong>
                                  {description && <small>{description}</small>}
                                  {hasSheets && <small>{t("شيتات + أسئلة", "Sheets + questions")}</small>}
                                </span>
                                <span className="checkout-plan-bottom">
                                  <strong>
                                    <bdi>{money(item.amount_millimes)}</bdi>
                                  </strong>
                                </span>
                                <span className="checkout-plan-cta" aria-hidden="true">
                                  <span>{t("اختيار الباقة", "Select plan")}</span>
                                  <Forward size={17} />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {!!installmentQuotes.length && (
                        <div className="checkout-installment-list">
                          {installmentQuotes.map((item) => {
                            const plan = planCopy[item.plan_code]?.[locale];
                            const tag = quoteTag(item);
                            const title = quoteTitle(item);
                            const description = item.term_ends_at
                              ? t("حتى ", "Until ") + date(item.term_ends_at)
                              : plan?.[1] || item.description || "";
                            const hasSheets = /^dentistry_(pre_midterm|post_midterm|full_year)$|^benghazi_dentistry_(midterm|final)$/.test(
                              item.plan_code
                            );
                            const count = item.schedule_millimes?.length || 0;
                            return (
                              <button
                                className="checkout-plan checkout-plan-choice checkout-plan-installment"
                                type="button"
                                key={quoteKey(item)}
                                onClick={() => selectPlan(item)}
                                aria-label={t("اختيار ", "Choose ") + title + t(" بالأقساط", " in installments")}
                              >
                                <span className="checkout-installment-main">
                                  <span className="checkout-installment-art-wrap" aria-hidden="true">
                                    <SubscriptionArt variant="installment-doc" className="checkout-installment-art" />
                                  </span>
                                  <span className="checkout-plan-copy">
                                    <span className="checkout-installment-badges">
                                      {tag && <small className="checkout-plan-tag">{tag}</small>}
                                      {count > 0 && (
                                        <small className="checkout-installment-count">
                                          {ar ? `${count} أقساط` : `${count} installments`}
                                        </small>
                                      )}
                                    </span>
                                    <strong>{title}</strong>
                                    {description && <small>{description}</small>}
                                    {hasSheets && <small>{t("شيتات + أسئلة", "Sheets + questions")}</small>}
                                  </span>
                                </span>
                                <span className="checkout-installment-side">
                                  <span className="checkout-plan-bottom">
                                    <strong className="checkout-installment-amount">
                                      <bdi>{money(item.amount_millimes)}</bdi>
                                    </strong>
                                    <small>
                                      {t("القسط الأول · الإجمالي", "First payment · Total")}{" "}
                                      <bdi>{money(item.total_millimes)}</bdi>
                                    </small>
                                  </span>
                                  <span className="checkout-plan-cta checkout-installment-cta" aria-hidden="true">
                                    <span>{t("اختيار التقسيط", "Select installments")}</span>
                                    <Forward size={17} />
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {codeDisclosure}

                  {!!otherPlans.length && (
                    <details className="checkout-catalog">
                      <summary>
                        {t("باقي الاشتراكات", "Other plans")} <span>{otherPlans.length}</span>
                      </summary>
                      <div className="checkout-plans checkout-catalog-grid">
                        {otherPlans.map(({ plan, version, price }) => {
                          const [title, description] = planCopy[plan.code]?.[locale] || [version.title, version.description];
                          const priceLabel = subscriptionAmount(
                            BigInt(Math.round((Number(price.amount_minor) / 10 ** Number(price.currency_exponent || 3)) * 1000)),
                            ar
                          );
                          return (
                            <article className="checkout-plan checkout-plan-preview" key={plan.id}>
                              <div className="checkout-plan-top">
                                <span className="checkout-plan-icon">
                                  <BookOpen size={19} aria-hidden="true" />
                                </span>
                                <span className="checkout-plan-status">{otherPlanStatus(plan, price)}</span>
                              </div>
                              <div>
                                <h3>{title}</h3>
                                {description && <p>{description}</p>}
                              </div>
                              <div className="checkout-plan-bottom">
                                <strong>
                                  <bdi>{priceLabel}</bdi>
                                </strong>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </details>
                  )}

                  {onOtherPaymentMethods && (
                    <button
                      className="btn btn-soft checkout-other-methods"
                      type="button"
                      disabled={busy || uncertain}
                      onClick={onOtherPaymentMethods}
                    >
                      {t("طرق الدفع الأخرى", "Other payment methods")}
                    </button>
                  )}
                </section>
              )}

              {quote && step > 0 && (
                <div className="checkout-grid checkout-animate" key={step}>
                  <div className="checkout-main-column">
                    {step === 1 ? (
                      <>
                        <form
                          className="checkout-step-panel checkout-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (ready) goTo(2);
                          }}
                        >
                          <h2 tabIndex={-1} ref={heading}>
                            {t("اختر طريقة الدفع", "Choose how to pay")}
                          </h2>
                          <fieldset className="checkout-methods" aria-label={t("طريقة الدفع", "Payment method")}>
                            {methods.map(([value, Icon, label, detail]) => (
                              <label key={value}>
                                <input
                                  type="radio"
                                  name="preview-payment-method"
                                  checked={method === value}
                                  onChange={() => {
                                    setMethod(value);
                                    setError("");
                                  }}
                                />
                                <span className="checkout-method-icon">
                                  <Icon size={19} aria-hidden="true" />
                                </span>
                                <span className="checkout-method-copy">
                                  <strong>{label}</strong>
                                  <small>{detail}</small>
                                </span>
                                <span className="checkout-method-check" aria-hidden="true">
                                  <Check size={14} strokeWidth={2.5} />
                                </span>
                              </label>
                            ))}
                          </fieldset>

                          {summary.can_libyana_transfer && (
                            <Link
                              className="btn btn-soft checkout-transfer-link"
                              to="/wallet?topup=libyana"
                              state={{ walletCheckoutSelection: selection }}
                            >
                              <span className="checkout-method-icon checkout-transfer-icon" aria-hidden="true">
                                <ArrowDownLeft size={19} />
                              </span>
                              <span>
                                <strong>{t("تحويل رصيد ليبيانا", "Libyana balance transfer")}</strong>
                                <small>
                                  {t("اشحن محفظتك ثم أكمل دفع الاشتراك", "Top up your wallet, then complete the subscription payment")}
                                </small>
                              </span>
                              <Forward size={17} aria-hidden="true" />
                            </Link>
                          )}

                          <div className="checkout-funding" data-code-methods={methods.length > 1 || undefined}>
                            {method === "split" && (
                              <label className="field">
                                <span>{t("المبلغ من المحفظة بالدينار", "Amount from wallet in LYD")}</span>
                                <input
                                  inputMode="decimal"
                                  dir="ltr"
                                  value={contribution}
                                  placeholder="0"
                                  maxLength={10}
                                  onChange={(event) => setContribution(event.target.value)}
                                />
                              </label>
                            )}
                            {usingCodes ? (
                              <div className="checkout-code-fields">
                                <p>
                                  <Ticket size={17} aria-hidden="true" />
                                  {t(
                                    "أدخل كرت ليبيانا من 13 رقمًا أو رمز Lock-in.",
                                    "Enter a 13-digit Libyana card or prepaid Lock-in code."
                                  )}
                                </p>
                                {codes.map((code, index) => (
                                  <label className="field" key={index}>
                                    <span>
                                      {t("الكرت أو الكود", "Card or code")} {index + 1}
                                    </span>
                                    <input
                                      type="text"
                                      dir="ltr"
                                      autoComplete="off"
                                      spellCheck={false}
                                      maxLength={29}
                                      required
                                      value={code}
                                      onChange={(event) =>
                                        setCodes(
                                          codes.map((item, i) =>
                                            i === index
                                              ? normalizeWalletDigits(event.target.value.trim()).toUpperCase()
                                              : item
                                          )
                                        )
                                      }
                                    />
                                  </label>
                                ))}
                                <div className="checkout-actions checkout-code-actions">
                                  {codes.length < 5 && (
                                    <button
                                      className="btn btn-soft"
                                      type="button"
                                      onClick={() => setCodes([...codes, ""])}
                                    >
                                      {t("إضافة رمز", "Add code")}
                                    </button>
                                  )}
                                  {codes.length > 1 && (
                                    <button
                                      className="btn btn-soft"
                                      type="button"
                                      onClick={() => setCodes(codes.slice(0, -1))}
                                    >
                                      {t("حذف آخر رمز", "Remove last code")}
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="checkout-wallet-funds">
                                <span>{t("رصيد المحفظة", "Wallet balance")}</span>
                                <strong>
                                  <bdi>{money(balance)}</bdi>
                                </strong>
                              </div>
                            )}
                            {walletShare > balance && (
                              <p className="form-alert error" role="status">
                                {t("رصيد المحفظة أقل من المبلغ المختار.", "Your wallet balance is below the selected amount.")}
                              </p>
                            )}
                          </div>

                          {!!error && (
                            <p className="form-alert error" role="alert">
                              {error}
                            </p>
                          )}

                          {canNight && (
                            <button className="btn btn-soft" type="button" disabled={busy} onClick={useNightCredit}>
                              {t("تفعيل الاشتراك مؤقتًا بالكروت المعلقة", "Activate with pending cards")}
                            </button>
                          )}

                          <div className="checkout-actions checkout-step-footer">
                            <button className="btn btn-soft" type="button" onClick={() => goTo(0)}>
                              <Back size={17} aria-hidden="true" />
                              {t("رجوع", "Back")}
                            </button>
                            <button className="btn btn-primary" type="submit" disabled={!ready}>
                              {t("مراجعة الفاتورة", "Review invoice")}
                              <Forward size={17} aria-hidden="true" />
                            </button>
                          </div>
                        </form>
                        {codeDisclosure}
                      </>
                    ) : (
                      <form className="checkout-step-panel checkout-form" onSubmit={pay} aria-busy={busy}>
                        <h2 tabIndex={-1} ref={heading}>
                          {t("راجع تفاصيل الدفع", "Review your payment")}
                        </h2>
                        {quote.paid_starts_at && (
                          <p className="checkout-start-note">
                            {t("بداية الاشتراك المدفوع:", "Paid access starts:")} <bdi>{date(quote.paid_starts_at)}</bdi>
                          </p>
                        )}
                        {!!scheduleItems.length && (
                          <div className="checkout-schedule">
                            <strong>{t("جدول الأقساط", "Installment schedule")}</strong>
                    {invoice.scheduleEstimated && <p className="checkout-start-note">{t("التواريخ تقديرية؛ المواعيد المؤكدة في حسابك.", "Dates are estimates; confirmed dates are available in your account.")}</p>}
                            <ol className="checkout-schedule-grid">
                              {scheduleItems.map((item) => (
                                <li key={item.number} className="checkout-schedule-tile">
                                  <span className="checkout-schedule-index">{item.number}</span>
                                  <div>
                                    <strong dir="ltr">{money(item.amountMillimes)}</strong>
                                    <small>{item.dueLabel}</small>
                                  </div>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        <label className="checkout-policy-consent">
                          <input
                            type="checkbox"
                            checked={policyAccepted}
                            disabled={busy}
                            onChange={(event) => setPolicyAccepted(event.target.checked)}
                          />
                          <span>
                            {ar ? (
                              <>
                                قرأت وأوافق على{" "}
                                <a className="policy-link" href="#/terms">
                                  الشروط والأحكام
                                </a>{" "}
                                و
                                <a className="policy-link" href="#/refunds">
                                  سياسة الاسترداد
                                </a>{" "}
                                و
                                <a className="policy-link" href="#/privacy">
                                  سياسة الخصوصية
                                </a>
                                ، وأستوفي شروط الأهلية أو لدي موافقة ولي الأمر عند الحاجة.
                              </>
                            ) : (
                              <>
                                I have read and agree to the{" "}
                                <a className="policy-link" href="#/terms">
                                  terms
                                </a>
                                ,{" "}
                                <a className="policy-link" href="#/refunds">
                                  refund policy
                                </a>
                                , and{" "}
                                <a className="policy-link" href="#/privacy">
                                  privacy policy
                                </a>
                                , and meet the eligibility requirements or have legal representative consent where
                                required.
                              </>
                            )}
                          </span>
                        </label>

                        {error && (
                          <p className="form-alert error" role="alert">
                            {error}
                          </p>
                        )}

                        <div className="checkout-actions checkout-step-footer">
                          <button
                            className="btn btn-soft"
                            type="button"
                            disabled={busy || uncertain}
                            onClick={() => goTo(1)}
                          >
                            <Back size={17} aria-hidden="true" />
                            {t("تعديل الدفع", "Edit payment")}
                          </button>
                          <button
                            className="btn btn-primary"
                            type="submit"
                            disabled={busy || (!uncertain && (!ready || !policyAccepted))}
                          >
                            {busy ? (
                              <LoaderCircle className="checkout-spinner" size={17} aria-hidden="true" />
                            ) : (
                              <ShieldCheck size={17} aria-hidden="true" />
                            )}
                            {busy
                              ? t("جارٍ التحقق…", "Checking…")
                              : uncertain
                                ? t("إعادة التحقق", "Retry payment")
                                : t("تأكيد الدفع", "Confirm payment")}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>

                  <aside className="checkout-invoice">
                    <h3>
                      <ReceiptText size={19} aria-hidden="true" />
                      {t("ملخص الفاتورة", "Invoice summary")}
                    </h3>
                    <p className="checkout-invoice-plan">{invoice.title}</p>
                    {breakdown}
                    {step === 1 && !!scheduleItems.length && (
                      <div className="checkout-schedule checkout-schedule-compact">
                        <strong>{t("جدول الأقساط", "Installment schedule")}</strong>
                    {invoice.scheduleEstimated && <p className="checkout-start-note">{t("التواريخ تقديرية؛ المواعيد المؤكدة في حسابك.", "Dates are estimates; confirmed dates are available in your account.")}</p>}
                        <ol className="checkout-schedule-grid">
                          {scheduleItems.map((item) => (
                            <li key={item.number} className="checkout-schedule-tile">
                              <span className="checkout-schedule-index">{item.number}</span>
                              <div>
                                <strong dir="ltr">{money(item.amountMillimes)}</strong>
                                <small>{item.dueLabel}</small>
                              </div>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </aside>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
