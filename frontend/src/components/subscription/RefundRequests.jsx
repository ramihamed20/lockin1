import "../../styles/route-subscription.css";
import { useRef, useState } from "react";
import { refundClaimsApi } from "../../api/refundClaims.js";
import { generateIdempotencyKey } from "../../api/pagination.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../I18nProvider.jsx";
import { formatDateTime } from "../../lib/i18n.js";
import { ErrorPanel, LoadingPanel } from "../ui/index.jsx";

const LABELS = {
  ar: {
    requested: "قيد المراجعة",
    needs_info: "نحتاج معلومات إضافية",
    approved: "معتمد للتحويل",
    completed: "تم تسجيل التحويل",
    rejected: "مرفوض — يمكنك طلب المراجعة",
    compensating: "وصول تعويضي حتى عودة الخدمة",
    resolved: "تمت المعالجة"
  },
  en: {
    requested: "Under review",
    needs_info: "More details needed",
    approved: "Approved for transfer",
    completed: "Transfer recorded",
    rejected: "Rejected — review available",
    compensating: "Compensatory access active",
    resolved: "Resolved"
  }
};

const KINDS = {
  ar: {
    voluntary: "تغيير الرأي",
    platform_error: "خطأ من المنصة أو خدمة غير متاحة",
    payment_error: "مشكلة في البطاقات أو الدفع",
    termination: "إنهاء اتفاق الأقساط"
  },
  en: {
    voluntary: "Change of mind",
    platform_error: "Platform issue or unavailable service",
    payment_error: "Card or payment issue",
    termination: "End installment agreement"
  }
};

function formatClaimAmount(item, ar) {
  const raw = item.approved_amount_minor ?? item.quoted_amount_minor;
  const exponent = Number(item.currency_exponent ?? 3);
  const value = Number(raw) / (10 ** exponent);
  if (!Number.isFinite(value)) return "—";
  const formatted = new Intl.NumberFormat(ar ? "ar-LY-u-nu-latn" : "en-LY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: exponent
  }).format(value);
  const currency = String(item.currency || "LYD").toUpperCase();
  return `${formatted} ${ar && currency === "LYD" ? "د.ل" : currency}`;
}

export function RefundRequests({ payments = [], onChanged, finance = false }) {
  const { locale, direction } = useI18n();
  const ar = finance || locale === "ar";
  const dir = finance ? "rtl" : direction;
  const t = (arText, enText) => (ar ? arText : enText);
  const labels = LABELS[ar ? "ar" : "en"];
  const kinds = KINDS[ar ? "ar" : "en"];

  const [page, setPage] = useState(1);
  const [scope, setScope] = useState("open");
  const list = useAsyncData(() => refundClaimsApi.list(finance, page, scope), [finance, page, scope]);
  const [paymentId, setPaymentId] = useState("");
  const [kind, setKind] = useState("voluntary");
  const [remedy, setRemedy] = useState("refund");
  const [reason, setReason] = useState("");
  const [phone, setPhone] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [channel, setChannel] = useState("telegram");
  const [received, setReceived] = useState("");
  const key = useRef("");

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    if (!key.current) key.current = generateIdempotencyKey();
    try {
      const body = { payment_id: paymentId || payments[0]?.id, kind, remedy, reason, receiver_phone: phone };
      const result = finance
        ? await refundClaimsApi.recordExternal({ ...body, channel, received_at: new Date(received).toISOString() }, key.current)
        : await refundClaimsApi.create(body, key.current);
      key.current = "";
      setReason("");
      setPhone("");
      setNotice(
        ar
          ? `تم حفظ الطلب. وقت وصوله: ${formatDateTime(result.received_at)}. مهلة الاسترداد المستحق: ${formatDateTime(result.due_at)}.`
          : `Request saved. Received: ${formatDateTime(result.received_at)}. Eligible refund due by: ${formatDateTime(result.due_at)}.`
      );
      if (page === 1) list.reload();
      else setPage(1);
      onChanged?.();
    } catch (e) {
      setError(e.message || t("تعذر حفظ الطلب.", "Could not save your request."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="subscription-secondary policy-requests refund-requests-panel"
      lang={ar ? "ar" : "en"}
      dir={dir}
      aria-labelledby={finance ? "finance-refunds" : "my-refunds"}
    >
      <h2 id={finance ? "finance-refunds" : "my-refunds"}>
        {finance ? "متابعة الاسترداد والتعويض" : t("الاسترداد وإنهاء الأقساط", "Refunds & installment cancellation")}
      </h2>

      <p className="refund-policy-callout">
        {t(
          "الاسترداد المستحق يُحوَّل خلال 48 ساعة من وصول الطلب (بما فيها العطلات) برصيد ليبيانا صافٍ، ويمكن استكمال البيانات الناقصة دون إعادة حساب وقت الاستلام. ",
          "Eligible refunds are issued within 48 hours of receipt (including holidays) as net Libyana credit. Missing details can be added later without resetting your receipt time. "
        )}
        <a className="policy-link" href="#/refunds">
          {t("اقرأ السياسة", "Read policy")}
        </a>
        .
      </p>

      <form className="ops-form refund-form" onSubmit={submit}>
        <label className="field refund-field">
          <span>{finance ? "مرجع عملية الدفع للطلب الوارد" : t("عملية الدفع", "Payment")}</span>
          {finance ? (
            <input value={paymentId} onChange={(e) => setPaymentId(e.target.value)} required />
          ) : (
            <select value={paymentId || payments[0]?.id || ""} onChange={(e) => setPaymentId(e.target.value)} required>
              <option value="" disabled>
                {t("اختر عملية الدفع", "Select a payment")}
              </option>
              {payments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.price_snapshot?.plan_title} — {formatDateTime(p.created_at)}
                </option>
              ))}
            </select>
          )}
        </label>

        <label className="field refund-field">
          <span>{t("نوع الطلب", "Request type")}</span>
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setRemedy(e.target.value === "termination" ? "terminate" : "refund");
            }}
          >
            {Object.entries(kinds).map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </select>
        </label>

        {kind === "platform_error" && (
          <label className="field refund-field">
            <span>{t("اختر المعالجة", "Preferred resolution")}</span>
            <select value={remedy} onChange={(e) => setRemedy(e.target.value)}>
              <option value="refund">{t("استرداد كامل المبلغ المدفوع", "Full refund of paid amount")}</option>
              <option value="extension">
                {t("تمديد تعويضي مجاني حتى عودة الخدمة", "Free compensatory extension until service returns")}
              </option>
            </select>
          </label>
        )}

        <label className="field refund-field">
          <span>{t("وصف الطلب", "Request details")}</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            maxLength={1000}
            placeholder={t("اشرح سبب الطلب باختصار…", "Briefly describe your request…")}
            required
          />
        </label>

        <label className="field refund-field">
          <span>
            {t(
              "رقم ليبيانا لاستقبال الرصيد (يمكن استكماله لاحقًا)",
              "Libyana number to receive credit (optional for now)"
            )}
          </span>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            dir="ltr"
            placeholder="092XXXXXXX"
            maxLength={20}
          />
        </label>

        {finance && (
          <>
            <label className="field refund-field">
              <span>قناة وصول الطلب</span>
              <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="telegram">Telegram</option>
                <option value="email">البريد</option>
                <option value="support">الدعم</option>
              </select>
            </label>
            <label className="field refund-field">
              <span>وقت الوصول الأصلي (بتوقيت جهازك)</span>
              <input type="datetime-local" value={received} onChange={(e) => setReceived(e.target.value)} required />
            </label>
          </>
        )}

        <p className="refund-legal-note">
          {t(
            "تُراجع الطلبات وفق السياسة والحقوق القانونية مع التحقق من المبالغ المحصّلة. عند اعتماد الإلغاء ينتهي الوصول المرتبط بالشراء وتبقى دراستك محفوظة.",
            "Requests are reviewed under our policy and legal rights, subject to verifying collected amounts. Approved cancellations end linked access while your study work stays saved."
          )}
        </p>

        <button className="btn btn-primary refund-submit-btn" disabled={pending || (!finance && !payments.length)} type="submit">
          {pending
            ? t("جارٍ الحفظ…", "Submitting…")
            : finance
              ? "تسجيل الطلب بوقت وصوله الأصلي"
              : t("إرسال الطلب", "Submit request")}
        </button>
      </form>

      {error && (
        <p className="form-alert error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="form-alert success" role="status">
          {notice}
        </p>
      )}

      {finance && (
        <label className="field refund-field">
          <span>عرض الطلبات</span>
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setPage(1);
            }}
          >
            <option value="open">طلبات تحتاج إجراء</option>
            <option value="all">كل الطلبات والسجل</option>
          </select>
        </label>
      )}

      {list.loading ? (
        <LoadingPanel />
      ) : list.error ? (
        <ErrorPanel message={list.errorDetails || list.error} onRetry={list.reload} />
      ) : (
        !!(list.data?.results || []).length && (
          <div className="refund-claims-list">
            {(list.data?.results || []).map((item) => (
              <Claim
                key={item.id}
                item={item}
                finance={finance}
                ar={ar}
                labels={labels}
                kinds={kinds}
                onChanged={() => {
                  list.reload();
                  onChanged?.();
                }}
              />
            ))}
          </div>
        )
      )}

      {list.data && (list.data.next || list.data.previous) && (
        <nav className="refund-pagination" aria-label={t("صفحات طلبات الاسترداد", "Refund request pages")}>
          <button
            className="btn btn-outline"
            type="button"
            disabled={!list.data.previous || list.loading}
            onClick={() => setPage(page - 1)}
          >
            {t("السابق", "Previous")}
          </button>
          <span>{page}</span>
          <button
            className="btn btn-outline"
            type="button"
            disabled={!list.data.next || list.loading}
            onClick={() => setPage(page + 1)}
          >
            {t("التالي", "Next")}
          </button>
        </nav>
      )}
    </section>
  );
}

function Claim({ item, finance, ar, labels, kinds, onChanged }) {
  const t = (arText, enText) => (ar ? arText : enText);
  const actions = ["requested", "needs_info"].includes(item.status)
    ? ["needs_info", item.remedy === "extension" ? "compensate" : "approve", "reject"]
    : item.status === "approved"
      ? ["complete"]
      : item.status === "compensating"
        ? ["restore"]
        : [];
  const [action, setAction] = useState(actions[0] || "");
  const effectiveAction = actions.includes(action) ? action : actions[0];
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [alternative, setAlternative] = useState(false);
  const [agreementReference, setAgreementReference] = useState("");
  const [transferredTo, setTransferredTo] = useState(item.receiver_phone || "");
  const [transferredAmount, setTransferredAmount] = useState(
    String(Number(item.approved_amount_minor || 0) / (10 ** Number(item.currency_exponent)))
  );
  const [phone, setPhone] = useState(item.receiver_phone || "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (finance) {
        await refundClaimsApi.review(item.id, {
          action: effectiveAction,
          reason,
          transfer_reference: reference,
          ...(effectiveAction === "complete"
            ? {
                transferred_to: transferredTo,
                transferred_amount_minor: Math.round(Number(transferredAmount) * (10 ** Number(item.currency_exponent))),
                agreed_alternative: alternative,
                alternative_agreement_reference: agreementReference
              }
            : {})
        });
      } else {
        await refundClaimsApi.contact(item.id, phone);
      }
      onChanged();
    } catch (e) {
      setError(e.message || t("تعذر تحديث الطلب.", "Could not update request."));
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="public-info-section refund-claim-card">
      <div className="refund-claim-header">
        <h3>{kinds[item.kind] || item.kind}</h3>
        <span className={`refund-claim-status is-${item.status}`}>{labels[item.status] || item.status}</span>
      </div>
      <p className="refund-claim-meta">
        {t("مرجع الطلب:", "Reference:")} <bdi>{item.id}</bdi>
      </p>
      <p className="refund-claim-meta">
        {t("الاستلام:", "Received:")} {formatDateTime(item.received_at)} · {t("المهلة:", "Due:")}{" "}
        {formatDateTime(item.due_at)}
      </p>
      {item.remedy === "extension" ? (
        <p>{t("اختيار المستخدم: وصول تعويضي حتى عودة الخدمة.", "Selected remedy: compensatory access until service returns.")}</p>
      ) : (
        <p>
          {item.approved_amount_minor == null
            ? t("التقدير قبل المراجعة:", "Estimated amount:")
            : t("المبلغ الصافي المعتمد:", "Approved net amount:")}{" "}
          <strong dir="ltr">{formatClaimAmount(item, ar)}</strong>
        </p>
      )}
      <p>
        {t("رقم استقبال الرصيد:", "Receiving number:")}{" "}
        <bdi>{item.receiver_phone || t("لم يستكمل بعد", "Not provided yet")}</bdi>
      </p>
      {item.transfer_details?.channel === "agreed_alternative" && (
        <p>{t("أُنجز الرد بوسيلة بديلة متفق عليها معك.", "Completed via an agreed alternative method.")}</p>
      )}
      <p>{item.reason}</p>
      {item.decision_reason && <p className="refund-decision-reason">{item.decision_reason}</p>}
      {((finance && actions.length > 0) || (!finance && ["requested", "needs_info", "approved"].includes(item.status))) && (
        <form className="ops-form refund-form" onSubmit={save}>
          {finance ? (
            <>
              <label className="field refund-field">
                <span>الإجراء</span>
                <select value={effectiveAction} onChange={(e) => setAction(e.target.value)}>
                  {actions.map((value) => (
                    <option value={value} key={value}>
                      {
                        {
                          needs_info: "طلب معلومات مع حفظ وقت الاستلام",
                          approve: "اعتماد الاسترداد أو إنهاء الأقساط",
                          complete: "توثيق التحويل المنفذ بالفعل",
                          compensate: "بدء التعويض الذي اختاره المستخدم",
                          restore: "تأكيد عودة الخدمة وإنهاء التعويض",
                          reject: "رفض مسبب مع إتاحة المراجعة"
                        }[value]
                      }
                    </option>
                  ))}
                </select>
              </label>
              <label className="field refund-field">
                <span>سبب واضح للمستخدم</span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={1000} required />
              </label>
              {effectiveAction === "complete" && (
                <>
                  <label className="field refund-field">
                    <span>جهة الاستقبال التي حُول إليها فعليًا</span>
                    <input dir="ltr" type="text" maxLength={160} value={transferredTo} onChange={(e) => setTransferredTo(e.target.value)} required />
                  </label>
                  <label className="field refund-field">
                    <span>المبلغ الصافي المحول فعليًا ({item.currency})</span>
                    <input type="number" min="0.001" step="0.001" value={transferredAmount} onChange={(e) => setTransferredAmount(e.target.value)} required />
                  </label>
                  <label>
                    <input type="checkbox" checked={alternative} onChange={(e) => setAlternative(e.target.checked)} /> تعذر تحويل الرصيد واتفق المستخدم معنا على وسيلة بديلة.
                  </label>
                  {alternative && (
                    <label className="field refund-field">
                      <span>مرجع موافقة المستخدم على الوسيلة البديلة</span>
                      <input value={agreementReference} onChange={(e) => setAgreementReference(e.target.value)} minLength={8} maxLength={160} required />
                    </label>
                  )}
                  <label className="field refund-field">
                    <span>مرجع التحويل الفعلي للمبلغ الصافي كاملًا</span>
                    <input value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={160} />
                  </label>
                  <label>
                    <input type="checkbox" required /> أؤكد تنفيذ التحويل بالفعل دون خصم رسوم من المستخدم.
                  </label>
                </>
              )}
            </>
          ) : (
            <label className="field refund-field">
              <span>{t("استكمال رقم الاستقبال", "Add receiving Libyana number")}</span>
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required dir="ltr" />
            </label>
          )}
          <button className="btn btn-outline" disabled={pending} type="submit">
            {pending ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </article>
  );
}
